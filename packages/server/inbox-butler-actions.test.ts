/**
 * 管家的行动面（doc/管家-事件机制设计.md，M2）：the action channel's protocol — the same
 * fact once (idempotency), the approval gate (ask / auto), the requirement history
 * line (`by: 管家`), and the audit for actions with no requirement.
 *
 * The heavy work is faked (launch/tell/stop); the requirement store is the real module,
 * under a temp data dir, so the card, its threads and its history are the product's.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ButlerEvent } from "./inbox-butler-events";
import {
  butlerTellTarget,
  createButlerActions,
  type ButlerActionLaunchInput,
  type ButlerActionStopInput,
  type ButlerActionTellInput,
  type ButlerActions,
  type ButlerApprovalGate,
} from "./inbox-butler-actions";
import { createPhonebook } from "./butler-phonebook";
import { butlerAuto, writeButlerPreferences } from "./inbox-butler-preferences";
import { createBunRequirementRoutes } from "./requirements";

let root = "";
let dataDir = "";
let butlerDir = "";
let routes: ReturnType<typeof createBunRequirementRoutes>;
let launchCalls: ButlerActionLaunchInput[];
let tellCalls: ButlerActionTellInput[];
let stopCalls: ButlerActionStopInput[];
let requests: { action: string; [k: string]: unknown }[];
let events: ButlerEvent[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plannotator-butler-actions-"));
  dataDir = join(root, "data");
  butlerDir = join(root, "butler");
  routes = createBunRequirementRoutes({ dataDir });
  launchCalls = [];
  tellCalls = [];
  stopCalls = [];
  requests = [];
  events = [];
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function actions(options: { requirementsOn?: boolean; approvals?: ButlerApprovalGate | null; defaultEngine?: () => "claude-code" | "opencode"; recordReview?: (req: string, input: { decision: string; why?: string; checkpoint?: string }) => boolean } = {}): ButlerActions {
  return createButlerActions({
    dir: butlerDir,
    requirementsOn: options.requirementsOn ?? true,
    requirements: routes.store,
    phonebook: createPhonebook({ dir: butlerDir, ...(options.defaultEngine ? { defaultEngine: options.defaultEngine } : {}) }),
    ...(options.defaultEngine ? { defaultEngine: options.defaultEngine } : {}),
    ...(options.approvals !== undefined ? { approvals: options.approvals } : {}),
    ...(options.recordReview ? { recordReview: options.recordReview } : {}),
    recordEvent: (event) => events.push(event),
    launch: async (input) => {
      launchCalls.push(input);
      return { ok: true, thread_id: "msg_launch", launch_id: "lch_1" };
    },
    tell: async (input) => {
      tellCalls.push(input);
      return { ok: true, thread_id: input.thread ?? "msg_thread", message_id: "msg_reply", session: "ses_1" };
    },
    stop: async (input) => {
      stopCalls.push(input);
      return { ok: true, thread_id: input.thread ?? "msg_thread", session: "ses_1" };
    },
    projectOf: (id) => (id === "prj_1" ? { id: "prj_1", name: "web", root: "/work/web" } : null),
    projectOfThread: () => null,
  });
}

const URL_ACT = new URL("http://127.0.0.1:53998/api/inbox/butler/act");

async function act(api: ButlerActions, body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<{ status: number; data: Record<string, unknown> }> {
  const response = await api.route(
    new Request(URL_ACT, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
      body: JSON.stringify(body),
    }),
    URL_ACT,
  );
  expect(response).not.toBeNull();
  return { status: response!.status, data: (await response!.json()) as Record<string, unknown> };
}

const sayNotes = (id: string) => routes.store.get(id)!.events.filter((event) => event.kind === "say").map((event) => event.note ?? "");

describe("butlerTellTarget (a relay can light a launched session)", () => {
  test("live is a normal relay; a stopped session this Inbox launched is woken; a hand-started one is refused", () => {
    expect(butlerTellTarget(true, false)).toEqual({ ok: true, wake: false });
    expect(butlerTellTarget(true, true)).toEqual({ ok: true, wake: false });
    expect(butlerTellTarget(false, true)).toEqual({ ok: true, wake: true });
    expect(butlerTellTarget(false, false)).toMatchObject({ ok: false, code: "session_not_live" });
  });
});

describe("create-requirement", () => {
  test("the card lands, the history says the butler made it, and the same key never makes two", async () => {
    const api = actions();
    const first = await act(api, { action: "create-requirement", title: "登录页改版", notes: "背景：旧版太慢", idempotency_key: "k-create", event_id: "evt_source" });
    expect(first.status).toBe(200);
    const requirement = first.data.requirement as { id: string; title: string; notes: string };
    expect(requirement.title).toBe("登录页改版");
    expect(routes.store.get(requirement.id)!.requirement.notes).toBe("背景：旧版太慢");
    expect(sayNotes(requirement.id).some((note) => note.startsWith("管家:") && note.includes("建了这张卡"))).toBe(true);

    const again = await act(api, { action: "create-requirement", title: "登录页改版", idempotency_key: "k-create" });
    expect(again.status).toBe(200);
    expect(again.data.replayed).toBe(true);
    expect((again.data.requirement as { id: string }).id).toBe(requirement.id);
    expect(routes.store.list(false).requirements).toHaveLength(1);
  });

  test("a key needs to be on the call; another site's page is refused; the Workshop off means no card", async () => {
    const api = actions();
    expect((await act(api, { action: "create-requirement", title: "x" })).status).toBe(422);
    expect((await act(api, { action: "create-requirement", title: "x", idempotency_key: "k1" }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    // The butler's own curl sends no browser headers: local trust passes.
    expect((await act(api, { action: "create-requirement", title: "本机建卡", idempotency_key: "k-local" }, { "sec-fetch-site": "" })).status).toBe(200);
    const off = actions({ requirementsOn: false });
    expect((await act(off, { action: "create-requirement", title: "x", idempotency_key: "k-off" })).status).toBe(409);
  });

  test("the same key used for another action is a conflict, not a replay", async () => {
    const api = actions();
    await act(api, { action: "create-requirement", title: "x", idempotency_key: "k-conflict" });
    const other = await act(api, { action: "remind", text: "提醒", idempotency_key: "k-conflict" });
    expect(other.status).toBe(409);
    expect(other.data.code).toBe("idempotency_conflict");
  });
});

describe("meetings with a requirement and the audit", () => {
  test("launch links the card to the new thread and writes the second history line", async () => {
    const api = actions();
    const made = await act(api, { action: "create-requirement", title: "登录页改版", idempotency_key: "k-card" });
    const id = (made.data.requirement as { id: string }).id;
    const launched = await act(api, { action: "launch-session", agent: "claude-code", project_id: "prj_1", requirement: id, idempotency_key: "k-launch", authorized: true });
    expect(launched.status).toBe(200);
    expect(launchCalls[0]).toMatchObject({ agent: "claude-code", project_id: "prj_1", requirement: id });
    expect(routes.store.get(id)!.requirement.threads).toContain("msg_launch");
    expect(sayNotes(id).some((note) => note.startsWith("管家:") && note.includes("开好了执行会话"))).toBe(true);
  });

  test("launch: an explicitly named agent wins; no name falls back to the global engine (owner 2026-12-04 spec 管家电话簿 US 6)", async () => {
    // 未注入 defaultEngine（配置页还没切过）：默认 claude-code，无名启动用它——不再报 agent_required。
    const api = actions();
    const made = await act(api, { action: "create-requirement", title: "登录页改版", project_id: "prj_1", idempotency_key: "k-card-agent" });
    expect(made.status).toBe(200);
    const id = (made.data.requirement as { id: string }).id;
    const launched = await act(api, { action: "launch-session", project_id: "prj_1", requirement: id, idempotency_key: "k-launch-default", authorized: true });
    expect(launched.status).toBe(200);
    expect(launchCalls[0]).toMatchObject({ agent: "claude-code", requirement: id });

    // 管家点名（主人原话要求这一次用别的引擎）：点名赢。
    const named = await act(api, { action: "launch-session", agent: "opencode", project_id: "prj_1", requirement: id, idempotency_key: "k-launch-named", authorized: true });
    expect(named.status).toBe(200);
    expect(launchCalls[1]).toMatchObject({ agent: "opencode", requirement: id });

    // 配置页切到 opencode：无名启动换用全局引擎。
    launchCalls.length = 0;
    const withEngine = actions({ defaultEngine: () => "opencode" });
    const switched = await act(withEngine, { action: "launch-session", project_id: "prj_1", requirement: id, idempotency_key: "k-launch-global", authorized: true });
    expect(switched.status).toBe(200);
    expect(launchCalls[0]).toMatchObject({ agent: "opencode", requirement: id });
  });

  test("update-requirement edits the existing card after an approval, nothing-to-change is refused", async () => {
    const api = actions();
    const made = await act(api, { action: "create-requirement", title: "登录页改版", project_id: "prj_1", idempotency_key: "k-card-upd" });
    const id = (made.data.requirement as { id: string }).id;

    // 一模一样的内容：明确拒绝，而不是空转一圈。
    const same = await act(api, { action: "update-requirement", requirement: id, title: "登录页改版", idempotency_key: "k-upd-same" });
    expect(same.status).toBe(422);
    expect(same.data.code).toBe("nothing_to_change");

    // 改标题 + 内容（这个套件没有审批门：直接执行，如 create）。同一张卡被改，历史记一笔。
    const upd = await act(api, { action: "update-requirement", requirement: id, title: "登录页改版（v2）", notes: "## 背景 / 为什么\n旧版太慢，重做信息架构。", idempotency_key: "k-upd-1" });
    expect(upd.status).toBe(200);
    expect((upd.data.requirement as { id: string; title: string }).title).toBe("登录页改版（v2）");
    expect(routes.store.get(id)!.requirement.notes).toContain("重做信息架构");
    expect(sayNotes(id).some((note) => note.startsWith("管家:") && note.includes("改了这张卡"))).toBe(true);

    // 已归档的卡不能改。
    routes.store.patch(id, { archived: true });
    const afterArchive = await act(api, { action: "update-requirement", requirement: id, title: "再来", idempotency_key: "k-upd-arch" });
    expect(afterArchive.status).toBe(409);
    expect(afterArchive.data.code).toBe("already_archived");
  });

  test("tell and stop resolve a requirement's newest thread and write their lines", async () => {
    const api = actions();
    const made = await act(api, { action: "create-requirement", title: "登录页改版", idempotency_key: "k-card-2" });
    const id = (made.data.requirement as { id: string }).id;
    routes.store.link(id, "msg_thread");
    const told = await act(api, { action: "tell-session", requirement: id, words: "批注已补上，按这个改", idempotency_key: "k-tell" });
    expect(told.status).toBe(200);
    expect(tellCalls[0]).toMatchObject({ requirement: id, words: "批注已补上，按这个改" });
    expect(sayNotes(id).some((note) => note.startsWith("管家:") && note.includes("转达"))).toBe(true);
    const stopped = await act(api, { action: "stop-session", requirement: id, idempotency_key: "k-stop", authorized: true });
    expect(stopped.status).toBe(200);
    expect(stopCalls[0]).toMatchObject({ requirement: id });
    expect(sayNotes(id).some((note) => note.startsWith("管家:") && note.includes("打断已送出"))).toBe(true);
  });

  test("an action with no requirement is a butler event in the audit, not lost", async () => {
    const api = actions();
    const stopped = await act(api, { action: "stop-session", session: "ses_1", idempotency_key: "k-stop-bare", authorized: true });
    expect(stopped.status).toBe(200);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ kind: "butler.action", actor: "butler", subject: { session: "ses_1" } });
    expect(events[0]!.summary).toContain("停下了");
  });

  test("remind puts a note on the requirement", async () => {
    const api = actions();
    const made = await act(api, { action: "create-requirement", title: "登录页改版", idempotency_key: "k-card-3" });
    const id = (made.data.requirement as { id: string }).id;
    const reminded = await act(api, { action: "remind", requirement: id, text: "今天下午记得看设计稿", idempotency_key: "k-remind" });
    expect(reminded.status).toBe(200);
    expect(sayNotes(id).some((note) => note.startsWith("管家:") && note.includes("今天下午记得看设计稿"))).toBe(true);
  });
});

/** The approval tab as the action channel sees it, in memory. */
function fakeGate() {
  const auto: Record<string, boolean> = { "create-requirement": false, "launch-session": false, "stop-session": false };
  const pendingList: { id: string; action: string; payload: Record<string, unknown>; detail?: Record<string, unknown> }[] = [];
  const records = new Map<string, { id: string; status: string; result: { ok: boolean; requirement_id?: string; thread_id?: string; error?: string; code?: string } | null }>();
  const requests: { action: string; title: string; summary: string; detail: Record<string, unknown>; payload: Record<string, unknown>; key: string }[] = [];
  let seq = 0;
  const gate: ButlerApprovalGate = {
    auto: (action) => auto[action] === true,
    byKey: (key) => records.get(key) ?? null,
    list: () => ({ pending: pendingList as never[] }),
    request: (input) => {
      const record = { id: `apr_${++seq}`, status: "pending", result: null as { ok: boolean } | null };
      records.set(input.idempotency_key, record);
      requests.push({ action: input.action, title: input.title, summary: input.summary, detail: input.detail, payload: input.payload, key: input.idempotency_key });
      return record;
    },
  };
  return {
    gate,
    auto,
    requests,
    pendingList,
    approve(key: string, result: { ok: boolean; requirement_id?: string; thread_id?: string; error?: string; code?: string }) {
      const record = records.get(key)!;
      record.status = "approved";
      record.result = result;
    },
    deny(key: string) {
      const record = records.get(key)!;
      record.status = "denied";
      record.result = { ok: false, code: "denied", error: "主人拒绝了。" };
    },
  };
}

describe("the approval gate", () => {
  test("a card waits when the switch is ask; a decision answers the retry; auto creates directly", async () => {
    const fake = fakeGate();
    const api = actions({ approvals: fake.gate });
    const asked = await act(api, { action: "create-requirement", title: "登录页改版", notes: "## 背景 / 为什么\n旧版太慢", idempotency_key: "k-gate" });
    expect(asked.status).toBe(202);
    expect(asked.data.code).toBe("pending_approval");
    expect(fake.requests).toHaveLength(1);
    expect(fake.requests[0]).toMatchObject({ action: "create-requirement", title: "建需求卡《登录页改版》", key: "k-gate" });
    expect(String(fake.requests[0]!.detail.card)).toContain("需求卡：登录页改版");
    expect(routes.store.list(false).requirements).toHaveLength(0);

    fake.approve("k-gate", { ok: true, requirement_id: "req_approved" });
    const replayed = await act(api, { action: "create-requirement", title: "登录页改版", idempotency_key: "k-gate" });
    expect(replayed.status).toBe(200);
    expect(replayed.data.requirement_id).toBe("req_approved");

    fake.auto["create-requirement"] = true;
    const direct = await act(api, { action: "create-requirement", title: "直接建", idempotency_key: "k-auto" });
    expect(direct.status).toBe(200);
    expect(routes.store.list(false).requirements.some((r) => r.title === "直接建")).toBe(true);
  });

  test("launch and stop wait for the owner too, with their details", async () => {
    const fake = fakeGate();
    const api = actions({ approvals: fake.gate });
    const launch = await act(api, { action: "launch-session", agent: "claude-code", project_id: "prj_1", words: "开工", idempotency_key: "k-launch-gate" });
    expect(launch.status).toBe(202);
    expect(fake.requests[0]).toMatchObject({ action: "launch-session", title: "启动执行会话（claude-code）" });
    expect(fake.requests[0]!.detail).toMatchObject({ agent: "claude-code", project_id: "prj_1", words: "开工" });
    expect(launchCalls).toHaveLength(0);
    fake.approve("k-launch-gate", { ok: true, thread_id: "msg_launch" });
    expect((await act(api, { action: "launch-session", agent: "claude-code", project_id: "prj_1", words: "开工", idempotency_key: "k-launch-gate" })).status).toBe(200);
    expect(launchCalls).toHaveLength(0); // the approval's executor runs it, not the action retry

    // 改需求卡同样走审批：审批卡上呈改后的整卡文档（真正的落盘在无门套件里验过）。
    const seeded = routes.store.create({ title: "旧标题" });
    const upd = await act(api, { action: "update-requirement", requirement: seeded.id, title: "新标题", idempotency_key: "k-upd-gate" });
    expect(upd.status).toBe(202);
    const updReq = fake.requests.find((r) => r.action === "update-requirement")!;
    expect(updReq.title).toBe("修改需求卡《旧标题》");
    expect(updReq.detail.fields).toEqual(["标题"]);
    expect(updReq.detail.card).toContain("新标题");

    const stop = await act(api, { action: "stop-session", session: "ses_1", idempotency_key: "k-stop-gate" });
    expect(stop.status).toBe(202);
    expect(fake.requests[2]).toMatchObject({ action: "stop-session", title: "停止会话" });
    fake.approve("k-stop-gate", { ok: true, thread_id: "msg_thread" });
    expect((await act(api, { action: "stop-session", session: "ses_1", idempotency_key: "k-stop-gate" })).status).toBe(200);
    expect(stopCalls).toHaveLength(0);
    expect(fake.requests[1]).toMatchObject({ action: "update-requirement", title: "修改需求卡《旧标题》" });
  });

  test("归档动词已退役（owner 2026-12-05 收权）：管家的动作词汇里没有 archive-requirement", async () => {
    const fake = fakeGate();
    fake.auto["create-requirement"] = true;
    const api = actions({ approvals: fake.gate });
    const made = await act(api, { action: "create-requirement", title: "旧需求", idempotency_key: "k-retired-card" });
    const id = (made.data.requirement as { id: string }).id;
    const asked = await act(api, { action: "archive-requirement", requirement: id, idempotency_key: "k-retired" });
    expect(asked.status).toBe(422); // 词汇表里没有这个动作——送审单都立不起来
    const executed = await api.execute("archive-requirement" as never, { requirement: id, idempotency_key: "k-retired-exec" }, { approved: true });
    expect(executed.ok).toBe(false); // 直行执行也不认
    expect(routes.store.get(id)!.requirement.archived_at ?? null).toBeNull(); // 谁也别想借管家归档
  });

  test("a denied action says so on retry; the approved executor writes the audit", async () => {
    const fake = fakeGate();
    const api = actions({ approvals: fake.gate });
    await act(api, { action: "launch-session", agent: "claude-code", project_id: "prj_1", words: "开工", idempotency_key: "k-deny" });
    fake.deny("k-deny");
    const denied = await act(api, { action: "launch-session", agent: "claude-code", project_id: "prj_1", words: "开工", idempotency_key: "k-deny" });
    expect(denied.status).toBe(403);
    expect(denied.data.code).toBe("approval_denied");

    fake.auto["create-requirement"] = true;
    const made = await act(api, { action: "create-requirement", title: "登录页改版", idempotency_key: "k-exec-card" });
    const id = (made.data.requirement as { id: string }).id;
    routes.store.link(id, "msg_thread");
    const executed = await api.execute("stop-session", { requirement: id, idempotency_key: "k-exec-stop" }, { approved: true, eventId: "evt_approval", idempotencyKey: "k-exec-stop" });
    expect(executed.ok).toBe(true);
    expect(stopCalls).toHaveLength(1);
    expect(sayNotes(id).some((note) => note.includes("打断已送出") && note.includes("主人批准"))).toBe(true);
  });
});

describe("the endpoint and its files", () => {
  test("publish writes the URL for this run; stop removes it; the action log keeps the answer", async () => {
    const api = actions();
    api.publish(53998);
    const hintPath = join(butlerDir, "action.json");
    expect(JSON.parse(readFileSync(hintPath, "utf8"))).toMatchObject({ url: "http://127.0.0.1:53998/api/inbox/butler/act" });
    await act(api, { action: "create-requirement", title: "x", idempotency_key: "k-log" });
    const log = JSON.parse(readFileSync(join(butlerDir, "actions.json"), "utf8")) as { results: Record<string, { action: string }> };
    expect(log.results["k-log"]?.action).toBe("create-requirement");
    api.stop();
    expect(existsSync(hintPath)).toBe(false);
  });

  test("another path is not this endpoint", async () => {
    const api = actions();
    const response = await api.route(new Request("http://127.0.0.1:53998/api/inbox/butler/brief"), new URL("http://127.0.0.1:53998/api/inbox/butler/brief"));
    expect(response).toBeNull();
  });
});


describe("set-stage（owner 2026-11-29 spec 管家工作流：checklist 批准后的机械推进）", () => {
  test("推进阶段并落审计行；坏阶段被拒；幂等键重放", async () => {
    const api = actions();
    const made = await act(api, { action: "create-requirement", title: "工坊编排", notes: "背景：x", idempotency_key: "k-c" });
    const id = (made.data.requirement as { id: string }).id;

    const moved = await act(api, { action: "set-stage", requirement: id, stage: "done", idempotency_key: "k-s1" });
    expect(moved.status).toBe(200);
    expect(routes.store.get(id)!.requirement.stage).toBe("done");
    expect(sayNotes(id).some((note) => note.startsWith("管家:") && note.includes("已完成"))).toBe(true);

    const replay = await act(api, { action: "set-stage", requirement: id, stage: "done", idempotency_key: "k-s1" });
    expect(replay.data.replayed).toBe(true);

    const bad = await act(api, { action: "set-stage", requirement: id, stage: "神阶段", idempotency_key: "k-s2" });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    expect(bad.data.code).toBe("validation_error");
  });

  test("不存在的需求：requirement_not_found", async () => {
    const api = actions();
    const miss = await act(api, { action: "set-stage", requirement: "req_none", stage: "done", idempotency_key: "k-s3" });
    expect(miss.data.code).toBe("requirement_not_found");
  });
});

// ── tell-session 项目寻址（owner 2026-11-30 电话簿：项目=人，会话id=号码）──
describe("tell-session 项目寻址（电话簿）", () => {
  test("有号直呼：project 解析出活会话，按会话+运营商转达", async () => {
    const pb = createPhonebook({ dir: butlerDir });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    pb.setSession("C:\\product\\owl-pet", { engine: "claude-code", sessionId: "ses_owl" });
    const api = actions();
    const told = await act(api, { action: "tell-session", project: "C:\\product\\owl-pet", words: "继续", idempotency_key: "k-proj-tell" });
    expect(told.status).toBe(200);
    expect(tellCalls.at(-1)).toMatchObject({ session: "ses_owl", host: "claude-code" });
  });

  test("无号：开工+传话一体（话随开工带上）", async () => {
    const pb = createPhonebook({ dir: butlerDir });
    pb.register({ name: "新项目", path: "C:\\product\\new-thing" });
    const api = actions();
    const told = await act(api, { action: "tell-session", project: "C:\\product\\new-thing", words: "开工", idempotency_key: "k-proj-launch" });
    expect(told.status).toBe(200);
    expect(launchCalls.at(-1)).toMatchObject({ agent: "claude-code", folder: "C:\\product\\new-thing", words: "开工" });
  });

  test("未登记的项目 → 明确报错，不静默", async () => {
    const pb = createPhonebook({ dir: butlerDir });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    const api = actions();
    const told = await act(api, { action: "tell-session", project: "C:\\product\\ghost", words: "在吗", idempotency_key: "k-ghost" });
    expect(told.status).toBe(404);
    expect(told.data.code).toBe("project_not_found");
  });
});

// ── register-project（owner 2026-11-30 电话簿 US 2「电话簿随对话生长；对话即登记」）──
describe("register-project（电话簿登记动词）", () => {
  test("登记新项目：直接执行、簿上可查号、同键重放", async () => {
    const api = actions();
    const made = await act(api, { action: "register-project", name: "猫头鹰桌宠", path: "C:\\product\\owl-pet", idempotency_key: "k-reg-1" });
    expect(made.status).toBe(200);
    expect(made.data.replayed).toBe(false);
    const pb = createPhonebook({ dir: butlerDir });
    expect(pb.resolve("C:\\product\\owl-pet")?.name).toBe("猫头鹰桌宠");
    const again = await act(api, { action: "register-project", name: "猫头鹰桌宠", path: "C:\\product\\owl-pet", idempotency_key: "k-reg-1" });
    expect(again.status).toBe(200);
    expect(again.data.replayed).toBe(true);
  });

  test("缺 path 拒绝；同路径重登记 = upsert 改名，不产生第二个户口", async () => {
    const api = actions();
    const miss = await act(api, { action: "register-project", name: "无名", idempotency_key: "k-reg-2" });
    expect(miss.status).toBe(422);
    expect(miss.data.code).toBe("validation_error");
    await act(api, { action: "register-project", name: "旧名", path: "C:\\product\\owl-pet", idempotency_key: "k-reg-3" });
    await act(api, { action: "register-project", name: "新名", path: "c:/product/owl-pet/", idempotency_key: "k-reg-4" });
    const pb = createPhonebook({ dir: butlerDir });
    expect(pb.list()).toHaveLength(1);
    expect(pb.list()[0]?.name).toBe("新名");
  });
});

// ── create-requirement 多项目（owner 2026-12-04 spec 管家电话簿 US 4/Q10：项目管家已定）──
describe("create-requirement 多项目（电话簿路径）", () => {
  test("带 projects（路径列表）：电话簿验证后快照落卡", async () => {
    const pb = createPhonebook({ dir: butlerDir });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    pb.register({ name: "服务端", path: "C:\\product\\owl-server" });
    const api = actions();
    const made = await act(api, {
      action: "create-requirement",
      title: "桌宠前后端",
      notes: "## 背景 / 为什么\n前后端各一个仓库",
      projects: ["C:\\product\\owl-pet", "C:\\product\\owl-server"],
      idempotency_key: "k-multi-create",
    });
    expect(made.status).toBe(200);
    const record = routes.store.get(made.data.requirement_id as string)!.requirement as { projects?: { name: string; path: string }[] };
    expect(record.projects?.map((entry) => entry.name)).toEqual(["猫头鹰桌宠", "服务端"]);
  });

  test("未登记的路径 → 404 提示先登记（电话簿是唯一户口，Q12）", async () => {
    const api = actions();
    const miss = await act(api, {
      action: "create-requirement",
      title: "野项目",
      notes: "## 背景 / 为什么\nx",
      projects: ["C:\\product\\ghost"],
      idempotency_key: "k-multi-ghost",
    });
    expect(miss.status).toBe(404);
    expect(String(miss.data.error)).toContain("登记");
  });
});

// ── record-review（owner 2026-12-05 spec 管家回顾机制：回顾结论落台账）──
describe("record-review（回顾决定落台账）", () => {
  test("六键校验 + 落台账回调；坏键 422", async () => {
    const reviews: { req: string; decision: string; checkpoint?: string }[] = [];
    const made = await act(actions({}), { action: "create-requirement", title: "登录页改版", notes: "## 背景 / 为什么\nx", idempotency_key: "k-rr-1" });
    const id = (made.data.requirement as { id: string }).id;
    const api = actions({ recordReview: (req, input) => {
      reviews.push({ req, decision: input.decision, ...(input.checkpoint ? { checkpoint: input.checkpoint } : {}) });
      return true;
    } });
    const ok = await act(api, { action: "record-review", requirement: id, decision: "holding", why: "等主人裁决", checkpoint: "批后收尾", idempotency_key: "k-rr-2" });
    expect(ok.status).toBe(200);
    expect(reviews).toEqual([{ req: id, decision: "holding", checkpoint: "批后收尾" }]);
    const bad = await act(api, { action: "record-review", requirement: id, decision: "催它", idempotency_key: "k-rr-3" });
    expect(bad.status).toBe(422);
    expect(bad.data.code).toBe("validation_error");
  });
});

// ── record-change（owner 2026-12-05 spec 需求变更与收敛：管家只记账）──
describe("record-change（变更登记）", () => {
  test("直行登记 R 号;坏 source 拒绝;同键重放", async () => {
    const api = actions();
    const made = await act(api, { action: "create-requirement", title: "桌宠", notes: "## 背景 / 为什么\nx", idempotency_key: "k-ch-1" });
    const id = (made.data.requirement as { id: string }).id;
    const changed = await act(api, { action: "record-change", requirement: id, source: "owner", what: "加呼吸动画", sections: "范围,验收", basis: "主人:「加个呼吸动画」", idempotency_key: "k-ch-2" });
    expect(changed.status).toBe(200);
    expect(changed.data.change).toMatchObject({ no: 1, open: true });
    const record = routes.store.get(id)!.requirement as { changes?: { no: number }[]; stage: string };
    expect(record.changes).toHaveLength(1);
    const bad = await act(api, { action: "record-change", requirement: id, source: "boss", what: "x", idempotency_key: "k-ch-3" });
    expect(bad.status).toBe(422);
    const replay = await act(api, { action: "record-change", requirement: id, source: "owner", what: "加呼吸动画", idempotency_key: "k-ch-2" });
    expect(replay.data.replayed).toBe(true);
  });
});

describe("set-automation（自动档档位，owner 2026-12-31 spec）", () => {
  test("无验收标准拒绝拨 auto；有标准则进审批（主人独有），批准后档位落卡 + 进展一行", async () => {
    const made = await act(actions(), { action: "create-requirement", title: "登录页改版", notes: "## 背景\n旧版太慢", idempotency_key: "k-sa-card" });
    const id = (made.data.requirement as { id: string }).id;
    const fake = fakeGate();
    const api = actions({ approvals: fake.gate });
    const noCriteria = await act(api, { action: "set-automation", requirement: id, mode: "auto", idempotency_key: "k-sa-no" });
    expect(noCriteria.status).toBe(422);
    expect(String(noCriteria.data.error)).toContain("验收标准");
    routes.store.patch(id, { notes: "## 验收标准\n- 首屏快 3 倍" });
    const asked = await act(api, { action: "set-automation", requirement: id, mode: "auto", idempotency_key: "k-sa-1" });
    expect(asked.status).toBe(202);
    expect(asked.data.code).toBe("pending_approval");
    expect(fake.requests[0]).toMatchObject({ action: "set-automation", title: "拨自动档《登录页改版》" });
    expect(routes.store.get(id)!.requirement.mode).toBeUndefined();
    // 主人批准（生产上审批 decide 调 execute）→ 档位落卡 + 进展一行
    await api.execute("set-automation", { requirement: id, mode: "auto", idempotency_key: "k-sa-exec" }, { approved: true });
    expect(routes.store.get(id)!.requirement.mode).toBe("auto");
    expect(sayNotes(id).some((note) => note.includes("自动档已开"))).toBe(true);
    // 已是自动档再拨：明确拒
    const again = await act(api, { action: "set-automation", requirement: id, mode: "auto", idempotency_key: "k-sa-2" });
    expect(again.status).toBe(422);
    expect(String(again.data.error)).toContain("已经是自动档");
    // 拨回审核档不需要验收标准
    const back = await act(api, { action: "set-automation", requirement: id, mode: "review", idempotency_key: "k-sa-3" });
    expect(back.status).toBe(202);
  });

  test("但书硬规则：偏好文件/L3 授权都盖不过 set-automation 的永不直落", () => {
    expect(butlerAuto(butlerDir, "set-automation")).toBe(false);
    writeButlerPreferences(butlerDir, { v: 1, l3: { "set-automation": { granted_at: "2026-12-31T00:00:00Z" } }, auto: { "set-automation": true }, updated_at: null });
    expect(butlerAuto(butlerDir, "set-automation")).toBe(false);
  });
});

describe("自动档直落（需求 mode=auto 时机械动作免主人审批）", () => {
  test("auto 卡的 set-stage 直落执行；review 卡照样等审批；set-automation 在 auto 卡上仍等审批", async () => {
    const made = await act(actions(), { action: "create-requirement", title: "导出报表", notes: "## 验收标准\n- 十万行不出错", idempotency_key: "k-auto-card" });
    const id = (made.data.requirement as { id: string }).id;
    const fake = fakeGate();
    const api = actions({ approvals: fake.gate });
    await api.execute("set-automation", { requirement: id, mode: "auto", idempotency_key: "k-auto-on" }, { approved: true });
    // 开关是「每次审批」，但需求在 auto 档 → 直落执行（stage 真的动了，审批清单空）
    const direct = await act(api, { action: "set-stage", requirement: id, stage: "dev", idempotency_key: "k-auto-stage" });
    expect(direct.status).toBe(200);
    expect((routes.store.get(id)!.requirement.stage)).toBe("dev");
    expect(fake.requests).toHaveLength(0);
    // 拨档动作本身永不旁路：auto 卡上也进审批
    const back = await act(api, { action: "set-automation", requirement: id, mode: "review", idempotency_key: "k-auto-back" });
    expect(back.status).toBe(202);
    expect(fake.requests.some((r) => r.action === "set-automation")).toBe(true);
    // 拨回审核档后：同样的 set-stage 恢复等审批
    const approvalId = fake.requests.find((r) => r.action === "set-automation")!.key;
    void approvalId;
    await api.execute("set-automation", { requirement: id, mode: "review", idempotency_key: "k-auto-off" }, { approved: true });
    const gated = await act(api, { action: "set-stage", requirement: id, stage: "qa", idempotency_key: "k-review-stage" });
    expect(gated.status).toBe(202);
    expect(gated.data.code).toBe("pending_approval");
    expect(routes.store.get(id)!.requirement.stage).toBe("dev");
  });
});

describe("自动档建卡（mode 随 create-requirement，审批卡=拨档同意）", () => {
  test("无验收标准拒；带标准批准后卡带 mode + 进展一行；审批卡标题亮自动档", async () => {
    const fake = fakeGate();
    const api = actions({ approvals: fake.gate });
    const noCriteria = await act(api, { action: "create-requirement", title: "导出 CSV", notes: "## 背景\n运营手工导", mode: "auto", idempotency_key: "k-ac-0" });
    expect(noCriteria.status).toBe(422);
    expect(String(noCriteria.data.error)).toContain("验收标准");
    const asked = await act(api, { action: "create-requirement", title: "导出 CSV", notes: "## 背景\n运营手工导\n\n## 验收标准\n- 十万行 5 秒内\n- 中文不乱码", mode: "auto", idempotency_key: "k-ac-1" });
    expect(asked.status).toBe(202);
    expect(fake.requests[0]).toMatchObject({ action: "create-requirement", title: "建需求卡（自动档）《导出 CSV》" });
    expect(fake.requests[0]!.payload).toMatchObject({ mode: "auto" });
    // 主人批准（生产上审批 decide 调 execute）→ 卡落 mode + 进展一行
    await api.execute("create-requirement", fake.requests[0]!.payload as Record<string, unknown>, { approved: true });
    const created = routes.store.list(false).requirements.find((r) => r.title === "导出 CSV")!;
    expect(created.mode).toBe("auto");
    expect(sayNotes(created.id).some((note) => note.includes("自动档已开"))).toBe(true);
  });
});

describe("完成闸（送审 pending 不许直落推 done，owner 2026-12-31 现场）", () => {
  test("有未裁决送审 → set-stage done 拒（409）；裁决清掉后放行；其他阶段不受限", async () => {
    const made = await act(actions(), { action: "create-requirement", title: "报表模板", notes: "## 验收标准\n- 出图正确", idempotency_key: "k-gate-done-card" });
    const id = (made.data.requirement as { id: string }).id;
    const fake = fakeGate();
    fake.auto["set-stage"] = true; // 生产默认直落（butlerAuto 硬编码），测试对齐
    const api = actions({ approvals: fake.gate });
    fake.pendingList.push({ id: "apr_pending_1", action: "request-review", payload: { requirement: id, deliverable: "dlv_1" } });
    const blocked = await act(api, { action: "set-stage", requirement: id, stage: "done", idempotency_key: "k-gate-done-1" });
    expect(blocked.status).toBe(409);
    expect(String(blocked.data.error)).toContain("还没裁决");
    expect(routes.store.get(id)!.requirement.stage).not.toBe("done");
    // 其他阶段不受闸
    const toQa = await act(api, { action: "set-stage", requirement: id, stage: "qa", idempotency_key: "k-gate-qa" });
    expect(toQa.status).toBe(200);
    // 裁决清掉（pending 清空）→ 放行 done
    fake.pendingList.length = 0;
    const done = await act(api, { action: "set-stage", requirement: id, stage: "done", idempotency_key: "k-gate-done-2" });
    expect(done.status).toBe(200);
    expect(routes.store.get(id)!.requirement.stage).toBe("done");
  });
});
