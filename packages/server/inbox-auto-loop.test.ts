/**
 * 自动档回路（owner 2026-12-31 spec）的模块契约：审阅报名（计划/交付）、管家裁决
 * （代理回审阅页 + 熔断计数）、不可抗力熔断。临时目录沙箱，不碰真实 ~/.plannotator。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUTO_LOOP_BREAK_AFTER, createAutoLoop, createAutoWatchdog, type AutoLoopRequirement, type ButlerLoopEvent } from "./inbox-auto-loop";
import { createButlerEvents } from "./inbox-butler-events";
import type { RequirementCheckpoint, RequirementCheckpointKind } from "@plannotator/core/requirements-types";

let root = "";
const events: { kind: string; summary: string; requirement?: string }[] = [];
const stopped: { requirement: string; reason: string }[] = [];
const proxied: { url: string; body: Record<string, unknown> }[] = [];
let requirements = new Map<string, AutoLoopRequirement>();
let proxyStatus = 200;
let loop: ReturnType<typeof createAutoLoop>;

const requirementRecord = (id: string) => requirements.get(id) ?? null;

/** 检查点夹具：默认三件齐全（本轮 0）；硬闸用例按需删/改轮次。 */
const checkpoint = (kind: RequirementCheckpointKind, round = 0): RequirementCheckpoint => ({
  kind,
  ref: `/data/requirements/checkpoints/req_auto/${kind}.md`,
  round,
  at: "2026-12-31T00:00:00.000Z",
  by: "Claude Code",
  bytes: 120,
});
const allCheckpoints = (round = 0): RequirementCheckpoint[] => [checkpoint("spec"), checkpoint("self-test", round), checkpoint("standards", round)];
const setCheckpoints = (checkpoints: RequirementCheckpoint[], changes: { no: number }[] = []) => {
  const current = requirements.get("req_auto")!;
  requirements.set("req_auto", { ...current, checkpoints, changes });
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plannotator-auto-loop-"));
  events.length = 0;
  stopped.length = 0;
  proxied.length = 0;
  proxyStatus = 200;
  requirements = new Map([
    [
      "req_auto",
      {
        title: "导出报表",
        mode: "auto",
        notes: "## 验收标准\n- 十万行不出错",
        checkpoints: allCheckpoints(),
        deliverables: [
          { id: "dlv_1", kind: "checklist" },
          { id: "dlv_doc", kind: "design-doc" },
        ],
      },
    ],
    ["req_review", { title: "还在审核档", mode: "review", notes: "" }],
  ]);
  loop = createAutoLoop({
    dir: join(root, "requirements"),
    requirementOf: requirementRecord,
    stopSessions: async (requirement, reason) => stopped.push({ requirement, reason }),
    record: (event) => events.push({ kind: event.kind, summary: event.summary, requirement: event.subject.requirement }),
    fetchImpl: (async (url: unknown, init?: { body?: unknown }) => {
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      proxied.push({ url: String(url), body });
      return new Response(proxyStatus === 200 ? "{}" : "no", { status: proxyStatus });
    }) as typeof fetch,
  });
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("审阅报名", () => {
  test("auto 卡：造 pending 审阅 + 管家任务事件 + 计划全文落文件", () => {
    const made = loop.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan", planText: "# 计划\n分三步" });
    expect(made.reviewId).toMatch(/^arv_/);
    expect(loop.pending("req_auto")).toHaveLength(1);
    expect(loop.pending("req_auto")[0]!.planServerUrl).toBe("http://127.0.0.1:6101");
    const task = events.find((event) => event.kind === "auto.review.requested")!;
    expect(task.summary).toContain("自动档审阅任务");
    expect(task.summary).toContain("review-verdict");
    const plansDir = join(root, "requirements", "auto-reviews");
    const files = readdirSync(plansDir);
    expect(files).toHaveLength(1);
    expect(readFileSync(join(plansDir, files[0]!), "utf8")).toContain("分三步");
  });
  test("非 auto 卡拒绝报名；不存在的需求拒绝", () => {
    expect(() => loop.requestPlanReview({ requirement: "req_review" })).toThrow(/不在自动档/);
    expect(() => loop.requestPlanReview({ requirement: "req_gone" })).toThrow(/没有需求/);
  });
});

describe("事件契约（owner 2026-12-31 复盘回归）", () => {
  test("自动档事件能被真 butlerEvents.record(ingest) 接住：subject/dedupe/level 与 ButlerEvent 对得上", () => {
    const ev = createButlerEvents({ dir: join(root, "butler-real") } as never);
    const real = createAutoLoop({
      dir: join(root, "requirements-real"),
      requirementOf: requirementRecord,
      record: (event) => ev.record(event),
    });
    expect(() => real.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan", planText: "# 计划" })).not.toThrow();
    // 进得了真 ingest：台账里能看到这条需求（ingest 真正执行过，而不是半路抛错）
    expect(ev.ledger("req_auto")).not.toBeNull();
  });
});

describe("管家裁决", () => {
  test("通过：代理 /api/approve（带 session）+ 连败清零", async () => {
    const made = loop.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan" });
    loop.verdict; // touch
    const result = await loop.verdict({ reviewId: made.reviewId, decision: "approved", feedback: "计划可行" });
    expect(result.streak).toBe(0);
    expect(proxied).toHaveLength(1);
    expect(proxied[0]!.url).toBe("http://127.0.0.1:6101/api/approve");
    expect(proxied[0]!.body).toMatchObject({ session: "ses_plan", approved: true, feedback: "计划可行" });
    expect(loop.pending("req_auto")).toHaveLength(0);
  });
  test("打回：代理 /api/feedback + 连败计数；不带 feedback 拒绝；已裁决再裁拒", async () => {
    const made = loop.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan" });
    await expect(loop.verdict({ reviewId: made.reviewId, decision: "rejected" })).rejects.toThrow(/feedback/);
    const result = await loop.verdict({ reviewId: made.reviewId, decision: "rejected", feedback: "没覆盖分页" });
    expect(result.streak).toBe(1);
    expect(proxied[0]!.url).toBe("http://127.0.0.1:6101/api/deny");
    expect(loop.streak("req_auto")).toBe(1);
    await expect(loop.verdict({ reviewId: made.reviewId, decision: "approved" })).rejects.toThrow(/已是 rejected/);
  });
});

describe("交付验收与并发（owner 2026-12-31 复盘修复）", () => {
  test("自动验收裁决落交付物 verdict（onDeliverableVerdict）；同交付物挂起验收去重复用", async () => {
    const captured: [string, string, string, string][] = [];
    const real = createAutoLoop({
      dir: join(root, "req-dlv"),
      requirementOf: requirementRecord,
      record: () => {},
      onDeliverableVerdict: (req, dlv, decision, feedback) => captured.push([req, dlv, decision, feedback]),
    });
    const first = real.requestDeliverableReview({ requirement: "req_auto", deliverableRef: "dlv_1", summary: "报告" });
    const dup = real.requestDeliverableReview({ requirement: "req_auto", deliverableRef: "dlv_1", summary: "报告" });
    expect(dup.reviewId).toBe(first.reviewId);
    expect(real.pending("req_auto")).toHaveLength(1);
    await real.verdict({ reviewId: first.reviewId, decision: "approved" });
    expect(captured).toEqual([["req_auto", "dlv_1", "approved", ""]]);
    // 通过后同交付物再来一次 → 新 review；打回带 feedback 落 callback
    const second = real.requestDeliverableReview({ requirement: "req_auto", deliverableRef: "dlv_1", summary: "报告 v2" });
    expect(second.reviewId).not.toBe(first.reviewId);
    await real.verdict({ reviewId: second.reviewId, decision: "rejected", feedback: "缺验收截图" });
    expect(captured[1]).toEqual(["req_auto", "dlv_1", "rejected", "缺验收截图"]);
  });

  test("裁决 await 代理期间新报名落盘不丢（重新 load 再落账）；并发裁决串行", async () => {
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const seen = new Promise<void>((resolve) => (entered = resolve));
    const conc = createAutoLoop({
      dir: join(root, "req-conc"),
      requirementOf: requirementRecord,
      record: () => {},
      fetchImpl: (async () => {
        entered();
        await gate;
        return new Response("{}", { status: 200 });
      }) as typeof fetch,
    });
    const first = conc.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_a" });
    const verdictP = conc.verdict({ reviewId: first.reviewId, decision: "approved" });
    await seen;
    // 代理还挂着时来了新报名（同步写盘）
    const second = conc.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_b" });
    release();
    await verdictP;
    expect(conc.pending("req_auto").map((review) => review.id)).toEqual([second.reviewId]);
  });
});

describe("熔断", () => {
  test(`连续 ${AUTO_LOOP_BREAK_AFTER} 次打回 → 停会话 + 【等你】 + 挂起审阅收口；通过清零`, async () => {
    const first = loop.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan" });
    const second = loop.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan" });
    await loop.verdict({ reviewId: first.reviewId, decision: "rejected", feedback: "没覆盖分页" });
    expect(loop.streak("req_auto")).toBe(1);
    await loop.verdict({ reviewId: second.reviewId, decision: "rejected", feedback: "没考虑权限" });
    expect(loop.streak("req_auto")).toBe(2);
    // 一次通过清零
    const third = loop.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan" });
    await loop.verdict({ reviewId: third.reviewId, decision: "approved" });
    expect(loop.streak("req_auto")).toBe(0);
    // 再连打三次 → 熔断
    for (let index = 0; index < AUTO_LOOP_BREAK_AFTER; index += 1) {
      const review = loop.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan" });
      await loop.verdict({ reviewId: review.reviewId, decision: "rejected", feedback: `第 ${index + 1} 处问题` });
    }
    expect(loop.streak("req_auto")).toBe(0); // 熔断后清零
    expect(stopped).toHaveLength(1);
    expect(stopped[0]!.requirement).toBe("req_auto");
    expect(stopped[0]!.reason).toContain("连续 3 次");
    const blocked = events.find((event) => event.kind === "auto.blocked")!;
    expect(blocked.summary).toContain("【等你】");
    expect(loop.pending("req_auto")).toHaveLength(0);
  });
  test("escalateBlocker：管家自认不可抗力走同一熔断口", async () => {
    loop.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan" });
    await loop.escalateBlocker({ requirement: "req_auto", reason: "缺凭证，无法连客户库" });
    expect(stopped).toHaveLength(1);
    expect(stopped[0]!.reason).toContain("缺凭证");
    expect(loop.pending("req_auto")).toHaveLength(0);
    await expect(loop.escalateBlocker({ requirement: "req_auto", reason: " " })).rejects.toThrow(/原因/);
    await expect(loop.escalateBlocker({ requirement: "req_gone", reason: "x" })).rejects.toThrow(/没有需求/);
  });
});

describe("停滞看门狗（owner 2026-12-31「半途不工作了怎么办」）", () => {
  const baseDeps = (overrides: Partial<Parameters<typeof createAutoWatchdog>[0]> = {}) => ({
    autoLoop: loop,
    autoRequirements: () => [{ id: "req_auto", stage: "dev" }],
    liveOf: () => ({ sessions: 1, working: false, idleMs: 20 * 60_000 }),
    record: (event: ButlerLoopEvent) => events.push({ kind: event.kind, summary: event.summary, requirement: event.subject.requirement }),
    ...overrides,
  });

  test("停滞 → 自愈任务（含阶梯指引）；正常出活清零预算；预算烧完 → 熔断", async () => {
    events.length = 0;
    stopped.length = 0;
    const dog = createAutoWatchdog(baseDeps());
    await dog.scan();
    expect(events.filter((event) => event.kind === "auto.heal.requested")).toHaveLength(1);
    expect(events[0]!.summary).toContain("① tell-session 重推");
    // 会话恢复出活：预算清零，不再报
    events.length = 0;
    const healthy = createAutoWatchdog(baseDeps({ liveOf: () => ({ sessions: 1, working: true, idleMs: 0 }) }));
    await healthy.scan();
    expect(events.filter((event) => event.kind === "auto.heal.requested")).toHaveLength(0);
    // 预算烧完：强制熔断（停会话 + 【等你】）
    events.length = 0;
    const exhausted = createAutoWatchdog(baseDeps({ healBudget: 0 }));
    await exhausted.scan();
    expect(stopped).toHaveLength(1);
    expect(events.some((event) => event.kind === "auto.blocked" && event.summary.includes("【等你】"))).toBe(true);
    expect(loop.isBlocked("req_auto")).not.toBeNull();
  });

  test("推进闸：stage=done 或阻塞中的卡，看门狗闭嘴", async () => {
    events.length = 0;
    stopped.length = 0;
    await loop.escalateBlocker({ requirement: "req_auto", reason: "已熔断等主人" });
    events.length = 0;
    stopped.length = 0; // escalate 本身合法地停了一次；断言的是看门狗不再追加
    const blocked = createAutoWatchdog(baseDeps());
    await blocked.scan();
    expect(events.filter((event) => event.kind === "auto.heal.requested")).toHaveLength(0);
    expect(stopped).toHaveLength(0);
    const doneDog = createAutoWatchdog(baseDeps({ autoRequirements: () => [{ id: "req_auto", stage: "done" }] }));
    await doneDog.scan();
    expect(events.filter((event) => event.kind === "auto.heal.requested" || event.kind === "auto.review.overdue")).toHaveLength(0);
  });

  test("有待裁决审阅时工人是在等裁决，不算停滞（不派自愈）；审阅超时提醒限频不刷屏", async () => {
    events.length = 0;
    loop.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan" });
    // 工人 working=false、闲置 20 分钟——但挂着审阅，不能当停滞
    const dog = createAutoWatchdog(baseDeps());
    await dog.scan();
    expect(events.filter((event) => event.kind === "auto.heal.requested")).toHaveLength(0);
    // 同一 review 连扫两轮（超时窗口内）：只提醒一次，不每轮刷一条
    events.length = 0;
    const nowBase = Date.now();
    const overdue = createAutoWatchdog(baseDeps({ liveOf: () => ({ sessions: 1, working: true, idleMs: 0 }), reviewTimeoutMs: 1, now: () => nowBase + 60_000 }));
    await overdue.scan();
    await overdue.scan();
    expect(events.filter((event) => event.kind === "auto.review.overdue")).toHaveLength(1);
  });

  test("审阅超时：pending 超 10 分钟 → 提醒管家（不代裁）", async () => {
    events.length = 0;
    loop.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan" });
    // 刚报名：未超时，无提醒
    const fresh = createAutoWatchdog(baseDeps({ liveOf: () => ({ sessions: 1, working: true, idleMs: 0 }) }));
    await fresh.scan();
    expect(events.filter((event) => event.kind === "auto.review.overdue")).toHaveLength(0);
    // 超时：提醒
    events.length = 0;
    const overdue = createAutoWatchdog(baseDeps({ liveOf: () => ({ sessions: 1, working: true, idleMs: 0 }), reviewTimeoutMs: 1, now: () => Date.now() + 60_000 }));
    await overdue.scan();
    expect(events.filter((event) => event.kind === "auto.review.overdue")).toHaveLength(1);
    expect(loop.pending("req_auto")).toHaveLength(1); // 只是提醒，不代裁
  });
});

describe("自动档检查点硬闸（owner 2026-12-31「工人干活的标准」）", () => {
  test("计划通过缺 spec 被拒（审阅仍挂起、不代理）；打回不拦；补交 spec 后通过", async () => {
    setCheckpoints([]);
    const made = loop.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan" });
    const task = events.find((event) => event.kind === "auto.review.requested")!;
    expect(task.summary).toContain("自动档检查点");
    expect(task.summary).toContain("spec");
    expect(task.summary).toContain("tell-session");
    await expect(loop.verdict({ reviewId: made.reviewId, decision: "approved" })).rejects.toThrow(/缺检查点.*需求规格/);
    expect(proxied).toHaveLength(0);
    expect(loop.pending("req_auto")).toHaveLength(1);
    // 打回不需要检查点（返工不用等材料）
    await loop.verdict({ reviewId: made.reviewId, decision: "rejected", feedback: "方案要补数据迁移" });
    expect(proxied[0]!.url).toBe("http://127.0.0.1:6101/api/deny");
    // 工人补交 spec 后再交一版计划 → 通过
    setCheckpoints([checkpoint("spec")]);
    const again = loop.requestPlanReview({ requirement: "req_auto", planServerUrl: "http://127.0.0.1:6101", serverSession: "ses_plan" });
    const ok = await loop.verdict({ reviewId: again.reviewId, decision: "approved" });
    expect(ok.ok).toBe(true);
    expect(proxied.at(-1)!.url).toBe("http://127.0.0.1:6101/api/approve");
  });

  test("交付验收通过要三件齐全且本轮：上一轮的 self-test/standards 算缺；补齐后 onCheckpointDeposited 叫一次 ready，再裁决通过", async () => {
    // 变更轮 R1 重开：检查点还是上一轮（round 0）的
    setCheckpoints(allCheckpoints(0), [{ no: 1 }]);
    const made = loop.requestDeliverableReview({ requirement: "req_auto", deliverableRef: "dlv_1", summary: "验收清单" });
    const task = events.find((event) => event.kind === "auto.acceptance.requested")!;
    expect(task.summary).toContain("自测用例");
    expect(task.summary).toContain("交付验收要三件齐全");
    await expect(loop.verdict({ reviewId: made.reviewId, decision: "approved" })).rejects.toThrow(/自测用例|开发规范符合性/);
    expect(proxied).toHaveLength(0);
    // 上一轮的检查点还没补齐时沉淀 spec：不含 self-test/standards 的 ready 不发
    expect(loop.onCheckpointDeposited({ requirement: "req_auto" }).ready).toEqual([]);
    // 工人按本轮重交 self-test + standards
    setCheckpoints(allCheckpoints(1), [{ no: 1 }]);
    const ready = loop.onCheckpointDeposited({ requirement: "req_auto" });
    expect(ready.ready).toEqual([made.reviewId]);
    const readyEvent = events.find((event) => event.kind === "auto.checkpoint.ready")!;
    expect(readyEvent.summary).toContain("检查点已交齐");
    expect(readyEvent.summary).toContain("act review-verdict");
    expect(readyEvent.summary).toContain("检查点原文");
    // 同一审阅只叫一次
    events.length = 0;
    expect(loop.onCheckpointDeposited({ requirement: "req_auto" }).ready).toEqual([]);
    expect(events.filter((event) => event.kind === "auto.checkpoint.ready")).toHaveLength(0);
    const ok = await loop.verdict({ reviewId: made.reviewId, decision: "approved" });
    expect(ok.ok).toBe(true);
  });

  test("设计提案（design-doc）验收只要求 spec；缺 spec 被拒，有 spec 即过", async () => {
    setCheckpoints([]);
    const made = loop.requestDeliverableReview({ requirement: "req_auto", deliverableRef: "dlv_doc", summary: "设计提案" });
    await expect(loop.verdict({ reviewId: made.reviewId, decision: "approved" })).rejects.toThrow(/需求规格/);
    setCheckpoints([checkpoint("spec")]);
    // 新报名（同交付物 pending 去重会复用原 reviewId；直接对原审阅裁决）
    const ok = await loop.verdict({ reviewId: made.reviewId, decision: "approved" });
    expect(ok.ok).toBe(true);
    expect(loop.pending("req_auto")).toHaveLength(0);
  });

  test("审核档 not 强制：onCheckpointDeposited 对审核档需求不发 ready", () => {
    requirements.set("req_doc", { title: "设计稿", mode: "review", checkpoints: [] });
    expect(loop.onCheckpointDeposited({ requirement: "req_doc" }).ready).toEqual([]);
    expect(loop.onCheckpointDeposited({ requirement: "req_gone" }).ready).toEqual([]);
  });
});
