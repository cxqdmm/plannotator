/**
 * 管家 · 需求上下文（owner 2026-12-15「两层模型」）：
 *
 *   第一层 归属：事件/消息/会话 → 需求 id（由事件面事件自带的 subject，或线程→需求索引解析；本模块不做归属）。
 *   第二层 需求即上下文容器：给一个 req，**从第一手数据现算**一份上下文——
 *     需求记录（阶段/变更/卡锁）、交付物（含 `dlv_…` id、裁决、待批送审单）、挂着的审批、
 *     活会话、台账的待办/最近进展/上次回顾。不另存一份会漂移的副本。
 *
 * 所有叫醒管家的地方（事件组批处理、回顾包）都喂/带这份上下文：模型处理一条需求消息时
 * 直接看到「这个交付物已经存在、id 是多少、有没有待批」——不再需要自己去读台账文件找 id，
 * 也就不会把 annotate-deliverable 当取 id 的工具（重复交付物/重复审批的根因）。
 *
 * 交付物裁决是读侧从需求事件算出来的（store.get 给的是原始记录，不含 verdict）；这里按
 * 与工坊相同的口径（say / field=审阅裁决 / from=交付物 id）现算。
 */
import {
  DELIVERABLE_KIND_LABELS,
  REQUIREMENT_CHECKPOINT_LABELS,
  REQUIREMENT_PRIORITIES,
  requirementStageLabel,
  type Requirement,
  type RequirementEvent,
} from "@plannotator/core/requirements-types";
import {
  checkpointDueOf,
  checkpointStatesOf,
  missingCheckpoints,
  type CheckpointDue,
  type CheckpointState,
  type PendingReviewShape,
} from "@plannotator/core/requirement-checkpoints";

export type ContextVerdict = "approved" | "annotated" | "ignored" | null;

export interface ContextDeliverable {
  id: string;
  title: string;
  kind: string;
  kindLabel: string;
  ref: string;
  by: string | null;
  created_at: string;
  verdict: ContextVerdict;
  thread: string | null;
  /** 挂着待批的 request-review 审批 id（没有为 null）。 */
  pendingReview: string | null;
}

export interface ContextApproval {
  id: string;
  action: string;
  title: string;
  summary?: string;
  requested_at: string;
  /** 审批挂在哪张需求上（detail.requirement）。 */
  requirement?: string | null;
  /** request-review 的交付物 id（detail.deliverable）。 */
  deliverable?: string | null;
}

export interface ContextSession {
  session: string;
  host: string;
  busy: boolean | null;
  label: string | null;
}

export interface ContextLedger {
  timeline?: readonly { at: string; summary: string; kind?: string }[];
  review?: { decision: string; why?: string; checkpoint?: string; at: string } | null;
  todos?: { on_person?: readonly string[]; on_session?: readonly string[]; on_butler?: readonly string[] };
}

/** 对账台账待办用的现况事实（owner 2026-12-15「台账等你会一直存在」）。 */
export interface LedgerTodoFacts {
  /** 交付物（verdict 已由事件现算）：null = 未裁决。 */
  deliverables: readonly { verdict: ContextVerdict; pendingReview: string | null }[];
  /** 当前活会话（busy：true 在出活 / false 闲置 / null 未知）。 */
  sessions: readonly { busy: boolean | null }[];
  /** 台账时间线（按时间序；旧记录可能缺 kind/at）。 */
  timeline?: readonly { at?: string; kind?: string; summary?: string }[];
  /** 最近一次回顾时间（没有为 null）。 */
  lastReviewAt?: string | null;
  /** 需求当前阶段（owner 2026-12-19「大洪荒漂流案」）：done 后旧「回答：」待办是幽灵欠账。 */
  stage?: string | null;
}

/** 台账待办和现况对账：台账只记历史事件，很多后续事件没清它 → 读取时按现况剔掉
 *  已经过时的条目（会话失败已恢复、会话已停、批注待办已继续、过期的提醒…）。
 *  纯函数、不改入参；changed 告诉调用方要不要把清理结果写回台账。 */
export function reconcileLedgerTodos(
  todos: { on_person?: readonly string[]; on_session?: readonly string[]; on_butler?: readonly string[] } | null | undefined,
  facts: LedgerTodoFacts,
): { onPerson: string[]; onSession: string[]; onButler: string[]; changed: boolean } {
  const rawPerson = [...(todos?.on_person ?? [])];
  const rawSession = [...(todos?.on_session ?? [])];
  const rawButler = [...(todos?.on_butler ?? [])];
  const timeline = facts.timeline ?? [];
  const lastKind = (...kinds: string[]): number => {
    let found = -1;
    timeline.forEach((entry, index) => {
      if (entry.kind && kinds.includes(entry.kind)) found = index;
    });
    return found;
  };
  const lastStart = Math.max(lastKind("session.started"), lastKind("session.working"), lastKind("session.ended"));
  const lastFail = lastKind("session.failed");
  // 失败之后又有会话启动/干活/结束，或眼下就有活会话 → 失败已翻篇。
  const sessionRecovered = facts.sessions.length > 0 || (lastStart >= 0 && lastStart > lastFail);
  const lastVerdict = lastKind("requirement.verdict");
  const workAfterVerdict =
    lastVerdict >= 0 &&
    timeline.some((entry, index) =>
      index > lastVerdict &&
      (entry.kind === "session.started" ||
        entry.kind === "session.working" ||
        entry.kind === "requirement.delivered" ||
        entry.kind === "requirement.changed" ||
        entry.kind === "thread.person_message"),
    );
  const anyBusy = facts.sessions.some((session) => session.busy === true);
  const lastActive = Math.max(lastKind("session.started"), lastKind("session.working"));
  const lastEnded = lastKind("session.ended");
  const lastEndedAt = [...timeline].reverse().find((entry) => entry.kind === "session.ended")?.at ?? null;
  const reviewAfterEnded = Boolean(
    facts.lastReviewAt && lastEndedAt && (Date.parse(facts.lastReviewAt) || 0) > (Date.parse(lastEndedAt) || 0),
  );

  const onPerson = rawPerson.filter((item) => {
    if (item.startsWith("处理失败的会话：")) return !sessionRecovered;
    if (item.startsWith("看批注并决定下一步：")) return !(workAfterVerdict || anyBusy);
    // 交付已全部有结论（已批准/已退回/已忽略）→ 旧的「审阅：…」待办退场，不再挂账。
    if (item.startsWith("审阅：") && facts.deliverables.length > 0 && facts.deliverables.every((entry) => entry.verdict !== null)) return false;
    // 需求已完成 → 旧「回答：…」待办是幽灵欠账（owner 2026-12-19 大洪荒漂流案）：worker 提问
    // 挂过账，随后主人批准结项、worker 自评「不阻塞」收工——问题球没了、没人再等答案，只剩
    // 台账里两条「等你」吓唬人（档案看起来像卡住）。主人想答随时在线程回，不再记账。
    if (item.startsWith("回答：") && facts.stage === "done") return false;
    return true;
  });
  const onSession = rawSession.filter((item) => {
    if (item.endsWith("：会话正在干活")) return anyBusy;
    if (item.endsWith("：按批准的方向继续")) return !(workAfterVerdict || anyBusy);
    return true;
  });
  const onButler = rawButler.filter((item) => {
    // 旧版交付时记的催盯提醒：现算的「给 dlv 挂 request-review / 挂着的审批」已经覆盖，剔掉。
    if (item.startsWith("盯着这份交付物的裁决")) return false;
    if (item.startsWith("看看会话结束时")) return !(lastActive > lastEnded || reviewAfterEnded || anyBusy);
    return true;
  });
  const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((value, index) => value === b[index]);
  return {
    onPerson,
    onSession,
    onButler,
    changed: !same(rawPerson, onPerson) || !same(rawSession, onSession) || !same(rawButler, onButler),
  };
}

export interface RequirementContextDeps {
  store: { get(id: string): { requirement: Requirement; events: RequirementEvent[] } | null } | null;
  /** 全部在批的审批（只读快照）。 */
  approvals: () => readonly ContextApproval[];
  /** 当前活会话（live.allLive()）。 */
  sessions: () => readonly ContextSession[];
  threadOfSession: (session: string) => string | null;
  ledger: (req: string) => ContextLedger | null;
  /** 自动档挂起的审阅（自动档回路的 pending；缺省无——判断检查点到期用）。 */
  pendingAutoReviews?: (req: string) => readonly PendingReviewShape[];
  now?: () => number;
}

export interface RequirementContext {
  req: string;
  title: string;
  stage: string;
  stageLabel: string;
  priority: string;
  priorityLabel: string;
  archived: boolean;
  cardLocked: boolean;
  changes: { total: number; open: number; items: { no: number; open: boolean; what: string }[] };
  deliverables: ContextDeliverable[];
  pendingApprovals: ContextApproval[];
  sessions: { session: string; host: string; label: string; busy: boolean | null }[];
  threads: string[];
  todos: { onPerson: string[]; onSession: string[]; onButler: string[] };
  /** 派生待办：按事实现算，不落盘、不会过期。 */
  derived: { forOwner: string[]; forButler: string[] };
  timeline: { at: string; summary: string }[];
  lastReview: ContextLedger["review"] | null;
  /** 同一 (kind, 归一化 ref) 的重复交付物（数据异常）；没有为空数组。 */
  duplicates: { key: string; ids: string[] }[];
  /** 档位（自动档才有检查点要求；审核档不强制）。 */
  mode: "auto" | "review";
  /** 自动档检查点现状（三个 kind 固定顺序；审核档只在交了时展示）。 */
  checkpoints: CheckpointState[];
  /** 当前到期要求：none 不要求 / spec 只要 spec / all 三件齐全。 */
  checkpointDue: CheckpointDue;
  /** 到期但缺（或上一轮过期）的检查点。 */
  checkpointMissing: string[];
}

/** 路径归一化（判重用的 key）：统一斜杠、去尾斜杠。 */
export function normalizeRef(ref: string): string {
  return ref.trim().replaceAll("\\", "/").replace(/\/+$/, "");
}

/** 交付物裁决读侧口径（与工坊 withWaiting 同源）：say / 审阅裁决 / from=交付物 id，后落覆盖先落。 */
export function verdictsOf(events: readonly RequirementEvent[]): Map<string, "approved" | "annotated" | "ignored"> {
  const map = new Map<string, "approved" | "annotated" | "ignored">();
  for (const event of events) {
    if (event.kind !== "say" || event.field !== "审阅裁决") continue;
    if ((event.to === "approved" || event.to === "annotated" || event.to === "ignored") && typeof event.from === "string") map.set(event.from, event.to);
  }
  return map;
}

const hhmm = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso.slice(11, 16);
  return date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false });
};

const verdictWord = (verdict: ContextVerdict): string => (verdict === "approved" ? "已批准" : verdict === "annotated" ? "已退回" : verdict === "ignored" ? "已忽略" : "待裁决");

export function createRequirementContexts(deps: RequirementContextDeps) {
  const of = (req: string): RequirementContext | null => {
    const found = deps.store?.get(req) ?? null;
    if (!found) return null;
    const { requirement, events } = found;
    const verdicts = verdictsOf(events);
    const pending = deps.approvals().filter((approval) => approval.requirement === req);
    const pendingReviewByDeliverable = new Map<string, string>();
    for (const approval of pending) {
      if (approval.action === "request-review" && typeof approval.deliverable === "string" && approval.deliverable) {
        pendingReviewByDeliverable.set(approval.deliverable, approval.id);
      }
    }
    const deliverables: ContextDeliverable[] = (requirement.deliverables ?? []).map((entry) => {
      const verdict = verdicts.get(entry.id) ?? (entry.verdict as ContextVerdict | undefined) ?? null;
      return {
        id: entry.id,
        title: entry.title?.trim() || entry.ref.split(/[\\/]/).pop() || entry.id,
        kind: entry.kind,
        kindLabel: DELIVERABLE_KIND_LABELS[entry.kind] ?? entry.kind,
        ref: entry.ref,
        by: entry.by ?? null,
        created_at: entry.created_at,
        verdict,
        thread: entry.thread ?? null,
        pendingReview: pendingReviewByDeliverable.get(entry.id) ?? null,
      };
    });

    // 重复 ref 检测（数据异常：同一材料被登记多次）。
    const byRef = new Map<string, string[]>();
    for (const entry of deliverables) {
      const key = `${entry.kind}:${normalizeRef(entry.ref)}`;
      const ids = byRef.get(key) ?? [];
      ids.push(entry.id);
      byRef.set(key, ids);
    }
    const duplicates = [...byRef.entries()].filter(([, ids]) => ids.length > 1).map(([key, ids]) => ({ key, ids }));

    const threads = [...(requirement.threads ?? [])];
    const threadSet = new Set(threads);
    const sessions = deps.sessions()
      .map((sessionNow) => {
        const thread = deps.threadOfSession(sessionNow.session);
        return thread && threadSet.has(thread) ? { thread, session: sessionNow } : null;
      })
      .filter((entry): entry is { thread: string; session: ContextSession } => entry !== null)
      .map(({ session: sessionNow }) => ({
        session: sessionNow.session,
        host: sessionNow.host,
        label: sessionNow.label ?? `会话 ${sessionNow.session.slice(0, 8)}`,
        busy: sessionNow.busy,
      }));

    const ledger = deps.ledger(req);
    // 台账待办先按现况对账（剔掉过时的失败/提醒/已继续的批注待办…）；「审阅：」类不在这儿
    // 重复展示——下面 derived.forOwner 会按未裁决交付物现算成精确的「等审批 / 待裁决」。
    const reconciled = reconcileLedgerTodos(ledger?.todos, {
      deliverables: deliverables.map((entry) => ({ verdict: entry.verdict, pendingReview: entry.pendingReview })),
      sessions,
      timeline: ledger?.timeline ?? [],
      lastReviewAt: ledger?.review?.at ?? null,
      stage: requirement.stage,
    });
    const todos = {
      onPerson: reconciled.onPerson.filter((item) => !item.startsWith("审阅：")),
      onSession: reconciled.onSession,
      onButler: reconciled.onButler,
    };
    const derived = { forOwner: [] as string[], forButler: [] as string[] };
    for (const entry of deliverables) {
      if (entry.verdict !== null) continue;
      if (entry.pendingReview) derived.forOwner.push(`等审批：${entry.title}（${entry.id}｜审批 ${entry.pendingReview}）`);
      else {
        derived.forOwner.push(`待裁决：${entry.title}（${entry.id}）`);
        derived.forButler.push(`给 ${entry.id}《${entry.title}》挂 request-review（deliverable 传 ${entry.id}）`);
      }
    }
    for (const duplicate of duplicates) {
      derived.forButler.push(`同一 ref 重复交付物 ${duplicate.ids.join(" / ")} —— 不要为重复件再登记或送审`);
    }

    const changes = requirement.changes ?? [];
    // 阶段与实况的出入（owner 2026-12-18「状态不会变」→「不写死映射，让厂长推理」）：
    // 只陈述事实落差、不指定目标阶段——推不推、推到哪由管家按这单的实际进程判断
    // （set-stage 直接允许档：不出审批卡、不出【等你】）。此前中间阶段无人认领、收敛
    // 启发式又把中间批准当终局，单子才会「需求设计 → 已完成」两头跳。
    if (requirement.archived_at == null && requirement.stage !== "done") {
      const anyPending = deliverables.some((entry) => entry.verdict === null);
      const latest = deliverables[0] ?? null;
      const openChanges = changes.some((change) => change.open);
      const working = sessions.some((session) => session.busy === true);
      const mismatches: string[] = [];
      if (requirement.stage === "design" && anyPending) mismatches.push("有材料在等裁决");
      if ((requirement.stage === "design" || requirement.stage === "design-review") && latest?.verdict === "approved" && (openChanges || working)) {
        mismatches.push(`最新交付《${latest.title}》已批准且这单还在干活/返工`);
      }
      if (latest?.kind === "checklist" && latest.verdict === null && requirement.stage !== "qa" && requirement.stage !== "code-review") {
        mismatches.push(`验收清单《${latest.title}》在等裁决`);
      }
      if (mismatches.length > 0) {
        derived.forButler.push(`阶段与实况可能有出入（阶段＝${requirementStageLabel(requirement.stage)}）：${mismatches.join("；")}——要不要 set-stage、推到哪，由您按这单的实际进程推理（没有固定映射；直接允许档，不算打扰）`);
      }
    }
    // 自动档检查点（owner 2026-12-31「工人干活的标准」）：到期缺件 → 管家待办：tell-session 向工人要。
    const mode: "auto" | "review" = requirement.mode === "auto" ? "auto" : "review";
    const checkpointDue = checkpointDueOf(requirement, { pending: deps.pendingAutoReviews?.(req) ?? [] });
    const checkpoints = checkpointStatesOf(requirement);
    const checkpointMissing = missingCheckpoints(requirement, checkpointDue);
    if (checkpointDue !== "none" && checkpointMissing.length > 0) {
      const labels = checkpointMissing.map((kind) => `${REQUIREMENT_CHECKPOINT_LABELS[kind as keyof typeof REQUIREMENT_CHECKPOINT_LABELS] ?? kind}（${kind}）`).join("、");
      derived.forButler.push(
        `自动档检查点缺：${labels}（${checkpointDue === "all" ? "交付验收要三件齐全" : "计划通过前要 spec"}）→ tell-session 让工人补交：plannotator requirement checkpoint ${req} <kind> <md路径>；交齐前不能 act review-verdict 通过`,
      );
    }
    return {
      req,
      title: requirement.title,
      stage: requirement.stage,
      stageLabel: requirementStageLabel(requirement.stage),
      priority: requirement.priority,
      priorityLabel: REQUIREMENT_PRIORITIES.find((entry) => entry.id === requirement.priority)?.label ?? requirement.priority,
      archived: requirement.archived_at != null,
      cardLocked: requirement.cardLocked === true || requirement.archived_at != null,
      mode,
      checkpoints,
      checkpointDue,
      checkpointMissing,
      changes: {
        total: changes.length,
        open: changes.filter((change) => change.open).length,
        items: changes.map((change) => ({ no: change.no, open: change.open === true, what: change.what })),
      },
      deliverables,
      pendingApprovals: pending
        .slice()
        .sort((a, b) => (a.requested_at < b.requested_at ? 1 : -1))
        .map((approval) => ({ ...approval })),
      sessions,
      threads,
      todos,
      derived,
      timeline: (ledger?.timeline ?? []).slice(-12).map((line) => ({ at: line.at, summary: line.summary })),
      lastReview: ledger?.review ?? null,
      duplicates,
    };
  };

  /** 把需求上下文渲染成给模型读的一段文字（processGroup / 其它提示词共用）。 */
  const render = (req: string, opts: { timelineLines?: number } = {}): string | null => {
    const ctx = of(req);
    if (!ctx) return null;
    const lines: string[] = [
      `【需求上下文】《${ctx.title}》（${ctx.req}）`,
      `阶段：${ctx.stageLabel} · 优先级：${ctx.priorityLabel}${ctx.mode === "auto" ? " · 自动档" : ""}${ctx.cardLocked ? " · 卡已锁（改卡走 update-requirement）" : ""}${ctx.archived ? " · 已归档" : ""}`,
    ];
    // 自动档检查点一行（审核档只在交过时展示；自动档恒显示三个 kind 的现状与到期要求）。
    if (ctx.mode === "auto" || ctx.checkpoints.some((entry) => entry.state !== "missing")) {
      const parts = ctx.checkpoints.map((entry) => {
        if (entry.state === "ok" && entry.checkpoint) return `${entry.label} ✓ ${hhmm(entry.checkpoint.at)}（第 ${entry.checkpoint.round} 轮）`;
        if (entry.state === "stale" && entry.checkpoint) return `${entry.label} ~ 上一轮（需重交）`;
        return `${entry.label} ✗ 缺`;
      });
      const need = ctx.checkpointDue === "all" ? "到期：三件齐全" : ctx.checkpointDue === "spec" ? "到期：spec" : "当前无到期检查点";
      lines.push(`自动档检查点（${ctx.checkpointDue === "none" ? "不要求" : need}）：${parts.join("｜")}`);
    }
    if (ctx.changes.total > 0) {
      lines.push(`变更：${ctx.changes.items.map((item) => `R${item.no}${item.open ? "未决" : "已消化"}（${item.what.length > 60 ? `${item.what.slice(0, 60)}…` : item.what}）`).join("；")}`);
    }
    lines.push(`交付物（${ctx.deliverables.length}）：`);
    if (ctx.deliverables.length === 0) lines.push("- （无）");
    for (const entry of ctx.deliverables) {
      const verdict = verdictWord(entry.verdict);
      const approval = entry.pendingReview ? `｜审批 ${entry.pendingReview}` : "";
      lines.push(`- ${entry.id}｜${verdict}｜[${entry.kindLabel}]《${entry.title}》｜by ${entry.by ?? "未知"}｜${hhmm(entry.created_at)}${approval}｜ref: ${entry.ref}`);
    }
    if (ctx.pendingApprovals.length > 0) {
      lines.push(`挂着的审批（${ctx.pendingApprovals.length}）：`);
      for (const approval of ctx.pendingApprovals) {
        lines.push(`- ${approval.id}｜${approval.action}｜${approval.title}｜${hhmm(approval.requested_at)}`);
      }
    }
    if (ctx.sessions.length > 0) {
      lines.push(`活会话（${ctx.sessions.length}）：`);
      for (const session of ctx.sessions) {
        lines.push(`- ${session.label}（${session.host}）· ${session.busy === true ? "在出活" : session.busy === false ? "闲置" : "状态未知"}`);
      }
    }
    // 待处理统一按「谁欠什么」列（等你 / 管家 / 等会话）；实时派生 + 已对账的台账待办合在一起，
    // 不再区分“实时/台账”两套标签（owner 2026-12-15「怎么又有等你又有台账等你，我有点懵」）。
    const todoLines = [
      ...ctx.derived.forOwner.map((item) => `- 等你：${item}`),
      ...ctx.todos.onPerson.map((item) => `- 等你：${item}`),
      ...ctx.derived.forButler.map((item) => `- 管家：${item}`),
      ...ctx.todos.onButler.map((item) => `- 管家：${item}`),
      ...ctx.todos.onSession.map((item) => `- 等会话：${item}`),
    ];
    if (todoLines.length > 0) {
      lines.push("待处理：");
      lines.push(...todoLines);
    }
    const timeline = ctx.timeline.slice(-(opts.timelineLines ?? 8));
    if (timeline.length > 0) {
      lines.push(`最近进展（${timeline.length} 条，旧的在前）：`);
      for (const entry of timeline) lines.push(`- ${hhmm(entry.at)} ${entry.summary}`);
    }
    if (ctx.lastReview) {
      lines.push(`上次回顾：${ctx.lastReview.decision}${ctx.lastReview.why ? `——${ctx.lastReview.why}` : ""}${ctx.lastReview.checkpoint ? `（复核点：${ctx.lastReview.checkpoint}）` : ""}`);
    }
    for (const duplicate of ctx.duplicates) {
      lines.push(`⚠ 数据异常：同一 ref 重复交付物（${duplicate.key}）：${duplicate.ids.join("、")} —— 不要重复登记/送审，必要时告诉主人清理`);
    }
    return lines.join("\n");
  };

  return { of, render };
}

export type RequirementContexts = ReturnType<typeof createRequirementContexts>;
