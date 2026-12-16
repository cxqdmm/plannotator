/**
 * 常驻代码评审页的快照刷新（dev 2026-12-16「打开代码评审看不到最新改动，要切分支再切回来」）：
 * 工坊/工厂的常驻评审页按项目复用同一个 review server（省一次起服务），但 server 里的
 * patch 是上次启动或切换 diffType 时算的快照——仓库之后有了新改动/提交，再打开仍显示旧 diff，
 * 直到手动切分支再切回来触发 /api/diff/switch 才重算。
 *
 * 复用前先让 server 按**当前选中的 diffType / base / hideWhitespace** 重算一次快照
 * （走的仍是页面自带切换接口，语义一致：不改用户选的分支视图，也不新起服务）。
 * 返回 true = server 活着且已刷新（调用方可直接复用地址）；false = 不可达/失败（调用方重起）。
 */
export interface StandingReviewSnapshot {
  diffType?: unknown;
  base?: unknown;
  hideWhitespace?: unknown;
}

export async function refreshStandingReview(url: string): Promise<boolean> {
  try {
    const current = await fetch(`${url}/api/diff`, { headers: { accept: "application/json" } });
    if (!current.ok) return false;
    const snapshot = (await current.json()) as StandingReviewSnapshot;
    if (typeof snapshot.diffType !== "string" || !snapshot.diffType) return false;

    const body: Record<string, unknown> = { diffType: snapshot.diffType };
    if (typeof snapshot.base === "string" && snapshot.base) body.base = snapshot.base;
    if (typeof snapshot.hideWhitespace === "boolean") body.hideWhitespace = snapshot.hideWhitespace;

    const switched = await fetch(`${url}/api/diff/switch`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    });
    if (!switched.ok) return false;
    // 消费响应体（patch 可能很大）：释放连接，也确认服务端把这次切换算完了。
    await switched.json().catch(() => null);
    return true;
  } catch {
    return false;
  }
}
