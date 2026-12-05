/**
 * request-review（owner 2026-11-29 spec 管家工作流）：材料送审是**决策请求**——
 * 永远进审批等主人（即使开关误开成直接允许）；批准=裁决通过；退回=裁决退回+意见。
 * 独立成文件：harness 的 actions()/act() 与主测试文件同款（真 store + 假 gate）。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ButlerEvent } from "./inbox-butler-events";
import { createButlerActions, type ButlerActions } from "./inbox-butler-actions";
import { createBunRequirementRoutes } from "./requirements";

let root = "";
let dataDir = "";
let butlerDir = "";
let routes: ReturnType<typeof createBunRequirementRoutes>;
let requests: { action: string; [k: string]: unknown }[];
let events: ButlerEvent[];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plannotator-request-review-"));
  dataDir = join(root, "data");
  butlerDir = join(root, "butler");
  routes = createBunRequirementRoutes({ dataDir });
  requests = [];
  events = [];
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function actions(): ButlerActions {
  const gateItems = new Map<string, { id: string; key: string; action: string; status: string; payload?: Record<string, unknown> }>();
  return createButlerActions({
    dir: butlerDir,
    requirementsOn: true,
    requirements: routes.store,
    // 决策请求必须到主人：开关误开成"直接允许"也不许绕过（见第一条测试）。
    // list 带 payload（生产闸门同款）：同交付物防重要读它。
    approvals: {
      auto: () => true,
      byKey: (key) => {
        for (const item of gateItems.values()) if (item.key === key) return { id: item.id, key: item.key, status: item.status, result: null };
        return null;
      },
      list: () => ({
        pending: [...gateItems.values()].filter((item) => item.status === "pending").map((item) => ({ id: item.id, action: item.action, payload: item.payload ?? {} })),
      }),
      request: (input) => {
        requests.push(input as unknown as { action: string; [k: string]: unknown });
        const item = { id: `apr_${gateItems.size + 1}`, key: input.idempotency_key, action: input.action, status: "pending", payload: input.payload };
        gateItems.set(item.key, item);
        return { id: item.id, status: "pending", result: null };
      },
    },
    recordEvent: (event) => events.push(event),
    launch: async () => ({ ok: true, thread_id: "msg_launch", launch_id: "lch_1" }),
    tell: async () => ({ ok: true, wake: false }),
    stop: async () => ({ ok: true, thread_id: "msg_thread", session: "ses_1" }),
    projectOf: () => null,
    projectOfThread: () => null,
  });
}

const URL_ACT = new URL("http://127.0.0.1:53998/api/inbox/butler/act");

async function act(api: ButlerActions, body: Record<string, unknown>): Promise<{ status: number; data: Record<string, unknown> }> {
  const response = await api.route(
    new Request(URL_ACT, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
      body: JSON.stringify(body),
    }),
    URL_ACT,
  );
  expect(response).not.toBeNull();
  return { status: response!.status, data: (await response!.json()) as Record<string, unknown> };
}

async function requirementWithSpec(api: ButlerActions): Promise<{ id: string; deliverable: string }> {
  const made = await act(api, {
    action: "create-requirement",
    title: "SVG 素材管理",
    notes: "## 验收\n- 可搜索",
    idempotency_key: "k-card",
  });
  const id = (made.data.requirement as { id: string }).id;
  routes.store.deliver(id, { kind: "design-doc", ref: "SPEC.md", title: "Spec v0.1", by: "Claude Code" });
  const deliverable = routes.store.get(id)!.requirement.deliverables.at(-1)!.id;
  return { id, deliverable };
}

describe("request-review：材料送审是决策请求", () => {
  test("永远进审批等主人——即使开关误开成直接允许也不绕过", async () => {
    const api = actions();
    const { id, deliverable } = await requirementWithSpec(api);
    const res = await act(api, { action: "request-review", requirement: id, deliverable, idempotency_key: "k-rr1" });
    expect(res.status).toBe(202);
    expect(res.data.code).toBe("pending_approval");
    expect(requests.at(-1)!.action).toBe("request-review");
    expect(routes.store.get(id)!.requirement.deliverables.at(-1)!.verdict).toBeUndefined();
  });

  test("同一幂等键重放：返回同一条审批，不重复入队", async () => {
    const api = actions();
    const { id, deliverable } = await requirementWithSpec(api);
    await act(api, { action: "request-review", requirement: id, deliverable, idempotency_key: "k-rr2" });
    const again = await act(api, { action: "request-review", requirement: id, deliverable, idempotency_key: "k-rr2" });
    expect(again.status).toBe(202);
    expect(requests.filter((r) => r.action === "request-review").length).toBe(1);
  });

  // 现场 2026-12-05 01:00：annotate-deliverable 联动挂了送审单（00:59:48），管家按事件
  // 指令再手动送审（01:00:05）——生产闸门没接 list，防重被静默跳过，同一交付物两张待批。
  test("同交付物防重（不同幂等键）：第二张返回第一张的 id，不重复入队", async () => {
    const api = actions();
    const { id, deliverable } = await requirementWithSpec(api);
    const first = await act(api, { action: "request-review", requirement: id, deliverable, idempotency_key: "k-dup-1" });
    const firstId = first.data.approval_id;
    const second = await act(api, { action: "request-review", requirement: id, deliverable, idempotency_key: "k-dup-2" });
    expect(second.status).toBe(202);
    expect(second.data.approval_id).toBe(firstId);
    expect(requests.filter((r) => r.action === "request-review").length).toBe(1);
  });

  test("批准执行：落 verdict approved + 审计行", async () => {
    const api = actions();
    const { id, deliverable } = await requirementWithSpec(api);
    await act(api, { action: "request-review", requirement: id, deliverable, idempotency_key: "k-rr3" });
    const done = await api.execute("request-review", { requirement: id, deliverable }, { approved: true, eventId: null, idempotencyKey: "k-rr3" });
    expect(done.ok).toBe(true);
    const verdictEvent = routes.store.get(id)!.events.find((event) => event.kind === "say" && event.field === "审阅裁决" && event.from === deliverable);
    expect(verdictEvent?.to).toBe("approved");
  });

  test("退回执行（approved=false + note）：落 verdict annotated，意见进审计行", async () => {
    const api = actions();
    const { id, deliverable } = await requirementWithSpec(api);
    await act(api, { action: "request-review", requirement: id, deliverable, idempotency_key: "k-rr4" });
    const done = await api.execute("request-review", { requirement: id, deliverable }, { approved: false, note: "形态再想想", eventId: null, idempotencyKey: "k-rr4" });
    expect(done.ok).toBe(true);
    const verdictEvent = routes.store.get(id)!.events.find((event) => event.kind === "say" && event.field === "审阅裁决" && event.from === deliverable);
    expect(verdictEvent?.to).toBe("annotated");
    expect(sayNotesOf(id).some((note) => note.includes("形态再想想"))).toBe(true);
  });

  test("交付物不存在：validation_error", async () => {
    const api = actions();
    const made = await act(api, { action: "create-requirement", title: "x", notes: "b", idempotency_key: "k-card2" });
    const id = (made.data.requirement as { id: string }).id;
    const bad = await act(api, { action: "request-review", requirement: id, deliverable: "dlv_不存在", idempotency_key: "k-rr5" });
    expect(bad.data.code).toBe("validation_error");
  });
});

function sayNotesOf(id: string): string[] {
  return routes.store.get(id)!.events.filter((event) => event.kind === "say").map((event) => event.note ?? "");
}
