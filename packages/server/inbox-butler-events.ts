/**
 * 管家的事件机制（doc/管家-事件机制设计.md，M1 观察面）：the Inbox is the one
 * source of truth; the butler keeps a **projection** of it — semantic events, a
 * per-requirement ledger, and a cursor — so it can answer "what is happening"
 * and be woken when something needs the person.
 *
 *   `requirement-events.json` ─┐
 *   store's message/journal ───┼─→ projector → ButlerEvent → ledger/<req>.json + .md
 *   live sessions (poll) ──────┘                 │
 *                                                └→ brief, wake digest, prompt
 *
 * The three faces of the design doc: the execution face (MCP tools) is untouched;
 * this module is the observation face (read-only, M1). The action face (M2) is not
 * built yet; when it is, it writes back through the stores, never through MCP.
 *
 * Nothing here is a second source of truth: every line in a ledger names the
 * event ids it came from, and a rebuild only needs the cursor plus the source.
 *
 * Storage, under the butler folder (`~/plannotator-butler/`):
 *   events.cursor.json      per-domain cursor + the digest's delivered_at
 *   ledger/<req>.json       machine view (fields, todos, handled dedupe keys)
 *   ledger/<req>.md         the butler's reading view
 * Tests sandbox with PLANNOTATOR_BUTLER_DIR (inbox-butler.ts).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  inboxAgentName,
  isInboxNote,
  ulid,
  type InboxLine,
  type InboxMessage,
  type InboxQuestion,
  type InboxQuestionRecord,
} from "@plannotator/core/inbox-types";
import { INBOX_PERMISSION_SESSION_PREFIX } from "@plannotator/core/inbox-permission";
import { readButlerPreferences } from "./inbox-butler-preferences";
import { REVIEW_DECISION, reviewPacketOf, type ReviewDecisionKey, type ReviewPacket } from "./inbox-butler-review";
import {
  DELIVERABLE_KIND_LABELS,
  REQUIREMENT_CHECKPOINT_LABELS,
  REQUIREMENT_STAGES,
  convergedRequirement,
  requirementStageLabel,
  type DeliverableKind,
  type Requirement,
  type RequirementCheckpointKind,
  type RequirementEvent,
  type RequirementStage,
} from "@plannotator/core/requirements-types";
import { checkpointDueOf, checkpointSummaryText, missingCheckpoints } from "@plannotator/core/requirement-checkpoints";
import type { RequirementStore } from "./requirements";
import { butlerTraceOf } from "./inbox-butler-trace";
import { reconcileLedgerTodos, verdictsOf } from "./inbox-butler-context";

// ─────────────────────────────── vocabulary ───────────────────────────────

/** A semantic event (the design doc's §5.1). `id` is derived from the fact it
 *  projects (not a fresh ULID): the same fact delivered twice has the same id,
 *  which is what makes replay idempotent as well as `dedupe`. */
export interface ButlerEvent {
  id: string;
  /** ISO time of the fact. */
  at: string;
  domain: "requirement" | "session" | "thread" | "system";
  kind: string;
  subject: {
    requirement?: string;
    thread?: string;
    session?: string;
    launch?: string;
  };
  actor: "person" | "agent" | "butler" | "system";
  /** One semantic line, usable as-is in a brief or a wake. */
  summary: string;
  /** The fact this came from, for tracing. */
  ref?: { kind: string; id: string };
  /** The source's id as its own log orders it (a requirement event's `evt_` ULID): the cursor's position. */
  source?: string;
  /** Idempotency key: the same fact arriving twice is handled once. */
  dedupe: string;
  /** 期望未达催办（requirement.expecting）携带：第几次 / 是否升级（stalled）。v2 已不带种类。 */
  nag?: { no: number; stalled: boolean };
  /** requirement.delivered 携带的交付物种类（留痕用；v2 催办重置不看它——任何交付都清零）。 */
  expectKind?: string;
  level: "record" | "notify" | "act";
}

/** One line of a requirement's semantic timeline. */
export interface ButlerTimelineLine {
  at: string;
  summary: string;
  eventIds: string[];
  /** How many facts were folded into this line (absent: one). */
  merged?: number;
  /** 谁产生的（owner 2026-12-05「每个事件的来源要可追溯」）：折叠行随最新一笔。
   *  旧数据没有它——读侧按无徽处理。 */
  actor?: "person" | "agent" | "butler" | "system";
  /** 事件类型（悬停追溯用；折叠行随最新一笔）。 */
  kind?: string;
}

/** The per-requirement ledger (the design doc's §6.2). Machine view: the md is
 *  the butler's reading view of the same facts. */
export interface ButlerLedger {
  v: 1;
  req: string;
  title: string;
  stage: string;
  archived: boolean;
  /** The requirement was deleted: the ledger stays as a read-only record of it, and stops asking. */
  tombstone?: true;
  background: {
    why: string | null;
    constraints: string[];
    decisions: { at: string; text: string; by: "person" | "butler" }[];
    links: { kind: "thread" | "deliverable" | "context"; ref: string; title?: string }[];
  };
  timeline: ButlerTimelineLine[];
  todos: { on_person: string[]; on_session: string[]; on_butler: string[] };
  next_action: { text: string; why: string; level: "record" | "notify" | "act"; at: string } | null;
  /** 上次回顾决定（owner 2026-12-05 spec 管家回顾机制）：管家定期回顾的结论留痕，
   *  下次 review packet 原样带回——同局面不重复判断。历史在 trace 与进展行里。 */
  review?: { decision: string; why?: string; checkpoint?: string; at: string };
  cursor: { lastEventId: string | null };
  /** Dedupe keys this ledger has handled (the projection's own idempotency). */
  handled: string[];
  /** 期望未达的催办状态（owner 2026-11-29 spec 管家工作流；v2 会话驱动，统一记
   *  在 `sessions` 键下）：第几次、上次催办时刻（ms）、stalled 是否已升级。
   *  交付物到达即整账清零（新一轮），归档/删除则不再问。 */
  nags?: Record<string, { count: number; lastNagAt: number; stalled: boolean }>;
  updated_at: string;
}

/** What the butler (and the window) reads as "现在什么情况" (§6.4, §9.1). */
export interface ButlerBrief {
  at: string;
  waiting: { req: string; title: string; text: string }[];
  running: { req: string; title: string; text: string }[];
  butler: string[];
  /** Waiting items the briefs did not list (at most 5 are listed). */
  more: number;
  /** The ready-to-say brief (≤ 5 lines of items). */
  text: string;
}

/** A live session as the projector sees it (live.allLive()). */
export interface ButlerSessionNow {
  session: string;
  host: string;
  busy: boolean | null;
  label: string | null;
  startedAt: number;
  root: string | null;
  /** 闲置起点（ms；null = 未知）——期望未达定时器用它判断"卡住"（live.allLive 提供）。 */
  idleSince?: number | null;
}

/** The requirements module, as far as this projector needs it. */
export interface ButlerRequirementSource {
  store: Pick<RequirementStore, "get" | "list"> & Pick<Partial<RequirementStore>, "eventsAfter" | "link">;
  watch: RequirementStore["watch"];
}

/** The Inbox store's journal, as far as message projection needs it. */
export interface ButlerInboxSource {
  cursor(): number;
  changesSince(cursor: number): InboxLine[];
  subscribe(listener: (line: InboxLine) => void): () => void;
  /** A message by id: the question projection reads the asking session from it. */
  message(id: string): InboxMessage | null | undefined;
  /** A thread's subject, for the person's own messages. */
  threadSubject?(threadId: string): string | null;
  /** An agent session's thread (the newest one it owns): a session fact's way into a requirement's ledger. */
  threadOfSession?(session: string): string | null;
  /** 线程只读视图（球权派生用）：消息按序，最新在末尾。缺了 = 需要你退回台账待办口径。 */
  thread?(threadId: string): { messages: { id: string; created_at: string }[] } | null;
  /** 全部问题记录（球权派生用）。缺了同上。 */
  questionRecords?(): Iterable<InboxQuestionRecord>;
  /** 消息的窗口视图（问题卡取 choices/revision 用）。缺了 = 实况只显问题原文，不出作答卡。 */
  messageWire?(id: string): { questions?: InboxQuestion[] } | null;
}

export interface QuestionBall {
  prompt: string;
  at: string;
  thread: string;
  /** 球所在的消息与问题键：实况的可回答卡片凭它取 wire 问题、发作答。 */
  messageId: string;
  key: string;
  position: number;
}

/** 球权派生（owner 2026-11-29「只算最新的」；2026-11-30 修正：同稿全算））：一条线程的
 *  最新一条消息上**所有**未回答的问题都是活球（一条消息常带多个 :::question，压成一颗
 *  会让主人答不了其余的）；被更新的任何消息盖过去 → 整稿成历史，退出需要你。
 *  每需求一列活球，按消息时间与题位排序。纯函数：访问器注入，可测。 */
export function questionBalls(
  questions: Iterable<Pick<InboxQuestionRecord, "message_id" | "key" | "position" | "kind" | "prompt" | "answer" | "action_result" | "superseded_by" | "set_aside">>,
  messageOf: (id: string) => { thread_id?: string; author?: { kind?: string }; created_at?: string } | null | undefined,
  latestMessageIdOf: (threadId: string) => string | null,
  requirementOf: (threadId: string) => string | null,
): Map<string, QuestionBall[]> {
  const balls = new Map<string, QuestionBall[]>();
  for (const q of questions) {
    // :::action（等主人动手的事）与问题同权：都是球，完成了（action_result）/答了（answer）才出栈。
    const settled = q.answer || (q.kind === "action" ? q.action_result : false);
    if (settled || q.superseded_by || q.set_aside) continue;
    const message = messageOf(q.message_id);
    if (!message || message.author?.kind !== "agent" || !message.thread_id) continue;
    if (latestMessageIdOf(message.thread_id) !== q.message_id) continue;
    const req = requirementOf(message.thread_id);
    if (!req) continue;
    const at = message.created_at ?? "";
    const list = balls.get(req) ?? [];
    list.push({ prompt: q.prompt, at, thread: message.thread_id, messageId: q.message_id, key: q.key, position: q.position });
    balls.set(req, list);
  }
  for (const list of balls.values()) {
    list.sort((a, b) => (a.at === b.at ? a.position - b.position : a.at < b.at ? -1 : 1));
  }
  return balls;
}

export interface ButlerEventsOptions {
  /** The butler folder (`~/plannotator-butler/`). */
  dir: string;
  requirements?: ButlerRequirementSource | null;
  inbox?: ButlerInboxSource | null;
  /** Live sessions now (`live.allLive`); absent: no session events. */
  sessions?: (() => ButlerSessionNow[]) | null;
  now?: () => number;
  /** 期望未达检查的周期（spec §4，默认 5 分钟；测试可调小）。 */
  expectingEveryMs?: number;
  /** How long events settle before one wake (§5.5's merge). Default 2 s. */
  wakeDelayMs?: number;
  /** How often the live sessions are compared. Default 5 s. */
  pollMs?: number;
  /** The merged digest, when something needs the butler (§8.1)。需求事件不再走这条
   *  路径（owner 2026-12-05 spec 管家事件管理：组是需求事件的唯一消费路径）。 */
  onWake?: (digest: string, events: ButlerEvent[]) => void;
  /** 事件组入口（owner 2026-12-05 spec 管家事件管理）：需求归属的事件经此进组收件箱，
   *  由事件组引擎（inbox-butler-groups.ts）定时批处理消费。缺省 = 不分组。 */
  onGroupEvent?: (event: ButlerEvent) => void;
  /** 事件组快照（实况页事件模块）：台账路由原样带出。 */
  groupsSnapshot?: () => unknown;
  /** 待批审批（在办栈用）：审批面板的 pending 单。缺省 = 栈里没有待批条目。 */
  approvalsList?: () => { id: string; title: string; requested_at: string; requirement?: string | null; action?: string; deliverable?: string | null }[];
  /** 评审页裁决销账（owner 2026-11-30 审阅按钮流程）：主人在 annotator 提交批准/退回后，
   *  对应的待审 request-review 审批单自动销账——verdict 即决定，不再重复点批准。 */
  resolveRequestReview?: (deliverableId: string, approved: boolean, note?: string | null) => void;
  /** 需求上下文（两层模型 dev 2026-12-15）：现算的需求上下文 JSON + 给模型读的渲染文本，
   *  页面（工单档案 / 管家台 / 电报）读取以看清「需求绑定了什么」。 */
  context?: (requirement: string) => { context: unknown; text: string | null } | null;
  /** 自动档挂起的审阅（判断检查点到期用；整板回顾包据此带「自动档检查点」一行）。 */
  pendingAutoReviews?: (requirement: string) => readonly { kind: string; deliverableRef?: string }[];
}

export const BUTLER_EVENT_MERGE_MS = 60_000;
export const BUTLER_NOTIFY_SILENCE_MS = 30 * 60_000;
export const BUTLER_WAKE_DELAY_MS = 2_000;
export const BUTLER_SESSION_POLL_MS = 5_000;
export const BUTLER_TIMELINE_KEEP = 60;
export const BUTLER_TIMELINE_SHOWN = 20;
export const BUTLER_HANDLED_KEEP = 500;
export const BUTLER_BRIEF_ITEMS_MAX = 5;
export const BUTLER_DIGEST_LINES_MAX = 12;

interface ButlerCursorFile {
  v: 1;
  /** Newest requirement event id projected (its `evt_` ULID order). */
  requirement: string | null;
  /** The store's seq the message journal was read through. */
  thread: number;
  /** Semantic events with `at` after this were not shown to the butler yet. */
  delivered_at: string | null;
  /** The dedupe keys already projected, whatever their domain (a replayed fact is never counted twice). */
  handled?: string[];
  /** When this file was last written. */
  at: string | null;
}

// ─────────────────────────────── projection ───────────────────────────────

const requirementEvent = (at: string, kind: string, summary: string, subject: ButlerEvent["subject"], extra: Partial<ButlerEvent> = {}): ButlerEvent => ({
  id: extra.id ?? `be_${kind}_${ulid()}`,
  at,
  domain: "requirement",
  kind,
  subject,
  actor: extra.actor ?? "person",
  summary,
  dedupe: extra.dedupe ?? `be:${kind}:${ulid()}`,
  level: extra.level ?? "record",
  ...(extra.ref ? { ref: extra.ref } : {}),
  ...(extra.source ? { source: extra.source } : {}),
  ...(extra.expectKind ? { expectKind: extra.expectKind } : {}),
  ...(extra.nag ? { nag: extra.nag } : {}),
});

/** A deliverable's name for a summary: its title, else the ref's last segment. */
function deliverableName(event: RequirementEvent): string {
  const note = event.note ?? event.field ?? "";
  return note.trim() || "交付物";
}

/**
 * One history line → one semantic event (§5.3). Deterministic: the id, dedupe
 * key and words are a pure function of the fact, so a replay is a no-op.
 * `record` is the requirement as it stands (null after a delete).
 */
export function projectRequirementEvent(event: RequirementEvent, record: Requirement | null, fallbackTitle?: string | null): ButlerEvent {
  const title = record?.title ?? (fallbackTitle || "(已删除的需求)");
  // A delivery or a verdict names a deliverable, whose own record carries the producing session
  // (the history line does not): read the thread back from it, as the Workshop does.
  const deliverable = event.from ? record?.deliverables.find((entry) => entry.id === event.from) : undefined;
  const subject: ButlerEvent["subject"] = { requirement: event.req };
  if (event.thread) subject.thread = event.thread;
  if (deliverable?.thread) subject.thread = deliverable.thread;
  const actor: ButlerEvent["actor"] = event.thread || deliverable?.by ? "agent" : "person";
  const base = { id: `be_${event.id}`, dedupe: `req:${event.id}`, actor, source: event.id };
  switch (event.kind) {
    case "created":
      return requirementEvent(event.at, "requirement.created", `新需求《${title}》`, subject, { ...base, level: "record" });
    case "deleted":
      return requirementEvent(event.at, "requirement.deleted", `需求《${title}》已删除`, subject, { ...base, level: "record" });
    case "stage": {
      const from = event.from ? requirementStageLabel(event.from as RequirementStage) : "—";
      const to = event.to ? requirementStageLabel(event.to as RequirementStage) : "—";
      const level: ButlerEvent["level"] = event.to === "design-review" || event.to === "done" ? "notify" : "record";
      return requirementEvent(event.at, "requirement.stage", `《${title}》阶段：${from} → ${to}`, subject, { ...base, level });
    }
    case "say": {
      // 审阅裁决: from = deliverable id, to = approved/annotated/ignored, note = the human words.
      if (event.field === "审阅裁决" && (event.to === "approved" || event.to === "annotated")) {
        return requirementEvent(event.at, "requirement.verdict", event.note ?? (event.to === "approved" ? `《${title}》已批准` : `《${title}》被退回`), subject, {
          ...base,
          level: "notify",
          actor: "person",
          ...(event.from ? { ref: { kind: "deliverable", id: event.from } } : {}),
        });
      }
      if (event.field === "审阅裁决" && event.to === "ignored") {
        return requirementEvent(event.at, "requirement.review_ignored", event.note ?? `《${title}》的本次审阅被主人忽略`, subject, {
          ...base,
          level: "record",
          actor: "person",
          ...(event.from ? { ref: { kind: "deliverable", id: event.from } } : {}),
        });
      }
      // 变更登记（owner 2026-12-05 spec 需求变更与收敛）：R 号即轮次,进事件组让管家转达
      // 会话「本轮 delta」。来源决定 actor——主人发话的变更 actor=person。
      if (event.field === "变更登记") {
        const source = event.to === "owner" ? "person" : event.to === "agent" ? "agent" : "person";
        return requirementEvent(event.at, "requirement.changed", event.note ?? `《${title}》有变更`, subject, { ...base, level: "notify", actor: source });
      }
      // A note written through the butler's action channel is the butler's own act (`say(id, …, "管家")`
      // prefixes the words): the ledger must show who did it, never borrow the person's voice.
      const actor: ButlerEvent["actor"] = event.note?.startsWith("管家:") ? "butler" : "agent";
      return requirementEvent(event.at, "requirement.note", event.note ?? `《${title}》有进展`, subject, { ...base, actor, level: "record" });
    }
    case "deliverable": {
      // Delivery: from = deliverable id, to = kind, note = title or ref (idempotent id = the deliverable).
      if (event.from && event.from.startsWith("dlv_")) {
        const kind = event.to && event.to in DELIVERABLE_KIND_LABELS ? DELIVERABLE_KIND_LABELS[event.to as DeliverableKind] : "交付物";
        const kindId = event.to && event.to in DELIVERABLE_KIND_LABELS ? event.to : null;
        return requirementEvent(event.at, "requirement.delivered", `交付${kind}《${deliverableName(event)}》，等主人裁决`, subject, {
          ...base,
          id: `be_${event.id}`,
          level: "notify",
          ref: { kind: "deliverable", id: event.from },
          // 期望种类的交付物到了 → 台账重置该种类的催办计数（spec §4）。
          ...(kindId ? { expectKind: kindId } : {}),
        });
      }
      return requirementEvent(event.at, "requirement.deliverable_removed", `撤下交付物：${(event.note ?? "").replace(/^removed:\s*/, "")}`, subject, { ...base, level: "record" });
    }
    case "checkpoint": {
      // 自动档检查点沉淀（owner 2026-12-31）：to = kind，note = 「标签《标题》（第 N 轮）」，from = 沉淀路径。
      const label = event.to && event.to in REQUIREMENT_CHECKPOINT_LABELS ? REQUIREMENT_CHECKPOINT_LABELS[event.to as RequirementCheckpointKind] : "检查点";
      return requirementEvent(event.at, "requirement.checkpoint", `交检查点「${label}」：${event.note ?? ""}${event.from ? `（${event.from}）` : ""}`, subject, {
        ...base,
        level: "notify",
        ...(event.from ? { ref: { kind: "checkpoint", id: event.from } } : {}),
      });
    }
    case "context": {
      const note = event.note ?? "";
      if (note.startsWith("removed:")) return requirementEvent(event.at, "requirement.context_removed", `撤下上下文：${note.slice(8).trim()}`, subject, { ...base, level: "record" });
      if (note.startsWith("changed:")) return requirementEvent(event.at, "requirement.context_changed", `修改上下文：${note.slice(8).trim()}`, subject, { ...base, level: "record" });
      return requirementEvent(event.at, "requirement.context_added", `需求补了上下文：${note || "材料"}`, subject, { ...base, level: "record" });
    }
    case "field": {
      if (event.field === "archived") {
        const archived = !!event.to;
        return requirementEvent(event.at, archived ? "requirement.archived" : "requirement.unarchived", archived ? `需求《${title}》已归档` : `需求《${title}》已恢复`, subject, { ...base, level: archived ? "record" : "notify" });
      }
      if (event.field === "threads") {
        // 解除会话关联（会话被删除）：from=thread id，没有 to——别误报成「挂上了会话」。
        if (event.from && !event.to) {
          return requirementEvent(event.at, "requirement.thread_unlinked", `《${title}》解除了会话关联（${event.note ?? "会话已删除"}）`, subject, { ...base, level: "record" });
        }
        // The linked thread is the fact's subject too: the ledger must carry the link that lets
        // that thread's later messages and questions reach this requirement.
        if (event.to) subject.thread = event.to;
        return requirementEvent(event.at, "requirement.thread_linked", `《${title}》挂上了会话`, subject, { ...base, level: "record" });
      }
      if (event.field === "title") return requirementEvent(event.at, "requirement.renamed", `需求改名：《${title}》`, subject, { ...base, level: "record" });
      return requirementEvent(event.at, "requirement.updated", `《${title}》的${event.field ?? "内容"}有更新`, subject, { ...base, level: "record" });
    }
    case "suggestion":
      return requirementEvent(event.at, "requirement.suggestion", `《${title}》的提议：${event.note ?? ""}`, subject, { ...base, level: "record" });
    default:
      return requirementEvent(event.at, "requirement.updated", `《${title}》有更新`, subject, { ...base, level: "record" });
  }
}

/** A message's first line: the one-line gist of a report. */
function firstLine(text: string): string {
  return (text.split("\n").find((line) => line.trim()) ?? "").trim().slice(0, 120) || "（空）";
}

/**
 * 执行会话汇报的摘要：剥掉 markdown 加粗/标题符、压平换行，**全文不截断**。
 * 汇报的惯用形是「加粗标题行 + 空行 + 正文」，firstLine 只会截到标题——管家手里
 * 没有正文就不敢代述细节（现场 2026-11-28 14:34：真琴采样的进展汇报只剩标题，
 * 管家只好让主人自己去线程里看）。摘要进 trace、台账进展和唤醒 digest，是管家
 * 转述的唯一依据，必须完整；汇报低频，全量进 prompt 的代价可以接受。
 */
/* ── 期望未达定时器（owner 2026-11-29 spec 管家工作流 §4；v2 会话驱动重构）─────
 * v2：判定不再看阶段期望——名下有活会话就监控，会话全部闲置超阈值才算真卡住。
 * 定时器把"卡住"变成事件，管家按提示词决定催或上报。判定是纯函数：输入需求 ×
 * 会话聚合 × 催办状态 × 时钟，产出事件或 null；它永不直接碰会话。
 * 去重键 = 需求×第几次，重启后天然去重。 */

/** v2 台账催办状态的记账键（不再按交付物种类分账——催的是"会话卡住"这件事）。 */
const EXPECTING_NAG_KEY = "sessions";

/** 阈值常量（spec Further Notes：先这么定，跑两周再调）。
 *  ⚠ 验证期临时值（owner 2026-11-29「闲置 1 分钟就去催办」）：闲置 1 分钟 / 冷却 1 分钟，
 *  便于观察催办全流程；验证完成后改回 20 分钟，或走 expecting-config 按需设置。 */
export const EXPECTING_IDLE_MS = 60_000;
export const EXPECTING_COOLDOWN_MS = 60_000;
export const EXPECTING_MAX_NAGS = 2;

export interface ExpectingInput {
  req: string;
  title: string;
  /** 名下活会话状态：working=有会话在出活（不催）；idleMs=最短闲置时长。 */
  session: { working: boolean; idleMs: number | null; sessions: number } | null;
  /** 球在主人手里（线程最新一条消息带着未回答的问题 = 需求在等主人答复）：暂停催办。 */
  blocked?: boolean;
  /** 台账里的催办状态（count / lastNagAt(ms) / stalled）。 */
  nags: { count: number; lastNagAt: number; stalled: boolean };
  /** 本需求已用过的去重编号（从台账 handled 扫出）：新回合第 N 次可能撞旧回合的键，
   *  取号时跳过（现场 2026-11-30：撞键事件被当重放吞掉，已到点钉死不动）。 */
  usedNos?: number[];
  now: number;
  /** 阈值（owner 2026-11-29「闲置 20 分钟要做成配置」）：缺省用代码常量。 */
  thresholds?: { idleMs?: number; cooldownMs?: number; maxNags?: number };
}

/**
 * 判定一次：该不该为这条需求发「期望未达」。纯函数，不发指令。
 * v2（owner 2026-11-29「只要还在干活就监控，就得催」）：判定改为**会话工作驱动**——
 * 阶段/交付物种类门整个退役；名下有活会话且全部闲置超阈值才算真卡住（任一会话在
 * 出活 = 需求在推进）。v2.1（owner 2026-11-29「等主人答复要暂停；恢复干活重置次数」）：
 * 球在主人手里 → 暂停（这不是卡住，是阻塞，催不得）；次数重置在规则表（working 清零）。
 */
export function expectingEventOf(input: ExpectingInput): ButlerEvent | null {
  const session = input.session;
  if (!session || session.sessions === 0) return null;
  if (session.working) return null;
  if (input.blocked) return null;
  const idleLimit = input.thresholds?.idleMs ?? EXPECTING_IDLE_MS;
  if ((session.idleMs ?? 0) < idleLimit) return null; // 闲置还没到阈值：不算卡住
  const cooldownMs = input.thresholds?.cooldownMs ?? EXPECTING_COOLDOWN_MS;
  const maxNags = input.thresholds?.maxNags ?? EXPECTING_MAX_NAGS;
  if (input.nags.stalled) return null;
  const lastNagAt = input.nags.lastNagAt || 0;
  if (input.nags.count > 0 && input.now - lastNagAt < cooldownMs) return null;
  const stalled = input.nags.count >= maxNags;
  let no = input.nags.count + 1;
  if (input.usedNos && input.usedNos.length > 0) {
    const used = new Set(input.usedNos);
    while (used.has(no)) no += 1;
  }
  const idleMin = Math.round((session.idleMs ?? 0) / 60_000);
  const summary = stalled
    ? `《${input.title}》的会话已闲置 ${idleMin} 分钟且两轮催办无果，可能卡住了——请您过目`
    : `《${input.title}》的会话已闲置 ${idleMin} 分钟`;
  return {
    id: `be_exp_${input.req}_${no}${stalled ? "_stalled" : ""}`,
    at: new Date(input.now).toISOString(),
    domain: "requirement",
    kind: "requirement.expecting",
    subject: { requirement: input.req },
    actor: "system",
    summary,
    dedupe: `expecting:${input.req}:${no}${stalled ? ":stalled" : ""}`,
    level: "notify",
    nag: { no, stalled },
  };
}

export function agentReportBrief(text: string): string {
  return (
    text
      .replace(/\*\*/g, "")
      .replace(/^#+\s*/gm, "")
      .replace(/\s*\n+\s*/g, " / ")
      .trim() || "（空）"
  );
}

/** One journal line → the message/question events it carries. `messageOf` supplies
 *  the asking session for a question (the store owns the record). */
export function projectInboxLine(line: InboxLine, messageOf: (id: string) => InboxMessage | null | undefined, subjectOf?: (threadId: string) => string | null): ButlerEvent[] {
  if (line.kind === "message") {
    const message = line.record;
    if (isInboxNote(message)) return [];
    const subject = { thread: message.thread_id };
    const ref = { kind: "message", id: message.id };
    if (message.author.kind === "person") {
      const place = subjectOf?.(message.thread_id) ?? null;
      return [{
        id: `be_msg_${message.id}_person`,
        at: line.at,
        domain: "thread",
        kind: "thread.person_message",
        subject,
        actor: "person",
        summary: `${place ? `「${place}」` : "一个会话"}里主人在说话`,
        ref,
        source: message.id,
        dedupe: `msg:${message.id}:person`,
        level: "record",
      }];
    }
    const who = inboxAgentName(message.author);
    const events: ButlerEvent[] = [];
    if (message.turn_error) {
      events.push({
        id: `be_msg_${message.id}_failed`,
        at: line.at,
        domain: "session",
        kind: "session.failed",
        subject: { ...(message.author.session ? { session: message.author.session } : {}), thread: message.thread_id },
        actor: "agent",
        summary: `${who} 的会话失败：${agentReportBrief(message.body)}`,
        ref,
        source: message.id,
        dedupe: `msg:${message.id}:failed`,
        level: "notify",
      });
    } else {
      events.push({
        id: `be_msg_${message.id}_agent`,
        at: line.at,
        domain: "thread",
        kind: "thread.agent_message",
        subject,
        actor: "agent",
        summary: `${who} 汇报了一条消息：${agentReportBrief(message.body)}`,
        ref,
        source: message.id,
        dedupe: `msg:${message.id}:agent`,
        // 执行会话的回复是要人看的事情，不能只进账本不叫醒管家（现场 2026-11-27：
        // 08:02 的回复落了账，唤醒摘要却只有「现在等你 1 件」，正文没人捎）。
        level: "notify",
      });
    }
    return events;
  }
  if (line.kind === "question") {
    const question = line.record;
    // Only a standing ask reaches the butler: an answered, set-aside or superseded one is
    // history; an action item (owner 2026-11-30「:::action 也要给到主人」) counts too —
    // it is the person's own to DO, and stays until its action_result lands.
    const settled = question.answer || (question.kind === "action" ? question.action_result : false);
    if (settled || question.superseded_by || question.set_aside) return [];
    const asked = messageOf(question.message_id);
    const authorSession = asked?.author.kind === "agent" ? asked.author.session : null;
    const who = asked ? inboxAgentName(asked.author) : "一个会话";
    // A permission prompt is the Inbox's own card (`perm:<session>`): the session it stands for is
    // waiting on the person, not asking a question of its own.
    const permission = !!authorSession?.startsWith(INBOX_PERMISSION_SESSION_PREFIX);
    const session = permission ? authorSession!.slice(INBOX_PERMISSION_SESSION_PREFIX.length) : authorSession;
    const isAction = question.kind === "action";
    return [{
      id: `be_question_${question.id}`,
      at: line.at,
      domain: "thread",
      kind: isAction ? "thread.agent_action" : permission ? "session.waiting_person" : "thread.agent_question",
      subject: { thread: asked?.thread_id ?? question.message_id, ...(session ? { session } : {}) },
      actor: "agent",
      summary: isAction
        ? `${who} 在等主人动手：${question.prompt.trim().slice(0, 120)}`
        : permission
          ? `${who} 在等主人批准一个操作：${question.prompt.trim().slice(0, 120)}`
          : `${who} 在等主人回答：${question.prompt.trim().slice(0, 120)}`,
      ref: { kind: "question", id: question.id },
      source: question.id,
      dedupe: `question:${question.id}`,
      level: "notify",
    }];
  }
  return [];
}

/** Live sessions before/after a poll → started / working / ended (§5.2's session domain). */
export function projectSessionChanges(previous: ReadonlyMap<string, ButlerSessionNow>, now: readonly ButlerSessionNow[], at: string): ButlerEvent[] {
  const events: ButlerEvent[] = [];
  const seen = new Set<string>();
  for (const session of now) {
    seen.add(session.session);
    const name = session.label ?? `会话 ${session.session.slice(0, 8)}`;
    const before = previous.get(session.session);
    if (!before) {
      events.push({
        id: `be_sess_${session.session}_started_${session.startedAt}`,
        at,
        domain: "session",
        kind: "session.started",
        subject: { session: session.session },
        actor: "agent",
        summary: `${name} 开始了一个会话`,
        dedupe: `sess:${session.session}:started:${session.startedAt}`,
        level: "record",
      });
    }
    if (session.busy === true && before?.busy !== true) {
      events.push({
        id: `be_sess_${session.session}_working_${at}`,
        at,
        domain: "session",
        kind: "session.working",
        subject: { session: session.session },
        actor: "agent",
        summary: `${name} 在干活`,
        dedupe: `sess:${session.session}:working:${at}`,
        level: "record",
      });
    }
  }
  for (const [id, before] of previous) {
    if (seen.has(id)) continue;
    events.push({
      id: `be_sess_${id}_ended_${at}`,
      at,
      domain: "session",
      kind: "session.ended",
      subject: { session: id },
      actor: "agent",
      summary: `${before.label ?? `会话 ${id.slice(0, 8)}`} 结束了`,
      dedupe: `sess:${id}:ended:${at}`,
      level: "record",
    });
  }
  return events;
}

// ─────────────────────────────── ledger ───────────────────────────────────

/** Read a ledger's JSON, or null when there is none/unreadable. */
function readLedger(path: string): ButlerLedger | null {
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<ButlerLedger>;
    if (!parsed || parsed.v !== 1 || typeof parsed.req !== "string") return null;
    // A file from an older shape reads as its empty parts, never as a crash on the next fact.
    return {
      ...parsed,
      v: 1,
      req: parsed.req,
      title: typeof parsed.title === "string" ? parsed.title : parsed.req,
      stage: typeof parsed.stage === "string" ? parsed.stage : "design",
      archived: parsed.archived === true,
      ...(parsed.tombstone === true ? { tombstone: true as const } : {}),
      background: {
        why: parsed.background?.why ?? null,
        constraints: Array.isArray(parsed.background?.constraints) ? parsed.background.constraints : [],
        decisions: Array.isArray(parsed.background?.decisions) ? parsed.background.decisions : [],
        links: Array.isArray(parsed.background?.links) ? parsed.background.links : [],
      },
      timeline: Array.isArray(parsed.timeline) ? parsed.timeline : [],
      todos: {
        on_person: Array.isArray(parsed.todos?.on_person) ? parsed.todos.on_person : [],
        on_session: Array.isArray(parsed.todos?.on_session) ? parsed.todos.on_session : [],
        on_butler: Array.isArray(parsed.todos?.on_butler) ? parsed.todos.on_butler : [],
      },
      next_action: parsed.next_action ?? null,
      cursor: { lastEventId: parsed.cursor?.lastEventId ?? null },
      handled: Array.isArray(parsed.handled) ? parsed.handled : [],
      nags: typeof parsed.nags === "object" && parsed.nags ? (parsed.nags as ButlerLedger["nags"]) : {},
      updated_at: typeof parsed.updated_at === "string" ? parsed.updated_at : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function writeFileAtomic(path: string, text: string): void {
  mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
  const staged = `${path}.tmp`;
  writeFileSync(staged, text, { mode: 0o600 });
  renameSync(staged, path);
}

/** Push `item` unless it is there already (a projection rebuild must not double a todo). */
function addTodo(list: string[], item: string): void {
  if (item && !list.includes(item)) list.push(item);
}

function dropTodosStarting(list: string[], prefix: string): void {
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.startsWith(prefix)) list.splice(i, 1);
}

/** The deterministic rule table (§7.1), as far as M1 goes: what should happen next. */
/**
 * 编排指令（owner 2026-11-30 动态提示词注入 spec）：事件 → 管家下一步的一句话。
 * 与台账「下一步」同一张表（单一来源）；返回 null 的事件（record 级、非编排类）不带指令。
 * 动态注入（takeDigest）与台账（nextActionOf）都消费它。
 */
function butlerDirectiveOf(event: ButlerEvent): string | null {
  switch (event.kind) {
    case "requirement.delivered": {
      const kind = event.expectKind;
      if (kind === "checklist") return "对照需求卡的验收段把清单送审（request-review），等主人裁决";
      if (kind === "file") return "把文件挂上审批（request-review），等主人裁决";
      return "调 request-review 挂上审批，等主人裁决";
    }
    case "thread.agent_question":
      return "先按需求卡/线程里主人已经明确说过的话用 tell-session 直接答复；只有主人没说过、且会话真的卡住等答案的具体缺口才转达，只问缺口一项，不要替会话转问「要不要继续」这类可自行决定的事——转达按 butler-relay 技能判档开场";
    case "session.failed":
      return "向主人报告失败原因与重试建议——转达按 butler-relay 技能判档开场";
    case "butler.action.approved":
      return "按结果回复主人并做主人已交代的下一步（如启动执行会话）；主人没交代的不要主动问要不要做——回复按 butler-relay 技能判档开场";
    case "butler.action.denied":
    case "butler.action.failed":
      return "把主人的决定/失败原因如实转告，并提出修正路径——转告按 butler-relay 技能判档开场";
    case "butler.action.ignored":
    case "requirement.review_ignored":
      return "主人忽略了这次审批（未批准也未退回）——这是主人的明确决定：不要重挂、不要反问是否重挂、不要再催这次送审；按主人既有交代继续，或保持安静/一句【知会】即可";
    case "thread.agent_action":
      return "先确认是不是只有主人能做、主人没交代过且真的卡住；是才转达主人，否则按现有交代处理或【知会】——转达按 butler-relay 技能判档开场（默认【知会】，真阻塞才【等你】）";
    case "requirement.expecting":
      return event.nag?.stalled ? "不再催，向主人上报会话可能卡住" : "用 tell-session 提醒会话交付 spec";
    default:
      return null;
  }
}

function nextActionOf(event: ButlerEvent): ButlerLedger["next_action"] {
  switch (event.kind) {
    case "requirement.delivered":
      // 与唤醒指令同一句话（同表驱动）：台账读到什么，管家收到的【动态】就说什么。
      return { text: butlerDirectiveOf(event) ?? `提醒主人审阅：${event.summary}`, why: "交付物在等主人裁决", level: "notify", at: event.at };
    case "requirement.verdict":
      return event.ref && event.summary.includes("退回")
        ? { text: "把批注转达给产出会话；会话不在就提醒主人重开", why: "主人退回了，需要按批注修改", level: "notify", at: event.at }
        : { text: "记录裁决，会话已可继续", why: "主人给了结论", level: "notify", at: event.at };
    case "session.failed":
      return { text: butlerDirectiveOf(event) ?? "说明失败原因，并给出重试或改配置的下一步", why: "会话失败了，主人在等解释", level: "notify", at: event.at };
    case "thread.agent_question":
      return { text: butlerDirectiveOf(event) ?? "提醒主人回答", why: "会话停在一个问题上", level: "notify", at: event.at };
    case "session.waiting_person":
      return { text: "提醒主人批准这个操作", why: "会话停在一次授权上", level: "notify", at: event.at };
    case "requirement.stage":
      return event.summary.includes("设计评审") ? { text: "看看设计稿是否已交付；没有就提醒产出会话补上", why: "需求进入设计评审", level: "notify", at: event.at } : null;
    default:
      return null;
  }
}

/** One semantic event → its ledger (§6.3). Pure enough to test without files. */
export function applyEventToLedger(ledger: ButlerLedger, event: ButlerEvent, merged = false): void {
  // Links the timeline does not carry in words (the facts behind it).
  if (event.subject.thread) {
    const known = ledger.background.links.some((link) => link.kind === "thread" && link.ref === event.subject.thread);
    if (!known) ledger.background.links.push({ kind: "thread", ref: event.subject.thread });
  }
  if (event.ref?.kind === "deliverable") {
    const known = ledger.background.links.some((link) => link.kind === "deliverable" && link.ref === event.ref!.id);
    if (!known) ledger.background.links.push({ kind: "deliverable", ref: event.ref.id });
  }

  // Timeline: append, folding short bursts of record-level facts (§5.5).
  const last = ledger.timeline[ledger.timeline.length - 1];
  if (merged && last) {
    last.summary = event.summary;
    last.eventIds.push(event.id);
    last.merged = (last.merged ?? 1) + 1;
    last.actor = event.actor;
    last.kind = event.kind;
  } else {
    ledger.timeline.push({ at: event.at, summary: event.summary, eventIds: [event.id], actor: event.actor, kind: event.kind });
  }
  if (ledger.timeline.length > BUTLER_TIMELINE_KEEP) ledger.timeline.splice(0, ledger.timeline.length - BUTLER_TIMELINE_KEEP);

  // Todos (§6.4) and the next action.
  const title = ledger.title;
  switch (event.kind) {
    case "requirement.delivered":
      addTodo(ledger.todos.on_person, `审阅：${event.summary.replace(/^交付/, "").replace(/，等主人裁决$/, "")}`);
      // 新交付 = 上一轮会话已把事交代清楚；旧的「会话结束」提醒退场。
      dropTodosStarting(ledger.todos.on_butler, "看看会话结束时");
      // 交付物到达（收敛出口之一，v2）：新一轮——催办状态整个清零。
      resetNagRound(ledger);
      break;
    case "requirement.expecting":
      // 定时器产出的期望未达：把第几次/时间记进台账（纯状态的转移，动作在管家提示词里）。
      if (event.nag) {
        ledger.nags ??= {};
        // count 是回合相对的（本回合第几次），event.nag.no 是全局去重编号（跨回合递增）
        // ——两者分家，不然新回合继承旧编号会被立刻判满升级（现场 2026-11-30）。
        const prevNag = ledger.nags?.[EXPECTING_NAG_KEY];
        ledger.nags[EXPECTING_NAG_KEY] = { count: (prevNag?.count ?? 0) + 1, lastNagAt: Date.parse(event.at) || 0, stalled: event.nag.stalled };
      }
      break;
    case "requirement.verdict":
      dropTodosStarting(ledger.todos.on_person, "审阅：");
      // 裁决已落：旧版「盯着这份交付物的裁决」催盯提醒退场（owner 2026-12-15）。
      dropTodosStarting(ledger.todos.on_butler, "盯着这份交付物的裁决");
      if (event.summary.includes("退回")) addTodo(ledger.todos.on_person, `看批注并决定下一步：${title}`);
      else addTodo(ledger.todos.on_session, `${title}：按批准的方向继续`);
      break;
    case "requirement.archived":
      ledger.todos.on_person = [];
      ledger.todos.on_session = [];
      ledger.todos.on_butler = [];
      break;
    case "requirement.deleted":
      // A tombstone: the history stays readable, but nothing about it may ever ask again (§10).
      ledger.tombstone = true;
      ledger.todos.on_person = [];
      ledger.todos.on_session = [];
      ledger.todos.on_butler = [];
      ledger.next_action = null;
      break;
    case "session.failed": {
      // The reason alone: the todo must not read "处理失败的会话：…会话失败：…".
      const reason = event.summary.replace(/^.*?的会话失败：/, "");
      addTodo(ledger.todos.on_person, `处理失败的会话：${reason}`);
      // 会话崩了：在跑清掉，等人的事由上面的条目承担。
      dropTodosStarting(ledger.todos.on_session, `${title}：`);
      break;
    }
    case "thread.person_message":
      // 主人在线程里开了口 = 球回到 Agent 手里（owner 2026-11-29「需要你只算最新的
      // 一个问题」）：回答类待办随之退场——问题已被更新的消息盖过去，成了历史。
      dropTodosStarting(ledger.todos.on_person, "回答：");
      dropTodosStarting(ledger.todos.on_person, "动手：");
      break;
    case "thread.agent_action":
      addTodo(ledger.todos.on_person, `动手：${event.summary.replace(/^.*?在等主人动手：/, "")}`);
      break;
    case "thread.agent_question":
    case "session.waiting_person":
      addTodo(ledger.todos.on_person, `回答：${event.summary.replace(/^.*?在等主人(?:回答|批准一个操作)：/, "")}`);
      break;
    case "session.started":
    case "session.working":
      // 会话起来了：启动失败 / 批注待办 / 「按批准方向继续」这些旧待办都已翻篇
      // （owner 2026-12-15「台账等你会一直存在」现场：处理失败的会话永远不会被清）。
      dropTodosStarting(ledger.todos.on_person, "处理失败的会话：");
      dropTodosStarting(ledger.todos.on_person, "看批注并决定下一步：");
      dropTodosStarting(ledger.todos.on_session, `${title}：按批准的方向继续`);
      dropTodosStarting(ledger.todos.on_butler, "看看会话结束时");
      // 在跑的来源（owner 2026-11-29「在跑没啥用」现场：会话在干活、在跑却是 0——
      // 此前的规则表没有任何一条往 on_session 加，只有裁决通过才加一次）。文本固定，
      // addTodo 按整串去重，反复的 working 不会刷屏。
      addTodo(ledger.todos.on_session, `${title}：会话正在干活`);
      // Agent 恢复干活 = 新回合（owner 2026-11-29「恢复干活就重置次数」）：催办状态
      // 清零——busy 是暂停也是洗牌，下一次闲置从第 1 次重新数。
      if (ledger.nags && Object.keys(ledger.nags).length > 0) ledger.nags = {};
      resetNagRound(ledger);
      break;
    case "session.ended":
      // 会话停了：这个需求不再有在跑的活。
      dropTodosStarting(ledger.todos.on_session, `${title}：`);
      addTodo(ledger.todos.on_butler, "看看会话结束时，手上的事有没有交代清楚");
      break;
    case "requirement.stage":
      if (event.summary.includes("已完成")) ledger.todos.on_session = [];
      break;
    default:
      break;
  }

  const next = nextActionOf(event);
  if (next) ledger.next_action = next;
  ledger.cursor.lastEventId = event.id;
  ledger.updated_at = new Date().toISOString();
  if (event.kind === "requirement.archived") ledger.archived = true;
  if (event.kind === "requirement.unarchived") ledger.archived = false;
}

/** 新回合（交付到达 / Agent 恢复干活）：清催办状态，连 handled 里的 expecting 去重键
 *  一起清——去重键含「第几次」，上一轮用过的 `:1`/`:2` 不清的话，新一轮的第 1 次
 *  会被当重放吞掉，计数永远停在 0（现场 2026-11-30：已到点·余2次钉死几分钟不动）。 */
function resetNagRound(ledger: ButlerLedger): void {
  if (ledger.nags && Object.keys(ledger.nags).length > 0) ledger.nags = {};
  const prefix = `expecting:${ledger.req}:`;
  if (ledger.handled.some((key) => key.startsWith(prefix))) {
    ledger.handled = ledger.handled.filter((key) => !key.startsWith(prefix));
  }
}

/** The human-readable view of a ledger (§6.1): the butler reads this one. */
export function renderLedger(ledger: ButlerLedger): string {
  const lines: string[] = [
    `# 《${ledger.title}》`,
    "",
    `> 需求 \`${ledger.req}\` · 阶段：${requirementStageLabel(ledger.stage as RequirementStage)}${ledger.tombstone ? " · 已删除（只读）" : ""} · 更新：${ledger.updated_at}`,
    "",
  ];
  const timeline = ledger.timeline.length > BUTLER_TIMELINE_SHOWN ? ledger.timeline.slice(-BUTLER_TIMELINE_SHOWN) : ledger.timeline;
  const older = ledger.timeline.length - timeline.length;
  lines.push("## 进展", "");
  if (older > 0) lines.push(`（更早 ${older} 条见同名 .json）`, "");
  if (timeline.length === 0) lines.push("（还没有动态）", "");
  for (const entry of timeline) lines.push(`- ${entry.at}　${entry.summary}${entry.merged && entry.merged > 1 ? `（合并 ${entry.merged} 条）` : ""}`);
  lines.push("");
  const section = (heading: string, items: readonly string[]) => {
    if (items.length === 0) return;
    lines.push(`## ${heading}`, "");
    for (const item of items) lines.push(`- ${item}`);
    lines.push("");
  };
  section("等你", ledger.todos.on_person);
  section("等会话", ledger.todos.on_session);
  section("等管家", ledger.todos.on_butler);
  if (ledger.background.why) lines.push("## 背景", "", ledger.background.why, "");
  if (ledger.background.constraints.length > 0) {
    lines.push("## 约束", "");
    for (const item of ledger.background.constraints) lines.push(`- ${item}`);
    lines.push("");
  }
  if (ledger.background.decisions.length > 0) {
    lines.push("## 决策", "");
    for (const decision of ledger.background.decisions) lines.push(`- ${decision.at}　${decision.by === "person" ? "主人" : "管家"}：${decision.text}`);
    lines.push("");
  }
  if (ledger.next_action) lines.push("## 下一步", "", `${ledger.next_action.text}`, `（因为：${ledger.next_action.why}）`, "");
  return lines.join("\n").trimEnd() + "\n";
}

// ─────────────────────────────── brief ────────────────────────────────────

/** The brief from the ledgers (§6.4: the three columns are its only source). */
export function buildBrief(ledgers: readonly ButlerLedger[], at: string): ButlerBrief {
  const waiting: ButlerBrief["waiting"] = [];
  const running: ButlerBrief["running"] = [];
  const butler: string[] = [];
  for (const ledger of ledgers) {
    if (ledger.archived || ledger.tombstone) continue;
    for (const item of ledger.todos.on_person) waiting.push({ req: ledger.req, title: ledger.title, text: item });
    for (const item of ledger.todos.on_session) running.push({ req: ledger.req, title: ledger.title, text: item });
  }
  const shownWaiting = waiting.slice(0, BUTLER_BRIEF_ITEMS_MAX);
  const shownRunning = running.slice(0, BUTLER_BRIEF_ITEMS_MAX);
  const lines: string[] = [];
  if (shownWaiting.length > 0) {
    lines.push(`今天等你 ${waiting.length} 件`);
    shownWaiting.forEach((item, index) => lines.push(`${index + 1}) 「${item.title}」${item.text}`));
  }
  if (shownRunning.length > 0) lines.push(`在跑 ${running.length} 件：${shownRunning.map((item) => `「${item.title}」${item.text}`).join("；")}`);
  for (const ledger of ledgers) if (ledger.next_action && !ledger.archived && !ledger.tombstone) butler.push(`${ledger.title}：${ledger.next_action.text}`);
  if (lines.length === 0) lines.push("今天没有等你的事。");
  return {
    at,
    waiting: shownWaiting,
    running: shownRunning,
    butler,
    more: Math.max(0, waiting.length - shownWaiting.length) + Math.max(0, running.length - shownRunning.length),
    text: lines.join("\n"),
  };
}

// ─────────────────────────────── service ──────────────────────────────────

export interface ButlerEvents {
  start(): void;
  stop(): void;
  /** 现在什么情况. */
  brief(): ButlerBrief;
  ledger(requirement: string): ButlerLedger | null;
  ledgers(): ButlerLedger[];
  /** The ledger's reading view (md), for the window's read route. */
  ledgerMarkdown(requirement: string): string | null;
  /** The pending wake text (≤ 12 lines, notify-level facts since the last look), and mark it seen. */
  takeDigest(maxLines?: number): string;
  /** Recent semantic events, newest last (the brief, and a debug read). */
  recent(limit?: number): ButlerEvent[];
  /** A fact from the action face (a butler action): projected and recorded like any other. */
  record(event: ButlerEvent): void;
  /** 整板回顾包（owner 2026-12-05 spec 管家回顾机制）：每个活跃需求一包现状。 */
  reviewBoard(): ReviewPacket[];
  /** 落一次回顾决定（record-review 动词的执行体）：台账 review 字段 + 进展一行。 */
  recordReview(req: string, input: { decision: ReviewDecisionKey; why?: string; checkpoint?: string }): boolean;
  /** 删需求/清台账时同步遗忘内存台账（inbox-butler-data.ts 的结构子集）。 */
  forgetRequirement(requirement: string): void;
  forgetAllLedgers(): void;
  /** The routes the butler's window reads (same origin only): brief and ledgers. */
  route(req: Request, url: URL): Promise<Response | null>;
}

export function createButlerEvents(options: ButlerEventsOptions): ButlerEvents {
  const now = options.now ?? Date.now;
  const dir = options.dir;
  const ledgerDir = join(dir, "ledger");
  const cursorPath = join(dir, "events.cursor.json");
  const wakeDelayMs = options.wakeDelayMs ?? BUTLER_WAKE_DELAY_MS;
  const pollMs = options.pollMs ?? BUTLER_SESSION_POLL_MS;

  const ledgers = new Map<string, ButlerLedger>();
  /** Recent semantic events (memory only): the wake digest's window. */
  const recent: ButlerEvent[] = [];
  const lastMerge = new Map<string, { at: number; domain: string }>();
  const lastNotified = new Map<string, number>();
  const systemNotes: { at: string; text: string }[] = [];
  const cleanups: (() => void)[] = [];
  let cursor: ButlerCursorFile = { v: 1, requirement: null, thread: 0, delivered_at: null, at: null };
  let started = false;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let wakeTimer: ReturnType<typeof setTimeout> | null = null;
  let previousSessions = new Map<string, ButlerSessionNow>();

  const iso = () => new Date(now()).toISOString();

  const persistCursor = () => {
    cursor.at = iso();
    try {
      writeFileAtomic(cursorPath, `${JSON.stringify(cursor, null, 2)}\n`);
    } catch {
      // A cursor that cannot be written still moves in memory: the session keeps working.
    }
  };

  const ledgerPathOf = (req: string) => join(ledgerDir, `${req.replace(/[^A-Za-z0-9_-]/g, "_")}.json`);

  const saveLedger = (ledger: ButlerLedger) => {
    try {
      writeFileAtomic(ledgerPathOf(ledger.req), `${JSON.stringify(ledger, null, 2)}\n`);
      writeFileAtomic(join(ledgerDir, `${ledger.req.replace(/[^A-Za-z0-9_-]/g, "_")}.md`), renderLedger(ledger));
    } catch {
      // Ledger writes are a projection: the next event tries again.
    }
  };

  const loadLedgers = () => {
    if (!existsSync(ledgerDir)) return;
    for (const name of readdirSync(ledgerDir)) {
      if (!name.endsWith(".json")) continue;
      const ledger = readLedger(join(ledgerDir, name));
      if (ledger) ledgers.set(ledger.req, ledger);
    }
  };

  const loadCursor = () => {
    try {
      const parsed = JSON.parse(readFileSync(cursorPath, "utf8")) as Partial<ButlerCursorFile>;
      cursor = {
        v: 1,
        requirement: typeof parsed.requirement === "string" ? parsed.requirement : null,
        thread: typeof parsed.thread === "number" && Number.isFinite(parsed.thread) ? parsed.thread : 0,
        delivered_at: typeof parsed.delivered_at === "string" ? parsed.delivered_at : null,
        handled: Array.isArray(parsed.handled) ? parsed.handled.filter((key): key is string => typeof key === "string") : [],
        at: typeof parsed.at === "string" ? parsed.at : null,
      };
    } catch {
      // No cursor: a first attach.
    }
  };

  /** The ledger for a requirement, made on first sight (title/stage from the record). */
  const ledgerOf = (req: string, record: Requirement | null): ButlerLedger => {
    let ledger = ledgers.get(req);
    if (!ledger) {
      ledger = {
        v: 1,
        req,
        title: record?.title ?? "(已删除的需求)",
        stage: record?.stage ?? "design",
        archived: record?.archived_at != null,
        background: { why: null, constraints: [], decisions: [], links: [] },
        timeline: [],
        todos: { on_person: [], on_session: [], on_butler: [] },
        next_action: null,
        cursor: { lastEventId: null },
        handled: [],
        updated_at: iso(),
      };
      ledgers.set(req, ledger);
    }
    if (record) {
      ledger.title = record.title;
      ledger.stage = record.stage;
      ledger.archived = record.archived_at != null;
    }
    return ledger;
  };

  /** A ledger from the requirement as it stands, for a first attach (no history replayed). */
  const seedLedger = (record: Requirement) => {
    const ledger = ledgerOf(record.id, record);
    // Its sessions now running: the link that lets their later facts reach this ledger.
    for (const threadId of record.threads) {
      if (!ledger.background.links.some((link) => link.kind === "thread" && link.ref === threadId)) ledger.background.links.push({ kind: "thread", ref: threadId });
    }
    for (const deliverable of record.deliverables) {
      if (deliverable.verdict) continue;
      if (deliverable.thread && !ledger.background.links.some((link) => link.kind === "thread" && link.ref === deliverable.thread)) {
        ledger.background.links.push({ kind: "thread", ref: deliverable.thread });
      }
      addTodo(ledger.todos.on_person, `审阅：${deliverable.title ?? deliverable.ref}`);
    }
    if (record.waiting) addTodo(ledger.todos.on_person, `回话：${record.title} 的会话在等主人`);
    ledger.updated_at = iso();
    saveLedger(ledger);
  };

  /** The requirement whose ledger carries this thread, when a fact names only the thread. */
  const requirementOfThread = (threadId: string | undefined): string | null => {
    if (!threadId) return null;
    for (const ledger of ledgers.values()) {
      if (ledger.archived) continue;
      if (ledger.background.links.some((link) => link.kind === "thread" && link.ref === threadId)) return ledger.req;
    }
    return null;
  };

  /** 球权现算（owner 2026-11-29「只算最新的一个问题」）：需求 → 最新未答问题球。
   *  账本路由（需要你数字）与催办定时器（等主人答复即暂停）共用同一份派生。 */
  const ballsNow = (): Map<string, QuestionBall[]> =>
    options.inbox?.questionRecords && options.inbox?.thread
      ? questionBalls(
          options.inbox.questionRecords(),
          (id) => options.inbox!.message(id),
          (threadId) => {
            const messages = options.inbox!.thread!(threadId)?.messages ?? [];
            return messages.length ? messages[messages.length - 1]!.id : null;
          },
          (threadId) => requirementOfThread(threadId),
        )
      : new Map<string, QuestionBall[]>();

  /** Ingest one semantic event: dedupe, fold, ledger, wake. */
  const ingest = (incoming: ButlerEvent) => {
    // A session or message fact names its thread; the ledger that thread belongs to is the one
    // that must carry it (a question in a requirement's session is the requirement's waiting).
    // A bare session fact (started/working/ended) finds its thread through the store.
    const thread = incoming.subject.thread ?? (incoming.subject.session ? options.inbox?.threadOfSession?.(incoming.subject.session) ?? undefined : undefined);
    const owner = incoming.subject.requirement ? null : requirementOfThread(thread);
    const event: ButlerEvent = owner ? { ...incoming, subject: { ...incoming.subject, thread, requirement: owner } } : incoming;
    // 主人的裁决（2026-12-04「会话没关联到需求，这个事件管家就忽略掉」；同日补充：海报
    // 线程的进展汇报也是没挂需求的会话送进来的——thread 域同样要挡）：没有需求归属的
    // 会话事实与线程事实（started/working/ended/waiting、汇报/提问/等动手）整个不入账
    // ——不进动态、不进行为轨迹、不进台账。主人和任意 agent 的日常对话不再被管家听见；
    // 会话挂上需求后自然恢复入账（thread_linked 起算，只从现在开始）。唯一的豁免是
    // session.failed（owner 2026-11-30「启动失败接入管家行为流」）：失败稀少且可行动。
    if ((event.domain === "session" || event.domain === "thread") && !event.subject.requirement && event.kind !== "session.failed") return;
    // 审批闭环（owner 2026-11-30 审阅按钮流程）：主人在评审页提交的 verdict 一落账，
    // 对应的待审 request-review 审批单自动销账——不再要求主人在面板里重复点批准。
    if (event.kind === "requirement.verdict" && event.ref?.kind === "deliverable" && event.ref.id) {
      options.resolveRequestReview?.(event.ref.id, !event.summary.includes("退回"), event.summary);
    }
    // One fact, once: the same dedupe key (a replay, a double delivery) is handled a single time,
    // whichever domain it belongs to. The list lives in the cursor file so a restart keeps it.
    const handled = cursor.handled ?? (cursor.handled = []);
    if (handled.includes(event.dedupe)) return;
    handled.push(event.dedupe);
    if (handled.length > BUTLER_HANDLED_KEEP) handled.splice(0, handled.length - BUTLER_HANDLED_KEEP);
    const req = event.subject.requirement;
    // 自愈重挂（owner 2026-12-05 独角兽案:「会话在干活,卡上却没有关联会话」）：事件
    // 同时带着需求与会话线程而来,而卡上没挂这条线程——链接是在归档剥链/重开漏接时
    // 丢的,在这里补回;thread_linked 事件(record 级)照走正常入账,孤儿卡绝根。
    const threadOfEvent = event.subject.thread;
    if (req && threadOfEvent && options.requirements?.store.link) {
      try {
        const record = options.requirements.store.get(req)?.requirement;
        if (record && !record.threads.includes(threadOfEvent)) options.requirements.store.link(req, threadOfEvent);
      } catch {
        // 挂不上不挡事件本身。
      }
    }
    let ledger: ButlerLedger | null = null;
    if (req) {
      // 已删除需求免投（owner 2026-12-06 冒烟卡案「三张冒烟测试卡 23 条终态事件占了
      // 三轮组批处理,全部零动作」）：需求已从工坊删除（store 查无）→ 事件帧回放时
      // 不再入账入组——轮次留给真事。删除事件本身豁免（墓碑记录照走）。
      if (event.kind !== "requirement.deleted" && options.requirements?.store && options.requirements.store.get(req) == null) return;
      ledger = ledgers.get(req) ?? ledgerOf(req, options.requirements?.store.get(req)?.requirement ?? null);
      if (ledger.handled.includes(event.dedupe)) return;
      ledger.handled.push(event.dedupe);
      if (ledger.handled.length > BUTLER_HANDLED_KEEP) ledger.handled.splice(0, ledger.handled.length - BUTLER_HANDLED_KEEP);
    }
    const key = req ?? `${event.domain}:${event.subject.session ?? event.subject.thread ?? "system"}`;
    const at = Date.parse(event.at) || now();
    const mergeable = event.level === "record" && (event.kind === "requirement.note" || event.kind === "session.working" || event.kind === "thread.agent_message");
    const last = lastMerge.get(key);
    const merged = mergeable && !!last && last.domain === event.domain && at - last.at <= BUTLER_EVENT_MERGE_MS;
    if (ledger) applyEventToLedger(ledger, event, merged);
    if (mergeable) {
      if (merged && last) last.at = Math.max(last.at, at);
      else lastMerge.set(key, { at, domain: event.domain });
    }
    if (ledger) saveLedger(ledger);
    // The cursor holds the source's own id (`evt_` + ULID), so a replay asks the requirements log for
    // exactly the lines after it; a semantic id is derived and would not order against the source.
    if (event.source && event.domain === "requirement" && (cursor.requirement === null || event.source > cursor.requirement)) {
      cursor.requirement = event.source;
    }
    recent.push(event);
    if (recent.length > 500) recent.splice(0, recent.length - 500);
    persistCursor();
    // 行为 trace（owner 2026-11-28「管家接收到哪些事件」）：每一笔都记，因果链的起点。
    butlerTraceOf(dir).append({
      id: event.id,
      at: event.at,
      type: "event",
      subtype: event.kind,
      summary: event.summary,
      detail: event.kind,
      ...(event.subject.requirement || event.subject.thread ? { refs: { ...(event.subject.requirement ? { requirement: event.subject.requirement } : {}), ...(event.subject.thread ? { thread: event.subject.thread } : {}) } } : {}),
    });
    // 事件组路由（owner 2026-12-05 spec 管家事件管理）：需求事件的唯一消费路径是组
    // 收件箱（inbox-butler-groups.ts 的租约式批处理）——不再触发 digest 唤醒，也不进
    // digest 摘要行；无归属的少数事件（豁免的 session.failed 等）维持 digest 路径。
    if (event.subject.requirement && options.onGroupEvent) options.onGroupEvent(event);
    if (event.level !== "record" && !event.subject.requirement) scheduleWake(event);
  };

  const scheduleWake = (event: ButlerEvent) => {
    if (!options.onWake) return;
    if (wakeTimer) return;
    wakeTimer = setTimeout(() => {
      wakeTimer = null;
      const digest = takeDigest();
      if (!digest) return;
      try {
        options.onWake!(digest, recent.filter((entry) => entry.level !== "record"));
      } catch {
        // A wake handler's failure never breaks the projector; the facts stay in the ledgers.
      }
    }, wakeDelayMs);
    // Bun keeps a timer's process alive; the daemon is long-lived anyway, and Stop clears it.
    (wakeTimer as { unref?: () => void }).unref?.();
  };

  const takeDigest = (maxLines = BUTLER_DIGEST_LINES_MAX): string => {
    const from = cursor.delivered_at ? Date.parse(cursor.delivered_at) : 0;
    // 需求事件不进 digest（组是它们的消费路径——见 ingest 的事件组路由）。
    const pending = recent.filter((event) => event.level !== "record" && !event.subject.requirement && (Date.parse(event.at) || 0) > from);
    const lines: string[] = [];
    const said = new Set<string>();
    let hidden = 0;
    for (const event of pending) {
      const silenceKey = `${event.subject.requirement ?? event.subject.session ?? event.domain}|${event.kind}`;
      const last = lastNotified.get(silenceKey);
      const at = Date.parse(event.at) || now();
      // 内容类事件（执行会话的回复、提问、失败、交付、管家动作结果）每次都算数：
      // 同一需求两次真实回复相隔不到 30 分钟，不能把后一次当重复吞掉。
      const alwaysSay = event.kind === "thread.agent_message" || event.kind === "thread.agent_question" || event.kind === "session.failed" || event.kind === "requirement.delivered" || event.kind === "requirement.verdict" || event.kind.startsWith("butler.action.");
      if (!alwaysSay && last !== undefined && at - last < BUTLER_NOTIFY_SILENCE_MS) continue;
      lastNotified.set(silenceKey, at);
      // One line is the header and one may be "more": the rest are facts. A requirement line
      // names the ledger to read for the detail (§8.2: the id, never the whole ledger).
      if (lines.length >= Math.max(1, maxLines - 2)) hidden++;
      else {
        lines.push(`- ${event.subject.requirement ? `[${event.subject.requirement}] ` : ""}${event.summary}`);
        // 动态提示词注入（spec）：事实与「下一步」同行送达；同一封摘要里同一条指令只说一次。
        const directive = butlerDirectiveOf(event);
        if (directive && !said.has(directive)) {
          said.add(directive);
          lines.push(`  → ${directive}`);
        }
      }
    }
    // System notes are one-shot: after this look they are said, not repeated. They never crowd
    // out the facts' own "more" line: with a cut list the digest says how many were left out.
    const notes = systemNotes.splice(0);
    if (hidden === 0) for (const note of notes) if (lines.length < maxLines - 1) lines.push(`- ${note.text}`);
    // The standing picture, when nothing new needed saying: "现在什么情况" must not depend on
    // having been awake for the event. One line; the detail is the ledger the line names. Never
    // with facts that were all silenced — that would be the reminder the silence just forbade.
    if (pending.length === 0 && hidden === 0 && lines.length < maxLines - 1) {
      const waiting = [...ledgers.values()].filter((ledger) => !ledger.archived && ledger.todos.on_person.length > 0 && requirementKnown(ledger.req));
      if (waiting.length > 0) {
        const first = waiting[0]!;
        lines.push(`- 现在等你 ${waiting.length} 件：「${first.title}」${first.todos.on_person[0]}（读 ledger/${first.req}.md 看细节）`);
      }
    }
    if (lines.length === 0 && hidden === 0) {
      // Nothing new that may be said (or all silenced): the look still counts as seen.
      cursor.delivered_at = iso();
      persistCursor();
      return "";
    }
    if (hidden > 0) lines.push(`（还有 ${hidden} 条动态）`);
    cursor.delivered_at = iso();
    persistCursor();
    return ["【动态】", ...lines].join("\n");
  };

  const ingestLine = (line: InboxLine) => {
    if (line.kind !== "message" && line.kind !== "question") return;
    const messageOf = (id: string) => options.inbox?.message(id) ?? null;
    const subjectOf = (threadId: string) => options.inbox?.threadSubject?.(threadId) ?? null;
    for (const event of projectInboxLine(line, messageOf, subjectOf)) ingest(event);
    if (line.seq > cursor.thread) cursor.thread = line.seq;
  };

  /** 需求 → 名下活会话聚合（v2 会话驱动的观察力，回顾包与台账路由共用）：
   *  working=任一会话在出活；idleMs=非 busy 会话的最短闲置。 */
  const liveByReqOf = (): Map<string, { sessions: number; working: boolean; idleMs: number | null }> => {
    const agg = new Map<string, { sessions: number; working: boolean; idleMs: number | null }>();
    for (const session of options.sessions?.() ?? []) {
      const thread = options.inbox?.threadOfSession?.(session.session) ?? null;
      const req = thread ? requirementOfThread(thread) : null;
      if (!req) continue;
      const entry = agg.get(req) ?? { sessions: 0, working: false, idleMs: null as number | null };
      entry.sessions += 1;
      if (session.busy !== false) entry.working = true;
      else if (typeof session.idleSince === "number") {
        const idle = Math.max(0, now() - session.idleSince);
        entry.idleMs = entry.idleMs === null ? idle : Math.min(entry.idleMs, idle);
      }
      agg.set(req, entry);
    }
    return agg;
  };

  /**
   * 整板回顾包（owner 2026-12-05 spec 管家回顾机制）：每个活跃需求一包现状，事实聚拢、
   * 不给结论——「球在谁手里」与怎么推进是 butler-review 技能的事。原 expecting 的观察力
   * （会话闲置时长）降级为 packet 的 hint。上次回顾决定原样带回：同局面不重复判断。
   */
  const reviewBoard = (): ReviewPacket[] => {
    const agg = liveByReqOf();
    const balls = ballsNow();
    const approvals = new Map<string, { id: string; title: string }[]>();
    for (const approval of options.approvalsList?.() ?? []) {
      if (!approval.requirement) continue;
      const list = approvals.get(approval.requirement) ?? [];
      list.push({ id: approval.id, title: approval.title });
      approvals.set(approval.requirement, list);
    }
    const packets: ReviewPacket[] = [];
    for (const ledger of ledgers.values()) {
      if (ledger.archived || ledger.tombstone) continue;
      // 已完成不进回顾（owner 2026-12-05「已完成和已归档的不需要 15 分钟回顾,只针对
      // 还在进行中的——降噪声」）:done 的单子没有球,回顾只剩「催主人归档」的噪声;
      // 归档是主人的私权,不催,主人想收的时候自己在工坊点。
      const stageOf = options.requirements?.store.get(ledger.req)?.requirement?.stage ?? ledger.stage;
      if (stageOf === "done") continue;
      if (!requirementKnown(ledger.req)) continue;
      const found = options.requirements?.store.get(ledger.req) ?? null;
      const record = found?.requirement ?? null;
      // 自动档检查点（owner 2026-12-31）：事件静默时（会话埋头干/没送审）整板回顾也要看到缺件。
      const checkpointDue = record && record.mode === "auto"
        ? checkpointDueOf(record, { pending: options.pendingAutoReviews?.(ledger.req) ?? [] })
        : "none";
      const checkpoints = record && checkpointDue !== "none"
        ? {
            due: checkpointDue,
            missing: missingCheckpoints(record, checkpointDue).map((kind) => REQUIREMENT_CHECKPOINT_LABELS[kind]),
            summary: checkpointSummaryText(record),
          }
        : null;
      // 裁决现算（store.get 的原始记录不带 verdict）：待裁决计数与待裁决 id 才准，
      // 模型拿到 id 直接 request-review，不会把已裁/已送审的当新的重挂。
      const verdicts = verdictsOf(found?.events ?? []);
      packets.push(
        reviewPacketOf({
          req: ledger.req,
          title: ledger.title,
          stage: ledger.stage,
          deliverables: (record?.deliverables ?? []).map((entry) => ({
            id: entry.id,
            kind: entry.kind,
            ref: entry.ref,
            ...(entry.title ? { title: entry.title } : {}),
            verdict: verdicts.get(entry.id) ?? entry.verdict ?? null,
          })),
          live: agg.get(ledger.req) ?? { sessions: 0, working: false, idleMs: null },
          pendingApprovals: approvals.get(ledger.req) ?? [],
          balls: (balls.get(ledger.req) ?? []).map((ball) => ball.prompt),
          changes: record?.changes ? { total: record.changes.length, open: record.changes.filter((change) => change.open).length } : null,
          // 提示臂（owner 2026-12-06 第二程 去自动化裁定「管家推」）：收敛是事实计算,
          // packet 只报「已收敛未标完成」,扳阶段是管家 set-stage 的判断动作。
          // 门闸（owner 2026-12-18「只看过需求设计和已完成」）：最新交付批准 + 无未决变更
          // 在中间产物（分篇调研的第一篇、迭代稿）上同样成立——不加门就把它当最终收敛，
          // 单子从需求设计直接跳已完成。只有阶段已走到开发之后、或批准的正是验收清单，
          // 才报收敛；还在设计段的「批准」先按阶段滞后提示补 set-stage dev。
          converged: record
            ? convergedRequirement(record, found?.events ?? []) &&
              (record.stage === "dev" ||
                record.stage === "qa" ||
                record.stage === "code-review" ||
                (record.deliverables ?? []).some((entry) => entry.kind === "checklist"))
            : false,
          checkpoints,
          lastReview: ledger.review
            ? { decision: ledger.review.decision as ReviewDecisionKey, ...(ledger.review.why ? { why: ledger.review.why } : {}), ...(ledger.review.checkpoint ? { checkpoint: ledger.review.checkpoint } : {}), at: ledger.review.at }
            : null,
        }),
      );
    }
    return packets;
  };

  /**
   * 落一次回顾决定（record-review 动词的执行体，owner 2026-12-05 spec）：台账 review 字段
   *  + 进展时间线一行（actor=butler——进展行带「管家」来源徽）。机械簿记。
   */
  const recordReview = (req: string, input: { decision: ReviewDecisionKey; why?: string; checkpoint?: string }): boolean => {
    const ledger = ledgers.get(req);
    if (!ledger) return false;
    const at = iso();
    ledger.review = { decision: input.decision, ...(input.why ? { why: input.why } : {}), ...(input.checkpoint ? { checkpoint: input.checkpoint } : {}), at };
    // 回顾落账即看过会话结束后的摊子：旧的「看看会话结束时…」提醒退场。
    dropTodosStarting(ledger.todos.on_butler, "看看会话结束时");
    ledger.timeline.push({ at, summary: `管家回顾：${REVIEW_DECISION[input.decision] ?? input.decision}${input.why ? `——${input.why}` : ""}`, eventIds: [`review:${req}:${at}`], actor: "butler", kind: "review.decision" });
    if (ledger.timeline.length > BUTLER_TIMELINE_KEEP) ledger.timeline.splice(0, ledger.timeline.length - BUTLER_TIMELINE_KEEP);
    ledger.updated_at = at;
    saveLedger(ledger);
    return true;
  };

  const pollSessions = () => {
    if (!options.sessions) return;
    let list: ButlerSessionNow[];
    try {
      list = options.sessions();
    } catch {
      return;
    }
    const at = iso();
    const events = projectSessionChanges(previousSessions, list, at);
    for (const event of events) ingest(event);
    previousSessions = new Map(list.map((session) => [session.session, session]));
    if (events.length > 0) persistCursor();
  };

  const start = () => {
    if (started) return;
    started = true;
    mkdirSync(ledgerDir, { recursive: true, mode: 0o700 });
    loadCursor();
    loadLedgers();
    const firstAttach = cursor.at === null;

    // Requirements: replay from the cursor, then listen. A first attach seeds the ledgers
    // from the records as they stand (the design's "只从现在开始") and replays nothing.
    if (options.requirements) {
      const { store, watch } = options.requirements;
      if (firstAttach) {
        const all = [...store.list(false).requirements, ...store.list(true).requirements];
        for (const record of all) seedLedger(record);
        const events = store.eventsAfter?.(null) ?? [];
        cursor.requirement = events.length > 0 ? events[events.length - 1]!.id : null;
      } else {
        const missed = store.eventsAfter?.(cursor.requirement) ?? [];
        for (const event of missed) {
          const record = store.get(event.req)?.requirement ?? null;
          ingest(projectRequirementEvent(event, record, ledgers.get(event.req)?.title));
        }
        if (missed.length > 0) systemNotes.push({ at: iso(), text: `补课：期间有 ${missed.length} 条需求动态` });
      }
      const stopEvents = watch.subscribeEvents?.((event) => {
        const record = store.get(event.req)?.requirement ?? null;
        ingest(projectRequirementEvent(event, record, ledgers.get(event.req)?.title));
        persistCursor();
      });
      if (stopEvents) cleanups.push(stopEvents);
    }

    // The message journal: replay what landed while the butler was away, then follow.
    if (options.inbox) {
      const inbox = options.inbox;
      if (!firstAttach) {
        const missed = inbox.changesSince(cursor.thread);
        for (const line of missed) ingestLine(line);
        if (missed.length > 0) systemNotes.push({ at: iso(), text: `补课：期间有 ${missed.length} 条会话动态` });
      }
      cursor.thread = inbox.cursor();
      cleanups.push(inbox.subscribe((line) => {
        ingestLine(line);
        persistCursor();
      }));
    }

    // Sessions: a snapshot now (no events for what already runs), then transitions on a poll.
    if (options.sessions) {
      try {
        previousSessions = new Map(options.sessions().map((session) => [session.session, session]));
      } catch {
        previousSessions = new Map();
      }
      pollTimer = setInterval(pollSessions, pollMs);
      (pollTimer as { unref?: () => void }).unref?.();
    }

    // 期望未达定时器退役（owner 2026-12-05 spec 管家回顾机制「直接退役」）：机械催办的
    // 观察力（会话闲置时长）降级为 review packet 的 hint，判断「球在谁手里」与怎么推进
    // 归 butler-review 技能；定时回顾的引擎在消费方（inbox.ts）。

    if (firstAttach) {
      systemNotes.push({ at: iso(), text: "我是刚接上的：以前的事我不在，只能从现在开始看" });
      recent.push({
        id: `be_system_first_attach_${ulid()}`,
        at: iso(),
        domain: "system",
        kind: "system.first_attach",
        subject: {},
        actor: "system",
        summary: "管家第一次接上事件流",
        dedupe: `system:first_attach:${cursor.at ?? ""}`,
        level: "record",
      });
    } else {
      const replayed = systemNotes.reduce((sum, note) => sum + (Number(note.text.match(/(\d+)/)?.[1]) ?? 0), 0);
      const text = replayed > 0 ? `我回来了：期间有 ${replayed} 条动态，已经补上` : "我回来了，期间没有新的动态";
      systemNotes.push({ at: iso(), text });
      recent.push({
        id: `be_system_restart_${ulid()}`,
        at: iso(),
        domain: "system",
        kind: "system.daemon_restart",
        subject: {},
        actor: "system",
        summary: text,
        dedupe: `system:restart:${cursor.at ?? ""}`,
        level: "record",
      });
    }
    persistCursor();
  };

  const stop = () => {
    started = false;
    if (pollTimer) clearInterval(pollTimer);
    if (wakeTimer) clearTimeout(wakeTimer);
    pollTimer = null;
    wakeTimer = null;
    for (const cleanup of cleanups.splice(0)) {
      try {
        cleanup();
      } catch {
        // Already gone.
      }
    }
  };

  /**
   * The record as it stands wins over a ledger field a write recorded before it applied the change
   * (a patch records its history line first): on every read the title, stage and archive flag are
   * taken from the source, which is the one truth. A record that is gone keeps the ledger's words.
   */
  const syncLedger = (ledger: ButlerLedger) => {
    let found: { requirement: Requirement; events: RequirementEvent[] } | null = null;
    try {
      found = options.requirements?.store.get(ledger.req) ?? null;
    } catch {
      found = null;
    }
    const record = found?.requirement ?? null;
    if (!record) return ledger;
    let dirty = false;
    const archived = record.archived_at != null;
    if (ledger.title !== record.title || ledger.stage !== record.stage || ledger.archived !== archived) {
      ledger.title = record.title;
      ledger.stage = record.stage;
      ledger.archived = archived;
      dirty = true;
    }
    // 台账待办对账（owner 2026-12-15「台账等你会一直存在」）：旧账与历史事件留下的过时
    // 待办（已恢复的失败、已停的会话、已继续的批注待办、过期的提醒）读时按现况剔掉并落盘。
    try {
      const verdicts = verdictsOf(found?.events ?? []);
      const reviewByDeliverable = new Map<string, string>();
      for (const approval of options.approvalsList?.() ?? []) {
        if (approval.requirement !== ledger.req || approval.action !== "request-review" || !approval.deliverable) continue;
        reviewByDeliverable.set(approval.deliverable, approval.id);
      }
      const deliverables = (record.deliverables ?? []).map((entry) => ({
        verdict: (verdicts.get(entry.id) ?? (entry.verdict as "approved" | "annotated" | "ignored" | undefined) ?? null) as "approved" | "annotated" | "ignored" | null,
        pendingReview: reviewByDeliverable.get(entry.id) ?? null,
      }));
      const live = liveByReqOf().get(ledger.req);
      const sessions = Array.from({ length: live?.sessions ?? 0 }, (_, index) => ({ busy: live?.working ? index === 0 : false }));
      const reconciled = reconcileLedgerTodos(ledger.todos, {
        deliverables,
        sessions,
        timeline: ledger.timeline,
        lastReviewAt: ledger.review?.at ?? null,
        stage: record?.stage ?? ledger.stage,
      });
      if (reconciled.changed) {
        ledger.todos = { on_person: reconciled.onPerson, on_session: reconciled.onSession, on_butler: reconciled.onButler };
        dirty = true;
      }
    } catch {
      // 对账是读侧清理：失败不影响台账原样可读。
    }
    if (dirty) {
      ledger.updated_at = iso();
      saveLedger(ledger);
    }
    return ledger;
  };

  // 需求记录还在吗（数据管理联动）：被删需求（不管走哪条删除路径）的台账是僵尸——
  // 实况、简报、摘要的等待清单一概不再认它。没接需求面时（部分测试）不设防。
  const requirementKnown = (req: string): boolean => !options.requirements || options.requirements.store.get(req) != null;

  const brief = () => {
    for (const ledger of ledgers.values()) syncLedger(ledger);
    return buildBrief([...ledgers.values()].filter((ledger) => requirementKnown(ledger.req)), iso());
  };

  const routes: ButlerEvents = {
    start,
    stop,
    brief,
    takeDigest,
    recent: (limit = 50) => recent.slice(-Math.max(0, limit)),
    record: ingest,
    reviewBoard,
    recordReview,
    ledger: (requirement) => {
      const ledger = ledgers.get(requirement);
      return ledger ? syncLedger(ledger) : null;
    },
    ledgers: () => [...ledgers.values()].map(syncLedger),
    // 数据管理联动（owner 2026-12-04「需求删了实况里还在」）：删需求/清台账不能只删
    // 台账文件——内存里的这张表才是实况/简报/唤醒的读取源，不同步删的话，删掉的需求
    // 会在实况里一直挂着。清掉即失忆；需求还活着的话，它后续的事件会按需重建台账。
    forgetRequirement(requirement: string) {
      ledgers.delete(requirement);
    },
    forgetAllLedgers() {
      ledgers.clear();
    },
    ledgerMarkdown: (requirement) => {
      const ledger = ledgers.get(requirement);
      return ledger ? renderLedger(syncLedger(ledger)) : null;
    },
    async route(req, url) {
      // The window's own page only, as every butler route (same-origin fetch).
      if (req.headers.get("sec-fetch-site")?.trim().toLowerCase() !== "same-origin") return null;
      if (url.pathname === "/api/inbox/butler/brief" && req.method === "GET") {
        return Response.json({ brief: brief() });
      }
      if (url.pathname === "/api/inbox/butler/ledger" && req.method === "GET") {
        // 在跑＝实时（owner 2026-11-29「要的是工作中的状态，像工坊」）：活会话按
        // thread→需求 归属，busy !== false（正在出活）的计入。聚合与回顾包共用（liveByReqOf）。
        const liveByReq = liveByReqOf();
        const nowMs = Date.now();
        // 需要你＝球权（owner 2026-11-29「只算最新的一个问题」）：线程最新一条消息
        // 带着未回答的问题才算球；被任何更新消息盖过（主人回了、管家转达了、Agent
        // 又汇报了）→ 历史。每次读账现算，不落库。
        const balls = ballsNow();
        // 在办栈（owner 2026-11-30 spec「等管家处理的事一屏动态展示，处理完出栈」）：
// 派生视图不落库——从审批 pending / 活球 / 催办回合 / 审阅待办 / 未理会回复 /
// 启动失败合成条目，按停留时长倒序（最久最上）。出栈靠既有信号：
// decide 落账 / 球离开 / 回合清零 / verdict 落账 / 后续 started。
// seen = 管家已读（条目时间 ≤ digest 水位线 cursor.delivered_at——管家说过一轮即已读）。
const watermark = cursor.delivered_at ?? "";
const queue: { kind: string; req: string | null; title: string; directive: string; since: string; seen: boolean }[] = [];
const pushQ = (kind: string, req: string | null, title: string, directive: string, since: string) =>
  queue.push({ kind, req, title, directive, since, seen: watermark !== "" && since <= watermark });
const approvalsPending = options.approvalsList?.() ?? [];
for (const approval of approvalsPending) {
  pushQ("approve", approval.requirement ?? null, approval.title, "等主人批准；批准后立即执行并转告结果", approval.requested_at);
}
// 已挂送审的交付物集合（owner 2026-12-05「待送审和待批混淆」）：这些流程的脸是「待批」
// 条目（审批卡），「待送审」条目随即退场——一条流程一张脸，不同屏重复。
const hungDeliverables = new Set(
  approvalsPending
    .filter((approval) => (approval as { action?: string }).action === "request-review" && (approval as { deliverable?: string }).deliverable)
    .map((approval) => (approval as { deliverable?: string }).deliverable as string),
);
const failedThreads = new Map<string, string>();
const startedThreads = new Set<string>();
for (const e of recent) {
  if (e.kind === "session.failed" && e.dedupe.startsWith("launchfail:") && e.subject.thread) failedThreads.set(e.subject.thread, e.summary.replace(/^.*?的会话失败：/, ""));
  if (e.kind === "session.started" && e.subject.thread) startedThreads.add(e.subject.thread);
}
for (const e of recent) {
  // 普通汇报不进栈（owner 2026-11-30「普通汇报没必要传给主人，不是需要决策的事就
  // 不找主人」）：只有启动失败这类管家必须跟进的事实才成条目；进展汇报管家在
  // digest 里自行消化，需要决策时它会用提问/送审/登记把材料变成结构化条目。
  if (e.kind === "session.failed" && e.dedupe.startsWith("launchfail:") && e.subject.thread && !startedThreads.has(e.subject.thread)) {
    startedThreads.add(e.subject.thread);
    const req = requirementOfThread(e.subject.thread);
    pushQ("fail", req, `${req ? (ledgers.get(req)?.title ?? req) + " · " : ""}启动执行会话`, `向主人报告失败原因：${failedThreads.get(e.subject.thread) ?? "见台账"}`, e.at);
  }
}
for (const ledger of ledgers.values()) {
  if (ledger.archived || ledger.tombstone) continue;
  // 催办条目由回顾决定驱动（owner 2026-12-05 spec 管家回顾机制：expecting 退役，
  // 「催/上报」是管家的判断，不是定时器的机械产物）。条目随决定更新，随新决定替换。
  const review = ledger.review;
  if (review && (review.decision === "nagged_session" || review.decision === "escalated_owner")) {
    pushQ(
      "nag",
      ledger.req,
      `${ledger.title} · ${review.decision === "escalated_owner" ? "已上报主人" : "管家已催会话"}`,
      review.decision === "escalated_owner" ? `向主人说明卡点与材料（${review.why ?? "见台账"}）` : `会话已被提醒（${review.why ?? "见台账"}）——下次回顾复核`,
      review.at,
    );
  }
  for (const todo of ledger.todos.on_person) {
    if (todo.startsWith("审阅：")) {
      const record = options.requirements?.store.get(ledger.req)?.requirement ?? null;
      const open = (record?.deliverables ?? []).filter((d) => !d.verdict);
      // 全部未裁决交付物都已有挂着的审批卡 → 「待送审」退场（卡就是这张脸，见上）。
      if (open.length > 0 && open.every((d) => hungDeliverables.has(d.id))) continue;
      // 条目时间 = 最新一件未裁决交付物的落账时间（精确到它进栈的那一刻）。
      const openDeliv = open.map((d) => d.created_at as string).sort().at(-1) ?? ledger.updated_at;
      pushQ("review", ledger.req, `${ledger.title} · ${todo.slice(3)}`, "调 request-review 挂上审批，等主人裁决", openDeliv);
    }
  }
}
queue.sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0));
        return Response.json({
          queue,
          // 事件组快照（owner 2026-12-05 spec 管家事件管理）：实况页事件模块的数据源。
          groups: (options.groupsSnapshot?.() ?? []) as unknown[],
          ledgers: [...ledgers.values()].map(syncLedger).filter((ledger) => !ledger.tombstone && requirementKnown(ledger.req)).map((ledger) => {
            const record = options.requirements?.store.get(ledger.req)?.requirement ?? null;
            const delivered = record?.deliverables.map((entry) => entry.created_at).sort() ?? [];
            const live = liveByReq.get(ledger.req) ?? { sessions: 0, working: false, idleMs: null as number | null };
            const nag = ledger.nags?.[EXPECTING_NAG_KEY];
            // 需要你＝问题球（owner 2026-11-30「只有需要审批的才算是，需要你=审批和问题」；
            // 同稿多问全算——2026-11-30 修正「一条消息 5 个问题只显 1 个」）：交付物裁决走
            // request-review 进审批面板的「待批」，不再单独算「审阅」；审阅条目留作管家记忆。
            const liveBalls = balls.get(ledger.req) ?? [];
            const waitingItems = liveBalls.map((ball) => `回答：${ball.prompt.length > 80 ? `${ball.prompt.slice(0, 80)}…` : ball.prompt}`);
            // 实况的可回答问题卡（owner 2026-11-29「问题直接在实况展示」）：每颗活球一张卡，
            // wire 问题（choices/revision）一并给——作答走与线程同一个 picks 端点。
            const wireCache = new Map<string, { questions?: InboxQuestion[] } | null>();
            const ballCards: { thread: string; message_id: string; key: string; question: InboxQuestion }[] = [];
            for (const ball of liveBalls) {
              let wire = wireCache.get(ball.messageId) ?? null;
              if (wire === null && !wireCache.has(ball.messageId)) {
                wire = options.inbox?.messageWire?.(ball.messageId) ?? null;
                wireCache.set(ball.messageId, wire);
              }
              const wireQuestion = wire?.questions?.find((entry) => entry.key === ball.key && (entry.kind === "action" ? !entry.action_result : entry.state === "open"));
              if (wireQuestion) ballCards.push({ thread: ball.thread, message_id: ball.messageId, key: ball.key, question: wireQuestion });
            }
            return {
              req: ledger.req,
              title: ledger.title,
              stage: ledger.stage,
              archived: ledger.archived,
              next_action: ledger.next_action,
              // 需要你＝问题球数（同稿多问全算）；待批（审批面板）在客户端按 approvals 另算。
              waiting: waitingItems.length,
              waiting_items: waitingItems,
              asks: liveBalls.length,
              // 球的问题卡（实况行就地作答用；空 = 没有活球或问题不在最新一条上）。
              questions: ballCards,
              running: live.sessions,
              // 实况（owner 2026-11-29「实时了解工作状态」）：名下活会话数与闲置时长
              //（working=true = 有会话正在出活，倒计时暂停；idleMs=null = 刚起还没报过状态）。
              live: { sessions: live.sessions, working: live.working, idleMs: live.idleMs },
              // 上次回顾决定（owner 2026-12-05 spec 管家回顾机制）：实况行显示管家的最新
              // 判断；expecting 催办状态退役（count 恒 0，保留字段兼容旧前端）。
              expecting: { count: nag?.count ?? 0, lastNagAtMs: nag?.lastNagAt ?? null, stalled: nag?.stalled ?? false, blocked: balls.has(ledger.req) },
              review: ledger.review ?? null,
              // 变更轮（owner 2026-12-05 spec 需求变更与收敛）：实况行「R{n}·变更中」徽用。
              changes: { total: record?.changes?.length ?? 0, open: record?.changes?.filter((change) => change.open).length ?? 0 },
              // 交付物同源（owner 2026-11-28「台账加产物模块」）：工坊需求记录的交付物，
              // 行上带计数与最新一笔时间（前端「新」标记与台账按钮徽标用）。
              deliverables: record?.deliverables.length ?? 0,
              deliverable_at: delivered.length ? delivered[delivered.length - 1]! : null,
              nowMs,
            };
          }),
        });
      }
      const contextMatch = /^\/api\/inbox\/butler\/context\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
      if (contextMatch && req.method === "GET") {
        const answer = options.context?.(contextMatch[1]!);
        if (!answer) return Response.json({ error: "没有这个需求的上下文。" }, { status: 404 });
        return Response.json(answer);
      }
      const match = /^\/api\/inbox\/butler\/ledger\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
      if (match && req.method === "GET") {
        const ledger = ledgers.get(match[1]!);
        if (!ledger) return Response.json({ error: "没有这个需求的台账。" }, { status: 404 });
        syncLedger(ledger);
        const record = options.requirements?.store.get(ledger.req)?.requirement ?? null;
        return Response.json({
          ledger,
          markdown: renderLedger(ledger),
          // 交付物区块（时间倒序）：agent 经 MCP deliver 上报的交付物，主人从台账直达。
          deliverables: (record?.deliverables ?? []).slice().sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
        });
      }
      // 交付物直达（owner 2026-11-28「点一个交付物：系统默认程序直接打开」）：文件/文件夹
      // 用系统默认方式打开，「显示」则回资源管理器定位；http(s) 交给系统浏览器。窗口
      // 自己的点击（same-origin），路径只拿来打开，不做别的。
      if (url.pathname === "/api/inbox/butler/open" && req.method === "POST") {
        const body = await req.json().catch(() => ({})) as { ref?: unknown; reveal?: unknown; requirement?: unknown };
        const ref = typeof body.ref === "string" ? body.ref.trim() : "";
        const reveal = body.reveal === true;
        const requirement = typeof body.requirement === "string" ? body.requirement : null;
        if (!ref || ref.length > 500) return Response.json({ error: "没有要打开的交付物地址。" }, { status: 422 });
        const isUrl = /^https?:\/\//i.test(ref);
        const isWin = process.platform === "win32";
        // 相对交付物（agent 在它的项目目录里相对交付，如 SPEC.md）：按归属需求的名下
        // 活会话工作目录逐个解析，第一个真实存在的胜出；都不存在则报给主人。
        let target = ref;
        if (!isUrl && !/^[a-zA-Z]:[\\/]/.test(ref) && !ref.startsWith("/") && requirement) {
          const tried: string[] = [];
          for (const live of options.sessions?.() ?? []) {
            const thread = options.inbox?.threadOfSession?.(live.session) ?? null;
            if (!thread || requirementOfThread(thread) !== requirement) continue;
            if (!live.root) continue;
            const resolved = join(live.root, ref);
            if (!tried.includes(resolved)) tried.push(resolved);
            if (existsSync(resolved)) { target = resolved; break; }
          }
          if (target === ref && tried.length > 0) {
            return Response.json({ error: `定位不到交付物文件，试过：${tried.join(" ; ")}` }, { status: 404 });
          }
          if (target === ref && tried.length === 0) {
            return Response.json({ error: "该需求的会话不在线，无法定位相对路径的交付物。" }, { status: 404 });
          }
        }
        try {
          if (isUrl) {
            spawn(isWin ? "cmd.exe" : process.platform === "darwin" ? "open" : "xdg-open", isWin ? ["/c", "start", "", target] : [target], { stdio: "ignore", windowsHide: true, detached: true }).unref();
          } else if (isWin) {
            const backslash = target.replaceAll("/", "\\");
            // 定位 = explorer /select（owner 2026-12-19「点了没反应」实测复现）：两个坑——
            // ① windowsHide 会把 SW_HIDE 写进启动信息，explorer 新窗口照单全收**保持不可见**
            // （后台守护进程 spawn 出来的窗口不会自己纠正显示状态，只会在壳里堆积隐形窗口）；
            // ② /select, 与路径必须是同一个参数（分开会被拼成 "/select, C:\path"，空格吞掉选中，
            // 只开文件夹不选文件）。GUI 拉起（explorer/cmd start）一律不 windowsHide——要藏的是
            // 控制台黑框，而 start 的目标本来就是 GUI；黑框交给 cmd 自己的瞬态，不值得为它藏窗口。
            if (reveal) spawn("explorer.exe", [`/select,${backslash}`], { stdio: "ignore", detached: true }).unref();
            else spawn("cmd.exe", ["/c", "start", "", backslash], { stdio: "ignore", windowsHide: true, detached: true }).unref();
          } else if (process.platform === "darwin") {
            spawn("open", reveal ? ["-R", target] : [target], { stdio: "ignore", detached: true }).unref();
          } else {
            spawn("xdg-open", [target], { stdio: "ignore", detached: true }).unref();
          }
          return Response.json({ ok: true });
        } catch (error) {
          return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
        }
      }
      return null;
    },
  };
  return routes;
}
