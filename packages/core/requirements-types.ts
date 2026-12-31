/**
 * The Requirements module's shared vocabulary (the「需求」panel): the stage
 * table, the record shapes, and the wire both sides speak. Pure data — the
 * window (packages/inbox/requirements) and the Bun server
 * (packages/server/requirements.ts) both import it, and nothing outside those
 * two directories names these types except the one-line wiring each
 * integration point needs (the design doc's §3.1 list).
 *
 * Browser-UI words are Simplified Chinese in place, this fork's rule; nothing
 * here is agent-facing text.
 */

/** One requirement's place in its lifecycle, in order. Fixed in v1 (no custom stages). */
/**
 * The lifecycle's stages. 待跟进 (triage) is gone (the person's call, 2026-11-19: a new requirement IS in
 * design): it stays in the union only as a legacy stored value, normalized to `design` on read — never offered,
 * never drawn.
 */
export type RequirementStage = 'design' | 'design-review' | 'dev' | 'qa' | 'code-review' | 'done' | 'triage';

/** The stages in order. `wants` names the deliverable the stage suggests (the gentle "not attached yet" line; null: none). */
export const REQUIREMENT_STAGES: readonly { id: RequirementStage; label: string; wants: string | null }[] = [
  { id: 'design', label: '需求设计', wants: '设计文档' }, // a fresh requirement starts here
  { id: 'design-review', label: '设计评审', wants: '设计文档' },
  { id: 'dev', label: '需求开发', wants: null },
  { id: 'qa', label: '功能测试', wants: '验收清单' },
  { id: 'code-review', label: '代码评审', wants: null },
  { id: 'done', label: '已完成', wants: null },
];

export const REQUIREMENT_STAGE_IDS: readonly RequirementStage[] = REQUIREMENT_STAGES.map((stage) => stage.id);

export function requirementStageLabel(stage: RequirementStage): string {
  return REQUIREMENT_STAGES.find((entry) => entry.id === stage)?.label ?? stage;
}

/** `value` is one of the stages (anything else is ignored, never guessed at). */
export function isRequirementStage(value: unknown): value is RequirementStage {
  return typeof value === 'string' && (REQUIREMENT_STAGE_IDS as readonly string[]).includes(value);
}

export type RequirementPriority = 'urgent' | 'high' | 'medium' | 'low' | 'none';

/** 需求档位（owner 2026-12-31 自动档 spec）：auto=自闭环档——计划/交付由管家审，主人零介入，
 *  连续 3 次审阅不通过或管家自认不可抗力才熔断等主人；review（或缺省）=现状，过程审批归主人。
 *  只有主人能拨：set-automation 动作永不直落（连 auto 档也不豁免）。 */
export type RequirementMode = 'review' | 'auto';

export function isRequirementMode(value: unknown): value is RequirementMode {
  return value === 'review' || value === 'auto';
}

/** The deliverable kinds: what each stage's product is a reference TO. */
export const DELIVERABLE_KINDS = ['design-doc', 'test-report', 'checklist', 'link', 'file'] as const;

export function isDeliverableKind(value: unknown): value is DeliverableKind {
  return typeof value === 'string' && (DELIVERABLE_KINDS as readonly string[]).includes(value);
}

/** What a deliverable is, for its line in the detail pane (browser UI: Chinese, this fork's rule). */
export const DELIVERABLE_KIND_LABELS: Readonly<Record<DeliverableKind, string>> = {
  // 「提案」：提请人裁决的决策件（设计方案/计划/验收标准），不限于设计文档（approval "review-boundary"）。
  'design-doc': '提案',
  'test-report': '测试报告',
  // 「验收清单」（owner 2026-11-29 spec 管家工作流）：开发完成后工作 Agent 交付的验收材料——
  // 请主人按这些条目验收，方向与 test-report（测完了的报告）相反，不混用。
  checklist: '验收清单',
  link: '链接',
  file: '文件',
};

export const REQUIREMENT_PRIORITIES: readonly { id: RequirementPriority; label: string }[] = [
  { id: 'urgent', label: '紧急' },
  { id: 'high', label: '高' },
  { id: 'medium', label: '中' },
  { id: 'low', label: '低' },
  { id: 'none', label: '无' },
];

export function isRequirementPriority(value: unknown): value is RequirementPriority {
  return typeof value === 'string' && REQUIREMENT_PRIORITIES.some((entry) => entry.id === value);
}

/** A deliverable's kind: what it is a reference TO (the annotate/review machinery owns the thing itself). */
export type DeliverableKind = (typeof DELIVERABLE_KINDS)[number];

/** 自动档检查点（owner 2026-12-31「工人干活的标准」）：自动档需求健康开发的三个标志物，
 *  全是沉淀进需求的 Markdown，不裁决、不送审、不参与收敛（与交付物分开）。 */
export const REQUIREMENT_CHECKPOINT_KINDS = ['spec', 'self-test', 'standards'] as const;

export type RequirementCheckpointKind = (typeof REQUIREMENT_CHECKPOINT_KINDS)[number];

export function isRequirementCheckpointKind(value: unknown): value is RequirementCheckpointKind {
  return typeof value === 'string' && (REQUIREMENT_CHECKPOINT_KINDS as readonly string[]).includes(value);
}

/** What each checkpoint is called in front of the person / the butler (browser UI: Chinese, this fork's rule). */
export const REQUIREMENT_CHECKPOINT_LABELS: Readonly<Record<RequirementCheckpointKind, string>> = {
  spec: '需求规格',
  'self-test': '自测用例',
  standards: '开发规范符合性',
};

/** 一份沉淀到需求里的检查点产物（md 快照；同 kind 再次交付替换条目，历史在需求事件里）。 */
export interface RequirementCheckpoint {
  kind: RequirementCheckpointKind;
  title?: string;
  /** 仓库侧源文件路径（相对项目根或绝对）；直接交 Markdown 文本时缺省。 */
  source?: string;
  /** 沉淀到需求里的 md 绝对路径（<dataDir>/requirements/checkpoints/<req>/<kind>.md）。 */
  ref: string;
  /** 交付时需求的轮次（变更 R 号；初始 0）。变更轮返工后 self-test / standards 要按本轮重交。 */
  round: number;
  at: string;
  by?: string | null;
  thread?: string | null;
  bytes: number;
}

/**
 * A stage's product, ATTACHED to the requirement (a reference, never a copy):
 * a design doc is an annotate session, a review conclusion a Plannotator
 * review — the module links the existing machinery, it does not rebuild it.
 */
export interface Deliverable {
  /** 'dlv_' + ULID. */
  id: string;
  kind: DeliverableKind;
  /** What it points at: a session id, a file path or a URL, by `kind`. */
  ref: string;
  title?: string;
  /** Who attached it (an agent's name, or null for the person). */
  by?: string | null;
  /** The session that produced it ('msg_' id), recorded at deliver time. Absent (person-attached, or
   *  an older record): the session-row 去审阅 does not attach to it — a pill only hangs on its own session. */
  thread?: string;
  created_at: string;
  /** Computed on reads (never stored): this deliverable's latest review verdict — the design review's
   *  通过/退回 lands as a 审阅裁决 event; the window shows 已批准/已退回 from it. Absent: not reviewed yet. */
  verdict?: 'approved' | 'annotated' | 'ignored';
}

/** An agent's (or an event bridge's) proposal to move the stage: the person adopts or dismisses it (D1: only the person moves). */
export interface RequirementSuggestion {
  /** 'sug_' + ULID. */
  id: string;
  stage: RequirementStage;
  /** One line of why. */
  why: string;
  /** Who proposed it (an agent's name, or an event bridge's name). */
  by: string;
  at: string;
}

/** The Inbox project a requirement belongs to, with the name and root as they stood when it was set
 *  (the card and the Workshop read them without another lookup; the Inbox project is the source). */
export interface RequirementProject {
  id: string;
  name: string;
  root: string;
}

/** 电话簿户口快照（owner 2026-12-04 spec 管家电话簿 US 4）：需求关联的项目，路径是唯一键
 *  （同电话簿）；名字是登记时的样子，卡和工坊不用回查。 */
export interface RequirementProjectRef {
  name: string;
  path: string;
}

/** 需求变更条目（owner 2026-12-05 spec 管家需求变更与收敛）：R 号即轮次，登记起 open，
 *  下一件交付落地即消化（那件交付就是这轮的回应）。 */
export interface RequirementChange {
  no: number;
  at: string;
  /** 变更来源：主人发话 / 裁决退回 / 会话（或管家）提议经主人同意。 */
  source: "owner" | "verdict" | "agent";
  /** 影响段（范围/验收/…），自由文本。 */
  sections?: string;
  /** 改了什么，一句话。 */
  what: string;
  /** 依据：主人原话引用或批注摘要——管家只誊写，不发明变更。 */
  basis?: string;
  open?: boolean;
}

/** One requirement. Created by the person by hand; the id is 'req_' + ULID, the msg_/lch_ family. */
export interface Requirement {
  id: string;
  title: string;
  /** Markdown. */
  notes: string;
  /** The project this requirement belongs to (set at creation, changeable in the card). Absent/null: not set yet. */
  project?: RequirementProject | null;
  /** 电话簿关联的多项目（owner 2026-12-04 spec 管家电话簿 US 4：前后端各一个仓库一张卡管到底）。
   *  路径即户口；旧单值 project 不迁移——读取时视作列表一项。 */
  projects?: RequirementProjectRef[];
  /** 变更记录（owner 2026-12-05 spec 需求变更与收敛）：R 号即轮次；未决条目挡住收敛。 */
  changes?: RequirementChange[];
  /** The agent this requirement's sessions start with ('claude-code' / 'opencode' / …, set in the card).
   *  Absent/null: the launch names one (the butler asks or picks). */
  agent?: string | null;
  /** 卡片锁（草稿区模式，owner 2026-11-30）：request-review 送审即锁，裁决退回解锁，
   *  批准/归档保持锁。锁住的卡管家不能再直接写文件，改卡走 update-requirement 审批；
   *  主人在工坊的编辑永远不受锁限制。 */
  cardLocked?: boolean | null;
  stage: RequirementStage;
  /** 需求档位（owner 2026-12-31 自动档 spec）。absent 视作 'review'。 */
  mode?: RequirementMode;
  priority: RequirementPriority;
  deliverables: Deliverable[];
  /** 自动档检查点产物（spec / self-test / standards 各至多一份——最新一份；历史在需求事件里）。 */
  checkpoints?: RequirementCheckpoint[];
  /** The threads this requirement's work happens in (D3: many). 'msg_' ids. */
  threads: string[];
  /** Proposals waiting for the person (adopt moves the stage and drops it; dismiss just drops it). */
  suggestions: RequirementSuggestion[];
  /** The requirement's background material (需求上下文): references the requirement card carries — a link, or a
   *  file in the requirement's context folder (pasted text and uploads both land there as files). */
  contexts: RequirementContext[];
  /** Computed on reads (never stored): one of this requirement's sessions waits on the person (the thread's
   *  list section is Stopped/Holding/Waiting — the Board's 「You: …」 idea). */
  waiting?: true;
  /** With `waiting`: the first of the requirement's sessions whose thread waits on the person (its id), for the
   *  badge's jump straight into that conversation. Computed on reads, never stored. */
  waiting_thread?: string;
  /** Set when archived (归档): the card leaves the board until restored. Null while active. */
  archived_at?: string | null;
  created_at: string;
  updated_at: string;
}

/** One piece of a requirement's background: a link, or a file under `<dataDir>/requirements/contexts/<req>/`. */
export interface RequirementContext {
  /** 'ctx_' + ULID. */
  id: string;
  kind: 'link' | 'file';
  /** The person's name for it (「PRD」「登录接口」「竞品首页」). */
  name: string;
  /** kind=link: the URL. kind=file: the absolute path (inside the requirement's context folder). */
  ref: string;
  /** An image file (the card's reader can look at it directly). */
  image?: true;
  by: string | null;
  created_at: string;
}

/** One line of a requirement's history (`requirement-events.json`). */
export interface RequirementEvent {
  id: string;
  req: string;
  at: string;
  kind: 'created' | 'stage' | 'field' | 'deleted' | 'say' | 'deliverable' | 'checkpoint' | 'suggestion' | 'context';
  /** The changed field's name (`field`), or the stage it moved from/to (`stage`). */
  field?: string;
  from?: string;
  to?: string;
  /** `say`: the note; `deliverable`: its title or ref; `suggestion`: its why. */
  note?: string;
  /** The session the event belongs to ('msg_' id), recorded when the acting call carries one
   *  (progress 的 stage/say；交付与裁决由读侧从交付物的 thread 回查). Absent: 工坊手动操作或旧事件，无归属. */
  thread?: string;
}

/** 收敛判定（owner 2026-12-05 spec 管家需求变更与收敛,纯函数）：最新交付物获批准 且
 *  变更记录无未决条目——「做完了吗」由机制回答,归档是它的机械结果,不是主人的决定。
 *  verdict 与读侧（withWaiting）同源：从事件推导（say/审阅裁决,后落覆盖先落）,
 *  存储记录里的 deliverable 不带 verdict。 */
export function convergedRequirement(
  record: {
    deliverables?: { id: string; created_at: string; verdict?: string | null }[] | null;
    changes?: RequirementChange[] | null;
  } | null | undefined,
  events: readonly { req?: string; kind?: string; field?: string; from?: string; to?: string }[] = [],
): boolean {
  if (!record) return false;
  const verdictOf = new Map<string, "approved" | "annotated" | "ignored">();
  for (const event of events) {
    if (event.kind !== "say" || event.field !== "审阅裁决") continue;
    if ((event.to === "approved" || event.to === "annotated" || event.to === "ignored") && typeof event.from === "string") verdictOf.set(event.from, event.to);
  }
  const deliverables = [...(record.deliverables ?? [])].sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0));
  const latest = deliverables[0];
  if (!latest || verdictOf.get(latest.id) !== "approved") return false;
  return !(record.changes ?? []).some((change) => change.open);
}
