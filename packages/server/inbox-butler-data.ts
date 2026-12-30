/**
 * 管家数据管理（owner 2026-12-04「删除管家需求 / 删除管家自身记忆的入口」）：管家页设置区
 * 的危险区。删一条需求 = 四处联动清干净——Inbox 需求记录、管家台账（ledger/<req>.md|.json）、
 * 卡片草稿（cards/<req>.md）、挂着的待审批（自动按「需求已删除」销账）；关联会话保留（会话是
 * 独立数据，owner 拍板）。清记忆三档（owner 拍板）：对话 / 台账 / 全部——人设、技能与白名单
 * 是配置不是记忆，永不在这里删（守护进程每次启动幂等重写）。
 *
 *   GET  /api/inbox/butler/data/requirements       → { requirements: [{ id, title, stage, archived, ledger }] }
 *   POST /api/inbox/butler/data/requirements/delete { id } → { ok }
 *   GET  /api/inbox/butler/data/memory             → { history, ledger, trace, files }（字节/条数，档位按钮的预览）
 *   POST /api/inbox/butler/data/memory              { tier: "conversation" | "ledger" | "all" } → { ok }
 *
 * 自包含模块（工程规范）：主线接线只留几行（inbox.ts 里一处实例化 + 一处分发）；需求面与审批面
 * 都走窄接口（结构类型），不拖整个 store 类型。
 */
import { existsSync, rmSync, statSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { butlerDir } from "./inbox-butler";
import { butlerTraceOf } from "./inbox-butler-trace";

/** 需求面窄接口：只要列表与删除（requirements.ts 的 store 结构子集）。 */
interface RequirementSlice {
  list(archived: boolean): { requirements: { id: string; title: string; stage: string; archived_at?: string | null }[]; archived: number };
  remove(id: string): void;
}

/** 审批面窄接口：撤下待审批用（inbox-approvals.ts 的结构子集）。 */
interface ApprovalSlice {
  list(): { pending: { id: string; detail?: { requirement?: string } | null }[] };
  decide(id: string, decision: "approve" | "deny", options?: { note?: string | null }): Promise<unknown>;
  /** 「全部清空」时连审批单一起清（owner 2026-12-04「审批还在」的口径修补）。 */
  clear(): void;
}

export type ButlerMemoryTier = "conversation" | "ledger" | "all";

const MEMORY_TIERS: readonly ButlerMemoryTier[] = ["conversation", "ledger", "all"];

const ledgerDir = (): string => join(butlerDir(), "ledger");
const ledgerCard = (id: string): string => join(ledgerDir(), `${id}.md`);
const ledgerState = (id: string): string => join(ledgerDir(), `${id}.json`);
const cardDraft = (cardsDir: string, id: string): string => join(cardsDir, `${id}.md`);

const bytesOf = (path: string): number => {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
};

function dirUsage(path: string): { count: number; bytes: number } {
  try {
    const entries = readdirSync(path);
    let bytes = 0;
    for (const entry of entries) bytes += bytesOf(join(path, entry));
    return { count: entries.length, bytes };
  } catch {
    return { count: 0, bytes: 0 };
  }
}

export function createButlerDataRoutes(options: {
  butler: { clearMemory(tier: ButlerMemoryTier): { ok: boolean; error?: string } };
  approvals: ApprovalSlice;
  requirements: RequirementSlice;
  /** 事件投影器（inbox-butler-events.ts 的结构子集）：删需求/清台账要同步清内存台账，
   *  否则实况/简报读的还是删掉的那份（owner 2026-12-04「需求删了实况里还在」）。 */
  events?: { forgetRequirement(requirement: string): void; forgetAllLedgers(): void };
  /** 事件组引擎（owner 2026-12-05 spec 管家事件管理）：删需求清它的组收件箱；
   *  「全部清空」连未消费的事件一起清。 */
  groups?: { forget(requirement: string): void; forgetAll(): void };
  cardsDir: string;
}): { route(req: Request, url: URL): Promise<Response | null> } {
  const requirementIds = (): Set<string> => {
    const ids = new Set<string>();
    for (const archived of [false, true]) {
      for (const record of options.requirements.list(archived).requirements) ids.add(record.id);
    }
    return ids;
  };

  const listRequirements = () => {
    const rows: { id: string; title: string; stage: string; archived: boolean; ledger: boolean }[] = [];
    for (const archived of [false, true]) {
      for (const record of options.requirements.list(archived).requirements) {
        rows.push({ id: record.id, title: record.title, stage: record.stage, archived, ledger: existsSync(ledgerCard(record.id)) });
      }
    }
    return Response.json({ requirements: rows });
  };

  /**
   * 删一条需求：Inbox 记录没了没关系（幽灵台账照样清——owner 先删过项目再删台账的场景）。
   * 顺序：先撤审批（它还引用需求），再删记录，再清管家侧文件；每步独立容错，能清多少清多少。
   */
  const deleteRequirement = async (id: string): Promise<Response> => {
    for (const approval of options.approvals.list().pending) {
      if (approval.detail?.requirement !== id) continue;
      try {
        await options.approvals.decide(approval.id, "deny", { note: "需求已删除，审批一并撤下。" });
      } catch {
        // 销账失败不挡删除：审批面板里它会随需求的消失自然失效。
      }
    }
    let removedRecord = false;
    if (requirementIds().has(id)) {
      options.requirements.remove(id);
      removedRecord = true;
    }
    for (const path of [ledgerCard(id), ledgerState(id), cardDraft(options.cardsDir, id)]) {
      try {
        rmSync(path, { force: true });
      } catch {
        // 单个文件删不掉不挡其余：残留会在下次删除时再试。
      }
    }
    // 内存台账同步清：实况/简报/唤醒读的是投影器的内存表，只删文件它们看不见。
    options.events?.forgetRequirement(id);
    // 它的事件组收件箱一并撤下：组没有需求就没有归属，不该再等批处理。
    options.groups?.forget(id);
    const title = id;
    butlerTraceOf(butlerDir()).append({
      at: new Date().toISOString(),
      type: "action",
      summary: `主人删除需求 ${title}${removedRecord ? "" : "（Inbox 记录已不在，只清管家侧残留）"}`,
      outcome: "ok",
    });
    return Response.json({ ok: true, removedRecord });
  };

  const memoryUsage = () => {
    return Response.json({
      history: bytesOf(join(butlerDir(), "history.jsonl")),
      ledger: dirUsage(ledgerDir()),
      trace: bytesOf(join(butlerDir(), "trace.jsonl")),
      files: dirUsage(join(butlerDir(), "files")),
    });
  };

  const clearMemory = (tier: unknown): Response => {
    if (!MEMORY_TIERS.includes(tier as ButlerMemoryTier)) {
      return Response.json({ error: "tier: conversation | ledger | all。" }, { status: 422 });
    }
    const outcome = options.butler.clearMemory(tier as ButlerMemoryTier);
    if (!outcome.ok) return Response.json({ error: outcome.error }, { status: 409 });
    // 「全部清空」连审批单一起清（owner 2026-12-04「审批还在」）：挂单与已决都算管家的账。
    if (tier === "all") options.approvals.clear();
    // 台账档与全部档：内存台账同步清（同 forgetRequirement 的道理——实况读的是内存表）。
    if (tier === "ledger" || tier === "all") options.events?.forgetAllLedgers();
    // 全部档连未消费的事件组一起清（owner 2026-12-05 spec 管家事件管理）。
    if (tier === "all") options.groups?.forgetAll();
    return Response.json({ ok: true });
  };

  const route = async (req: Request, url: URL): Promise<Response | null> => {
    if (req.headers.get("sec-fetch-site")?.trim().toLowerCase() !== "same-origin") return null;
    if (!url.pathname.startsWith("/api/inbox/butler/data/")) return null;
    if (url.pathname === "/api/inbox/butler/data/requirements" && req.method === "GET") return listRequirements();
    if (url.pathname === "/api/inbox/butler/data/requirements/delete" && req.method === "POST") {
      const body = (await req.json().catch(() => ({}))) as { id?: unknown };
      const id = typeof body.id === "string" && body.id.trim() ? body.id.trim() : "";
      if (!id) return Response.json({ error: "id: 要删除的需求 id 不能为空。" }, { status: 422 });
      return await deleteRequirement(id);
    }
    if (url.pathname === "/api/inbox/butler/data/memory" && req.method === "GET") return memoryUsage();
    if (url.pathname === "/api/inbox/butler/data/memory" && req.method === "POST") {
      const body = (await req.json().catch(() => ({}))) as { tier?: unknown };
      return clearMemory(body.tier);
    }
    return null;
  };

  return { route };
}
