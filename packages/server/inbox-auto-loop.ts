/**
 * 自动档回路（owner 2026-12-31 spec）：需求 mode=auto 时的自闭环审阅——
 *   计划审阅：mod-plan 子进程把审阅页报名到本模块 → 管家收到审阅任务 → 管家裁决
 *   （act: review-verdict）→ 本模块代理回审阅页的 /api/approve（通过）或 /api/feedback（打回），
 *   钩子的 PendingApproval 机制原样消费——工人下一轮 ExitPlanMode 自动放行。
 *   交付验收：request-review 在 auto 档改道（不建主人送审），管家对照验收标准验收。
 *   熔断：连续 3 次审阅不通过（计划或交付同一序列，通过即清零）或管家自认不可抗力
 *   （act: escalate-blocker）→ 停会话 + 【等你】，归档永远留给主人。
 * 状态落盘 <dataDir>/requirements/auto-loop.json（崩溃恢复挂起的审阅）。
 * 测试打本模块（不打大文件）；临时目录沙箱，不碰真实 ~/.plannotator。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface AutoLoopReview {
  id: string;
  requirement: string;
  kind: "plan" | "deliverable";
  status: "pending" | "approved" | "rejected" | "escalated";
  createdAt: string;
  /** 计划审阅页的连接信息（verdict 代理目标；交付验收无页面，为空）。 */
  planServerUrl?: string;
  serverSession?: string;
  feedback?: string;
  decidedAt?: string;
  decidedBy?: string;
}

interface AutoLoopFile {
  v: 1;
  reviews: Record<string, AutoLoopReview>;
  /** 每需求的连续不通过计数（任一次通过清零；≥3 熔断）。 */
  streaks: Record<string, number>;
  /** 阻塞记账（owner 2026-12-31「熔断=阻塞，看门狗不再推进」）：熔断/不可抗力时写入；
   *  主人意志落地（record-change 重开 / 拨档 / set-stage 推进）时解除。 */
  blocked: Record<string, { reason: string; at: string }>;
}

/** 熔断阈值：连续 3 次审阅不通过（owner 2026-12-31 定案）。 */
export const AUTO_LOOP_BREAK_AFTER = 3;

export class AutoLoopError extends Error {
  constructor(public code: "not_found" | "validation_error" | "already_decided" | "proxy_failed", message: string) {
    super(message);
  }
}

export interface AutoLoopOptions {
  /** 状态根：<dataDir>/requirements（auto-loop.json 落在其下）。 */
  dir: string;
  /** 需求读取（任务文案与档位/标准校验用）；需求不存在返回 null。 */
  requirementOf: (id: string) => AutoLoopRequirement | null;
  /** 熔断时停掉该需求的会话（stop-session 执行体；缺了只发事件不停）。 */
  stopSessions?: (requirement: string, reason: string) => Promise<void>;
  /** 管家的事件面（任务下发/裁决留痕/熔断升级都走它进台账与唤醒）。 */
  record: (event: ButlerLoopEvent) => void;
  now?: () => number;
  fetchImpl?: typeof fetch;
}

/** 与 inbox-butler-events 的 ButlerEvent 形状对齐的最小事件面（免类型循环依赖）。 */
export interface ButlerLoopEvent {
  id: string;
  at: string;
  domain: "requirement";
  kind: string;
  level: "notify" | "silent";
  actor: string;
  summary: string;
  requirement?: string;
}

export interface AutoLoop {
  /** 计划审阅报名（mod-plan 子进程在 auto 档调）：造 pending 审阅 + 给管家派任务。 */
  requestPlanReview(input: { requirement: string; session?: string; planServerUrl?: string; serverSession?: string; planText?: string }): { reviewId: string };
  /** 交付验收报名（request-review 在 auto 档改道的落点）。 */
  requestDeliverableReview(input: { requirement: string; deliverableRef: string; summary: string }): { reviewId: string };
  /** 管家裁决（act: review-verdict 的执行体）：代理回审阅页 + 熔断计数。 */
  verdict(input: { reviewId: string; decision: "approved" | "rejected"; feedback?: string; by?: string }): Promise<{ ok: true; reviewId: string; streak: number }>;
  /** 管家自认不可抗力（act: escalate-blocker 的执行体）：停会话 + 【等你】。 */
  escalateBlocker(input: { requirement: string; reason: string; by?: string }): Promise<{ ok: true }>;
  pending(requirement: string): AutoLoopReview[];
  streak(requirement: string): number;
  /** 阻塞记账（看门狗的推进闸：阻塞中的卡不自愈不催办，球在主人手里）。 */
  isBlocked(requirement: string): { reason: string; at: string } | null;
  /** 解除阻塞（主人意志落地：record-change 重开 / 拨档 / set-stage 推进）。 */
  clearBlocked(requirement: string): void;
  /** 工单档案的「自动档运作」数据：档位 + 挂起审阅 + 连败 + 阻塞 + 裁决记录（新→旧）。 */
  stateOf(requirement: string): {
    mode: "auto" | "review";
    streak: number;
    blocked: { reason: string; at: string } | null;
    reviews: AutoLoopReview[];
  } | null;
}

const emptyState = (): AutoLoopFile => ({ v: 1, reviews: {}, streaks: {}, blocked: {} });

export function createAutoLoop(options: AutoLoopOptions): AutoLoop {
  const now = options.now ?? Date.now;
  const fetchImpl = options.fetchImpl ?? fetch;
  const file = join(options.dir, "auto-loop.json");

  const load = (): AutoLoopFile => {
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8")) as AutoLoopFile;
      if (parsed && parsed.v === 1 && parsed.reviews && parsed.streaks) return { ...emptyState(), ...parsed, blocked: parsed.blocked ?? {} };
    } catch {
      /* 首次或损坏：空表起家。 */
    }
    return emptyState();
  };
  const save = (state: AutoLoopFile): void => {
    try {
      if (!existsSync(options.dir)) mkdirSync(options.dir, { recursive: true, mode: 0o700 });
      writeFileSync(file, `${JSON.stringify(state, null, 1)}\n`, { mode: 0o600 });
    } catch {
      /* 状态盘写失败不致命：内存态照常走完本轮（重启后丢审阅历史，不丢裁决）。 */
    }
  };

  const eventId = () => `evt_auto_${now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const reviewId = () => `arv_${now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const event = (req: string, kind: string, summary: string, level: "notify" | "silent" = "notify"): ButlerLoopEvent => ({
    id: eventId(),
    at: new Date(now()).toISOString(),
    domain: "requirement",
    kind,
    level,
    actor: "system",
    summary,
    requirement: req,
  });

  const requestReview = (kind: "plan" | "deliverable", input: { requirement: string; session?: string; planServerUrl?: string; serverSession?: string; planText?: string; deliverableRef?: string; summary?: string }): { reviewId: string } => {
    const record = options.requirementOf(input.requirement);
    if (!record) throw new AutoLoopError("not_found", `没有需求 ${input.requirement}。`);
    if (record.mode !== "auto") throw new AutoLoopError("validation_error", `需求 ${input.requirement} 不在自动档（mode=${record.mode ?? "review"}）。`);
    const state = load();
    const id = reviewId();
    state.reviews[id] = {
      id,
      requirement: input.requirement,
      kind,
      status: "pending",
      createdAt: new Date(now()).toISOString(),
      ...(input.planServerUrl ? { planServerUrl: input.planServerUrl } : {}),
      ...(input.serverSession ? { serverSession: input.serverSession } : {}),
    };
    save(state);
    // 计划全文落成文件（管家审阅读它；审阅页给主人围观用）。
    let planPath: string | undefined;
    if (input.planText?.trim()) {
      try {
        const plansDir = join(options.dir, "auto-reviews");
        if (!existsSync(plansDir)) mkdirSync(plansDir, { recursive: true, mode: 0o700 });
        planPath = join(plansDir, `${id}.plan.md`);
        writeFileSync(planPath, input.planText, { mode: 0o600 });
      } catch {
        planPath = undefined;
      }
    }
    const criteria = /##\s*验收标准([\s\S]*?)(?=\n## |\s*$)/.exec(record.notes ?? "")?.[1]?.trim();
    options.record(event(
      input.requirement,
      kind === "plan" ? "auto.review.requested" : "auto.acceptance.requested",
      kind === "plan"
        ? `自动档审阅任务（${id}）：审这版计划${planPath ? `（计划全文：${planPath}）` : ""}。需求《${record.title}》，验收标准在卡片「验收标准」段。读计划后用 act review-verdict 裁决（decision: approved/rejected + feedback，打回必须带改什么）。`
        : `自动档验收任务（${id}）：验收交付物 ${input.deliverableRef ?? ""}（${input.summary ?? ""}）。对照卡片「验收标准」，用 act review-verdict 裁决。${criteria ? `标准摘要：${criteria.slice(0, 200)}` : ""}`,
    ));
    return { reviewId: id };
  };

  /** 裁决代理：通过/打回走审阅页同款端点（工人钩子的 PendingApproval 原样消费）。 */
  const proxyDecision = async (review: AutoLoopReview, decision: "approved" | "rejected", feedback: string): Promise<void> => {
    if (!review.planServerUrl || !review.serverSession) return;
    const endpoint = decision === "approved" ? "/api/approve" : "/api/feedback";
    try {
      const response = await fetchImpl(`${review.planServerUrl.replace(/\/$/, "")}${endpoint}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ session: review.serverSession, feedback, annotations: [], approved: decision === "approved" }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
    } catch (error) {
      throw new AutoLoopError("proxy_failed", `裁决代理失败（${endpoint}）：${error instanceof Error ? error.message : String(error)}——审阅页可能已关闭，工人会话或需手动处理。`);
    }
  };

  const escalate = async (input: { requirement: string; reason: string; by?: string }): Promise<{ ok: true }> => {
    const record = options.requirementOf(input.requirement);
    const title = record?.title ?? input.requirement;
    const state = load();
    const wasBlocked = state.blocked[input.requirement] != null;
    // 该需求所有挂起审阅一并收口（会话都停了，审阅无人裁决）。
    for (const review of Object.values(state.reviews)) {
      if (review.requirement === input.requirement && review.status === "pending") {
        review.status = "escalated";
        review.decidedAt = new Date(now()).toISOString();
        review.decidedBy = input.by ?? "熔断";
        review.feedback = input.reason;
      }
    }
    state.streaks[input.requirement] = 0;
    // 阻塞记账：球交到主人手里，看门狗从此闭嘴（解除靠主人意志落地，见 clearBlocked 的接线）。
    state.blocked[input.requirement] = { reason: input.reason, at: new Date(now()).toISOString() };
    save(state);
    if (!wasBlocked) {
      await options.stopSessions?.(input.requirement, input.reason);
      options.record(event(
        input.requirement,
        "auto.blocked",
        `【等你】自动档熔断：《${title}》——${input.reason}。会话已停，等您裁决（改规格/换路/拨回审核档/放弃）。`,
      ));
    }
    return { ok: true };
  };

  return {
    requestPlanReview: (input) => requestReview("plan", input),
    requestDeliverableReview: (input) => requestReview("deliverable", input),

    verdict: async (input) => {
      const state = load();
      const review = state.reviews[input.reviewId];
      if (!review) throw new AutoLoopError("not_found", `没有审阅 ${input.reviewId}。`);
      if (review.status !== "pending") throw new AutoLoopError("already_decided", `审阅 ${input.reviewId} 已是 ${review.status}。`);
      const feedback = (input.feedback ?? "").trim();
      if (input.decision === "rejected" && !feedback) throw new AutoLoopError("validation_error", "打回必须带 feedback（工人要知道改什么）。");
      await proxyDecision(review, input.decision, feedback);
      review.status = input.decision;
      review.feedback = feedback || undefined;
      review.decidedAt = new Date(now()).toISOString();
      review.decidedBy = input.by ?? "管家";
      const streak = input.decision === "rejected" ? (state.streaks[review.requirement] ?? 0) + 1 : 0;
      state.streaks[review.requirement] = streak;
      save(state);
      options.record(event(
        review.requirement,
        "auto.review.verdict",
        input.decision === "approved"
          ? `自动档审阅通过（${input.reviewId}，${review.kind}）${feedback ? `：${feedback.slice(0, 120)}` : ""}`
          : `自动档审阅打回（${input.reviewId}，${review.kind}，连续第 ${streak} 次）：${feedback.slice(0, 160)}`,
        "silent",
      ));
      if (streak >= AUTO_LOOP_BREAK_AFTER) {
        await escalate({ requirement: review.requirement, reason: `连续 ${streak} 次审阅不通过（最后一次：${feedback.slice(0, 120)}）`, by: "熔断" });
      }
      return { ok: true, reviewId: input.reviewId, streak };
    },

    escalateBlocker: async (input) => {
      const record = options.requirementOf(input.requirement);
      if (!record) throw new AutoLoopError("not_found", `没有需求 ${input.requirement}。`);
      if (!input.reason.trim()) throw new AutoLoopError("validation_error", "不可抗力声明必须带原因（卡在哪/缺什么/试过什么）。");
      return await escalate({ ...input, by: input.by ?? "管家" });
    },

    pending: (requirement) => Object.values(load().reviews).filter((review) => review.requirement === requirement && review.status === "pending"),
    streak: (requirement) => load().streaks[requirement] ?? 0,
    isBlocked: (requirement) => load().blocked[requirement] ?? null,
    stateOf: (requirement) => {
      const record = options.requirementOf(requirement);
      if (!record) return null;
      const state = load();
      return {
        mode: record.mode ?? "review",
        streak: state.streaks[requirement] ?? 0,
        blocked: state.blocked[requirement] ?? null,
        reviews: Object.values(state.reviews).filter((review) => review.requirement === requirement).reverse(),
      };
    },
    clearBlocked: (requirement) => {
      const state = load();
      if (state.blocked[requirement] !== undefined) {
        delete state.blocked[requirement];
        save(state);
      }
    },
  };
}

/** 看门狗（owner 2026-12-31 spec「工人半途不工作了怎么办」）：auto 卡的停滞自愈引擎——
 *  扫描条件 mode=auto && stage≠done && 未阻塞（阻塞中的卡球在主人手里，看门狗闭嘴）；
 *  会话闲置超阈值或全死 → 唤醒管家给自愈任务（①tell-session 重推 ②重开会话 ③不可恢复
 *  escalate-blocker）；同一张卡自愈预算烧完 → 强制熔断；pending 审阅超时 → 重复提醒管家
 *  （裁决永远管家自己下，绝不代裁）。 */
export function createAutoWatchdog(options: {
  autoLoop: AutoLoop;
  /** auto 档且未归档的需求（id + stage）。 */
  autoRequirements: () => { id: string; stage: string }[];
  /** 名下会话实况（live 由台账运行时算出；null = 没有活会话）。 */
  liveOf: (requirement: string) => { sessions: number; working: boolean; idleMs: number | null } | null;
  record: (event: ButlerLoopEvent) => void;
  scanMs?: number;
  stallMs?: number;
  healBudget?: number;
  reviewTimeoutMs?: number;
  now?: () => number;
}): { start(): void; stop(): void; scan(): Promise<void> } {
  const scanMs = options.scanMs ?? 5 * 60_000;
  const stallMs = options.stallMs ?? 15 * 60_000;
  const healBudget = options.healBudget ?? 2;
  const reviewTimeoutMs = options.reviewTimeoutMs ?? 10 * 60_000;
  const now = options.now ?? Date.now;
  const healSpent = new Map<string, number>();
  let timer: ReturnType<typeof setInterval> | null = null;

  const scan = async (): Promise<void> => {
    try {
      for (const requirement of options.autoRequirements()) {
        if (requirement.stage === "done") continue;
        if (options.autoLoop.isBlocked(requirement.id)) continue;
        const live = options.liveOf(requirement.id);
        const stalled = live == null || live.sessions === 0 || (live.working !== true && (live.idleMs ?? 0) > stallMs);
        if (!stalled) {
          healSpent.delete(requirement.id);
          continue;
        }
        const spent = healSpent.get(requirement.id) ?? 0;
        if (spent >= healBudget) {
          healSpent.delete(requirement.id);
          await options.autoLoop.escalateBlocker({
            requirement: requirement.id,
            reason: `工人停滞（闲置超 ${Math.round(stallMs / 60_000)} 分钟），已自愈 ${healBudget} 次仍不推进`,
            by: "看门狗",
          });
          continue;
        }
        healSpent.set(requirement.id, spent + 1);
        options.record({
          id: `evt_autowd_${now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          at: new Date(now()).toISOString(),
          domain: "requirement",
          kind: "auto.heal.requested",
          level: "notify",
          actor: "system",
          summary: `自动档自愈任务（第 ${spent + 1}/${healBudget} 次）：《${requirement.id}》的会话已停滞。请按阶梯处理：① tell-session 重推一次（停了的会话能点火复活）；② 重推仍不动就重开会话续做（带上下文）；③ 不可恢复就 act escalate-blocker 声明不可抗力。处理完会话正常出活后本任务自动消。`,
          requirement: requirement.id,
        });
      }
      // 审阅超时：pending 超 10 分钟无裁决 → 提醒管家（每轮提醒一次，裁决永远管家自己下）。
      const due = now() - reviewTimeoutMs;
      for (const requirement of options.autoRequirements()) {
        for (const review of options.autoLoop.pending(requirement.id)) {
          if (Date.parse(review.createdAt) < due) {
            options.record({
              id: `evt_autort_${now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
              at: new Date(now()).toISOString(),
              domain: "requirement",
              kind: "auto.review.overdue",
              level: "notify",
              actor: "system",
              summary: `自动档审阅超时（${review.id}，${review.kind}）：还挂着没裁决——工人正在等。请尽快 act review-verdict。`,
              requirement: requirement.id,
            });
          }
        }
      }
    } catch {
      /* 扫描失败静默：下轮再扫，绝不因看门狗把服务打挂。 */
    }
  };

  return {
    start() {
      if (timer) return;
      timer = setInterval(scan, scanMs);
      void scan();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
    /** 测试直调：跑一轮扫描。 */
    scan,
  };
}

/** 需求读取的最小形状（免类型循环依赖；requirements.ts 的 Requirement 是结构超集）。 */
export interface AutoLoopRequirement {
  title: string;
  mode?: "auto" | "review";
  notes?: string;
}
