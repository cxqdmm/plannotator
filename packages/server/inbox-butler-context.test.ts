/**
 * 管家需求上下文（dev 2026-12-15「两层模型」）：需求即上下文容器——从第一手数据现算
 * 交付物（含 id、裁决、待批送审单）、挂着的审批、活会话、台账待办与回顾；重复 ref
 * 现算成异常。测试用真 store（临时目录）+ 注入的审批/会话/台账依赖。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequirementContexts, type ContextApproval } from "./inbox-butler-context";
import { createButlerEvents } from "./inbox-butler-events";
import { createBunRequirementRoutes } from "./requirements";

let root = "";
let routes: ReturnType<typeof createBunRequirementRoutes>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "butler-context-"));
  routes = createBunRequirementRoutes({ dataDir: join(root, "data") });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function contexts(options: { approvals?: ContextApproval[]; sessions?: { session: string; host: string; busy: boolean | null; label: string | null }[]; threads?: Record<string, string>; ledger?: Parameters<typeof createRequirementContexts>[0]["ledger"]; pendingAutoReviews?: (req: string) => readonly { kind: string; deliverableRef?: string }[] } = {}) {
  return createRequirementContexts({
    store: routes.store as never,
    approvals: () => options.approvals ?? [],
    sessions: () => options.sessions ?? [],
    threadOfSession: (session) => options.threads?.[session] ?? null,
    ledger: options.ledger ?? (() => null),
    ...(options.pendingAutoReviews ? { pendingAutoReviews: options.pendingAutoReviews } : {}),
  });
}

describe("自动档检查点：管家上下文（owner 2026-12-31「工人干活的标准」）", () => {
  test("自动档 dev 缺 spec → 管家待办：tell-session 让工人补交；交齐后待办消失、渲染显示 ✓", () => {
    const requirement = routes.store.create({ title: "导出报表", mode: "auto", notes: "## 验收标准\n- 十万行不出错" });
    routes.store.patch(requirement.id, { stage: "dev" });
    let ctx = contexts().of(requirement.id)!;
    expect(ctx.mode).toBe("auto");
    expect(ctx.checkpointDue).toBe("spec");
    expect(ctx.checkpointMissing).toEqual(["spec"]);
    expect(ctx.checkpoints.map((entry) => entry.state)).toEqual(["missing", "missing", "missing"]);
    const todo = ctx.derived.forButler.find((line) => line.startsWith("自动档检查点缺"))!;
    expect(todo).toContain("需求规格（spec）");
    expect(todo).toContain("tell-session");
    expect(todo).toContain(`plannotator requirement checkpoint ${requirement.id} <kind> <md路径>`);
    let rendered = contexts().render(requirement.id)!;
    expect(rendered).toContain("自动档");
    expect(rendered).toContain("自动档检查点（到期：spec）");
    expect(rendered).toContain("需求规格 ✗ 缺");

    routes.store.checkpoint(requirement.id, { kind: "spec", content: "## 目标\n导出十万行\n## 方案\n流式写\n" });
    ctx = contexts().of(requirement.id)!;
    expect(ctx.checkpointMissing).toEqual([]);
    expect(ctx.derived.forButler.some((line) => line.startsWith("自动档检查点缺"))).toBe(false);
    rendered = contexts().render(requirement.id)!;
    expect(rendered).toContain("需求规格 ✓");
  });

  test("挂起终验（非 design-doc）→ 到期三件；design-doc 提案验收只到 spec；审核档不要求", () => {
    const auto = routes.store.create({ title: "导出报表", mode: "auto", notes: "## 验收标准\n- x" });
    const final = routes.store.deliver(auto.id, { kind: "checklist", ref: "/tmp/list.md", title: "验收清单" });
    const doc = routes.store.deliver(auto.id, { kind: "design-doc", ref: "/tmp/spec.md", title: "提案" });
    let ctx = contexts({ pendingAutoReviews: () => [{ kind: "deliverable", deliverableRef: final.id }] }).of(auto.id)!;
    expect(ctx.checkpointDue).toBe("all");
    expect(ctx.checkpointMissing).toEqual(["spec", "self-test", "standards"]);
    expect(ctx.derived.forButler.some((line) => line.includes("三件齐全"))).toBe(true);
    ctx = contexts({ pendingAutoReviews: () => [{ kind: "deliverable", deliverableRef: doc.id }] }).of(auto.id)!;
    expect(ctx.checkpointDue).toBe("spec");
    expect(ctx.checkpointMissing).toEqual(["spec"]);
    // 审核档：即便挂起审阅也不要求
    const review = routes.store.create({ title: "审核档", notes: "## 验收标准\n- x" });
    ctx = contexts({ pendingAutoReviews: () => [{ kind: "plan" }] }).of(review.id)!;
    expect(ctx.mode).toBe("review");
    expect(ctx.checkpointDue).toBe("none");
    expect(ctx.derived.forButler.some((line) => line.includes("检查点"))).toBe(false);
    expect(contexts().render(review.id)!).not.toContain("自动档检查点");
  });
});

describe("需求上下文：现算第一手事实", () => {
  test("交付物带 id / 裁决 / 待批送审单；未裁决且有待批单不算待处理", () => {
    const requirement = routes.store.create({ title: "桌宠", notes: "## 验收\n- x" });
    const spec = routes.store.deliver(requirement.id, { kind: "design-doc", ref: "/tmp/spec.md", title: "Spec v1", by: "Claude Code" });
    const approved = routes.store.deliver(requirement.id, { kind: "checklist", ref: "/tmp/list.md", title: "验收清单", by: "Claude Code" });
    routes.store.reviewVerdict(requirement.id, approved.id, "approved", null);
    const ctx = contexts({
      approvals: [{ id: "apr_rr1", action: "request-review", title: "审阅：Spec v1", requested_at: "2026-12-15T01:00:00Z", requirement: requirement.id, deliverable: spec.id }],
    }).of(requirement.id)!;

    expect(ctx).not.toBeNull();
    expect(ctx.deliverables.map((entry) => entry.id).sort()).toEqual([spec.id, approved.id].sort());
    expect(ctx.deliverables.find((entry) => entry.id === spec.id)).toMatchObject({ verdict: null, pendingReview: "apr_rr1", title: "Spec v1", kindLabel: "提案" });
    expect(ctx.deliverables.find((entry) => entry.id === approved.id)).toMatchObject({ verdict: "approved", pendingReview: null });
    expect(ctx.derived.forOwner).toEqual([`等审批：Spec v1（${spec.id}｜审批 apr_rr1）`]);
    // 阶段与实况的出入（owner 2026-12-18）：只陈述事实落差，不指定目标阶段——判断归管家。
    expect(ctx.derived.forButler).toEqual([expect.stringContaining("阶段与实况可能有出入")]);
  });

  test("未送审的交付物派生为待办：给管家指到精确 id", () => {
    const requirement = routes.store.create({ title: "桌宠" });
    const spec = routes.store.deliver(requirement.id, { kind: "design-doc", ref: "/tmp/spec.md", title: "Spec v1" });
    const ctx = contexts().of(requirement.id)!;
    expect(ctx.derived.forOwner).toEqual([`待裁决：Spec v1（${spec.id}）`]);
    expect(ctx.derived.forButler[0]).toContain(spec.id);
    expect(ctx.derived.forButler[0]).toContain("request-review");
  });

  test("阶段与实况的出入只陈述事实、不指定目标阶段（done/归档不出；判断归管家推理）", () => {
    const requirement = routes.store.create({ title: "建页平台" });
    routes.store.link(requirement.id, "msg_t1", "测试");
    const live = [{ session: "ses_a", host: "claude-code", busy: true, label: "会话A" }];
    const threads = { ses_a: "msg_t1" };
    // 1) 材料在等裁决、阶段还在 design → 出入陈述：有材料在等裁决；不写死目标阶段。
    const spec = routes.store.deliver(requirement.id, { kind: "design-doc", ref: "/tmp/spec.md", title: "Spec v1" });
    let ctx = contexts({ sessions: live, threads }).of(requirement.id)!;
    let line = ctx.derived.forButler.find((l) => l.includes("阶段与实况可能有出入"));
    expect(line).toBeDefined();
    expect(line!).toContain("有材料在等裁决");
    expect(line!).toContain("由您");
    expect(line).not.toMatch(/set-stage (design-review|dev|qa|done)/);

    // 2) 最新交付已批准 + 会话在干活 → 出入陈述带上这个事实。
    routes.store.reviewVerdict(requirement.id, spec.id, "approved", null);
    ctx = contexts({ sessions: live, threads }).of(requirement.id)!;
    line = ctx.derived.forButler.find((l) => l.includes("阶段与实况可能有出入"));
    expect(line).toContain("已批准且这单还在干活/返工");

    // 3) 验收清单在等裁决 → 出入陈述带上验收清单事实。
    routes.store.deliver(requirement.id, { kind: "checklist", ref: "/tmp/list.md", title: "验收清单" });
    ctx = contexts({ sessions: live, threads }).of(requirement.id)!;
    line = ctx.derived.forButler.find((l) => l.includes("阶段与实况可能有出入"));
    expect(line).toContain("验收清单《验收清单》在等裁决");

    // 4) 阶段到 done → 一律不出出入陈述。
    routes.store.patch(requirement.id, { stage: "done" });
    ctx = contexts({ sessions: live, threads }).of(requirement.id)!;
    expect(ctx.derived.forButler.some((l) => l.includes("阶段与实况可能有出入"))).toBe(false);
  });

  test("幽灵「回答：」退场（owner 2026-12-19 大洪荒漂流案）：需求 done 后旧回答待办剔除，未 done 的保留", () => {
    const requirement = routes.store.create({ title: "漂流" });
    const ctxDone = contexts({
      ledger: () => ({
        todos: { on_person: ["回答：世界观基调取哪种？", "回答：美术风格走哪条线？", "处理失败的会话：x"] },
      }),
    }).of(requirement.id)!;
    routes.store.patch(requirement.id, { stage: "done" });
    const after = contexts({
      ledger: () => ({
        todos: { on_person: ["回答：世界观基调取哪种？", "回答：美术风格走哪条线？"] },
      }),
    }).of(requirement.id)!;
    expect(after.todos.onPerson).toEqual([]);
    void ctxDone;
  });

  test("主人忽略过的交付物：上下文标已忽略，不再派生待裁决/挂 request-review", () => {
    const requirement = routes.store.create({ title: "建页调研" });
    const spec = routes.store.deliver(requirement.id, { kind: "design-doc", ref: "/tmp/spec.md", title: "路线③调研" });
    routes.store.reviewIgnored(requirement.id, spec.id);
    const api = contexts();
    const ctx = api.of(requirement.id)!;
    expect(ctx.deliverables.find((entry) => entry.id === spec.id)).toMatchObject({ verdict: "ignored", pendingReview: null });
    expect(ctx.derived.forOwner).toEqual([]);
    expect(ctx.derived.forButler).toEqual([]);
    expect(api.render(requirement.id)).toContain("已忽略");
    expect(api.render(requirement.id)).not.toContain("request-review");
  });

  test("同一 (kind, 归一化 ref) 重复交付物 → duplicates + 管家待办警告 + 渲染警告", () => {
    const requirement = routes.store.create({ title: "桌宠" });
    const first = routes.store.deliver(requirement.id, { kind: "design-doc", ref: "C:\\work\\spec.md", title: "Spec v1" });
    const second = routes.store.deliver(requirement.id, { kind: "design-doc", ref: "C:/work/spec.md", title: "Spec v1 副本" });
    const contextsApi = contexts();
    const ctx = contextsApi.of(requirement.id)!;
    expect(ctx.duplicates).toHaveLength(1);
    expect(ctx.duplicates[0]?.ids.slice().sort()).toEqual([first.id, second.id].sort());
    expect(ctx.derived.forButler.some((line) => line.includes(first.id) && line.includes(second.id) && line.includes("重复"))).toBe(true);
    const rendered = contextsApi.render(requirement.id)!;
    expect(rendered).toContain(first.id);
    expect(rendered).toContain(second.id);
    expect(rendered).toContain("重复交付物");
  });

  test("活会话按 线程→需求 归拢；台账待办/回顾/进展一并进上下文", () => {
    const requirement = routes.store.create({ title: "登录页" });
    routes.store.link(requirement.id, "msg_thread_1", "管家");
    const ledger = () => ({
      timeline: [{ at: "2026-12-15T02:00:00Z", summary: "主人批准了提案", kind: "requirement.verdict" }],
      todos: {
        on_person: ["审阅：Spec v1", "处理失败的会话：额度用完", "回答：配色？"],
        on_session: ["等补验收清单", "登录页：会话正在干活"],
        on_butler: ["盯裁决"],
      },
      review: { decision: "holding", why: "等裁决", checkpoint: "批后收尾", at: "2026-12-15T02:30:00Z" },
    });
    const sessions = [{ session: "ses_a", host: "claude-code", busy: true, label: "做登录页" }];
    const ctx = contexts({
      sessions: [
        ...sessions,
        { session: "ses_b", host: "opencode", busy: false, label: "别的会话" },
      ],
      threads: { ses_a: "msg_thread_1", ses_b: "msg_other" },
      ledger,
    }).of(requirement.id)!;
    expect(ctx.sessions).toEqual([{ session: "ses_a", host: "claude-code", label: "做登录页", busy: true }]);
    // 审阅：交给 derived 现算（不重复）；失败的会话因已有活会话而退场；在跑保留（会话 busy）。
    expect(ctx.todos).toEqual({ onPerson: ["回答：配色？"], onSession: ["等补验收清单", "登录页：会话正在干活"], onButler: ["盯裁决"] });
    expect(ctx.lastReview?.decision).toBe("holding");
    const rendered = contexts({ sessions, threads: { ses_a: "msg_thread_1" }, ledger }).render(requirement.id)!;
    expect(rendered).toContain("做登录页");
    expect(rendered).toContain("在出活");
    expect(rendered).toContain("等你：回答：配色？");
    expect(rendered).not.toContain("等你：审阅：");
    expect(rendered).toContain("上次回顾：holding");
  });

  test("上下文只收本需求的审批；unknown requirement 返回 null", () => {
    const a = routes.store.create({ title: "A" });
    const b = routes.store.create({ title: "B" });
    const approvals: ContextApproval[] = [
      { id: "apr_a", action: "update-requirement", title: "改 A", requested_at: "2026-12-15T01:00:00Z", requirement: a.id },
      { id: "apr_b", action: "update-requirement", title: "改 B", requested_at: "2026-12-15T01:00:00Z", requirement: b.id },
    ];
    const api = contexts({ approvals });
    expect(api.of(a.id)!.pendingApprovals.map((entry) => entry.id)).toEqual(["apr_a"]);
    expect(api.of("req_nope")).toBeNull();
    expect(api.render("req_nope")).toBeNull();
  });
});

describe("台账待办对账：过时的自动退场（owner 2026-12-15）", () => {
  test("审阅：不再与实时·等你重复；已恢复的失败、已继续的批注、旧催盯提醒都剔掉；没恢复的失败保留", () => {
    const requirement = routes.store.create({ title: "桌宠" });
    const spec = routes.store.deliver(requirement.id, { kind: "design-doc", ref: "/tmp/spec.md", title: "Spec v1" });
    const timeline = [
      { at: "2026-12-15T01:00:00Z", summary: "交付", kind: "requirement.delivered" },
      { at: "2026-12-15T01:05:00Z", summary: "会话失败：额度用完", kind: "session.failed" },
      { at: "2026-12-15T01:06:00Z", summary: "设计文档「Spec v1」被退回", kind: "requirement.verdict" },
      { at: "2026-12-15T01:10:00Z", summary: "会话开始", kind: "session.started" },
      { at: "2026-12-15T01:11:00Z", summary: "会话在干活", kind: "session.working" },
      { at: "2026-12-15T01:30:00Z", summary: "会话结束", kind: "session.ended" },
    ];
    const ledger = () => ({
      timeline,
      todos: {
        on_person: ["审阅：Spec v1", "处理失败的会话：额度用完", "看批注并决定下一步：桌宠", "回答：配色？"],
        on_session: ["桌宠：会话正在干活", "桌宠：按批准的方向继续", "等补验收清单"],
        on_butler: ["盯着这份交付物的裁决；30 分钟没动静就提醒一次", "看看会话结束时，手上的事有没有交代清楚", "别的事"],
      },
    });
    const api = contexts({
      approvals: [{ id: "apr_rr1", action: "request-review", title: "审阅：Spec v1", requested_at: "2026-12-15T01:02:00Z", requirement: requirement.id, deliverable: spec.id }],
      ledger,
    });
    const ctx = api.of(requirement.id)!;
    expect(ctx.derived.forOwner).toEqual([`等审批：Spec v1（${spec.id}｜审批 apr_rr1）`]);
    expect(ctx.todos.onPerson).toEqual(["回答：配色？"]);
    expect(ctx.todos.onSession).toEqual(["等补验收清单"]);
    expect(ctx.todos.onButler).toEqual(["看看会话结束时，手上的事有没有交代清楚", "别的事"]);
    const rendered = api.render(requirement.id)!;
    expect(rendered).toContain("等你：等审批：Spec v1");
    expect(rendered).not.toContain("等你：审阅：");
    expect(rendered).not.toContain("处理失败的会话");
    expect(rendered).not.toContain("看批注并决定下一步");
    expect(rendered).not.toContain("盯着这份交付物");
    expect(rendered).toContain("等你：回答：配色？");
    expect(rendered).toContain("管家：别的事");
  });

  test("失败后一直没有会话起来 → 处理失败的会话仍留在台账待办里", () => {
    const requirement = routes.store.create({ title: "桌宠" });
    const ledger = () => ({
      timeline: [{ at: "2026-12-15T01:05:00Z", summary: "会话失败：额度用完", kind: "session.failed" }],
      todos: { on_person: ["处理失败的会话：额度用完"], on_session: [], on_butler: [] },
    });
    const ctx = contexts({ ledger }).of(requirement.id)!;
    expect(ctx.todos.onPerson).toEqual(["处理失败的会话：额度用完"]);
  });

  test("回顾落账后「看看会话结束时」提醒退场（按时间比）", () => {
    const requirement = routes.store.create({ title: "桌宠" });
    const ledger = () => ({
      timeline: [
        { at: "2026-12-15T01:30:00Z", summary: "会话结束", kind: "session.ended" },
        { at: "2026-12-15T01:40:00Z", summary: "管家回顾", kind: "review.decision" },
      ],
      todos: { on_person: [], on_session: [], on_butler: ["看看会话结束时，手上的事有没有交代清楚"] },
      review: { decision: "holding", at: "2026-12-15T01:40:00Z" },
    });
    const ctx = contexts({ ledger }).of(requirement.id)!;
    expect(ctx.todos.onButler).toEqual([]);
  });

  test("台账旧数据经 syncLedger 对账后清理并落盘（events 集成）", async () => {
    const events = createButlerEvents({
      dir: join(root, "butler-reconcile"),
      pollMs: 60_000,
      requirements: { store: routes.store as never, watch: (() => () => {}) as never },
    });
    events.start();
    const requirement = routes.store.create({ title: "旧账" });
    events.record({
      v: 1,
      id: "be_old_fail",
      at: "2026-12-15T01:05:00Z",
      domain: "requirement",
      kind: "session.failed",
      level: "notify",
      actor: "agent",
      summary: "启动执行会话的会话失败：额度用完",
      subject: { requirement: requirement.id },
      dedupe: "d_old_fail",
    } as never);
    expect(events.ledger(requirement.id)!.todos.on_person).toContain("处理失败的会话：额度用完");
    events.record({
      v: 1,
      id: "be_old_start",
      at: "2026-12-15T01:10:00Z",
      domain: "requirement",
      kind: "session.started",
      level: "record",
      actor: "agent",
      summary: "会话开始",
      subject: { requirement: requirement.id },
      dedupe: "d_old_start",
    } as never);
    const ledger = events.ledger(requirement.id)!;
    expect(ledger.todos.on_person).toEqual([]);
    events.stop();
  });
});

describe("上下文路由（GET /api/inbox/butler/context/:req）", () => {
  test("返回现算上下文 JSON 与渲染文本；查无此需求 404", async () => {
    const requirement = routes.store.create({ title: "上下文接口" });
    const spec = routes.store.deliver(requirement.id, { kind: "design-doc", ref: "/tmp/a.md", title: "Spec v1" });
    const api = contexts();
    const events = createButlerEvents({
      dir: join(root, "butler"),
      requirements: { store: routes.store as never, watch: (() => () => {}) as never },
      context: (req) => {
        const context = api.of(req);
        return context ? { context, text: api.render(req) } : null;
      },
    });
    const url = new URL(`http://127.0.0.1:53998/api/inbox/butler/context/${requirement.id}`);
    const res = await events.route(new Request(url, { headers: { "sec-fetch-site": "same-origin" } }), url);
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as { context: { deliverables: { id: string }[] }; text: string };
    expect(body.context.deliverables[0]?.id).toBe(spec.id);
    expect(body.text).toContain(spec.id);
    expect(body.text).toContain("交付物");

    const missUrl = new URL("http://127.0.0.1:53998/api/inbox/butler/context/req_nope");
    const miss = await events.route(new Request(missUrl, { headers: { "sec-fetch-site": "same-origin" } }), missUrl);
    expect(miss?.status).toBe(404);
    events.stop();
  });
});
