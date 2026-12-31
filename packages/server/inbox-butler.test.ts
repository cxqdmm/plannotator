/**
 * The butler's streaming chat route (v3, owner 2026-11-25「像 web 版一样」):
 * the reply streams as SSE deltas and a final done frame; the conversation
 * continues across daemon restarts (state.json's opencode session id is
 * resumed, not re-created). The provider is faked; the bootstrap CLI is a
 * fake binary that records its arguments; PLANNOTATOR_BUTLER_DIR isolates
 * the butler folder per test.
 */
import { beforeEach, afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { butlerTraceOf } from "./inbox-butler-trace";
import { tmpdir } from "node:os";
import { join } from "node:path";

const resumed: string[] = [];
/** 会话 id 在 opencode 侧已经不存在（模拟存储被清理/别的装机留下的 state.json）。 */
const staleIds = new Set<string>();
/** 指定会话 id 的回合一律这样失败（模拟撑爆/上游 400：会话在，但每轮 prompt 都被拒）。 */
const poisoned = new Map<string, string>();
/** 所有会话一律这样失败（重建救不了的场景：防自愈循环的哨兵）。 */
let failAll: string | null = null;
/** 慢回合挂点：query 先流一段再挂住，等 abort() 放行（测主人的停止按钮）。 */
const slowTurn: { armed: boolean; running: boolean; release: (() => void) | null } = { armed: false, running: false, release: null };
/** usage 快照递增器（owner 2026-12-08 差分口径）：模拟 opencode 的「会话累计计数器」，
 *  每次事件整体上抬，消费侧入账 = 相邻差分。beforeEach 归零。 */
let usageTick = 0;

/** 注入的大脑提供者（不再 mock 整个 @plannotator/ai：进程级 mock 会漏进同一次运行里的其它测试文件）。 */
const fakeProvider = {
  resumeSession: async (id: string) => {
    resumed.push(id);
    return fakeSession(id, staleIds.has(id));
  },
};

function fakeSession(id: string, stale = false) {
  return {
    id,
    parentSessionId: null,
    get isActive() {
      return slowTurn.running;
    },
    abort() {
      slowTurn.release?.();
    },
    // 回声回合：把提示原样带回来，方便断言注入的正是原话。
    query: async function* (prompt: string, options?: { files?: { name: string; mime: string; dataUrl: string }[] }) {
      // 循环保险：同一个工具+同一份输入连着来 4 次，这一轮要被中止。
      if (prompt.includes('循环测试')) {
        for (let index = 0; index < 6; index += 1) {
          yield { type: 'tool_use', toolName: 'shell', toolInput: { command: 'echo .' }, toolUseId: `t${index}` };
        }
        yield { type: 'text', text: '不该走到这里' };
        return;
      }
      // 慢回合：先出一段，再挂住等主人的停止。
      if (slowTurn.armed && prompt.includes('长故事')) {
        slowTurn.running = true;
        yield { type: 'text', text: '开头…' };
        await new Promise<void>((resolve) => {
          slowTurn.release = resolve;
        });
        slowTurn.running = false;
        throw new Error('OpenCode query aborted.');
      }
      // 续接拿到了句柄、prompt 才被拒（opencode 的真实形态：400 Invalid session ID）。
      if (stale) throw new Error('OpenCode rejected prompt: OpenCode prompt refused (400): {"message":"Invalid session ID","field":"sessionID"}');
      // 会话级失败（撑爆/上游 400）：句柄好的，每轮 prompt 都被拒，错误带上游真实原因。
      const failText = failAll ?? poisoned.get(id);
      if (failText) throw new Error(failText);
      // 用量记账（owner 2026-12-07；2026-12-08 差分口径）：每个正常回合模拟一步的 usage
      // 事件（恰在 succeeded 前）——值整体递增，模拟会话累计快照。
      usageTick += 1;
      yield { type: 'usage', input: 1000 + usageTick * 100, output: 20 + usageTick, reasoning: 5, cacheRead: 300 + usageTick * 50, cacheWrite: 0 };
      const inline = (options?.files ?? []).map((file) => `[file ${file.name}]`).join(",");
      yield { type: "text", text: `回复：${prompt}${inline ? ` | 内联:${inline}` : ""}` };
    },
  };
}

let home = "";
let fakeBin = "";
let butlerModule: typeof import("./inbox-butler");

beforeEach(async () => {
  resumed.length = 0;
  staleIds.clear();
  poisoned.clear();
  failAll = null;
  usageTick = 0;
  slowTurn.armed = false;
  slowTurn.running = false;
  slowTurn.release = null;
  home = mkdtempSync(join(tmpdir(), "plannotator-butler-home-"));
  process.env.PLANNOTATOR_BUTLER_DIR = join(home, "plannotator-butler");
  const binDir = mkdtempSync(join(tmpdir(), "plannotator-butler-bin-"));
  fakeBin = join(binDir, "fake-opencode");
  writeFileSync(fakeBin, `#!/bin/sh\necho "args: $*"\necho "cwd: $(pwd)"\necho "tag: $PLANNOTATOR_SESSION_TAG"\nexit 0\n`);
  chmodSync(fakeBin, 0o755);
  butlerModule = await import("./inbox-butler");
});
afterEach(() => {
  delete process.env.PLANNOTATOR_BUTLER_DIR;
  rmSync(home, { recursive: true, force: true });
  rmSync(fakeBin, { force: true });
});

async function loadButler(bootstrapBin: string, digests?: () => string) {
  butlerModule = await import("./inbox-butler");
  return new butlerModule.Butler({ bootstrapBin, model: 'glm/glm-5.3-flash', provider: fakeProvider, ...(digests ? { digests } : {}) });
}

async function chat(
  butler: { init(): void; route(req: Request, url: URL): Promise<Response | null> },
  message: string,
  files?: unknown[],
): Promise<{ frames: Record<string, unknown>[]; status: number }> {
  butler.init();
  const response = await butler.route(
    new Request("http://127.0.0.1:53998/api/inbox/butler/chat", {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify({ message, ...(files ? { files } : {}) }),
    }),
    new URL("http://127.0.0.1:53998/api/inbox/butler/chat"),
  );
  expect(response).not.toBeNull();
  const status = response!.status;
  const text = await response!.text();
  console.error("[debug] 原始SSE:", JSON.stringify(text).slice(0, 260), "| status:", status);
  const frames = text
    .split("\n\n")
    .filter((frame) => frame.startsWith("data: "))
    .map((frame) => JSON.parse(frame.slice(6)) as Record<string, unknown>);
  return { frames, status };
}

describe("消息卡片分流（doc/管家消息卡片-spec.md）——四个落账点的 origin/channel 标记", () => {
  /** 预种管家会话 id：大脑走 resume（假 provider 回声），绕开 Windows 上起不来的 bootstrap CLI。 */
  function seedSession() {
    mkdirSync(join(home, "plannotator-butler"), { recursive: true });
    writeFileSync(join(home, "plannotator-butler", "state.json"), `${JSON.stringify({ sessionId: "ses_seedorigin" })}\n`);
  }
  function historyRows() {
    const historyPath = join(home, "plannotator-butler", "history.jsonl");
    if (!existsSync(historyPath)) return [];
    return readFileSync(historyPath, "utf8")
      .trim()
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line) as { role: string; text: string; origin?: string; channel?: string; cause?: string });
  }

  test("主人问的回答落账标 origin=asked（asked 走内联）", async () => {
    seedSession();
    const butler = await loadButler(fakeBin);
    butler.init();
    const reply = await butler.chat("早安，管家");
    expect(reply).toContain("早安，管家");
    const rows = historyRows();
    expect(rows.at(-1)).toMatchObject({ role: "butler", origin: "asked" });
  });

  test("事件唤醒的开口标 origin=event channel=wake + cause（event 出卡片）", async () => {
    seedSession();
    const butler = await loadButler(fakeBin);
    butler.init();
    await butler.wake("【动态】\n- 需求「登录页改版」：设计稿已交付", [
      { kind: "requirement.delivered", id: "evt_del1", req: "req_login", reqTitle: "登录页改版" },
    ]);
    const rows = historyRows();
    const spoken = rows.filter((row) => row.role === "butler");
    expect(spoken.length).toBeGreaterThan(0);
    for (const row of spoken) {
      expect(row).toMatchObject({ origin: "event", channel: "wake" });
    }
    expect(spoken[0]!.cause).toContain("evt_del1");
    // 需求归属（owner 2026-12-06「管家消息不知道是哪个需求的」）:卡片上的需求签数据源
    expect(spoken.at(-1)).toMatchObject({ req: "req_login", reqTitle: "登录页改版" });
    expect(spoken.at(-1)!.text).toContain("设计稿已交付");
  });

  test("组处理汇报标 channel=group + cause=需求 id", async () => {
    seedSession();
    const butler = await loadButler(fakeBin);
    butler.init();
    const ok = await butler.processGroup({ req: "req_1", title: "桌宠", events: [{ id: "evt_g1", at: "2026-12-06T10:00:00Z", kind: "thread.agent_message", level: "notify", summary: "v4 交付" }] });
    expect(ok).toBe(true);
    const rows = historyRows();
    const spoken = rows.filter((row) => row.role === "butler");
    expect(spoken.length).toBeGreaterThan(0);
    for (const row of spoken) {
      expect(row).toMatchObject({ origin: "event", channel: "group" });
    }
    expect(spoken[0]!.cause).toBe("evt_g1");
    // 需求归属:组处理天生知道自己属于哪个需求,落账带上（卡片需求签）
    expect(spoken[0]).toMatchObject({ req: "req_1", reqTitle: "桌宠" });
  });

  test("回顾的【对主人说】标 origin=event channel=review（回顾卡）", async () => {
    seedSession();
    const butlerModule = await import("./inbox-butler");
    const speaking = {
      resumeSession: async (id: string) => ({
        id,
        parentSessionId: null,
        get isActive() {
          return false;
        },
        abort() {},
        query: async function* () {
          yield { type: "text", text: "回顾完毕\n【对主人说】探针收件箱闲置 46 分钟，提醒主人处置" };
        },
      }),
    };
    const butler = new butlerModule.Butler({ bootstrapBin: fakeBin, provider: speaking as never });
    butler.init();
    await butler.reviewBoard(["- 需求「桌宠」：闲置一轮"]);
    const rows = historyRows();
    const spoken = rows.filter((row) => row.role === "butler");
    expect(spoken).toHaveLength(1);
    expect(spoken[0]).toMatchObject({ origin: "event", channel: "review" });
    expect(spoken[0]!.text).toContain("探针收件箱闲置");
  });

  test("回顾静默（无【对主人说】）不落历史", async () => {
    seedSession();
    const butler = await loadButler(fakeBin);
    butler.init();
    // 回声 provider 的回复以「回复：」开头、无行首【对主人说】→ speechForOwner=null → 全静默。
    await butler.reviewBoard(["- 需求「桌宠」：无球"]);
    expect(historyRows().filter((row) => row.role === "butler")).toHaveLength(0);
  });

  test("旧历史没有 origin → 读回原样（零迁移,窗口按 asked 兜底）", async () => {
    seedSession();
    const historyPath = join(home, "plannotator-butler", "history.jsonl");
    writeFileSync(historyPath, `${JSON.stringify({ at: "2026-11-01T09:00:00.000Z", role: "butler", text: "老管家的最后一句话" })}\n`);
    const butler = await loadButler(fakeBin);
    butler.init();
    const rows = butler.history();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ role: "butler", text: "老管家的最后一句话" });
    expect(rows[0]!.origin).toBeUndefined(); // 不补写不炸,窗口按 asked 兜底渲染内联
  });

  test("需求签回填:正文唯一提到某需求标题的旧卡,history() 读回时标上归属", async () => {
    seedSession();
    const historyPath = join(home, "plannotator-butler", "history.jsonl");
    writeFileSync(
      historyPath,
      [
        JSON.stringify({ at: "2026-12-06T08:00:00.000Z", role: "butler", text: "管家台图标化的 spec 在审批等您，顺手挑三件事", origin: "event", channel: "wake", cause: "evt_old1" }),
        JSON.stringify({ at: "2026-12-06T08:05:00.000Z", role: "butler", text: "无所归属的一句话", origin: "event", channel: "wake", cause: "evt_old2" }),
      ].join("\n") + "\n",
    );
    const butlerModule = await import("./inbox-butler");
    const butler = new butlerModule.Butler({
      bootstrapBin: fakeBin,
      requirementTitles: () => [
        { id: "req_icon", title: "管家台图标化" },
        { id: "req_other", title: "泾县旅游海报" },
      ],
    });
    butler.init();
    const rows = butler.history();
    expect(rows[0]).toMatchObject({ req: "req_icon", reqTitle: "管家台图标化" }); // 正文唯一提到 → 回填归属
    expect(rows[1].req).toBeUndefined(); // 没提到任何标题 → 不标（宁缺毋滥）
    // 多命中不标:正文同时含两个 ≥4 字标题（嵌套）时宁缺毋滥
    const multi = new butlerModule.Butler({
      bootstrapBin: fakeBin,
      requirementTitles: () => [
        { id: "req_a", title: "管家台图标化" },
        { id: "req_b", title: "管家台图标化的验收清单" },
      ],
    });
    multi.init();
    writeFileSync(historyPath, `${JSON.stringify({ at: "2026-12-06T08:10:00.000Z", role: "butler", text: "管家台图标化的验收清单也在审批里", origin: "event", channel: "wake", cause: "evt_m1" })}\n`);
    const mrows = multi.history();
    expect(mrows[0]!.req).toBeUndefined();
  });

  test("chat 带 quote:引用前缀进 prompt(管家看到),history you 回合留净话", async () => {
    seedSession();
    const butler = await loadButler(fakeBin);
    butler.init();
    const frames = await new Promise<Record<string, unknown>[]>(async (resolve) => {
      const rows: Record<string, unknown>[] = [];
      const response = await butler.route(
        new Request("http://127.0.0.1:53998/api/inbox/butler/chat", {
          method: "POST",
          headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
          body: JSON.stringify({ message: "好，我这就去看", quote: "泾县海报 v1 挂审批" }),
        }),
        new URL("http://127.0.0.1:53998/api/inbox/butler/chat"),
      );
      const text = await response!.text();
      for (const frame of text.split("\n\n").filter((frame) => frame.startsWith("data: "))) rows.push(JSON.parse(frame.slice(6)));
      resolve(rows);
    });
    const done = frames.find((f) => f.done === true);
    // 回声 provider:prompt 原样回来 → 引用前缀必须进 prompt 让管家看到。
    expect(String(done!.reply)).toContain("（就「泾县海报 v1 挂审批」卡）");
    expect(String(done!.reply)).toContain("好，我这就去看");
    // history 的 you 回合留主人净话,不带机械前缀。
    const rows = historyRows();
    expect(rows.find((row) => row.role === "you")!.text).toBe("好，我这就去看");
  });
});

describe("the butler streaming chat", () => {
  test("the reply streams as deltas plus a done frame, and the turn lands in history", async () => {
    const butler = await loadButler(fakeBin);
    const { frames, status } = await chat(butler, "早安，管家");
    expect(status).toBe(200);
    const deltas = frames.filter((f) => typeof f.delta === "string");
    const done = frames.find((f) => f.done === true);
    expect(deltas.length).toBeGreaterThan(0);
    expect(done).toBeDefined();
    expect(String(done!.reply)).toContain("早安，管家");
    const raw = readFileSync(join(home, "plannotator-butler", "history.jsonl"), "utf8");
    if (!raw.trim().endsWith("}")) throw new Error(`history.jsonl 尾行损坏：${JSON.stringify(raw.slice(-120))}`);
    const history = raw.trim().split("\n").map((line) => JSON.parse(line) as { role: string });
    expect(history.map((t) => t.role)).toEqual(["you", "butler"]);
  });

  test("a fixed session id is bootstrapped once, then resumed across restarts (never createSession)", async () => {
    const first = await loadButler(fakeBin);
    await chat(first, "第一句");
    // 建会话走 CLI bootstrap（提供者只被用来续接；createSession 从不调用）。
    const state = JSON.parse(readFileSync(join(home, "plannotator-butler", "state.json"), "utf8")) as { sessionId: string };
    expect(state.sessionId).toStartWith("ses_butler");
    expect(resumed).toEqual([state.sessionId]);
    // 重启（新实例）：state.json 的同一 id 再续接，不再 bootstrap。
    const second = await loadButler(fakeBin);
    await chat(second, "第二句");
    expect(resumed).toEqual([state.sessionId, state.sessionId]);
  });

  // 现场事故 2026-12-04：opencode（Bun CLI）信 PWD 环境变量而非进程 cwd——daemon 从
  // 仓库目录的 shell 里启动，PWD=仓库原样传进 bootstrap，管家的会话从此登记在
  // plannotator 仓库、第一次点名要全靠绝对路径找家当。bootstrap 必须把 PWD 与 cwd 对齐。
  test.skipIf(process.platform === "win32")("bootstrap keeps PWD in step with cwd", async () => {
    const binDir = mkdtempSync(join(tmpdir(), "plannotator-butler-pwd-"));
    const probeBin = join(binDir, "probe-opencode");
    const out = join(binDir, "probe.out");
    writeFileSync(probeBin, `#!/bin/sh\nprintf '%s' "$PWD" > "$PROBE_OUT"\nexit 0\n`);
    chmodSync(probeBin, 0o755);
    process.env.PROBE_OUT = out;
    try {
      const butler = await loadButler(probeBin);
      await chat(butler, "早点名");
      const normalize = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
      expect(normalize(readFileSync(out, "utf8"))).toBe(normalize(join(home, "plannotator-butler")));
    } finally {
      delete process.env.PROBE_OUT;
      rmSync(binDir, { recursive: true, force: true });
    }
  });

  // Windows 上整个文件的 bootstrap 都走不起来：假 CLI 是无扩展名的 `#!/bin/sh` 脚本，Windows 不能直接
  // spawn（既有夹具限制，本文件其余用例同样如此）；自愈逻辑本身与平台无关，macOS/Linux 上跑这条。
  test.skipIf(process.platform === "win32")("a recorded id whose session is gone self-heals: dropped, bootstrapped fresh, and the reply still lands", async () => {
    // 现场事故 2026-11-26：state.json 里留着一个 opencode 已不认的 id，管家每句话都 400、永不恢复。
    mkdirSync(join(home, "plannotator-butler"), { recursive: true });
    writeFileSync(join(home, "plannotator-butler", "state.json"), `${JSON.stringify({ sessionId: "dead-session" })}\n`);
    staleIds.add("dead-session");
    const butler = await loadButler(fakeBin);
    const { frames } = await chat(butler, "你好");
    expect(frames.some((f) => typeof f.error === "string")).toBe(false);
    expect(frames.find((f) => f.done === true)).toBeDefined();
    // 先按记录的 id 续接（被拒），再丢掉它起新会话；state.json 换成新 id。
    expect(resumed[0]).toBe("dead-session");
    const state = JSON.parse(readFileSync(join(home, "plannotator-butler", "state.json"), "utf8")) as { sessionId: string };
    expect(state.sessionId).toStartWith("ses_butler");
    expect(resumed.at(-1)).toBe(state.sessionId);
  });

  // ── 需求组批处理（owner 2026-12-05 spec 管家事件管理）：事件组的执行体在管家侧 ──
  test.skipIf(process.platform === "win32")("processGroup：整组事件一次回合说完（带台账指针），成功返回 true 且落历史", async () => {
    const butler = await loadButler(fakeBin);
    expect(butler.canProcessGroup()).toBe(true);
    const spoken = await butler.processGroup({
      req: "req_grp1",
      title: "桌宠前后端",
      events: [
        { at: "2026-12-05T01:00:00.000Z", kind: "thread.agent_question", level: "notify", summary: "会话在等主人回答：用哪个图标库？" },
        { at: "2026-12-05T01:05:00.000Z", kind: "session.working", level: "record", summary: "会话在干活" },
      ],
    });
    expect(spoken).toBe(true);
    const raw = readFileSync(join(home, "plannotator-butler", "history.jsonl"), "utf8");
    expect(raw).toContain("需求组批处理");
    expect(raw).toContain("用哪个图标库");
    expect(raw).toContain("req_grp1");
  });

  // 现场事故 2026-12-01：一个月的会话撑爆模型窗口，GLM 每轮 400/1210，管家永久哑火。
  // 自愈：本轮内丢掉旧会话、bootstrap 新会话把这句答完，主人什么都不用做。
  test.skipIf(process.platform === "win32")("a session that overflows self-heals inside the turn: fresh session, reply still lands", async () => {
    const butler = await loadButler(fakeBin);
    await chat(butler, "第一句");
    const old = JSON.parse(readFileSync(join(home, "plannotator-butler", "state.json"), "utf8")) as { sessionId: string };
    poisoned.set(old.sessionId, "OpenCode's turn failed before an answer: provider.invalid-request API 调用参数有误，请检查文档。");
    const { frames } = await chat(butler, "你还在吗");
    expect(frames.some((frame) => typeof frame.error === "string")).toBe(false);
    const done = frames.find((frame) => frame.done === true);
    expect(done).toBeDefined();
    expect(String(done!.reply)).toContain("你还在吗");
    // state.json 换成新 id；旧 id 在自愈前被续接过一次，新 id 来自本轮的 bootstrap。
    const now = JSON.parse(readFileSync(join(home, "plannotator-butler", "state.json"), "utf8")) as { sessionId: string };
    expect(now.sessionId).toStartWith("ses_butler");
    expect(now.sessionId).not.toBe(old.sessionId);
    expect(resumed).toContain(old.sessionId);
    expect(resumed.at(-1)).toBe(now.sessionId);
    // trace 留痕：为什么重建、当时是什么错误。
    const trace = butlerTraceOf(join(home, "plannotator-butler")).read();
    expect(trace.some((entry) => entry.type === "fuse" && (entry.detail ?? "").includes("invalid-request"))).toBe(true);
  });

  // 现场事故 2026-12-01 的静音链路：provider 失败文本含 "interrupted"，被字面 regex 当成
  // 主人打断 → 空的 stopped 帧 → 页面一言不发。失败必须走 error 帧，且没有按过停止就永远
  // 不许是 stopped。
  test("a provider failure is an error frame with words, never a silent stopped frame", async () => {
    const butler = await loadButler(fakeBin);
    failAll = "OpenCode's turn was interrupted before an answer: provider.invalid-request API 调用参数有误，请检查文档。";
    try {
      const { frames } = await chat(butler, "在吗");
      const errorFrame = frames.find((frame) => typeof frame.error === "string");
      expect(errorFrame).toBeDefined();
      expect(String(errorFrame!.error)).toContain("参数有误");
      expect(frames.some((frame) => frame.done === true)).toBe(false);
      // 会话还没活过就失败：不重建（重建救不了，也不许循环烧 bootstrap）。
      expect(resumed).toHaveLength(1);
    } finally {
      failAll = null;
    }
    // 失败进 trace：静音从此有据可查。
    const trace = butlerTraceOf(join(home, "plannotator-butler")).read();
    expect(trace.some((entry) => entry.type === "turn" && entry.outcome === "error")).toBe(true);
  });

  // 主人的停止按钮：挂住的回合被中止后是 done+stopped（已流出的部分保留），不是 error。
  test.skipIf(process.platform === "win32")("pressing stop mid-turn ends it as a stopped frame, keeping the streamed part", async () => {
    const butler = await loadButler(fakeBin);
    await chat(butler, "第一句");
    slowTurn.armed = true;
    const pending = chat(butler, "讲个长故事");
    while (!slowTurn.running) await new Promise((resolve) => setTimeout(resolve, 10));
    const stop = await butler.route(
      new Request("http://127.0.0.1:53998/api/inbox/butler/stop", { method: "POST", headers: { "sec-fetch-site": "same-origin" } }),
      new URL("http://127.0.0.1:53998/api/inbox/butler/stop"),
    );
    expect(((await stop!.json()) as { ok: boolean }).ok).toBe(true);
    const { frames } = await pending;
    const done = frames.find((frame) => frame.done === true) as { stopped?: boolean; reply?: string } | undefined;
    expect(done?.stopped).toBe(true);
    expect(done?.reply).toContain("开头");
    expect(frames.some((frame) => typeof frame.error === "string")).toBe(false);
  });

  test("the session route hands out the id and a paste-ready terminal command", async () => {
    const butler = await loadButler(fakeBin);
    butler.init();
    const response = await butler.route(
      new Request("http://127.0.0.1:53998/api/inbox/butler/session", {
        headers: { "sec-fetch-site": "same-origin" },
      }),
      new URL("http://127.0.0.1:53998/api/inbox/butler/session"),
    );
    expect(response).not.toBeNull();
    const body = (await response!.json()) as { sessionId: string; dir: string; command: string };
    expect(body.sessionId).toStartWith("ses_butler");
    // 一条命令、不带 cd：opencode 自己收目录参数；引号按平台挑（Windows cmd/PowerShell 不认单引号）。
    const quote = process.platform === "win32" ? (v: string) => `"${v}"` : (v: string) => `'${v}'`;
    expect(body.command).toBe(`opencode -s ${quote(body.sessionId)} ${quote(body.dir)}`);
    const state = JSON.parse(readFileSync(join(home, "plannotator-butler", "state.json"), "utf8")) as { sessionId: string };
    expect(state.sessionId).toBe(body.sessionId);
  });

  // 事件机制（doc/管家-事件机制设计 §8.1）：管家每次说话前先看到「自上次以来发生了什么」。
  test("the event plane's digest rides in front of the next prompt, once", async () => {
    let digest = "【动态】\n- 需求「登录页改版」：设计稿已交付，等主人审阅";
    const butler = await loadButler(fakeBin, () => {
      const value = digest;
      digest = "";
      return value;
    });
    const first = await chat(butler, "那事怎么样了");
    expect(String(first.frames.find((frame) => frame.done === true)!.reply)).toContain("设计稿已交付");
    // Consumed: the next turn is the owner's own words only.
    const second = await chat(butler, "还有呢");
    const reply = String(second.frames.find((frame) => frame.done === true)!.reply);
    expect(reply).not.toContain("【动态】");
    expect(reply).toContain("还有呢");
  });

  // 唤醒不能凭空起一个会话（owner 没打开过管家时，开一个只为说一句话是没被要求的开销）；
  // 已有的会话则直接说话，页面看到的是管家自己的一行，不是伪造的「你」。
  test("a wake speaks into an open session; with no session yet it waits for the next chat", async () => {
    const butler = await loadButler(fakeBin);
    await butler.wake("【动态】\n- 需求「登录页改版」：设计稿已交付");
    const historyPath = join(home, "plannotator-butler", "history.jsonl");
    expect(existsSync(historyPath)).toBe(false);
    // The deferred digest is said with the owner's first words.
    const first = await chat(butler, "在吗");
    expect(String(first.frames.find((frame) => frame.done === true)!.reply)).toContain("设计稿已交付");
    const before = readFileSync(historyPath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { role: string });
    expect(before.map((turn) => turn.role)).toEqual(["you", "butler"]);
    // A live session: the wake is a butler line, and no owner turn is invented for it.
    await butler.wake("【动态】\n- 会话失败：额度耗尽");
    const after = readFileSync(historyPath, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { role: string; text: string });
    expect(after.filter((turn) => turn.role === "you")).toHaveLength(1);
    expect(after.at(-1)).toMatchObject({ role: "butler" });
    expect(after.at(-1)!.text).toContain("额度耗尽");
    // 唤醒注入进行为流（spec：现场「没送审」可对账当时给了什么指令）。
    const trace = butlerTraceOf(join(home, "plannotator-butler")).read();
    expect(trace.some((entry) => entry.type === "wake" && entry.detail?.includes("额度耗尽"))).toBe(true);
  });

  // dev 2026-12-16「拒绝建卡管家不知道」：忙回合挡下的动态此前只能在下一笔新事件到来时
  // 补说——若那笔是最后一笔（如主人拒绝建卡），欠账无限积压。修复：空 digest 的 wake 也能
  // 凭欠账补说（`if (!text) return` 摘除），且欠账非空自动武装补播闹钟。
  test("空 digest 的 wake 凭欠账就能补说（拒绝建卡不再被无限积压）", async () => {
    const butler = await loadButler(fakeBin);
    await chat(butler, "第一句"); // 会话活了
    // 忙回合在跑：此刻的唤醒走 deferred 分支（生产里「主人拒绝建卡」正落在这形态）。
    slowTurn.armed = true;
    const held = chat(butler, "讲个长故事");
    while (!slowTurn.running) await new Promise((resolve) => setTimeout(resolve, 10));
    await butler.wake("【动态】主人拒绝了建卡《X》（理由：太复杂）");
    slowTurn.armed = false;
    slowTurn.release?.();
    await held;
    // 修复点：此前这里 wake("") 直接 return，欠账摸不到——最后一笔动态永远说不出口。
    await butler.wake("");
    const after = readFileSync(join(home, "plannotator-butler", "history.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { role: string; text: string });
    const denial = after.filter((turn) => turn.text.includes("拒绝了建卡"));
    expect(denial.length).toBeGreaterThan(0);
    expect(denial.at(-1)!.text).toContain("太复杂");
  });

  // 主人刚在管家页点了批准/拒绝：这一步的后续动作（通常提议开执行会话）不能等下一句对话。
  test.skipIf(process.platform === "win32")("an approval decision wakes the butler even before any session exists", async () => {
    const butler = await loadButler(fakeBin);
    const digest = "【动态】\n- 主人批准，管家完成了：建需求卡《编曲 skill》";
    await butler.wake(digest, [{ kind: "butler.action.approved" }]);
    const rows = readFileSync(join(home, "plannotator-butler", "history.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as { role: string; text: string });
    expect(rows.some((turn) => turn.role === "butler" && turn.text.includes("主人批准"))).toBe(true);
  });

  test.skipIf(process.platform === "win32")("a turn that keeps repeating one tool call is aborted with words", async () => {
    const butler = await loadButler(fakeBin);
    const { frames } = await chat(butler, "循环测试");
    expect(frames.some((frame) => typeof frame.error === "string" && String(frame.error).includes("重复"))).toBe(true);
    expect(frames.some((frame) => frame.done === true)).toBe(false);
  });

  test("a non-same-origin call is not answered", async () => {
    const butler = await loadButler(fakeBin);
    butler.init();
    const response = await butler.route(
      new Request("http://127.0.0.1:53998/api/inbox/butler/chat", {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "cross-origin" },
        body: JSON.stringify({ message: "越权" }),
      }),
      new URL("http://127.0.0.1:53998/api/inbox/butler/chat"),
    );
    expect(response).toBeNull();
  });

  test("an empty message refuses with 422", async () => {
    const butler = await loadButler(fakeBin);
    butler.init();
    const { status } = await chat(butler, "");
    expect(status).toBe(422);
  });
});

// Token 用量（owner 2026-12-07「列表列出每次调用的输入输出 token」；2026-12-08
// 「我需要记录的是每一轮的输入输出，不需要总的」）：usage 事件是会话累计快照，
// 每轮入账 = 相邻差分（首个快照无基线记 0，不编造）；路由只回每轮列表，不聚合。
describe("the butler token usage (owner 2026-12-07/08)", () => {
  test("every turn logs its usage as a snapshot delta; the route returns per-turn rows only", async () => {
    // 预种管家会话 id：大脑走 resume（假 provider 回声），绕开 Windows 上起不来的 bootstrap CLI。
    mkdirSync(join(home, "plannotator-butler"), { recursive: true });
    writeFileSync(join(home, "plannotator-butler", "state.json"), `${JSON.stringify({ sessionId: "ses_seedusage" })}\n`);
    const butler = await loadButler(fakeBin);
    await chat(butler, "早安，管家");
    await butler.wake("【动态】\n- 需求「登录页改版」：设计稿已交付");
    const path = join(home, "plannotator-butler", "tokens.jsonl");
    const rows = readFileSync(path, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { at: string; origin: string; input: number; output: number; cacheRead: number });
    // 两轮各一行，口径分开。快照：首轮 {1100,21,350}、次轮 {1200,22,400}。
    // 首轮没有基线 → 全 0（不编造）；次轮入账 = 差分 {100,1,50}。
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ origin: "chat", input: 0, output: 0, cacheRead: 0 });
    expect(rows[1]).toMatchObject({ origin: "wake", input: 100, output: 1, cacheRead: 50 });
    // 路由：只有每轮列表（新的在前），没有 total 聚合。
    butler.init();
    const response = await butler.route(
      new Request("http://127.0.0.1:53998/api/inbox/butler/tokens", { headers: { "sec-fetch-site": "same-origin" } }),
      new URL("http://127.0.0.1:53998/api/inbox/butler/tokens"),
    );
    const body = (await response!.json()) as { count: number; total?: unknown; turns: { origin: string }[] };
    expect(body.count).toBe(2);
    expect("total" in body).toBe(false);
    expect(body.turns.map((turn) => turn.origin)).toEqual(["wake", "chat"]);
  });
});

// 会话引擎（owner 2026-12-04 spec 管家电话簿 US 6）：设置页一个开关，全局统一，立即生效。
describe("the butler engine switch (owner 2026-12-04 spec 管家电话簿 US 6)", () => {
  test.skipIf(process.platform === "win32")("GET defaults to claude-code; POST switches and persists; bad value is refused", async () => {
    const butler = await loadButler(fakeBin);
    butler.init();
    const url = "http://127.0.0.1:53998/api/inbox/butler/engine";
    const get = () => butler.route(new Request(url, { headers: { "sec-fetch-site": "same-origin" } }), new URL(url));
    const post = (engine: unknown) =>
      butler.route(
        new Request(url, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ engine }) }),
        new URL(url),
      );
    expect(((await (await get())!.json()) as { engine: string }).engine).toBe("claude-code");
    const switched = (await (await post("opencode"))!.json()) as { ok: boolean; engine: string };
    expect(switched).toEqual({ ok: true, engine: "opencode" });
    // 真落了偏好文件（重启也记得住），且行为轨迹留痕。
    expect((JSON.parse(readFileSync(join(home, "plannotator-butler", "preferences.json"), "utf8")) as { engine: string }).engine).toBe("opencode");
    const trace = butlerTraceOf(join(home, "plannotator-butler")).read();
    expect(trace.some((entry) => entry.type === "action" && entry.summary?.includes("opencode"))).toBe(true);
    expect((await post("cursor"))!.status).toBe(422);
    // 切回：GET 跟上。
    await post("claude-code");
    expect(((await (await get())!.json()) as { engine: string }).engine).toBe("claude-code");
  });
});

// 压缩触发点（owner 2026-12-08「触发压缩控制在 128k」）：窗口 148000 − 缓冲 20000 = 128000。
describe("the butler compaction trigger (owner 2026-12-08)", () => {
  test("project config pins the window and buffer so compaction fires at 128k tokens", () => {
    const dir = butlerModule.ensureButlerDir(undefined, "glm/glm-5.3-flash");
    const config = JSON.parse(readFileSync(join(dir, "opencode.json"), "utf8")) as {
      compaction?: { buffer?: number };
      provider?: Record<string, { models?: Record<string, { limit?: { context?: number; output?: number } }> }>;
    };
    expect(config.compaction).toEqual({ buffer: 20000 });
    expect(config.provider?.glm?.models?.["glm-5.3-flash"]?.limit).toEqual({ context: 148000, output: 20000 });
  });

  test("without a known model the config carries the buffer but no provider block", () => {
    const dir = butlerModule.ensureButlerDir();
    const config = JSON.parse(readFileSync(join(dir, "opencode.json"), "utf8")) as { compaction?: { buffer?: number }; provider?: unknown };
    expect(config.compaction).toEqual({ buffer: 20000 });
    expect(config.provider).toBeUndefined();
  });
});

describe("the butler's skill whitelist (owner 2026-11-25「管家要有技能白名单」)", () => {
  test("init writes the deny-all/allow-butler-* config and only butler-* skills of its own", () => {
    const dir = butlerModule.ensureButlerDir();
    // 项目级白名单：环境里的技能（主人的 ~/.claude/skills 等）全拒，只放行 butler-*。
    const config = JSON.parse(readFileSync(join(dir, "opencode.json"), "utf8")) as {
      permissions?: { action: string; resource: string; effect: string }[];
    };
    const skillRules = (config.permissions ?? []).filter((rule) => rule.action === "skill");
    expect(skillRules).toEqual([
      { action: "skill", resource: "*", effect: "deny" },
      { action: "skill", resource: "butler-*", effect: "allow" },
    ]);
    // 独有技能落盘：仓库 butler-skills/<id>/SKILL.md 原样部署，frontmatter name
    // 必须等于文件夹 id（英文）——中文 name 匹配不上 butler-* 白名单（现场事故
    // 2026-11-27「挂载失败」）。
    const skills = dir.split("/").pop();
    expect(skills).not.toBe("");
    const listing = readFileSync(join(dir, ".opencode", "skills", "butler-intake", "SKILL.md"), "utf8");
    expect(listing).toContain("name: butler-intake");
    expect(listing).toContain("description: ");
    expect(readFileSync(join(dir, ".opencode", "skills", "butler-inbox-guide", "SKILL.md"), "utf8")).toContain("name: butler-inbox-guide");
    const cardSkill = readFileSync(join(dir, ".opencode", "skills", "butler-requirement-card", "SKILL.md"), "utf8");
    expect(cardSkill).toContain("name: butler-requirement-card");
    expect(cardSkill).toContain("## 背景 / 为什么");
    expect(cardSkill).toContain("pending_approval");
  });

  test("the persona disowns ambient skills: only butler-* is its own", async () => {
    const real = (await import("@plannotator/ai/context")) as typeof import("@plannotator/ai/context");
    const persona = real.buildButlerPrompt();
    expect(persona).toContain("butler-*");
    expect(persona).toContain("NOT yours");
  });

  test("skills retired from the source are removed from the butler folder (owner 2026-12-01)", async () => {
    // 交互卡片退役（owner 2026-11-30「html card 浪费 token」）：但书文件夹里残留的
    // 旧技能目录不再有人照看，还在就会误导管家继续生成卡片。
    const stale = join(home, "plannotator-butler", ".opencode", "skills", "butler-card-design");
    mkdirSync(stale, { recursive: true });
    writeFileSync(join(stale, "SKILL.md"), "name: butler-card-design\n---\n旧技能", "utf8");
    const butler = await loadButler(fakeBin);
    butler.init();
    expect(existsSync(stale)).toBe(false);
  });

  test("butler-authored skills (no deploy marker) survive redeployment (owner 2026-12-31 现场)", async () => {
    // 厂长给自己建的技能目录没有部署标记，下一轮 ensureButlerDir 不得当「不在清单」清掉
    //（现场：另一台机器上自建 skill 被误删）。
    const own = join(home, "plannotator-butler", ".opencode", "skills", "butler-my-own");
    mkdirSync(own, { recursive: true });
    writeFileSync(join(own, "SKILL.md"), "name: butler-my-own\n---\n厂长自建", "utf8");
    const butler = await loadButler(fakeBin);
    butler.init();
    butler.init();
    expect(existsSync(join(own, "SKILL.md"))).toBe(true);
    // 内置技能带部署标记：还在（部署照常）。
    expect(existsSync(join(home, "plannotator-butler", ".opencode", "skills", "butler-panel", ".plannotator-deployed"))).toBe(true);
  });

  test("a markered skill no longer in the manifest is retired on redeploy", async () => {
    // 未来某个内置技能退役时：它带着部署标记，下一轮 ensure 清掉；自建的仍然不动。
    const stale = join(home, "plannotator-butler", ".opencode", "skills", "butler-future");
    mkdirSync(stale, { recursive: true });
    writeFileSync(join(stale, "SKILL.md"), "name: butler-future\n---\n曾内置", "utf8");
    writeFileSync(join(stale, ".plannotator-deployed"), "2026-01-01T00:00:00Z\n");
    const butler = await loadButler(fakeBin);
    butler.init();
    expect(existsSync(stale)).toBe(false);
  });

  test("html cards are retired: the persona teaches Markdown answers only (owner 2026-12-01)", async () => {
    const real = (await import("@plannotator/ai/context")) as typeof import("@plannotator/ai/context");
    const persona = real.buildButlerPrompt();
    // 不再教生成：围栏标记、交互卡段、技能引用全部退场。
    expect(persona).not.toContain("```html card");
    expect(persona).not.toContain("Interactive cards");
    expect(persona).not.toContain("butler-card-design");
    expect(persona).not.toContain("交互卡片");
    // 明确退役声明：回答一律 Markdown。
    expect(persona).toContain("Cards are retired");
    expect(persona).toMatch(/Markdown only/);
  });
});

describe("管家的附件（owner 2026-11-25「关键的输入框的基础功能…图片文件等等」)", () => {
  const PNG = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex").toString("base64");

  test("小图片：落盘 + 提示词给路径 + 原生 file parts 内联，历史记附件名", async () => {
    const butler = await loadButler(fakeBin);
    const { frames, status } = await chat(butler, "看这张截图", [{ name: "截图.png", mime: "image/png", data: PNG }]);
    expect(status).toBe(200);
    const done = frames.find((f) => f.done === true)!;
    const reply = String(done.reply);
    // 提示词带落盘路径（会话工具可再读）与文件名。
    expect(reply).toContain("截图.png");
    expect(reply).toMatch(/files[/\\].*截图\.png/);
    // 够小的图片内联为原生 file parts（视觉模型当场看得见）。
    expect(reply).toContain("[file 截图.png]");
    // 落盘字节与原文件一致（base64 解回）。
    const dir = join(home, "plannotator-butler", "files");
    const saved = readdirSync(dir)[0]!;
    expect(readFileSync(join(dir, saved)).toString("base64")).toBe(PNG);
    // 历史的 you 侧记了附件名。
    const history = butlerModule.Butler;
    const raw = readFileSync(join(home, "plannotator-butler", "history.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line) as { role: string; files?: string[] });
    expect(raw.find((turn) => turn.role === "you")?.files).toEqual(["截图.png"]);
  });

  test("非图片不内联（只走落盘路径）；纯附件无文字也能发；超限 413", async () => {
    const butler = await loadButler(fakeBin);
    const doc = Buffer.from("附件内容").toString("base64");
    const { frames } = await chat(butler, "", [{ name: "说明.pdf", mime: "application/pdf", data: doc }]);
    const reply = String(frames.find((f) => f.done === true)!.reply);
    expect(reply).toContain("说明.pdf");
    expect(reply).not.toContain("[file"); // 非图片不内联
    expect(reply).toContain("发来了 1 个附件"); // 无文字的占位话
    // 超过 6 个 → 413（JSON 错误，不是流），不落盘不进历史。
    const many = Array.from({ length: 7 }, (_, index) => ({ name: `f${index}.txt`, mime: "text/plain", data: doc }));
    const refused = await chat(butler, "太多", many);
    expect(refused.status).toBe(413);
    const dir = join(home, "plannotator-butler", "files");
    expect(readdirSync(dir).length).toBe(1); // 只有前一条消息的说明.pdf
  });
});
