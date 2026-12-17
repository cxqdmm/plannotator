/**
 * 管家审批（doc/管家审批与需求卡-方案.html）：the switch, the pending record, the owner's
 * decision, the executor and the event that closes the loop. The executor is faked; the
 * files and the window checks are the product's.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readButlerPreferences } from "./inbox-butler-preferences";
import { createInboxApprovals, type InboxApprovalOptions, type InboxApprovalResult } from "./inbox-approvals";
import type { ButlerEvent } from "./inbox-butler-events";

let root = "";
let dataDir = "";
let butlerDir = "";
let executes: { action: string; payload: Record<string, unknown>; meta: { approved: boolean } }[];
let events: ButlerEvent[];
let ignoredApprovals: string[];

const SERVER_SESSION = "ses_server";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plannotator-approvals-"));
  dataDir = join(root, "data");
  butlerDir = join(root, "butler");
  executes = [];
  events = [];
  ignoredApprovals = [];
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function make(execute?: (action: string, payload: Record<string, unknown>) => InboxApprovalResult) {
  const options: InboxApprovalOptions = {
    dataDir,
    butlerDir,
    serverSession: SERVER_SESSION,
    execute: async (action, payload, meta) => {
      executes.push({ action, payload, meta });
      return execute ? execute(action, payload) : { ok: true, requirement_id: "req_created" };
    },
    recordEvent: (event) => events.push(event),
    onIgnored: (approval) => ignoredApprovals.push(approval.id),
    now: () => 1_700_000_000_000,
  };
  return createInboxApprovals(options);
}

function requestCard(api: ReturnType<typeof make>, key = "k-1", title = "登录页改版") {
  return api.request({
    action: "create-requirement",
    title: `建需求卡《${title}》`,
    summary: "旧版太慢 · 1 个上下文",
    detail: { card: "# 需求卡：登录页改版\n\n## 背景 / 为什么\n旧版太慢", contexts: [{ kind: "link", name: "PRD" }] },
    payload: { title, notes: "## 背景 / 为什么\n旧版太慢", contexts: [], idempotency_key: key },
    idempotency_key: key,
    event_id: "be_evt_1",
  });
}

const APPROVALS_URL = "http://127.0.0.1:53998/api/inbox/butler/approvals";

function getApprovals(api: ReturnType<typeof make>, headers: Record<string, string> = { "sec-fetch-site": "same-origin" }) {
  return api.route(new Request(APPROVALS_URL, { headers }), new URL(APPROVALS_URL));
}

function postDecide(api: ReturnType<typeof make>, id: string, body: Record<string, unknown>, headers: Record<string, string> = {}) {
  const url = `${APPROVALS_URL}/${id}/decide`;
  return api.route(
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin", ...headers },
      body: JSON.stringify({ serverSession: SERVER_SESSION, ...body }),
    }),
    new URL(url),
  );
}

test("resolveByRequirement:归档后名下待批单全部作废（记已拒+作废注记）,别家不受波及", () => {
  const api = make();
  api.request({
    action: "request-review",
    title: "送审:独角兽 v4",
    summary: "等主人裁决",
    detail: { requirement: "req_a", card: "# 卡" },
    payload: { requirement: "req_a", deliverable: "dlv_a", idempotency_key: "k-rr-a" },
    idempotency_key: "k-rr-a",
    event_id: null,
  });
  api.request({
    action: "request-review",
    title: "送审:别家的单",
    summary: "等主人裁决",
    detail: { requirement: "req_b", card: "# 卡" },
    payload: { requirement: "req_b", deliverable: "dlv_b", idempotency_key: "k-rr-b" },
    idempotency_key: "k-rr-b",
    event_id: null,
  });
  const n = api.resolveByRequirement("req_a", "《独角兽》已归档");
  expect(n).toBe(1);
  const list = api.list();
  expect(list.pending).toHaveLength(1);
  expect(list.pending[0]!.detail?.requirement).toBe("req_b");
  const settled = list.decided.at(-1)!;
  expect(settled.status).toBe("denied");
  expect(settled.note ?? "").toContain("需求已归档（主人亲手）");
});

describe("the approval records", () => {
  test("a request is pending, deduped by key, and the window's list never carries the payload", async () => {
    const api = make();
    const first = requestCard(api);
    const again = requestCard(api);
    expect(again.id).toBe(first.id);
    expect(api.byKey("k-1")?.id).toBe(first.id);
    expect(api.list().pending).toHaveLength(1);
    const response = await getApprovals(api);
    expect(response!.status).toBe(200);
    const body = (await response!.json()) as { approvals: { pending: Record<string, unknown>[] }; auto: Record<string, boolean> };
    expect(body.auto["create-requirement"]).toBe(false);
    // launch 默认直接允许（owner 2026-12-04 spec 管家电话簿 Q4）；register-project 登记
    // 是机械簿记（US 2）——同 set-stage 先例。偏好可关。
    expect(body.auto["launch-session"]).toBe(true);
    expect(body.auto["register-project"]).toBe(true);
    expect(body.approvals.pending[0]).toMatchObject({ id: first.id, status: "pending", title: "建需求卡《登录页改版》" });
    expect(body.approvals.pending[0]).not.toHaveProperty("payload");
  });

  test("the switch is in preferences.json and the window can flip it", async () => {
    const api = make();
    expect(api.auto("create-requirement")).toBe(false);
    api.setAuto("create-requirement", true);
    expect(readButlerPreferences(butlerDir).auto["create-requirement"]).toBe(true);
    const url = `${APPROVALS_URL}/settings`;
    const response = await api.route(
      new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ serverSession: SERVER_SESSION, action: "create-requirement", mode: "ask" }),
      }),
      new URL(url),
    );
    expect(response!.status).toBe(200);
    expect(api.auto("create-requirement")).toBe(false);
  });
});

describe("the owner's decision", () => {
  test("approving executes once, records the result and sends the butler the closing event", async () => {
    const api = make();
    const approval = requestCard(api);
    const response = await postDecide(api, approval.id, { decision: "approve" });
    expect(response!.status).toBe(200);
    const body = (await response!.json()) as { approval: { status: string; result: { requirement_id: string } } };
    expect(body.approval.status).toBe("approved");
    expect(body.approval.result.requirement_id).toBe("req_created");
    expect(executes).toHaveLength(1);
    expect(executes[0]).toMatchObject({ action: "create-requirement", meta: { approved: true } });
    expect(events.some((event) => event.kind === "butler.action.approved" && event.actor === "butler" && event.summary.includes("登录页改版"))).toBe(true);
    const list = api.list();
    expect(list.pending).toHaveLength(0);
    expect(list.decided[0]?.status).toBe("approved");
  });

  test("a supplementary note on approve and on deny reaches the butler's closing event", async () => {
    const api = make();
    const approval = requestCard(api);
    await postDecide(api, approval.id, { decision: "approve", note: "项目选 beta，标题再短一点" });
    expect(events.some((event) => event.kind === "butler.action.approved" && event.summary.includes("补充：项目选 beta，标题再短一点"))).toBe(true);
    expect(api.list().decided[0]?.note).toBe("项目选 beta，标题再短一点");

    // 另一张卡（同一幂等键会拿回已决定的那张）：拒绝的补充话术也要送到管家。
    const second = requestCard(api, "k-2", "第二张");
    await postDecide(api, second.id, { decision: "deny", note: "先不做这个" });
    expect(events.some((event) => event.kind === "butler.action.denied" && event.summary.includes("补充：先不做这个"))).toBe(true);
  });

  test("denying never executes and tells the butler", async () => {
    const api = make();
    const approval = requestCard(api);
    const response = await postDecide(api, approval.id, { decision: "deny", note: "先不做" });
    expect(response!.status).toBe(200);
    expect(executes).toHaveLength(0);
    expect(api.list().decided[0]).toMatchObject({ status: "denied", note: "先不做" });
    expect(events.some((event) => event.kind === "butler.action.denied")).toBe(true);
  });

  test("the owner can choose the card's project at approval", async () => {
    const api = make();
    const approval = requestCard(api, "k-project");
    const response = await postDecide(api, approval.id, { decision: "approve", project_id: "prj_9" });
    expect(response!.status).toBe(200);
    expect(executes).toHaveLength(1);
    expect(executes[0]!.payload.project_id).toBe("prj_9");
  });

  test("the owner can choose the card's launch agent at approval", async () => {
    const api = make();
    const approval = requestCard(api, "k-agent");
    const response = await postDecide(api, approval.id, { decision: "approve", agent: "opencode" });
    expect(response!.status).toBe(200);
    expect(executes).toHaveLength(1);
    expect(executes[0]!.payload.agent).toBe("opencode");
    expect(api.list().decided[0]?.detail.agent).toBe("opencode");
  });

  test("always flips the switch; a second decision is refused", async () => {
    const api = make();
    const approval = requestCard(api);
    const response = await postDecide(api, approval.id, { decision: "approve", always: true });
    expect(response!.status).toBe(200);
    expect(api.auto("create-requirement")).toBe(true);
    const again = await postDecide(api, approval.id, { decision: "deny" });
    expect(again!.status).toBe(409);
    expect(executes).toHaveLength(1);
  });

  test("an execution failure is failed, with the reason, and still reports to the butler", async () => {
    const api = make(() => ({ ok: false, code: "folder_missing", error: "需求文件夹不在" }));
    const approval = requestCard(api);
    const response = await postDecide(api, approval.id, { decision: "approve" });
    expect(response!.status).toBe(200);
    const body = (await response!.json()) as { approval: { status: string; result: { error: string } } };
    expect(body.approval.status).toBe("failed");
    expect(body.approval.result.error).toContain("需求文件夹不在");
    expect(events.some((event) => event.kind === "butler.action.failed" && event.summary.includes("需求文件夹不在"))).toBe(true);
  });
});

describe("the window only", () => {
  test("reads and writes refuse another site and a stale page session", async () => {
    const api = make();
    const approval = requestCard(api);
    expect((await getApprovals(api, { "sec-fetch-site": "cross-site" }))!.status).toBe(403);
    expect((await postDecide(api, approval.id, { decision: "approve" }, { "sec-fetch-site": "cross-site" }))!.status).toBe(403);
    const url = `${APPROVALS_URL}/${approval.id}/decide`;
    const stale = await api.route(
      new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        body: JSON.stringify({ serverSession: "old", decision: "approve" }),
      }),
      new URL(url),
    );
    expect(stale!.status).toBe(409);
    expect(executes).toHaveLength(0);
  });

  test("a missing approval and a malformed decision are refused", async () => {
    const api = make();
    expect((await postDecide(api, "apr_missing", { decision: "approve" }))!.status).toBe(404);
    const approval = requestCard(api);
    expect((await postDecide(api, approval.id, { decision: "maybe" }))!.status).toBe(422);
    expect(executes).toHaveLength(0);
  });
});

// ── 联动销账清全部匹配（owner 2026-12-05 现场：重复挂单年代 find 只清第一张）──
describe("resolveRequestReview 清重复单", () => {
  test("同一交付物的两张待审单,评审页裁决一次全部销账", async () => {
    const api = make();
    await api.request({ action: "request-review", title: "审阅：文档", summary: "s", detail: { requirement: "req_1", deliverable: "dlv_dup" }, payload: { requirement: "req_1", deliverable: "dlv_dup", idempotency_key: "k-dup-a" }, idempotency_key: "k-dup-a", event_id: null } as never);
    await api.request({ action: "request-review", title: "审阅：文档", summary: "s", detail: { requirement: "req_1", deliverable: "dlv_dup" }, payload: { requirement: "req_1", deliverable: "dlv_dup", idempotency_key: "k-dup-b" }, idempotency_key: "k-dup-b", event_id: null } as never);
    expect(api.list().pending).toHaveLength(2);
    expect(api.resolveRequestReview("dlv_dup", true, "好")).toBe(true);
    expect(api.list().pending).toHaveLength(0);
    expect(api.list().decided.filter((entry) => entry.status === "approved")).toHaveLength(2);
  });
});

describe("ignore: 忽略本次审批", () => {
  test("忽略送审单：不执行动作、不改裁决，只把待批移走并记 ignored / butler.action.ignored", async () => {
    const api = make();
    const approval = api.request({
      action: "request-review",
      title: "审阅：结果文档",
      summary: "等主人裁决",
      detail: { requirement: "req_9", deliverable: "dlv_9", kind: "design-doc", ref: "doc.md" },
      payload: { requirement: "req_9", deliverable: "dlv_9", idempotency_key: "k-rev-9" },
      idempotency_key: "k-rev-9",
      event_id: null,
    });
    const response = await postDecide(api, approval.id, { decision: "ignore", note: "先不看" });
    expect(response!.status).toBe(200);
    const body = (await response!.json()) as { approval: { status: string; note: string | null } };
    expect(body.approval.status).toBe("ignored");
    expect(body.approval.note).toBe("先不看");
    expect(api.list().pending).toHaveLength(0);
    expect(api.list().decided[0]).toMatchObject({ id: approval.id, status: "ignored" });
    // 不调用执行器：不会写 reviewVerdict（不批准也不退回）。
    expect(executes).toHaveLength(0);
    expect(ignoredApprovals).toEqual([approval.id]);
    expect(events.some((event) => event.kind === "butler.action.ignored" && event.summary.includes("主人忽略了本次审批"))).toBe(true);
    // 已忽略的单不能再次决定。
    expect((await postDecide(api, approval.id, { decision: "approve" }))!.status).toBe(409);
  });
});

describe("recovery", () => {
  test("an approval marked approved but never executed runs on resume", async () => {
    const approval = {
      id: "apr_crash",
      kind: "butler-action",
      action: "create-requirement",
      status: "approved",
      title: "建需求卡《崩溃前》",
      summary: "s",
      detail: { card: "# 需求卡：崩溃前" },
      payload: { title: "崩溃前", notes: "", contexts: [], idempotency_key: "k-crash" },
      idempotency_key: "k-crash",
      requested_at: "2026-11-26T00:00:00.000Z",
      decided_at: "2026-11-26T00:00:01.000Z",
      result: null,
      note: null,
    };
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, "approvals.json"), JSON.stringify({ v: 1, approvals: [approval] }));
    const api = make();
    await api.resume();
    expect(executes).toHaveLength(1);
    expect(api.list().decided[0]).toMatchObject({ id: "apr_crash", status: "approved" });
  });

  test.skipIf(process.platform === "win32")("the approvals file is private", () => {
    const api = make();
    requestCard(api);
    expect(statSync(join(dataDir, "approvals.json")).mode & 0o777).toBe(0o600);
    expect(readFileSync(join(dataDir, "approvals.json"), "utf8")).toContain("k-1");
  });
});
