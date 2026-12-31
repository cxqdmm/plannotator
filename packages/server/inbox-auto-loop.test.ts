/**
 * 自动档回路（owner 2026-12-31 spec）的模块契约：审阅报名（计划/交付）、管家裁决
 * （代理回审阅页 + 熔断计数）、不可抗力熔断。临时目录沙箱，不碰真实 ~/.plannotator。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AUTO_LOOP_BREAK_AFTER, createAutoLoop, createAutoWatchdog, type AutoLoopRequirement } from "./inbox-auto-loop";

let root = "";
const events: { kind: string; summary: string; requirement?: string }[] = [];
const stopped: { requirement: string; reason: string }[] = [];
const proxied: { url: string; body: Record<string, unknown> }[] = [];
let requirements = new Map<string, AutoLoopRequirement>();
let proxyStatus = 200;
let loop: ReturnType<typeof createAutoLoop>;

const requirementRecord = (id: string) => requirements.get(id) ?? null;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plannotator-auto-loop-"));
  events.length = 0;
  stopped.length = 0;
  proxied.length = 0;
  proxyStatus = 200;
  requirements = new Map([
    ["req_auto", { title: "导出报表", mode: "auto", notes: "## 验收标准\n- 十万行不出错" }],
    ["req_review", { title: "还在审核档", mode: "review", notes: "" }],
  ]);
  loop = createAutoLoop({
    dir: join(root, "requirements"),
    requirementOf: requirementRecord,
    stopSessions: async (requirement, reason) => stopped.push({ requirement, reason }),
    record: (event) => events.push({ kind: event.kind, summary: event.summary, requirement: event.requirement }),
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
    expect(proxied[0]!.url).toBe("http://127.0.0.1:6101/api/feedback");
    expect(loop.streak("req_auto")).toBe(1);
    await expect(loop.verdict({ reviewId: made.reviewId, decision: "approved" })).rejects.toThrow(/已是 rejected/);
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
    record: (event: { kind: string; summary: string; requirement?: string }) => events.push(event),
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
