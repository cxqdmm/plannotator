/**
 * 自动档检查点（owner 2026-12-31「工人干活的标准」）：三个健康开发标志物——
 * `spec` 需求规格、`self-test` 自测用例、`standards` 开发规范符合性——都是沉淀进需求的
 * Markdown 文件（`<dataDir>/requirements/checkpoints/<req>/<kind>.md`）。
 *
 * 分工：
 *   - 工人交（`requirement checkpoint` op / `plannotator requirement checkpoint`），
 *     自动档下缺了管家用 tell-session 向工人要；
 *   - 到期口径（due：none | spec | all）与缺件判断（missingCheckpoints）是这里的纯函数，
 *     服务端自动档硬闸、管家上下文、UI 共用同一份口径；
 *   - 只约束自动档（mode=auto）；审核档不强制、不催。
 *
 * 轮次口径（owner 2026-12-31 定案）：变更轮（R 号）返工后 `self-test` / `standards`
 * 必须本轮重交（round < 当前轮 = 缺），`spec` 有一份即可。
 *
 * 本文件是给服务端与窗口共用的纯数据/纯函数（无 I/O）。
 */
import {
  REQUIREMENT_CHECKPOINT_KINDS,
  REQUIREMENT_CHECKPOINT_LABELS,
  type RequirementCheckpoint,
  type RequirementCheckpointKind,
  type RequirementMode,
  type RequirementStage,
} from "./requirements-types";

export { REQUIREMENT_CHECKPOINT_KINDS, REQUIREMENT_CHECKPOINT_LABELS };
export type { RequirementCheckpoint, RequirementCheckpointKind };

/** 一份检查点 md 的体积上限（与个性化面板同量级：防把整本书塞进来）。 */
export const REQUIREMENT_CHECKPOINT_MAX_BYTES = 256 * 1024;

/** 每个检查点要写什么（卡片、工具、管家提示共用一句话；标签与时机由调用方拼，不重复写）。 */
export const REQUIREMENT_CHECKPOINT_HINTS: Readonly<Record<RequirementCheckpointKind, string>> = {
  spec: '需求理解、范围、方案（接口/数据/改动面）、对照验收标准逐条、任务拆分；至少一个 Markdown 标题（建议 ## 分节）。',
  'self-test': 'Markdown 列表，每例写清 用例名 / 步骤或输入 / 预期结果 / 实际结果 / 对应验收标准条目。',
  standards: 'Markdown 列表/checkbox，逐条 规范条目 / 符合与否 / 证据（lint、typecheck、测试输出、文件位置）。',
};

/** 每个检查点的交付时机。 */
export const REQUIREMENT_CHECKPOINT_WHEN: Readonly<Record<RequirementCheckpointKind, string>> = {
  spec: '写代码前（计划审阅通过前）',
  'self-test': '开发完成、交付验收前',
  standards: '开发完成、交付验收前',
};

/** 什么阶段/什么审阅挂起时，哪些检查点到期：none 不要求；spec 只要 spec；all 三件齐全。 */
export type CheckpointDue = 'none' | 'spec' | 'all';

/** 判断到期用的最小形状：需求记录 + 自动档挂起的审阅（kind/deliverableRef）。 */
export interface CheckpointDueShape {
  mode?: RequirementMode | null;
  stage?: RequirementStage | string | null;
  archived_at?: string | null;
  deliverables?: readonly { id: string; kind: string }[] | null;
}

export interface PendingReviewShape {
  kind: string;
  deliverableRef?: string;
}

/**
 * 到期口径（自动档专属）：
 *   - 非自动档 / 已归档 → none；
 *   - 挂起的交付验收不是设计提案（design-doc）→ all（终验要三件齐全）；
 *   - 阶段已在 qa / code-review → all；
 *   - 挂起计划审阅或设计提案验收，或阶段已到 dev → spec（写代码前要 spec）；
 *   - 其余（design/design-review 还没送审）→ none。
 */
export function checkpointDueOf(requirement: CheckpointDueShape, auto?: { pending: readonly PendingReviewShape[] } | null): CheckpointDue {
  if (requirement.mode !== 'auto' || requirement.archived_at != null) return 'none';
  const pending = auto?.pending ?? [];
  const kindOf = (ref?: string): string | undefined => requirement.deliverables?.find((entry) => entry.id === ref)?.kind;
  const pendingFinalDelivery = pending.some((review) => review.kind === 'deliverable' && kindOf(review.deliverableRef) !== 'design-doc');
  if (pendingFinalDelivery) return 'all';
  if (requirement.stage === 'qa' || requirement.stage === 'code-review') return 'all';
  if (pending.some((review) => review.kind === 'plan' || review.kind === 'deliverable')) return 'spec';
  if (requirement.stage === 'dev') return 'spec';
  return 'none';
}

/** 某次自动档审阅裁决前要求的检查点：计划审阅 / 设计提案验收只要求 spec，其余交付验收要求三件。 */
export function checkpointDueForReview(review: { kind: string; deliverableRef?: string }, deliverableKind?: string | null): CheckpointDue {
  if (review.kind === 'plan') return 'spec';
  if (review.kind === 'deliverable') return deliverableKind === 'design-doc' ? 'spec' : 'all';
  return 'none';
}

export function requiredCheckpointKinds(due: CheckpointDue): RequirementCheckpointKind[] {
  if (due === 'none') return [];
  if (due === 'spec') return ['spec'];
  return [...REQUIREMENT_CHECKPOINT_KINDS];
}

/** 当前轮次 = 变更记录里最大的 R 号（没有变更为 0）。 */
export function currentCheckpointRound(requirement: { changes?: readonly { no: number }[] | null }): number {
  return (requirement.changes ?? []).reduce((max, change) => Math.max(max, change.no), 0);
}

export function checkpointOf(requirement: { checkpoints?: readonly RequirementCheckpoint[] | null }, kind: RequirementCheckpointKind): RequirementCheckpoint | null {
  return (requirement.checkpoints ?? []).find((entry) => entry.kind === kind) ?? null;
}

/** 这份检查点在当前轮还算不算数：spec 有一份即可；self-test / standards 要本轮（round ≥ 当前轮）。 */
export function checkpointIsCurrent(checkpoint: RequirementCheckpoint, requirement: { changes?: readonly { no: number }[] | null }): boolean {
  return checkpoint.kind === 'spec' ? true : checkpoint.round >= currentCheckpointRound(requirement);
}

/** 到期但缺（或过期）的检查点，按固定顺序。 */
export function missingCheckpoints(
  requirement: { changes?: readonly { no: number }[] | null; checkpoints?: readonly RequirementCheckpoint[] | null },
  due: CheckpointDue,
): RequirementCheckpointKind[] {
  return requiredCheckpointKinds(due).filter((kind) => {
    const checkpoint = checkpointOf(requirement, kind);
    return checkpoint === null || !checkpointIsCurrent(checkpoint, requirement);
  });
}

export interface CheckpointState {
  kind: RequirementCheckpointKind;
  label: string;
  /** ok 本轮有效；stale 交了但属于上一轮（要重交）；missing 没交过。 */
  state: 'ok' | 'stale' | 'missing';
  checkpoint: RequirementCheckpoint | null;
}

/** 三个检查点的现状（固定顺序）：管家上下文 / UI 用。 */
export function checkpointStatesOf(requirement: { changes?: readonly { no: number }[] | null; checkpoints?: readonly RequirementCheckpoint[] | null }): CheckpointState[] {
  return REQUIREMENT_CHECKPOINT_KINDS.map((kind) => {
    const checkpoint = checkpointOf(requirement, kind);
    return {
      kind,
      label: REQUIREMENT_CHECKPOINT_LABELS[kind],
      state: checkpoint === null ? 'missing' : checkpointIsCurrent(checkpoint, requirement) ? 'ok' : 'stale',
      checkpoint,
    };
  });
}

/** 一行检查点摘要：`spec ✓｜自测用例 ✗ 缺｜开发规范符合性 ✗ 上一轮`（任务文案与上下文共用）。 */
export function checkpointSummaryText(requirement: { changes?: readonly { no: number }[] | null; checkpoints?: readonly RequirementCheckpoint[] | null }): string {
  return checkpointStatesOf(requirement)
    .map((entry) => `${entry.label} ${entry.state === 'ok' ? '✓' : entry.state === 'stale' ? '~ 上一轮（需重交）' : '✗ 缺'}`)
    .join('｜');
}

const MARKDOWN_HEADING = /^#{1,6}\s+\S/m;
const MARKDOWN_LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+\S/m;

/**
 * 检查点 md 的入库校验：只拦明显不合格的（空、体积、没有一点 Markdown 结构），
 * 结构缺项（没写预期结果/证据）只给 warnings 提醒，质量由管家读原文判断。
 */
export function validateCheckpointText(kind: RequirementCheckpointKind, text: string): { ok: true; text: string; warnings: string[] } | { ok: false; error: string } {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: '检查点内容为空：先把 Markdown 写好（文件或 content）再交。' };
  const trimmed = text.trim();
  if (new TextEncoder().encode(trimmed).length > REQUIREMENT_CHECKPOINT_MAX_BYTES) {
    return { ok: false, error: `检查点太大（上限 ${REQUIREMENT_CHECKPOINT_MAX_BYTES / 1024} KB）：精简后再交。` };
  }
  const warnings: string[] = [];
  const hasHeading = MARKDOWN_HEADING.test(trimmed);
  const hasList = MARKDOWN_LIST_ITEM.test(trimmed);
  if (kind === 'spec') {
    if (!hasHeading) return { ok: false, error: 'spec（需求规格）至少要有 Markdown 标题（建议 ## 分节：目标/范围/方案/验收对照/任务拆分）。' };
    if (!/^##\s+\S/m.test(trimmed)) warnings.push('建议用 ## 分节（目标、范围、方案、验收标准对照、任务拆分）。');
    if (trimmed.length < 200) warnings.push('篇幅偏短（<200 字）：规格应写清范围、方案与验收标准对照。');
  } else if (kind === 'self-test') {
    if (!hasList) return { ok: false, error: 'self-test（自测用例）必须是 Markdown 列表（- / 1. / - [ ] 开头），每例写清步骤、预期结果与对应验收标准。' };
    if (!/预期|expected/i.test(trimmed)) warnings.push('没看到「预期结果」：每条用例写清 输入/步骤 → 预期结果 → 实际结果。');
    if (!/验收标准|验收|标准条目|AC\d|对照/i.test(trimmed)) warnings.push('建议把每条用例对应到验收标准条目。');
  } else {
    if (!hasList) return { ok: false, error: 'standards（开发规范符合性）必须是 Markdown 列表/checkbox，逐条写 规范条目 / 符合与否 / 证据。' };
    if (!/证据|通过|符合|lint|typecheck|测试|test|命令|输出/i.test(trimmed)) warnings.push('没看到证据：每条写明证据（lint/typecheck/测试命令输出、文件位置）。');
  }
  return { ok: true, text: trimmed, warnings };
}
