/**
 * 管家数据管理（owner 2026-12-04「删除管家需求 / 删除管家自身记忆的入口」）：
 * 删需求四处联动（Inbox 记录、台账、卡片草稿、待审批销账）且关联会话不动；
 * 记忆三档各清各的，配置（人设/技能/白名单/偏好）永不受伤。
 * 需求面与审批面用假件（结构子集）；管家文件夹走 PLANNOTATOR_BUTLER_DIR 沙箱；
 * 需求 store 用真件（createBunRequirementRoutes，dataDir 落在临时目录）。
 */
import { beforeEach, afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const butlerModulePromise = import("./inbox-butler");
const dataModulePromise = import("./inbox-butler-data");
const requirementsModulePromise = import("./requirements");

let home = "";
let dataDir = "";
let butlerDirPath = "";
let cardsDir = "";
/** 审批假件的销账记录：{id, decision, note}。 */
const denied: { id: string; decision: string; note?: string | null }[] = [];
/** 审批假件的挂单（测试可改）。 */
let pendingApprovals: { id: string; detail?: { requirement?: string } | null }[] = [];
/** 审批假件的清空次数：只有「全部清空」这一档该触发。 */
let approvalsCleared = 0;
/** 内存台账的遗忘记录：删需求→forgetRequirement(id)；清台账档→forgetAllLedgers。 */
const forgotten: string[] = [];
let allLedgersForgotten = 0;

const fakeApprovals = {
  list: () => ({ pending: pendingApprovals, decided: [], auto: {} }),
  decide: async (id: string, decision: "approve" | "deny", options?: { note?: string | null }) => {
    denied.push({ id, decision, note: options?.note ?? null });
    pendingApprovals = pendingApprovals.filter((entry) => entry.id !== id);
    return { ok: true, approval: { id } };
  },
  clear: () => {
    approvalsCleared += 1;
    pendingApprovals = [];
  },
};

const fakeEvents = {
  forgetRequirement: (requirement: string) => forgotten.push(requirement),
  forgetAllLedgers: () => {
    allLedgersForgotten += 1;
  },
};

async function loadRoutes() {
  const [{ Butler }, { createButlerDataRoutes }, { createBunRequirementRoutes }] = await Promise.all([
    butlerModulePromise,
    dataModulePromise,
    requirementsModulePromise,
  ]);
  const butler = new Butler({});
  const requirements = createBunRequirementRoutes({ dataDir });
  const dataRoutes = createButlerDataRoutes({
    butler,
    approvals: fakeApprovals,
    requirements: requirements.store,
    events: fakeEvents,
    cardsDir,
  });
  return { butler, route: dataRoutes.route };
}

function call(route: (req: Request, url: URL) => Promise<Response | null>, method: string, path: string, body?: unknown, origin = "same-origin") {
  return route(
    new Request(`http://127.0.0.1:53998${path}`, {
      method,
      headers: { "content-type": "application/json", "sec-fetch-site": origin },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    new URL(`http://127.0.0.1:53998${path}`),
  );
}

function writeRequirement(id: string, title: string, archived = false) {
  mkdirSync(join(dataDir, "requirements"), { recursive: true });
  writeFileSync(
    join(dataDir, "requirements", "requirements.json"),
    `${JSON.stringify({ v: 1, requirements: [{ id, title, notes: "", project: null, agent: null, priority: "none", deliverables: [], threads: ["thr_kept"], suggestions: [], contexts: [], archived_at: archived ? new Date().toISOString() : null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), stage: "design" }] }, null, 2)}\n`,
  );
}

beforeEach(() => {
  denied.length = 0;
  pendingApprovals = [];
  approvalsCleared = 0;
  forgotten.length = 0;
  allLedgersForgotten = 0;
  home = mkdtempSync(join(tmpdir(), "plannotator-butler-data-home-"));
  dataDir = mkdtempSync(join(tmpdir(), "plannotator-butler-data-store-"));
  butlerDirPath = join(home, "plannotator-butler");
  cardsDir = join(dataDir, "requirements", "cards");
  process.env.PLANNOTATOR_BUTLER_DIR = butlerDirPath;
  mkdirSync(butlerDirPath, { recursive: true });
});
afterEach(() => {
  delete process.env.PLANNOTATOR_BUTLER_DIR;
  rmSync(home, { recursive: true, force: true });
  rmSync(dataDir, { recursive: true, force: true });
});

describe("管家数据管理：删除需求四处联动", () => {
  test("Inbox 记录、台账 md/json、卡片草稿一并清掉；待审批销账；其余需求不动", async () => {
    // 先写 fixture 再建 store（store 在构造时读文件）：两条需求、一条挂单。
    writeRequirement("req_aaaa", "民谣和弦", false);
    const storeJson = JSON.parse(readFileSync(join(dataDir, "requirements", "requirements.json"), "utf8")) as { requirements: unknown[] };
    storeJson.requirements.push({ id: "req_bbbb", title: "另一条", notes: "", project: null, agent: null, priority: "none", deliverables: [], threads: [], suggestions: [], contexts: [], archived_at: null, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), stage: "design" });
    writeFileSync(join(dataDir, "requirements", "requirements.json"), `${JSON.stringify(storeJson, null, 2)}\n`);
    pendingApprovals = [{ id: "apr_1", detail: { requirement: "req_aaaa" } }, { id: "apr_2", detail: { requirement: "req_bbbb" } }];
    const { route } = await loadRoutes();
    mkdirSync(join(butlerDirPath, "ledger"), { recursive: true });
    writeFileSync(join(butlerDirPath, "ledger", "req_aaaa.md"), "台账正文");
    writeFileSync(join(butlerDirPath, "ledger", "req_aaaa.json"), '{"handled":[]}');
    mkdirSync(cardsDir, { recursive: true });
    writeFileSync(join(cardsDir, "req_aaaa.md"), "卡片草稿");

    const response = await call(route, "POST", "/api/inbox/butler/data/requirements/delete", { id: "req_aaaa" });
    expect(response).not.toBeNull();
    expect((await response!.json()) as { ok: boolean }).toEqual({ ok: true, removedRecord: true });
    // Inbox 记录没了。
    const after = JSON.parse(readFileSync(join(dataDir, "requirements", "requirements.json"), "utf8")) as { requirements: { id: string }[] };
    expect(after.requirements.map((r) => r.id)).toEqual(["req_bbbb"]);
    // 台账与卡片草稿清干净。
    expect(existsSync(join(butlerDirPath, "ledger", "req_aaaa.md"))).toBe(false);
    expect(existsSync(join(butlerDirPath, "ledger", "req_aaaa.json"))).toBe(false);
    expect(existsSync(join(cardsDir, "req_aaaa.md"))).toBe(false);
    // 待审批只销本需求的，另一条的还挂着。
    expect(denied.map((d) => d.id)).toEqual(["apr_1"]);
    expect(denied[0]!.note).toContain("需求已删除");
    expect(pendingApprovals.map((p) => p.id)).toEqual(["apr_2"]);
    // 内存台账同步遗忘（实况读的是它，只删文件它看不见）。
    expect(forgotten).toEqual(["req_aaaa"]);
  });

  test("幽灵台账：Inbox 记录已不在也照清（removedRecord=false），列表带台账标记", async () => {
    const { route } = await loadRoutes();
    mkdirSync(join(butlerDirPath, "ledger"), { recursive: true });
    writeFileSync(join(butlerDirPath, "ledger", "req_ghost.md"), "残留台账");
    const listing = await call(route, "GET", "/api/inbox/butler/data/requirements");
    // 空 store：列表空，但幽灵文件的删除照样成功。
    expect(((await listing!.json()) as { requirements: unknown[] }).requirements).toEqual([]);
    const response = await call(route, "POST", "/api/inbox/butler/data/requirements/delete", { id: "req_ghost" });
    expect((await response!.json()) as { removedRecord: boolean }).toEqual({ ok: true, removedRecord: false });
    expect(existsSync(join(butlerDirPath, "ledger", "req_ghost.md"))).toBe(false);
    expect(forgotten).toEqual(["req_ghost"]);
  });

  test("跨域不答；缺 id 拒 422", async () => {
    const { route } = await loadRoutes();
    expect(await call(route, "GET", "/api/inbox/butler/data/requirements", undefined, "cross-origin")).toBeNull();
    const missing = await call(route, "POST", "/api/inbox/butler/data/requirements/delete", {});
    expect(missing!.status).toBe(422);
  });
});

describe("管家数据管理：记忆三档", () => {
  test("conversation：历史清空 + 会话 id 丢弃；ledger：台账目录清空", async () => {
    const { butler, route } = await loadRoutes();
    butler.init();
    writeFileSync(join(butlerDirPath, "history.jsonl"), '{"at":"2026-12-04T00:00:00Z","role":"you","text":"早"}\n');
    writeFileSync(join(butlerDirPath, "state.json"), '{"sessionId":"ses_old"}\n');
    mkdirSync(join(butlerDirPath, "ledger"), { recursive: true });
    writeFileSync(join(butlerDirPath, "ledger", "req_x.md"), "x");

    const conversationResponse = await call(route, "POST", "/api/inbox/butler/data/memory", { tier: "conversation" });
    expect(((await conversationResponse!.json()) as { ok: boolean }).ok).toBe(true);
    expect(existsSync(join(butlerDirPath, "history.jsonl"))).toBe(false);
    expect(readFileSync(join(butlerDirPath, "state.json"), "utf8").trim()).toBe("{}");

    const ledgerResponse = await call(route, "POST", "/api/inbox/butler/data/memory", { tier: "ledger" });
    expect(((await ledgerResponse!.json()) as { ok: boolean }).ok).toBe(true);
    expect(existsSync(join(butlerDirPath, "ledger", "req_x.md"))).toBe(false);
    // 小档不动审批：只有「全部清空」才清。
    expect(approvalsCleared).toBe(0);
    // 台账档同步清内存台账。
    expect(allLedgersForgotten).toBe(1);
  });

  test("all：轨迹与附件也清，但人设/技能/白名单/偏好完好；坏 tier 拒 422", async () => {
    const { butler, route } = await loadRoutes();
    butler.init();
    writeFileSync(join(butlerDirPath, "history.jsonl"), "h\n");
    mkdirSync(join(butlerDirPath, "ledger"), { recursive: true });
    writeFileSync(join(butlerDirPath, "ledger", "req_x.json"), "{}");
    mkdirSync(join(butlerDirPath, "files"), { recursive: true });
    writeFileSync(join(butlerDirPath, "files", "a.png"), "png");
    const persona = readFileSync(join(butlerDirPath, "AGENTS.md"), "utf8");

    const bad = await call(route, "POST", "/api/inbox/butler/data/memory", { tier: "everything" });
    expect(bad!.status).toBe(422);

    const allResponse = await call(route, "POST", "/api/inbox/butler/data/memory", { tier: "all" });
    expect(((await allResponse!.json()) as { ok: boolean }).ok).toBe(true);
    // 「全部清空」连审批单一起清（owner 2026-12-04「审批还在」的口径修补）。
    expect(approvalsCleared).toBe(1);
    expect(allLedgersForgotten).toBe(1);
    expect(existsSync(join(butlerDirPath, "history.jsonl"))).toBe(false);
    expect(existsSync(join(butlerDirPath, "ledger", "req_x.json"))).toBe(false);
    expect(existsSync(join(butlerDirPath, "files", "a.png"))).toBe(false);
    // 轨迹清空后，这次的清理动作本身落在新轨迹里（可查性优先）。
    expect(readFileSync(join(butlerDirPath, "trace.jsonl"), "utf8")).toContain("主人清空管家记忆（all）");
    // 配置永不受伤。
    expect(readFileSync(join(butlerDirPath, "AGENTS.md"), "utf8")).toBe(persona);
    expect(existsSync(join(butlerDirPath, "opencode.json"))).toBe(true);
    expect(existsSync(join(butlerDirPath, ".opencode", "skills", "butler-intake", "SKILL.md"))).toBe(true);
    expect(existsSync(join(butlerDirPath, "preferences.json"))).toBe(false); // 偏好文件本就不存在，未被创建
  });

  test("memory 用量预览返回字节与份数", async () => {
    const { butler, route } = await loadRoutes();
    butler.init();
    writeFileSync(join(butlerDirPath, "history.jsonl"), "12345");
    mkdirSync(join(butlerDirPath, "ledger"), { recursive: true });
    writeFileSync(join(butlerDirPath, "ledger", "req_x.md"), "abcdef");
    const usage = (await (await call(route, "GET", "/api/inbox/butler/data/memory"))!.json()) as { history: number; ledger: { count: number; bytes: number } };
    expect(usage.history).toBe(5);
    expect(usage.ledger).toEqual({ count: 1, bytes: 6 });
  });
});
