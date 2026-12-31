/**
 * 管家回顾机制（doc/管家回顾机制-spec.md，owner 2026-12-05）：expecting 定时器退役，
 * 换成定期回顾——机制侧只攒 review packet（需求现状一包）并叫醒管家一个回合；判断
 * 「球在谁手里」与怎么推进是提示词层的事（butler-review 技能）。本模块是纯函数层：
 * packet 组装、提示词行渲染、【对主人说】提取。定时器与执行体在消费方（inbox.ts）。
 */
import { requirementStageLabel, type RequirementStage } from "@plannotator/core/requirements-types";

/** 决定词汇表（owner 拍板的六键）：机器可派生（在办栈/实况页），中文标签供人读。 */
export const REVIEW_DECISION: Record<string, string> = {
  nagged_session: "催了会话",
  escalated_owner: "上报主人",
  awaiting_owner: "等主人",
  holding: "按约定待命",
  advanced: "管家推进",
  noop: "看过无事",
};

export type ReviewDecisionKey = keyof typeof REVIEW_DECISION;

export const isReviewDecision = (value: unknown): value is ReviewDecisionKey =>
  typeof value === "string" && Object.hasOwn(REVIEW_DECISION, value);

/** 台账里存的上次回顾决定。 */
export interface ReviewDecision {
  decision: ReviewDecisionKey;
  why?: string;
  /** 复核点（holding 时尤其重要）：下次回顾先看什么。 */
  checkpoint?: string;
  at: string;
}

/** packet 组装的输入（消费方从台账/活会话/审批面板聚合）。 */
export interface ReviewPacketInput {
  req: string;
  title: string;
  stage: string;
  deliverables: { id?: string; kind?: string; ref?: string; title?: string; verdict?: string | null }[];
  live: { sessions: number; working: boolean; idleMs: number | null };
  pendingApprovals: { id: string; title: string }[];
  /** 站着的问题球（提示词，主人欠的）。 */
  balls: string[];
  /** 变更轮（owner 2026-12-05 spec 需求变更与收敛）：open>0 = 有未决变更,球在会话。 */
  changes?: { total: number; open: number } | null;
  /** 已收敛未完成（owner 2026-12-06 第二程 阶段去自动化,提示臂）：收敛判定通过
   *  （最新交付批准 + 无未决变更）而 stage 还没到 done——球在管家,判断后 set-stage done。 */
  converged?: boolean;
  /** 自动档检查点（owner 2026-12-31「工人干活的标准」）：到期要求 + 现状 + 缺件。
   *  整板回顾的包里也带（事件静默时管家仍能看到该向工人要什么）。 */
  checkpoints?: { due: "spec" | "all"; missing: string[]; summary: string } | null;
  lastReview: ReviewDecision | null;
}

/** 一包需求现状：事实聚拢，不给结论——结论是管家的事。 */
export interface ReviewPacket {
  req: string;
  title: string;
  stageLabel: string;
  deliverables: number;
  pendingVerdict: number;
  /** 待裁决交付物的精确 id（模型直接拿去 request-review，不再找 id / 重登记）。 */
  pendingDeliverableIds: string[];
  /** 同一 (kind, ref) 重复交付物组（数据异常）。 */
  duplicateRefs: string[];
  sessions: number;
  working: boolean;
  /** 闲置分钟（hint，原 expecting 的观察力降级）：null = 无活会话。 */
  idleMinutes: number | null;
  pendingApprovals: number;
  approvalTitles: string[];
  balls: string[];
  changes: { total: number; open: number } | null;
  converged: boolean;
  checkpoints?: { due: "spec" | "all"; missing: string[]; summary: string } | null;
  lastReview: ReviewDecision | null;
}

export function reviewPacketOf(input: ReviewPacketInput): ReviewPacket {
  let stageLabel = input.stage;
  try {
    stageLabel = requirementStageLabel(input.stage as RequirementStage);
  } catch {
    // 未知阶段原样展示。
  }
  const pending = input.deliverables.filter((entry) => !entry.verdict);
  const refCount = new Map<string, string[]>();
  for (const entry of input.deliverables) {
    if (!entry.id || !entry.ref) continue;
    const key = `${entry.kind ?? ""}:${entry.ref.trim().replaceAll("\\", "/").replace(/\/+$/, "")}`;
    const ids = refCount.get(key) ?? [];
    ids.push(entry.id);
    refCount.set(key, ids);
  }
  const duplicateRefs = [...refCount.entries()].filter(([, ids]) => ids.length > 1).map(([key, ids]) => `${key}（${ids.join("、")}）`);
  return {
    req: input.req,
    title: input.title,
    stageLabel,
    deliverables: input.deliverables.length,
    pendingVerdict: pending.length,
    pendingDeliverableIds: pending.map((entry) => entry.id).filter((id): id is string => typeof id === "string" && id.length > 0),
    duplicateRefs,
    sessions: input.live.sessions,
    working: input.live.working,
    idleMinutes: input.live.sessions > 0 && !input.live.working && input.live.idleMs != null ? Math.floor(input.live.idleMs / 60_000) : null,
    pendingApprovals: input.pendingApprovals.length,
    approvalTitles: input.pendingApprovals.map((approval) => approval.title),
    balls: [...input.balls],
    changes: input.changes ? { ...input.changes } : null,
    converged: input.converged === true,
    ...(input.checkpoints ? { checkpoints: { due: input.checkpoints.due, missing: [...input.checkpoints.missing], summary: input.checkpoints.summary } } : {}),
    lastReview: input.lastReview ? { ...input.lastReview } : null,
  };
}

const stageWord = (stage: string): string => {
  try {
    return requirementStageLabel(stage as RequirementStage);
  } catch {
    return stage;
  }
};

/** 一行一需求的提示词行（整板回顾用；结论留给管家）。 */
export function reviewPacketLine(packet: ReviewPacket): string {
  const parts = [
    `《${packet.title}》（${packet.req}）· ${stageWord(packet.stageLabel)}`,
    `交付${packet.deliverables}${packet.pendingVerdict > 0 ? `·待裁决${packet.pendingVerdict}${packet.pendingDeliverableIds.length > 0 ? `（${packet.pendingDeliverableIds.join("、")}）` : ""}` : ""}`,
    packet.duplicateRefs.length > 0 ? `⚠重复交付:${packet.duplicateRefs.join("；")}` : "",
    packet.sessions > 0
      ? packet.working
        ? `会话${packet.sessions}·干活中`
        : `会话${packet.sessions}·闲置${packet.idleMinutes ?? "?"}分`
      : "无活会话",
    packet.pendingApprovals > 0 ? `待批${packet.pendingApprovals}（${packet.approvalTitles[0] ?? ""}）` : "",
    packet.balls.length > 0 ? `球在主人:${packet.balls[0]}` : "",
    packet.changes && packet.changes.total > 0 ? `变更R${packet.changes.total}${packet.changes.open > 0 ? `·未决${packet.changes.open}` : "已消化"}` : "",
    // 提示臂（owner 2026-12-06 第二程 去自动化裁定）：收敛不再自动扳阶段——管家按
    // 事实判断后自己 set-stage done（台账带依据）。
    packet.converged ? "已收敛·未标完成(球在我的:set-stage done)" : "",
    packet.checkpoints
      ? `自动档检查点(${packet.checkpoints.due === "all" ? "交付验收要三件齐全" : "计划通过前要 spec"}):${packet.checkpoints.summary}${packet.checkpoints.missing.length > 0 ? `·缺${packet.checkpoints.missing.join("、")}(tell-session 让工人补交)` : ""}`
      : "",
  ].filter(Boolean);
  const last = packet.lastReview
    ? ` ｜ 上次回顾:${REVIEW_DECISION[packet.lastReview.decision] ?? packet.lastReview.decision}${packet.lastReview.why ? `——${packet.lastReview.why}` : ""}${packet.lastReview.checkpoint ? `（复核点:${packet.lastReview.checkpoint}）` : ""}`
    : "";
  return `- ${parts.join(" | ")}${last}`;
}

/**
 * 【对主人说】提取（静默纪律的唯一开口通道）：回顾回合默认不进聊天；回复里以
 * 「【对主人说】」开头的行是例外——只这段 appendHistory。无标记 → null（全静默）。
 */
export function speechForOwner(reply: string): string | null {
  const marker = "【对主人说】";
  const said = reply
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.startsWith(marker))
    .map((line) => line.slice(marker.length).trim())
    .filter(Boolean);
  return said.length > 0 ? said.join("\n") : null;
}

/** 回顾节奏（spec：整板 15 分钟；配置页先不开，观察期后再说）。 */
export const REVIEW_EVERY_MS = 15 * 60_000;
