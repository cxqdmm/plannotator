/**
 * The Requirements module's Bun side (「需求」): storage under
 * <dataDir>/requirements/, the /api/requirements routes the Inbox mounts
 * (packages/server/inbox.ts, one gate + one createBunRequirementRoutes call),
 * the change watch the window stream forwards as `event: requirements`, and
 * the store the `requirement` MCP tool writes through (inbox-mcp-requirements.ts)
 * — the HTTP routes and the tool are two faces of the same methods, so the
 * rules live once.
 *
 * Follows shape-routes.ts: the caller owns who may reach these (the
 * capability switch, the cross-site card, the POST session check); this file
 * only answers.
 *
 * Storage: `requirements.json` (the records) and `requirement-events.json`
 * (the history), both written atomically (a temp file in the same folder,
 * then rename), this process the single writer — the inbox/*.json pattern.
 * The whole set is held in memory (personal scale, the design doc's §9.3).
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, watch, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, basename, resolve } from "node:path";
import { ulid } from "@plannotator/core/inbox-types";
import { changeLogSection, renderRequirementCard, requirementCardBody, requirementCheckpointGuide, REQUIREMENT_CARD_MACHINE_MARKERS } from "@plannotator/core/requirement-card";
import { checkpointStatesOf, currentCheckpointRound, validateCheckpointText } from "@plannotator/core/requirement-checkpoints";
import { loadConfig } from "@plannotator/shared/config";
import { RequirementCheckpointError, readCheckpointSource, readRequirementCheckpoint, writeRequirementCheckpoint } from "./requirement-checkpoints";
import {
  DELIVERABLE_KINDS,
  REQUIREMENT_CHECKPOINT_KINDS,
  REQUIREMENT_CHECKPOINT_LABELS,
  REQUIREMENT_STAGES,
  isDeliverableKind,
  isRequirementCheckpointKind,
  isRequirementMode,
  isRequirementPriority,
  isRequirementStage,
  requirementStageLabel,
  type Deliverable,
  type DeliverableKind,
  type RequirementCheckpoint,
  type RequirementCheckpointKind,
  type RequirementContext,
  type Requirement,
  type RequirementEvent,
  type RequirementChange,
  type RequirementMode,
  type RequirementPriority,
  type RequirementProject,
  type RequirementProjectRef,
  type RequirementStage,
  type RequirementSuggestion,
} from "@plannotator/core/requirements-types";

const NO_STORE = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } as const;

/**
 * The module's one switch (config.json `inboxRequirements` in the data dir).
 * Unset is ON — this fork's own panel, unlike Shape's opt-in (the design
 * doc's §3.1); `false` takes the sidebar row and the routes away. A broken
 * config.json reads as on (the panel is this fork's own; it never silently
 * disappears).
 */
export function requirementsSwitchOn(): boolean {
  return loadConfig().inboxRequirements !== false;
}

/** What the `requirement` MCP tool answers when the module is off: nothing is written. */
export const REQUIREMENTS_OFF_TEXT =
  "requirements_off: The person's workshop panel is off, so requirements are not kept and nothing was written. They turn it back on in config.json (inboxRequirements); agents get the requirement action in their next session.";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...NO_STORE } });
}

/** The stored file's shape; `v` leaves room for a later migration. */
interface RequirementsFile {
  v: 1;
  requirements: Requirement[];
}

interface RequirementEventsFile {
  v: 1;
  events: RequirementEvent[];
}

/** A field write that passed validation, ready to apply. */
type RequirementPatch = { title?: string; notes?: string; stage?: Requirement["stage"]; priority?: RequirementPriority; mode?: RequirementMode; archived?: boolean; threads?: string[]; project?: RequirementProject | null; projects?: RequirementProjectRef[] | null; agent?: string | null; cardLocked?: boolean | null };

/** Everything a caller can ask the store to do; every failure is a thrown InboxError-shaped {error, code, field}. */
export interface RequirementStore {
  /** The active board, or the archived page. */
  list(archived: boolean): { requirements: Requirement[]; archived: number };
  get(id: string): { requirement: Requirement; events: RequirementEvent[] } | null;
  create(input: { title: string; priority?: RequirementPriority; notes?: string; mode?: RequirementMode; project?: RequirementProject | null; projects?: RequirementProjectRef[]; agent?: string | null }): Requirement;
  patch(id: string, patch: RequirementPatch, opts?: { thread?: string | null }): Requirement;
  remove(id: string): void;
  link(id: string, threadId: string, by?: string | null): Requirement;
  /** 会话被删除时解除关联（dev 2026-12-16）：把所有需求 threads 里的该 thread id 摘掉，
   *  记一条 threads/from 事件；返回改动的需求 id。归档（resolved）不等于删除——保留关联供历史/恢复。 */
  unlinkThread(threadId: string): string[];
  deliver(id: string, input: { kind: DeliverableKind; ref: string; title?: string; by?: string | null; thread?: string | null }): Deliverable;
  /** 自动档检查点沉淀（owner 2026-12-31「工人干活的标准」）：校验 → 快照 md 进需求目录
   *  （`<dataDir>/requirements/checkpoints/<req>/<kind>.md`）→ 替换同 kind 条目 → 记 checkpoint 事件。
   *  `path`（项目里的 md，按项目根解析）与 `content`（直接给 Markdown）二选一。 */
  checkpoint(id: string, input: { kind: RequirementCheckpointKind; path?: string; content?: string; title?: string; by?: string | null; thread?: string | null }): { checkpoint: RequirementCheckpoint; warnings: string[] };
  /** 变更登记（owner 2026-12-05 spec 需求变更与收敛）：R 号自增、重开一轮、卡片文件带段。 */
  change(id: string, input: { source: "owner" | "verdict" | "agent"; what: string; sections?: string; basis?: string }): RequirementChange;
  undeliver(id: string, deliverableId: string): void;
  say(id: string, note: string, by?: string | null, thread?: string | null, from?: string | null): void;
  /** 设计评审的裁决落账（350d4537a 后阶段不再自动流转）：一条 审阅裁决 事件（from=交付物 id、to=approved/annotated），
   *  读侧把它算成 deliverable.verdict，窗口据此显示 已批准/已退回；不挪阶段、不送达会话。 */
  reviewVerdict(id: string, deliverableId: string, decision: "approved" | "annotated", annotationCount: number | null, feedback?: string | null): void;
  /** 主人忽略了本次审批（未批准也未退回）：落一条 审阅裁决 to=ignored，读侧翻篇，不再提示挂 request-review。 */
  reviewIgnored(id: string, deliverableId: string): void;
  addContext(id: string, input: { kind: "link" | "file"; name: string; ref: string; image?: boolean; by?: string | null }): RequirementContext;
  patchContext(id: string, contextId: string, patch: { name?: string; ref?: string }): RequirementContext;
  removeContext(id: string, contextId: string): void;
  watch: {
    subscribe(listener: (ids: string[]) => void): () => void;
    /** Every history line as it is recorded (`say` included: it saves no record, so no change watch fires for it).
     *  The butler's event projector reads this; a test's literal store may leave it out. */
    subscribeEvents?(listener: (event: RequirementEvent) => void): () => void;
  };
  /** The requirement card (the words a session starts on), as the Workshop's detail read builds it.
   *  The butler's launch action starts an execution session with this card. */
  card?(id: string): string;
  /** 卡片 md 文件的绝对路径；没有这张卡时 null。 */
  cardPath?(id: string): string | null;
  /** 卡片锁：送审/批准/归档后 true，退回后 false。锁管管家，不管主人。 */
  cardLocked?(id: string): boolean;
  /** 把每张卡的文件内容同步回记录（轮询用）。 */
  syncCards?(): void;
  /** Copy a file already on disk into the requirement's own context folder and record it (the butler's
   *  create-requirement action uses it for the chat's attachments; the window's upload route does the same
   *  for base64). `~/…` is the person's home. */
  addFileContext?(id: string, input: { name: string; path: string; by?: string | null }): RequirementContext;
  /** 归档：退场、释放全部会话（Inbox 启动的直接停，外部会话解除挂载并告知停手）。The butler's
   *  archive-requirement action and the Workshop's archive route share this one implementation. */
  archive?(id: string): Promise<{ released: number; stopped: number }>;
  /** Every history line recorded after `sinceId` (null: all), oldest first, kept through a deleted requirement
   *  (the record is gone, the history is not). The butler replays from its cursor through this. */
  eventsAfter?(sinceId: string | null): RequirementEvent[];
  /** agent 的引擎会话 id → 收件箱线程 id（会话归属落账前的换算）；解析不到返回 null（落「无归属」）。
   *  由工厂返回的包装对象提供（挂 options.threadOfSession），裸字面量 store 上不存在。 */
  threadOfSession?(session: string): string | null;
}

export class RequirementStoreError extends Error {
  constructor(
    public code: "not_found" | "validation_error" | "not_saved",
    message: string,
    public field?: string,
  ) {
    super(message);
  }
}

const TITLE_MAX = 200;
const NOTES_MAX = 100_000;
const REF_MAX = 2_000;
const WHY_MAX = 500;
const THREADS_MAX = 64;

function readJson<T>(path: string, fallback: T): T {
  if (!existsSync(path)) return fallback;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    // Unreadable counts as empty: the panel shows nothing rather than crash,
    // and the next write replaces the file (nothing is ever written over a
    // file this process could not read — see writeJson).
    return fallback;
  }
}

/** Atomic write: a temp file in the same folder, then rename. Returns false when the folder cannot be made or the temp file written. */
function writeJson(path: string, value: unknown): boolean {
  try {
    mkdirSync(join(path, ".."), { recursive: true });
    const staged = `${path}.tmp`;
    writeFileSync(staged, `${JSON.stringify(value, null, 2)}\n`);
    renameSync(staged, path);
    return true;
  } catch {
    return false;
  }
}

/** A Wave-1 record (before threads/suggestions existed) reads with both empty. */
function normalized(record: Partial<Requirement> & { id: string }): Requirement {
  const legacyProject = record.project && typeof record.project === "object" && typeof (record.project as RequirementProject).id === "string" && typeof (record.project as RequirementProject).name === "string" && typeof (record.project as RequirementProject).root === "string"
    ? { id: (record.project as RequirementProject).id, name: (record.project as RequirementProject).name, root: (record.project as RequirementProject).root }
    : null;
  // 多项目（owner 2026-12-04 spec 管家电话簿 US 4）：projects 为本尊；旧单值 project 不迁移，
  // 读取时视作列表一项（spec Q10「容忍读取，不回写」）。
  const validProjects = (list: unknown): RequirementProjectRef[] =>
    Array.isArray(list)
      ? list.filter((entry): entry is RequirementProjectRef =>
          typeof entry === "object" && entry !== null &&
          typeof (entry as RequirementProjectRef).name === "string" && (entry as RequirementProjectRef).name.trim() !== "" &&
          typeof (entry as RequirementProjectRef).path === "string" && (entry as RequirementProjectRef).path.trim() !== "")
      : [];
  return {
    title: typeof record.title === "string" ? record.title : "",
    notes: typeof record.notes === "string" ? record.notes : "",
    project: legacyProject,
    agent: typeof record.agent === "string" && record.agent.trim() ? record.agent : null,
    priority: isRequirementPriority(record.priority) ? record.priority : "none",
    // review and code-review are retired as kinds (they are conclusions, not artifacts): whatever an old
    // file holds in those kinds is dropped on read — the history already carries the conclusion.
    deliverables: Array.isArray(record.deliverables) ? record.deliverables.filter((d) => (d as { kind: string }).kind !== 'review' && (d as { kind: string }).kind !== 'code-review') : [],
    threads: Array.isArray(record.threads) ? record.threads.filter((id): id is string => typeof id === "string") : [],
    // suggest is retired (stage-auto-design): whatever an old file holds, nothing waits on the person.
    suggestions: [],
    contexts: Array.isArray(record.contexts) ? record.contexts.filter((entry): entry is RequirementContext => typeof entry === "object" && entry !== null && typeof (entry as RequirementContext).id === "string") : [],
    archived_at: record.archived_at ?? null,
    created_at: typeof record.created_at === "string" ? record.created_at : new Date().toISOString(),
    updated_at: typeof record.updated_at === "string" ? record.updated_at : new Date().toISOString(),
    ...record,
    // After the spread, the mended fields win: a legacy stage (待跟进) stays mended, an array stays an array.
    stage: record.stage === "triage" ? "design" : isRequirementStage(record.stage) ? record.stage : "design",
    projects: validProjects(record.projects).length > 0 ? validProjects(record.projects) : legacyProject ? [{ name: legacyProject.name, path: legacyProject.root }] : [],
    checkpoints: Array.isArray(record.checkpoints)
      ? record.checkpoints.filter((entry): entry is RequirementCheckpoint => typeof entry === "object" && entry !== null && isRequirementCheckpointKind((entry as RequirementCheckpoint).kind))
      : [],
  } as Requirement;
}

export function createBunRequirementRoutes(options: { dataDir: string; /** 起 annotate 子进程（dev 2026-12-16 分离两种语义）：gate=true 是门控评审页（`--gate --json`，退出裁决被解析落账）；gate=false 是普通批注页（无「通过」按钮，只记批注完成）。pid 用于把登记簿里的会话精确对回自己这个子进程（不误认同文件上别的 annotate 会话）。 */ spawnAnnotate?: (file: string, options?: { gate?: boolean }) => { pid?: number; done: Promise<{ stdout: string; code: number }> }; /** 设计评审裁决一落账就回调（审批销账不再只靠事件投影器异步传话：写裁决的同一步把待批的 request-review 销掉）。 */ onVerdict?: (requirementId: string, deliverableId: string, decision: "approved" | "annotated") => void; /** 需求被归档后的回调（owner 2026-12-06「归档了，归档需求的审批还在」）:审批面板销该需求的待批单。 */ onArchived?: (id: string, title: string) => void; /** The project root of a requirement's session, for its agents' relative deliverable paths. */ projectRootOf?: (id: string) => string | null; /** An Inbox project by id, for the card's project field (set at creation or in the Workshop). */ projectOf?: (id: string) => RequirementProject | null; /** Whether a thread's row waits on the person (the Board's You-line idea), for the reads' computed flag. */ waitingOf?: (threadId: string) => boolean; /** The stage-change notifier (stage-auto-design §1): a person-voiced reply into the requirement's newest session. */ notifyThread?: (threadId: string, words: string) => void; /** Stop the launched session a thread owns (the workshop's archive releases Inbox-spawned agents). */ stopLaunchOf?: (threadId: string) => Promise<unknown>; /** 手动起一个该项目的代码评审（工坊入口）：返回评审页地址；requirementId 是发起处点名的问题（常驻页反馈路由用）。 */ startCodeReview?: (projectRoot: string, requirementId?: string) => Promise<{ url: string } | { error: string }>; /** The project root of one thread, for the gated code review a session row starts. */ threadProjectRootOf?: (threadId: string) => string | null; /** 门控代码评审（会话行入口）：起评审子进程（页面自开、带 关闭/通过），结论由实现方落历史并送达会话；不等待，立即返回 already 表示该会话已有评审在跑（幂等）——url 是那个仍在进行的评审页地址（标签被手动关掉时拿它重新打开），子进程刚起可能还没打印出来（null）。 */ startGatedCodeReview?: (projectRoot: string, requirementId: string, threadId: string) => { state: "started" | "already"; url: string | null }; /** 会话归属的换算：agent 上报的 agent_session 是引擎会话 id，事件的 thread 要记收件箱线程 id（工坊卡片按线程挂会话行、历史 chip 按线程解析）——解析不到（会话从未在收件箱露面）返回 null，事件落「无归属」。 */ threadOfSession?: (session: string) => string | null; /** Tests: how often the card files are re-read (default 2 s). */ cardsSyncMs?: number; /** 检查点沉淀成功后的回调（自动档回路据此发「检查点已齐」事件；inbox.ts 接线）。 */ onCheckpoint?: (requirement: string, kind: RequirementCheckpointKind) => void }): { route: (req: Request, url: URL) => Promise<Response | null>; watch: RequirementStore["watch"]; store: RequirementStore; /** 独立 annotate 门控页（agent 自己起的 `plannotator annotate --gate`）的裁决按文件路径补记到对应交付物：按路径匹配交付物（优先 pendingApprovalIds 点名的那个），落 审阅裁决 事件并销 request-review 审批；不 notifyThread（开门控页的 agent 已从 CLI 拿到结论）。 */ recordExternalVerdict: (file: string, decision: "approved" | "annotated", annotationCount: number | null, pendingApprovalIds?: readonly string[]) => { requirementId: string; deliverableId: string } | null } {
  /** waiting + 审阅裁决, computed on reads (never stored): any linked session's thread waits on the person;
   *  each deliverable carries its LATEST verdict (events are append-ordered — later ones overwrite earlier). */
  const withWaiting = (record: Requirement): Requirement => {
    const cardLocked = record.cardLocked === true || record.archived_at != null;
    const waitingThread = record.threads.find((threadId) => options.waitingOf?.(threadId) === true);
    const verdictOf = new Map<string, "approved" | "annotated" | "ignored">();
    for (const event of events.events) {
      if (event.req !== record.id || event.kind !== "say" || event.field !== "审阅裁决") continue;
      if ((event.to === "approved" || event.to === "annotated" || event.to === "ignored") && typeof event.from === "string") verdictOf.set(event.from, event.to);
    }
    const deliverables = verdictOf.size === 0 ? record.deliverables : record.deliverables.map((d) => (verdictOf.has(d.id) ? { ...d, verdict: verdictOf.get(d.id) } : d));
    return waitingThread === undefined
      ? (deliverables === record.deliverables ? { ...record, card_locked: cardLocked } as Requirement : { ...record, deliverables, card_locked: cardLocked } as Requirement)
      : { ...record, waiting: true, waiting_thread: waitingThread, deliverables, card_locked: cardLocked } as Requirement;
  };
  const dir = join(options.dataDir, "requirements");
  const requirementsPath = join(dir, "requirements.json");
  const eventsPath = join(dir, "requirement-events.json");
  // ── 卡片文件（owner 2026-11-30「需求卡用 md 文档存储，管家直接写文件更灵活」）──
  // 正文的事实源是 cards/<req>.md；record.notes 是同步缓存（列表/搜索/渲染用）。
  // 权限是草稿区模式：送审（request-review）即锁，退回解锁，批准/归档保持锁；
  // 锁后修改走 update-requirement 审批。锁管的是管家（人设/技能的约定），主人永远能改。
  const cardsDir = join(dir, "cards");
  const cardPathOf = (id: string): string => join(cardsDir, `${id.replace(/[^A-Za-z0-9_-]/g, "_")}.md`);
  /** 卡片文件全文 = 正文 + 机器追加的变更记录段（owner 2026-12-05 spec：一个文件完整画像）+ 自动档检查点段
   *  （owner 2026-12-31：工人按卡文件重读也能看到三份 md 的要求与交法；同步回 notes 时两段都剥掉）。 */
  const cardBodyOf = (record: Requirement): string => {
    const body = record.notes ?? "";
    const extras: string[] = [];
    if (record.changes && record.changes.length > 0) extras.push(changeLogSection(record.changes).trimEnd());
    if (record.mode === "auto") extras.push(requirementCheckpointGuide(record.id));
    return extras.length === 0 ? body : `${body.replace(/\s*$/, "")}\n\n${extras.join("\n\n")}\n`;
  };
  /** 卡片文件 → 正文：剥掉机器管理的段（变更记录 / 自动档检查点）。 */
  const stripMachineSections = (text: string): string => {
    let cut = text.length;
    for (const marker of REQUIREMENT_CARD_MACHINE_MARKERS) {
      const index = text.indexOf(marker);
      if (index >= 0 && index < cut) cut = index;
    }
    return text.slice(0, cut).replace(/\s*$/, "");
  };
  const writeCardFile = (id: string, notes: string): void => {
    try {
      mkdirSync(cardsDir, { recursive: true });
      const record = file.requirements.find((r) => r.id === id);
      writeFileSync(cardPathOf(id), record ? cardBodyOf(record) : notes ?? "", { mode: 0o600 });
      const stat = statSync(cardPathOf(id));
      cardMtimes.set(id, `${stat.mtimeMs}:${stat.size}`);
    } catch {
      // 文件写失败不阻断记录写入：下一次 notes 变更或同步会再试。
    }
  };
  /** 文件 → 记录的单卡同步（mtime 变了才读）。`why` 仅用于测试断言与 trace。 */
  /** 卡片指纹（mtime:size）:同步判重的键——纯 mtime 在同毫秒直写碰撞时失明（现场 2026-12-05 测试翻出）。 */
  const cardMtimes = new Map<string, string>();
  const syncCardFromDisk = (id: string, opts?: { silent?: boolean }): boolean => {
    const record = file.requirements.find((r) => r.id === id);
    if (!record) return false;
    let mark: string;
    let text: string;
    try {
      const stat = statSync(cardPathOf(id));
      mark = `${stat.mtimeMs}:${stat.size}`;
      text = readFileSync(cardPathOf(id), "utf8");
    } catch {
      return false;
    }
    if (cardMtimes.get(id) === mark) return false;
    cardMtimes.set(id, mark);
    // 变更记录段与自动档检查点段是机器 territory：同步时剥掉再比对（管家/主人改正文,不碰这两段）。
    const body = stripMachineSections(text);
    if (body === (record.notes ?? "").replace(/\s*$/, "")) return false;
    record.notes = body;
    touch(record);
    if (!opts?.silent) recordEvent(id, "field", { field: "notes", note: "卡片文件被直接修改，内容已同步" });
    save([id]);
    return true;
  };
  const syncAllCards = (): void => {
    for (const record of file.requirements) syncCardFromDisk(record.id, { silent: true });
  };

  let file: RequirementsFile = readJson<RequirementsFile>(requirementsPath, { v: 1, requirements: [] });
  let events: RequirementEventsFile = readJson<RequirementEventsFile>(eventsPath, { v: 1, events: [] });
  // A record this build cannot read (a newer Plannotator's field shape) is kept, not dropped: it goes back on every save.
  file.requirements = Array.isArray(file.requirements) ? file.requirements.filter((r) => r && typeof r.id === "string").map(normalized) : [];
  events.events = Array.isArray(events.events) ? events.events.filter((e) => e && typeof e.id === "string") : [];
  // 迁移（幂等）：每张卡的正文落一个 md 文件；文件在的跳过。之后文件是正文的事实源。
  // 自动档卡补检查点段（本改动前建好的卡文件里没有它；追加不覆盖正文）。
  try {
    mkdirSync(cardsDir, { recursive: true });
    for (const record of file.requirements) {
      const path = cardPathOf(record.id);
      if (!existsSync(path)) {
        writeFileSync(path, record.mode === "auto" ? cardBodyOf(record) : record.notes ?? "", { mode: 0o600 });
        continue;
      }
      if (record.mode !== "auto") continue;
      const text = readFileSync(path, "utf8");
      if (!text.includes("## 自动档检查点（必须沉淀的 md）")) {
        writeFileSync(path, `${text.replace(/\s*$/, "")}\n\n${requirementCheckpointGuide(record.id)}\n`, { mode: 0o600 });
      }
    }
  } catch {
    // 迁移失败不挡启动：下一次 notes 变更会再写文件。
  }

  /** Who hears that requirements changed: the window stream forwards this as `event: requirements`. */
  const listeners = new Set<(ids: string[]) => void>();
  /** Who hears each history line as it is recorded (the butler's event projector): `say` writes no record,
   *  so the change watch above never fires for it. */
  const eventListeners = new Set<(event: RequirementEvent) => void>();
  const watch = {
    subscribe(listener: (ids: string[]) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribeEvents(listener: (event: RequirementEvent) => void): () => void {
      eventListeners.add(listener);
      return () => {
        eventListeners.delete(listener);
      };
    },
  };
  const changed = (ids: string[]) => {
    for (const listener of listeners) listener(ids);
  };
  const eventsRecorded = (event: RequirementEvent) => {
    for (const listener of eventListeners) {
      try {
        listener(event);
      } catch {
        // A listener's failure never fails the write.
      }
    }
  };

  const recordEvent = (req: string, kind: RequirementEvent["kind"], extra: Partial<RequirementEvent> = {}) => {
    const event: RequirementEvent = { id: `evt_${ulid()}`, req, at: new Date().toISOString(), kind, ...extra };
    events.events.push(event);
    writeJson(eventsPath, events);
    eventsRecorded(event);
  };

  const save = (ids: string[]): void => {
    const written = writeJson(requirementsPath, file);
    if (!written) throw new RequirementStoreError("not_saved", "The data folder could not be written; nothing changed.");
    changed(ids);
  };

  const at = (id: string): Requirement => {
    const record = file.requirements.find((r) => r.id === id);
    if (!record) throw new RequirementStoreError("not_found", "No such requirement.");
    return record;
  };

  const touch = (record: Requirement) => {
    record.updated_at = new Date().toISOString();
  };

  const store: RequirementStore = {
    list(archived: boolean) {
      return {
        requirements: file.requirements.filter((r) => (archived ? r.archived_at != null : r.archived_at == null)),
        archived: file.requirements.filter((r) => r.archived_at != null).length,
      };
    },
    get(id: string) {
      syncCardFromDisk(id);
      const record = file.requirements.find((r) => r.id === id);
      if (!record) return null;
      return { requirement: record, events: events.events.filter((event) => event.req === id) };
    },
    eventsAfter(sinceId: string | null) {
      // Event ids are `evt_` + ULID, so a plain string comparison is the log's order. Deleted requirements'
      // lines stay here (only the record goes), which is what a replay must see.
      return sinceId === null ? [...events.events] : events.events.filter((event) => event.id > sinceId);
    },
    card(id: string) {
      syncCardFromDisk(id);
      return requirementCardOf(at(id));
    },
    /** 卡片文件的绝对路径（工坊卡面板的「本地链接」；launch 开场白也带它）。 */
    cardPath(id: string) {
      return at(id) ? cardPathOf(id) : null;
    },
    /** 卡片是否被锁（送审/批准/归档后锁，退回解锁）。锁管管家，不管主人。 */
    cardLocked(id: string) {
      const record = at(id);
      return record.cardLocked === true || record.archived_at != null;
    },
    /** 全量同步一次（轮询与测试用；get/card 已按 mtime 单卡即时同步）。 */
    syncCards: syncAllCards,
    async archive(id: string) {
      const record = at(id);
      const released = [...record.threads];
      // 归档回调（owner 2026-12-06「归档了，归档需求的审批还在」）:审批面板据此销
      // 该需求的待批单——归档即闭环,孤儿单绝根。放 patch 之前（patched 也照常回调）。
      try {
        options.onArchived?.(id, record.title);
      } catch {
        // 回调失败不挡归档本身。
      }
      if (record.archived_at == null) store.patch(id, { archived: true });
      if (released.length > 0) store.patch(id, { threads: [] });
      let stopped = 0;
      for (const threadId of released) {
        if (options.stopLaunchOf) {
          try {
            const outcome = await options.stopLaunchOf(threadId);
            if (outcome != null) {
              stopped += 1;
              continue; // 停止本身就是交代；再发回复会把它复活（reply → respawn）
            }
          } catch {
            // best effort
          }
        }
        if (options.notifyThread) {
          try {
            options.notifyThread(threadId, `【工坊】需求「${record.title}」已归档：相关工作停止，本会话已与它解除关联。有遗留产物请另行交代。`);
          } catch {
            // best effort
          }
        }
      }
      store.say(id, `需求已归档，${released.length} 个会话已释放${stopped > 0 ? `，其中 ${stopped} 个 Inbox 启动的会话已停止` : ""}`, "归档");
      return { released: released.length, stopped };
    },
    create(input: { title: string; priority?: RequirementPriority; notes?: string; mode?: RequirementMode; project?: RequirementProject | null; projects?: RequirementProjectRef[]; agent?: string | null }) {
      if ("stage" in (input as Record<string, unknown>)) throw new RequirementStoreError("validation_error", "stage: not at create (a requirement starts in 待跟进; PATCH moves it).", "stage");
      if (input.mode !== undefined && !isRequirementMode(input.mode)) throw new RequirementStoreError("validation_error", "mode: one of review, auto.", "mode");
      if (typeof input.title !== "string" || !input.title.trim()) throw new RequirementStoreError("validation_error", "title: a non-empty string.", "title");
      if (input.title.length > TITLE_MAX) throw new RequirementStoreError("validation_error", `title: at most ${TITLE_MAX} characters.`, "title");
      if (input.priority !== undefined && !isRequirementPriority(input.priority)) throw new RequirementStoreError("validation_error", "priority: one of urgent, high, medium, low, none.", "priority");
      if (input.agent !== undefined && input.agent !== null && (typeof input.agent !== "string" || !input.agent.trim() || input.agent.length > 32)) throw new RequirementStoreError("validation_error", "agent: a launch agent id (at most 32 characters), or null.", "agent");
      const notes = input.notes ?? "";
      if (typeof notes !== "string" || notes.length > NOTES_MAX) throw new RequirementStoreError("validation_error", `notes: a string of at most ${NOTES_MAX} characters.`, "notes");
      const projects = input.projects ?? [];
      if (!Array.isArray(projects) || projects.length > 8 || !projects.every((entry) => entry && typeof entry.name === "string" && entry.name.trim() && typeof entry.path === "string" && entry.path.trim())) {
        throw new RequirementStoreError("validation_error", "projects: a list of at most 8 { name, path } (电话簿户口快照).", "projects");
      }
      const now = new Date().toISOString();
      const record: Requirement = {
        id: `req_${ulid()}`,
        title: input.title.trim(),
        notes,
        project: input.project ?? null,
        projects,
        agent: input.agent ?? null,
        stage: "design",
        priority: input.priority ?? "none",
        mode: input.mode === "auto" ? "auto" : undefined,
        deliverables: [],
        threads: [],
        suggestions: [],
        contexts: [],
        archived_at: null,
        created_at: now,
        updated_at: now,
      };
      file.requirements.unshift(record);
      save([record.id]);
      writeCardFile(record.id, record.notes ?? "");
      recordEvent(record.id, "created");
      return record;
    },
    patch(id: string, patch: RequirementPatch, opts?: { thread?: string | null; fromCardFile?: boolean }) {
      const record = at(id);
      const thread = typeof opts?.thread === "string" && opts.thread.trim() ? opts.thread.trim() : null;
      if (patch.title !== undefined) {
        if (typeof patch.title !== "string" || !patch.title.trim()) throw new RequirementStoreError("validation_error", "title: a non-empty string.", "title");
        if (patch.title.length > TITLE_MAX) throw new RequirementStoreError("validation_error", `title: at most ${TITLE_MAX} characters.`, "title");
      }
      if (patch.notes !== undefined && (typeof patch.notes !== "string" || patch.notes.length > NOTES_MAX)) throw new RequirementStoreError("validation_error", `notes: a string of at most ${NOTES_MAX} characters.`, "notes");
      if (patch.stage !== undefined && !isRequirementStage(patch.stage)) throw new RequirementStoreError("validation_error", "stage: one of the seven lifecycle stages.", "stage");
      if (patch.priority !== undefined && !isRequirementPriority(patch.priority)) throw new RequirementStoreError("validation_error", "priority: one of urgent, high, medium, low, none.", "priority");
      if (patch.mode !== undefined && !isRequirementMode(patch.mode)) throw new RequirementStoreError("validation_error", "mode: one of review, auto.", "mode");
      if (patch.threads !== undefined) {
        if (!Array.isArray(patch.threads) || patch.threads.length > THREADS_MAX || !patch.threads.every((id) => typeof id === "string" && id.length > 0)) throw new RequirementStoreError("validation_error", `threads: a list of at most ${THREADS_MAX} thread ids.`, "threads");
      }
      if (patch.project !== undefined) {
        const next = patch.project ?? null;
        if (next && (typeof next.id !== "string" || !next.id || typeof next.name !== "string" || typeof next.root !== "string")) {
          throw new RequirementStoreError("validation_error", "project: { id, name, root }.", "project");
        }
        if ((record.project?.id ?? null) !== (next?.id ?? null)) recordEvent(id, "field", { field: "project", from: record.project?.id ?? "", to: next?.id ?? "" });
      }
      if (patch.projects !== undefined) {
        const next = patch.projects ?? [];
        if (!Array.isArray(next) || next.length > 8 || !next.every((entry) => entry && typeof entry.name === "string" && entry.name.trim() && typeof entry.path === "string" && entry.path.trim())) {
          throw new RequirementStoreError("validation_error", "projects: a list of at most 8 { name, path }, or null to clear.", "projects");
        }
        if (JSON.stringify(record.projects ?? []) !== JSON.stringify(next)) recordEvent(id, "field", { field: "projects", from: (record.projects ?? []).map((entry) => entry.path).join(","), to: next.map((entry) => entry.path).join(",") });
      }
      if (patch.agent !== undefined && patch.agent !== null && (typeof patch.agent !== "string" || !patch.agent.trim() || patch.agent.length > 32)) {
        throw new RequirementStoreError("validation_error", "agent: a launch agent id (at most 32 characters), or null.", "agent");
      }
      if (patch.agent !== undefined && (record.agent ?? null) !== (patch.agent ?? null)) {
        recordEvent(id, "field", { field: "agent", from: record.agent ?? "", to: patch.agent ?? "" });
      }
      if (patch.stage !== undefined && patch.stage !== record.stage) {
        // thread：progress（MCP）带来的阶段事件归到调用会话；手动 PATCH 无 thread，无归属。
        recordEvent(id, "stage", { from: record.stage, to: patch.stage, ...(thread ? { thread } : {}) });
        // A stage the person moved to settles every proposal naming it.
        record.suggestions = record.suggestions.filter((suggestion) => suggestion.stage !== patch.stage);
      }
      const { archived, ...fields } = patch;
      if (archived !== undefined) {
        if (typeof archived !== "boolean") throw new RequirementStoreError("validation_error", "archived: a boolean.", "archived");
        const to = archived ? new Date().toISOString() : null;
        if (record.archived_at !== to) recordEvent(id, "field", { field: "archived", from: String(record.archived_at ?? ""), to: String(to ?? "") });
        record.archived_at = to;
      }
      for (const [field, value] of Object.entries(fields)) {
        if (field === "stage") continue; // The stage event above already names the move.
        if (JSON.stringify((record as unknown as Record<string, unknown>)[field]) !== JSON.stringify(value)) recordEvent(id, "field", { field });
      }
      Object.assign(record, fields);
      if (patch.project !== undefined) record.project = patch.project ?? null;
      if (patch.projects !== undefined) record.projects = patch.projects ?? [];
      if (patch.agent !== undefined) record.agent = patch.agent ?? null;
      if (patch.cardLocked !== undefined) record.cardLocked = patch.cardLocked ?? null;
      touch(record);
      save([id]);
      // 正文写穿到卡片文件（文件是事实源）；从文件同步来的 patch 不回写，免得绕圈。
      // 拨档（review/auto）也重写：自动档检查点段跟着档位进出卡文件。
      if ((patch.notes !== undefined || patch.mode !== undefined) && !opts?.fromCardFile) writeCardFile(id, record.notes ?? "");
      return record;
    },
    remove(id: string) {
      const record = at(id);
      file.requirements.splice(file.requirements.indexOf(record), 1);
      save([id]);
      recordEvent(id, "deleted");
    },
    link(id: string, threadId: string, by?: string | null) {
      const record = at(id);
      if (typeof threadId !== "string" || !threadId.trim()) throw new RequirementStoreError("validation_error", "thread_id: a thread id.", "thread_id");
      if (record.threads.includes(threadId)) return record;
      if (record.threads.length >= THREADS_MAX) throw new RequirementStoreError("validation_error", `threads: at most ${THREADS_MAX}.`, "thread_id");
      record.threads.push(threadId);
      recordEvent(id, "field", { field: "threads", to: threadId });
      touch(record);
      save([id]);
      return record;
    },
    unlinkThread(threadId: string) {
      if (typeof threadId !== "string" || !threadId.trim()) return [];
      const changed: string[] = [];
      for (const record of file.requirements) {
        const index = record.threads.indexOf(threadId);
        if (index < 0) continue;
        record.threads.splice(index, 1);
        recordEvent(record.id, "field", { field: "threads", from: threadId, note: "会话已删除" });
        touch(record);
        changed.push(record.id);
      }
      if (changed.length > 0) save(changed);
      return changed;
    },
    deliver(id: string, input: { kind: DeliverableKind; ref: string; title?: string; by?: string | null; thread?: string | null }) {
      const record = at(id);
      if (!isDeliverableKind(input.kind)) throw new RequirementStoreError("validation_error", `kind: one of ${DELIVERABLE_KINDS.join(", ")}.`, "kind");
      if (typeof input.ref !== "string" || !input.ref.trim()) throw new RequirementStoreError("validation_error", "ref: what the deliverable points at.", "ref");
      // 治本（deliver→review 闭环的保证）：design-doc 的 ref 必须是可审阅的文档（.md/.markdown/.txt/.html 的
      // 路径或 URL）。会话 id（pn-…）不是文档——评审开不了它；把文档存成文件再交付。
      if (input.kind === "design-doc" && !/\.(md|markdown|txt|html?)$/i.test(input.ref.trim()))
        throw new RequirementStoreError("validation_error", "design-doc 的 ref 必须是文档本身（.md/.markdown/.txt/.html 的路径或 URL，扩展名结尾），不是会话 id 或其他句柄。把设计文档存成文件再交付。", "ref");
      // link 类同样自包含：必须是完整 URL（http/https）。会话 id（pn-）不是链接——注册表会随会话退出销毁。
      if (input.kind === "link" && !/^https?:\/\//i.test(input.ref.trim()))
        throw new RequirementStoreError("validation_error", "link 的 ref 必须是完整 URL（http:// 或 https:// 开头），不是会话 id 或路径。给能直接打开的地址。", "ref");
      if (input.ref.length > REF_MAX) throw new RequirementStoreError("validation_error", `ref: at most ${REF_MAX} characters.`, "ref");
      if (input.title !== undefined && (typeof input.title !== "string" || input.title.length > TITLE_MAX)) throw new RequirementStoreError("validation_error", `title: at most ${TITLE_MAX} characters.`, "title");
      const thread = typeof input.thread === "string" && input.thread.trim() ? input.thread.trim() : null;
      const deliverable: Deliverable = {
        id: `dlv_${ulid()}`,
        kind: input.kind,
        ref: input.ref.trim(),
        ...(input.title ? { title: input.title } : {}),
        by: input.by ?? null,
        // 产出会话：agent 在会话里交付时带上的（session-row 去审阅 只挂自己的会话）；没有就不记。
        ...(thread ? { thread } : {}),
        created_at: new Date().toISOString(),
      };
      record.deliverables.unshift(deliverable);
      recordEvent(id, "deliverable", { to: deliverable.kind, note: deliverable.title ?? deliverable.ref, field: deliverable.ref, from: deliverable.id });
      // 变更消化（owner 2026-12-05 spec 需求变更与收敛）：这件交付就是未决变更的回应——
      // 登记起 open 的条目全部闭卷；裁决照常走交付物自己的 verdict。
      if ((record.changes ?? []).some((change) => change.open)) {
        for (const change of record.changes!) change.open = false;
      }
      touch(record);
      save([id]);
      return deliverable;
    },
    checkpoint(id, input) {
      const record = at(id);
      if (record.archived_at != null) throw new RequirementStoreError("validation_error", "已归档的需求不再收检查点。", "requirement");
      if (!isRequirementCheckpointKind(input.kind)) throw new RequirementStoreError("validation_error", `kind: one of ${REQUIREMENT_CHECKPOINT_KINDS.join(", ")}.`, "kind");
      const title = typeof input.title === "string" && input.title.trim() ? input.title.trim().slice(0, TITLE_MAX) : undefined;
      let raw: string;
      let source: string | undefined;
      if (typeof input.content === "string" && input.content.trim()) {
        raw = input.content;
      } else if (typeof input.path === "string" && input.path.trim()) {
        source = input.path.trim();
        try {
          raw = readCheckpointSource(source, options.projectRootOf?.(id) ?? null).text;
        } catch (error) {
          if (error instanceof RequirementCheckpointError) throw new RequirementStoreError(error.code, error.message, error.field);
          throw error;
        }
      } else {
        throw new RequirementStoreError("validation_error", "path 或 content 至少给一个：把内容写成 md 文件后传路径（推荐），或直接传 Markdown 文本。", "path");
      }
      const checked = validateCheckpointText(input.kind, raw);
      if (!checked.ok) throw new RequirementStoreError("validation_error", checked.error, source ? "path" : "content");
      let written: { ref: string; bytes: number };
      try {
        written = writeRequirementCheckpoint(dir, id, input.kind, checked.text);
      } catch (error) {
        if (error instanceof RequirementCheckpointError) throw new RequirementStoreError(error.code, error.message, error.field);
        throw error;
      }
      const round = currentCheckpointRound(record);
      const thread = typeof input.thread === "string" && input.thread.trim() ? input.thread.trim() : null;
      const checkpoint: RequirementCheckpoint = {
        kind: input.kind,
        ...(title ? { title } : {}),
        ...(source ? { source } : {}),
        ref: written.ref,
        round,
        at: new Date().toISOString(),
        by: input.by ?? null,
        ...(thread ? { thread } : {}),
        bytes: written.bytes,
      };
      record.checkpoints = [checkpoint, ...(record.checkpoints ?? []).filter((entry) => entry.kind !== input.kind)];
      recordEvent(id, "checkpoint", {
        to: input.kind,
        note: `${REQUIREMENT_CHECKPOINT_LABELS[input.kind]}${title ? `《${title}》` : ""}（第 ${round} 轮）`,
        from: checkpoint.ref,
        ...(source ? { field: source } : {}),
      });
      touch(record);
      save([id]);
      try {
        options.onCheckpoint?.(id, input.kind);
      } catch {
        /* 回调失败不挡沉淀 */
      }
      return { checkpoint, warnings: checked.warnings };
    },
    undeliver(id: string, deliverableId: string) {
      const record = at(id);
      const at_index = record.deliverables.findIndex((entry) => entry.id === deliverableId);
      if (at_index === -1) throw new RequirementStoreError("not_found", "No such deliverable.");
      const [removed] = record.deliverables.splice(at_index, 1);
      recordEvent(id, "deliverable", { from: removed!.kind, note: `removed: ${removed!.title ?? removed!.ref}` });
      touch(record);
      save([id]);
    },
    say(id: string, note: string, by?: string | null, thread?: string | null, from?: string | null) {
      const record = at(id);
      if (typeof note !== "string" || !note.trim()) throw new RequirementStoreError("validation_error", "note: a non-empty line.", "note");
      if (note.length > WHY_MAX) throw new RequirementStoreError("validation_error", `note: at most ${WHY_MAX} characters.`, "note");
      const owner = typeof thread === "string" && thread.trim() ? thread.trim() : null;
      recordEvent(id, "say", { note: `${by ? `${by}: ` : ""}${note.trim()}`, ...(owner ? { thread: owner } : {}), ...(typeof from === "string" && from.trim() ? { from } : {}) });
    },
    reviewVerdict(id: string, deliverableId: string, decision: "approved" | "annotated", annotationCount: number | null, feedback?: string | null) {
      const record = at(id);
      const doc = record.deliverables.find((entry) => entry.id === deliverableId);
      const title = doc?.title ?? doc?.ref ?? "设计文档";
      // 批注原话进裁决事件（owner 2026-12-19「M0 退回批注读不到」）：裁决事件是管家 digest 与
      // R 号依据的唯一文本来源——不带原话，管家只见「被退回（批注 1 条）」，谁也读不到主人写了什么。
      const words = typeof feedback === "string" ? feedback.trim().slice(0, 400) : "";
      const note = decision === "approved"
        ? `设计文档「${title}」已批准${words ? `\n批注/备注：${words}` : ""}`
        : `设计文档「${title}」被退回${annotationCount !== null ? `（批注 ${annotationCount} 条）` : ""}${words ? `\n批注原话：${words}` : ""}`;
      recordEvent(id, "say", { field: "审阅裁决", from: deliverableId, to: decision, note });
      // 卡片锁改为「批准才锁」（owner 2026-11-30「主人没批之前管家都可以改」）：
      // 批准（approved）= 定稿上锁，草稿不再能悄悄改掉已批的版本；退回（annotated）
      // 保持解锁，管家照批复改稿重送。送审本身不再上锁（inbox-butler-actions.requestReview）。
      record.cardLocked = decision === "approved" ? true : false;
      touch(record);
      save([id]);
    },
    reviewIgnored(id: string, deliverableId: string) {
      const record = at(id);
      const doc = record.deliverables.find((entry) => entry.id === deliverableId);
      if (!doc) return;
      let latest: string | null = null;
      for (const event of events.events) {
        if (event.req !== id || event.kind !== "say" || event.field !== "审阅裁决" || event.from !== deliverableId) continue;
        if (event.to === "approved" || event.to === "annotated" || event.to === "ignored") latest = event.to;
      }
      if (latest === "ignored") return;
      const title = doc.title?.trim() || doc.ref || "交付物";
      recordEvent(id, "say", {
        field: "审阅裁决",
        from: deliverableId,
        to: "ignored",
        note: `主人忽略了《${title}》的本次审阅（未批准也未退回）`,
      });
      touch(record);
      save([id]);
    },
    /** 变更登记（owner 2026-12-05 spec 管家需求变更与收敛）：管家只记账——R 号自增、
     *  解锁卡片（批准锁的是上一轮的收敛不是永久）。未决(open)起算，下一件交付消化。
     *  阶段不再动（owner 2026-12-06 第二程 阶段编排全量去自动化：重开回 dev 由管家
     *  set-stage 按判断推，机器只报事实）。 */
    change(id: string, input: { source: "owner" | "verdict" | "agent"; what: string; sections?: string; basis?: string }) {
      const record = at(id);
      if (typeof input.what !== "string" || !input.what.trim()) throw new RequirementStoreError("validation_error", "what: a non-empty line.", "what");
      if (input.what.length > 200) throw new RequirementStoreError("validation_error", "what: at most 200 characters.", "what");
      if (!["owner", "verdict", "agent"].includes(input.source)) throw new RequirementStoreError("validation_error", "source: owner | verdict | agent.", "source");
      const no = (record.changes ?? []).reduce((max, change) => Math.max(max, change.no), 0) + 1;
      const entry: RequirementChange = {
        no,
        at: new Date().toISOString(),
        source: input.source,
        ...(input.sections?.trim() ? { sections: input.sections.trim().slice(0, 50) } : {}),
        what: input.what.trim(),
        ...(input.basis?.trim() ? { basis: input.basis.trim().slice(0, 200) } : {}),
        open: true,
      };
      record.changes = [...(record.changes ?? []), entry];
      // 阶段不随变更机械回 dev（owner 2026-12-06 第二程 阶段编排全量去自动化）：
      // 重开一轮的复工是管家的判断（set-stage），机器只记账、解锁、解档。
      // 螺旋簿记要连归档一起解开（owner 2026-12-05 独角兽案）：收敛归档抢在裁决簇中间
      // 触发后,同簇的退回变更晚几秒落下——重开一轮若不解档,就留下「归档卡 + dev +
      // 未决变更」的僵尸态。变更登记 = 需求活着。
      if (record.archived_at != null) {
        recordEvent(id, "field", { field: "archived", from: String(record.archived_at), to: "" });
        record.archived_at = null;
      }
      record.cardLocked = false;
      recordEvent(id, "say", { field: "变更登记", from: `R${no}`, to: input.source, note: `R${no}：${entry.what}${entry.basis ? `（依据：${entry.basis}）` : ""}` });
      touch(record);
      save([id]);
      writeCardFile(id, cardBodyOf(record));
      return entry;
    },
    /** 需求上下文: the requirement's background material. `file` is the absolute path of a file already written
     *  into the requirement's context folder (the routes below do the writing); the store only records. */
    addFileContext(id: string, input: { name: string; path: string; by?: string | null }) {
      const record = at(id);
      if (!record) throw new RequirementStoreError("not_found", "No such requirement.");
      if (typeof input.name !== "string" || !input.name.trim()) throw new RequirementStoreError("validation_error", "name: what this material is.", "name");
      if (typeof input.path !== "string" || !input.path.trim()) throw new RequirementStoreError("validation_error", "path: the file to copy.", "path");
      const source = input.path.startsWith("~/") ? join(homedir(), input.path.slice(2)) : input.path;
      let bytes: Buffer;
      try {
        bytes = readFileSync(source);
      } catch {
        throw new RequirementStoreError("validation_error", `path: 读不到 ${input.path}。`, "path");
      }
      if (bytes.length > 9 * 1024 * 1024) throw new RequirementStoreError("validation_error", "path: the file is larger than 9 MB.", "path");
      const name = input.name.trim();
      const suffix = (/\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0] ?? "").toLowerCase();
      mkdirSync(contextDirOf(id), { recursive: true, mode: 0o700 });
      const file = join(contextDirOf(id), `${ulid()}${suffix}`);
      writeFileSync(file, bytes, { mode: 0o600 });
      const image = IMAGE_CONTEXT_SUFFIXES.some((entry) => suffix === entry);
      return store.addContext(id, { kind: "file", name, ref: file, ...(image ? { image: true } : {}), by: input.by ?? null });
    },
    addContext(id: string, input: { kind: "link" | "file"; name: string; ref: string; image?: boolean; by?: string | null }) {
      const record = at(id);
      if (input.kind !== "link" && input.kind !== "file") throw new RequirementStoreError("validation_error", "kind: link or file.", "kind");
      if (typeof input.name !== "string" || !input.name.trim()) throw new RequirementStoreError("validation_error", "name: what this material is.", "name");
      if (input.name.length > TITLE_MAX) throw new RequirementStoreError("validation_error", `name: at most ${TITLE_MAX} characters.`, "name");
      if (typeof input.ref !== "string" || !input.ref.trim()) throw new RequirementStoreError("validation_error", input.kind === "link" ? "ref: the URL." : "ref: the file's path.", "ref");
      if (input.ref.length > REF_MAX) throw new RequirementStoreError("validation_error", `ref: at most ${REF_MAX} characters.`, "ref");
      if (input.kind === "link" && !/^https?:\/\//i.test(input.ref.trim())) throw new RequirementStoreError("validation_error", "ref: an http(s) URL.", "ref");
      const context: RequirementContext = {
        id: `ctx_${ulid()}`,
        kind: input.kind,
        name: input.name.trim(),
        ref: input.ref.trim(),
        ...(input.image ? { image: true } : {}),
        by: input.by ?? null,
        created_at: new Date().toISOString(),
      };
      record.contexts.unshift(context);
      recordEvent(id, "context", { to: context.kind, note: context.name });
      touch(record);
      save([id]);
      return context;
    },
    patchContext(id: string, contextId: string, patch: { name?: string; ref?: string }) {
      const record = at(id);
      const context = record.contexts.find((entry) => entry.id === contextId);
      if (!context) throw new RequirementStoreError("not_found", "No such context.");
      if (patch.name !== undefined) {
        if (typeof patch.name !== "string" || !patch.name.trim()) throw new RequirementStoreError("validation_error", "name: what this material is.", "name");
        if (patch.name.length > TITLE_MAX) throw new RequirementStoreError("validation_error", `name: at most ${TITLE_MAX} characters.`, "name");
      }
      if (patch.ref !== undefined) {
        if (context.kind !== "link") throw new RequirementStoreError("validation_error", "ref: only a link's address changes.", "ref");
        if (typeof patch.ref !== "string" || !/^https?:\/\//i.test(patch.ref.trim())) throw new RequirementStoreError("validation_error", "ref: an http(s) URL.", "ref");
      }
      if (patch.name !== undefined) context.name = patch.name.trim();
      if (patch.ref !== undefined) context.ref = patch.ref.trim();
      recordEvent(id, "context", { note: `changed: ${context.name}` });
      touch(record);
      save([id]);
      return context;
    },
    removeContext(id: string, contextId: string) {
      const record = at(id);
      const at_index = record.contexts.findIndex((entry) => entry.id === contextId);
      if (at_index === -1) throw new RequirementStoreError("not_found", "No such context.");
      const [removed] = record.contexts.splice(at_index, 1);
      recordEvent(id, "context", { from: removed!.kind, note: `removed: ${removed!.name}` });
      touch(record);
      save([id]);
    },
    watch,
  };

  /** A body read as JSON, or a thrown validation error. */
  const body = async (req: Request): Promise<Record<string, unknown>> => {
    const parsed = (await req.json().catch(() => null)) as Record<string, unknown> | null;
    if (!parsed || typeof parsed !== "object") throw new RequirementStoreError("validation_error", "body: a JSON object.", "body");
    return parsed;
  };
  /** A store failure as its HTTP answer. */
  const failure = (error: unknown): Response =>
    error instanceof RequirementStoreError ? json({ error: error.message, code: error.code, ...(error.field ? { field: error.field } : {}) }, error.code === "not_found" ? 404 : error.code === "not_saved" ? 500 : 400) : json({ error: "Unexpected failure.", code: "unexpected" }, 500);

  /**
   * 「发起设计文档评审」(the design-review bridge): the requirement's design doc — seeded from it on first
   * use, the person's edits kept after that — opened in a gated annotate session; the answer returns at once,
   * and the child's exit writes the outcome back (a deliverable, a say, and on approval a suggestion for the
   * next stage — D1: only the person moves). One review of a requirement at a time.
   */
  const reviewsInFlight = new Map<string, { gate: boolean; pid?: number; /** 评审页起好后的地址：登记项丢失时兜底复用（关 tab 后重开）。 */ url?: string }>();
  const designDocOf = (id: string): string => join(options.dataDir, "requirements", "design-docs", `${id}.md`);

  /**
   * 需求上下文: the requirement's own folder of background material. Pasted text is written here as a file
   * (D1: everything becomes a reference), uploads are copied in (D2: the path outlives any working folder).
   */
  const contextDirOf = (id: string): string => join(options.dataDir, "requirements", "contexts", id);
  /** A name safe as a filename, still the person's words. */
  const contextFileName = (name: string): string => `${name.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").slice(0, 60) || "上下文"}.md`;
  const IMAGE_CONTEXT_SUFFIXES = [".png", ".jpg", ".jpeg", ".gif", ".webp"] as const;

  /**
   * The 需求卡 (requirement card): the Markdown document a session starts on. The renderer lives in
   * @plannotator/core/requirement-card so the Workshop, the approval preview and the session read one document.
   */
  const requirementCardOf = (record: Requirement): string => renderRequirementCard(record);

  const seedDesignDoc = (record: Requirement): string => {
    const file = designDocOf(record.id);
    if (!existsSync(file)) {
      const stage = REQUIREMENT_STAGES.find((entry) => entry.id === record.stage);
      mkdirSync(join(options.dataDir, "requirements", "design-docs"), { recursive: true });
      writeFileSync(
        file,
        `# ${record.title}\n\n> 需求阶段：${requirementStageLabel(record.stage)}${stage?.wants ? `（本阶段期望产出：${stage.wants}）` : ""}\n\n${requirementCardBody(record.notes)}\n\n## 方案\n\n- \n`,
        { mode: 0o600 },
      );
    }
    return file;
  };
  /**
   * A deliverable's own preview and its annotation (「产物」 in the detail): the content route reads the ref the
   * deliverable points at — the person's own window only (the browser's own `Sec-Fetch-Site`), text capped, images
   * as data, anything else named, never guessed at. The annotate route opens the ref in a plain annotate session
   * (the same spawn the design review rides); what comes back lands in the requirement's history as one line.
   */
  const TEXT_SUFFIXES = [".md", ".markdown", ".txt", ".csv", ".json", ".log", ".yaml", ".yml", ".toml"] as const;
  const IMAGE_SUFFIXES = [".png", ".jpg", ".jpeg", ".gif", ".webp"] as const;
  const ANNOTATABLE_SUFFIXES = [".md", ".markdown", ".txt", ".html", ".htm"] as const;
  // 审阅工作台的读法（doc/审阅工作台-spec.md §大文件阈值定案）：卡片预览维持 200KB；
  // `?full=1` 整篇读到 2MB；更长的走 `?from=` 分段（段长 512K 字符，行边界对齐至多再
  // 向前 64K）。分段读的总闸 24MB——更大的文件也只服务前 24MB，truncated 标志说明。
  const CARD_TEXT_LIMIT = 200 * 1024;
  const WORKBENCH_TEXT_LIMIT = 2 * 1024 * 1024;
  const WORKBENCH_SEGMENT = 512 * 1024;
  const WORKBENCH_SEGMENT_PAD = 64 * 1024;
  const WORKBENCH_READ_CEILING = 24 * 1024 * 1024;
  const FILES_LIST_LIMIT = 300;
  const FILES_LIST_DEPTH = 3;
  /** 同一文件判定（win 大小写/斜杠不敏感，同 aliveAnnotateOf 的规矩）。 */
  const sameFile = (a: string, b: string): boolean => a.replaceAll("\\", "/").toLowerCase() === b.replaceAll("\\", "/").toLowerCase();
  const deliverableAt = (id: string, deliverableId: string): { record: Requirement; deliverable: Deliverable } | { error: Response } => {    try {
      const record = at(id);
      const deliverable = record.deliverables.find((entry) => entry.id === deliverableId);
      if (!deliverable) return { error: json({ error: "No such deliverable.", code: "not_found" }, 404) };
      return { record, deliverable };
    } catch {
      return { error: json({ error: "No such requirement.", code: "not_found" }, 404) };
    }
  };
  const deliverableContent = async (id: string, deliverableId: string, params: URLSearchParams): Promise<Response> => {
    const found = deliverableAt(id, deliverableId);
    if ("error" in found) return found.error;
    // A Plannotator session id is not a file: say so in the person's words, never as a read failure.
    if (/^pn-/.test(found.deliverable.ref)) return json({ session: found.deliverable.ref });
    // An agent delivers from its working folder, so its paths can be relative: they resolve against the project
    // root of the requirement's session (projectRootOf, wired by inbox.ts), the absolute ref first.
    // 绝对判定认盘符（owner 2026-12-06 owl-brick 案「材料预览什么都没有」）:Windows 的
    // C:\… 不以 / 开头,旧判定把它当相对路径拼到会话项目根下——文件就"看不见"了。
    const refText = found.deliverable.ref;
    const isAbsoluteRef = /^https?:/.test(refText) || refText.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(refText);
    const candidates = isAbsoluteRef
      ? [refText]
      : [options.projectRootOf?.(id), undefined].filter((root): root is string => typeof root === "string" && root.trim().length > 0).map((root) => join(root, refText));
    try {
      let refPath = candidates[0] ?? found.deliverable.ref;
      let bytes = Bun.file(refPath);
      if (candidates.length > 1) {
        // The first candidate that is there wins (refPath follows it — the stat/suffix/?file=
        // logic below reads the resolved path, never a name Bun guesses); a lone candidate's
        // failure is the answer itself.
        for (const candidate of candidates) {
          bytes = Bun.file(candidate);
          if (await bytes.exists()) {
            refPath = candidate;
            break;
          }
        }
      }
      let stat: { size: number; isDirectory: boolean } | null = null;
      try {
        const s = statSync(refPath);
        stat = { size: s.size, isDirectory: s.isDirectory() };
      } catch {
        stat = null;
      }
      // 工作台多文件：ref 是目录时 `?file=` 点名目录内一个文件；包含校验（resolve 后必须
      // 落在目录内，`..` 段直接拒），逃逸 403。ref 是文件时 `?file=` 无意义，忽略。
      let targetPath = refPath;
      const named = params.get("file");
      if (named) {
        if (!stat?.isDirectory) return json({ error: "这份交付物不是文件夹，没有可点名的子文件。", code: "not_a_folder" }, 400);
        if (named.split(/[\\/]/).includes("..")) return json({ error: "子路径越出了交付物文件夹。", code: "path_escape" }, 403);
        const root = refPath;
        const inner = join(root, named);
        const innerNorm = inner.replaceAll("\\", "/").toLowerCase();
        const rootNorm = root.replaceAll("\\", "/").toLowerCase();
        if (innerNorm !== rootNorm && !innerNorm.startsWith(`${rootNorm}/`)) return json({ error: "子路径越出了交付物文件夹。", code: "path_escape" }, 403);
        targetPath = inner;
        bytes = Bun.file(inner);
        if (!(await bytes.exists())) return json({ error: "这个子文件在这台机器上读不到。", code: "unreadable" }, 404);
        stat = { size: statSync(inner).size, isDirectory: false };
      }
      if (stat?.isDirectory) return json({ error: "这份交付物是文件夹，用 /files 列出里面的文件。", code: "is_directory" }, 400);
      const lower = targetPath.toLowerCase();
      const full = params.get("full") === "1";
      const fromRaw = params.get("from");
      const from = fromRaw !== null && /^\d+$/.test(fromRaw) ? Math.max(0, Number(fromRaw)) : null;
      if (lower.endsWith(".svg")) {
        // SVG 是文本 XML，却常被当作图用：预览按图返回（data:image/svg+xml），审批卡/评审都能直显。
        const fullText = await bytes.text();
        const capped = full ? fullText.slice(0, WORKBENCH_TEXT_LIMIT) : fullText.slice(0, CARD_TEXT_LIMIT);
        const truncated = capped.length < fullText.length;
        return json({ image: `data:image/svg+xml;base64,${Buffer.from(capped, "utf8").toString("base64")}`, ...(truncated ? { truncated: true, total_chars: fullText.length } : {}) });
      }
      if (IMAGE_SUFFIXES.some((suffix) => lower.endsWith(suffix))) {
        const buffer = new Uint8Array(await bytes.arrayBuffer()).slice(0, 2 * 1024 * 1024);
        const truncated = buffer.byteLength === 2 * 1024 * 1024 && stat !== null && stat.size > buffer.byteLength;
        return json({ image: `data:${bytes.type || "image/png"};base64,${Buffer.from(buffer).toString("base64")}`, ...(truncated ? { truncated: true, total_bytes: stat!.size } : {}) });
      }
      if (TEXT_SUFFIXES.some((suffix) => lower.endsWith(suffix)) || lower.endsWith(".html") || lower.endsWith(".htm") || !/\.[A-Za-z0-9]{1,8}$/.test(lower)) {
        const isHtml = lower.endsWith(".html") || lower.endsWith(".htm");
        const annotatable = ANNOTATABLE_SUFFIXES.some((suffix) => lower.endsWith(suffix));
        const whole = await bytes.text();
        const ceiling = Math.min(whole.length, WORKBENCH_READ_CEILING);
        const cappedWhole = whole.slice(0, ceiling);
        const cappedByCeiling = ceiling < whole.length;
        // 分段读（工作台懒加载）：`?full=1&from=N` 从字符 N 起一段，行边界对齐（段尾最近
        // 换行，至多向前 64K），next_from 是下一段起点；eof 说明读完了。
        if (full && from !== null) {
          if (from >= cappedWhole.length) return json({ text: "", next_from: from, eof: true, total_chars: cappedWhole.length, ...(cappedByCeiling ? { truncated: true } : {}), html: isHtml, annotatable });
          const rawEnd = Math.min(cappedWhole.length, from + WORKBENCH_SEGMENT);
          // 段尾对齐行边界：rawEnd 之后的第一个换行（至多向前 64K）；找不到就按 rawEnd 切。
          const nl = cappedWhole.indexOf("\n", rawEnd);
          const end = rawEnd < cappedWhole.length && nl !== -1 && nl <= rawEnd + WORKBENCH_SEGMENT_PAD ? nl + 1 : rawEnd;
          return json({ text: cappedWhole.slice(from, end), next_from: end, eof: end >= cappedWhole.length, total_chars: cappedWhole.length, ...(cappedByCeiling ? { truncated: true } : {}), html: isHtml, annotatable });
        }
        const limit = full ? WORKBENCH_TEXT_LIMIT : CARD_TEXT_LIMIT;
        const text = cappedWhole.slice(0, limit);
        const truncated = text.length < cappedWhole.length || cappedByCeiling;
        return json({ text, html: isHtml, annotatable, ...(full || truncated ? { total_chars: cappedWhole.length } : {}), ...(truncated ? { truncated: true } : {}) });
      }
      return json({ binary: true, annotatable: ANNOTATABLE_SUFFIXES.some((suffix) => lower.endsWith(suffix)) });
    } catch {
      return json({ error: "这个产物的文件在这台机器上读不到。", code: "unreadable" }, 404);
    }
  };
  /**
   * 工作台多文件（doc/审阅工作台-spec.md）：ref 是文件给单条，是目录浅递归列文件
   * （深度 ≤3、≤300 项、跳隐藏目录与 node_modules）。只列元数据不读内容；链接与
   * pn- 会话引用按 /content 的口径给 {link}/{session}。
   */
  const deliverableFiles = async (id: string, deliverableId: string): Promise<Response> => {
    const found = deliverableAt(id, deliverableId);
    if ("error" in found) return found.error;
    if (/^pn-/.test(found.deliverable.ref)) return json({ session: found.deliverable.ref });
    if (/^https?:/.test(found.deliverable.ref)) return json({ link: found.deliverable.ref });
    const target = fileTargetOf(id, found.deliverable.ref);
    if (!target) return json({ error: "这个交付物解析不出可读的文件。", code: "unreadable" }, 404);
    if (!("file" in target)) return json({ session: found.deliverable.ref });
    if (!existsSync(target.file)) return json({ error: `文件不在磁盘上：${target.file}（会话的工作区可能已删除或移动）`, code: "doc_missing" }, 404);
    let stat: { isDirectory: () => boolean };
    try {
      stat = statSync(target.file);
    } catch {
      return json({ error: "这个产物的文件在这台机器上读不到。", code: "unreadable" }, 404);
    }
    const entries: { path: string; name: string; size: number; dir: boolean }[] = [];
    let overflow = false;
    const push = (path: string, name: string, size: number, dir: boolean): void => {
      if (entries.length >= FILES_LIST_LIMIT) {
        overflow = true;
        return;
      }
      entries.push({ path, name, size, dir });
    };
    const walk = (root: string, relative: string, depth: number): void => {
      if (overflow || depth > FILES_LIST_DEPTH) return;
      let names: string[];
      try {
        names = readdirSync(join(root, relative));
      } catch {
        return;
      }
      for (const name of names.sort()) {
        if (overflow) return;
        if (name.startsWith(".") || name === "node_modules") continue;
        const childRelative = relative ? `${relative}/${name}` : name;
        let info;
        try {
          info = statSync(join(root, childRelative));
        } catch {
          continue;
        }
        if (info.isDirectory()) {
          // 目录只在还有深度预算时列出（孩子深度 ≤FILES_LIST_DEPTH）：可见的目录必有列得出的孩子。
          if (depth < FILES_LIST_DEPTH) {
            push(childRelative, name, 0, true);
            walk(root, childRelative, depth + 1);
          }
        } else if (info.isFile()) {
          push(childRelative, name, info.size, false);
        }
      }
    };
    const isDir = stat.isDirectory();
    if (isDir) {
      walk(target.file, "", 1);
      entries.sort((a, b) => Number(b.dir) - Number(a.dir) || a.path.localeCompare(b.path));
    } else {
      const { size } = statSync(target.file);
      push(basename(target.file), basename(target.file), size, false);
    }
    // root 说明 ref 本体是文件还是目录：目录型（哪怕只列出一个文件）走 ?file= 点名读。
    return json({ root: isDir ? "dir" : "file", files: entries, ...(overflow ? { truncated: true } : {}) });
  };
  /** pn- 会话 id 的解析：注册表（sessions/*.json 的 reviewId）命中后，活的给 URL，
   *  死的给它的 target——那次会话打开的原始文档路径，可重新 annotate。 */
  const resolveRef = (ref: string): { kind: "live"; url: string } | { kind: "file"; file: string } | { kind: "raw"; ref: string } => {
    if (!/^pn-/.test(ref)) return { kind: "raw", ref };
    try {
      const dir = join(options.dataDir, "sessions");
      for (const name of readdirSync(dir)) {
        if (!name.endsWith(".json")) continue;
        try {
          const info = JSON.parse(readFileSync(join(dir, name), "utf8")) as { pid: number; url: string; target?: string; reviewId?: string };
          if (info.reviewId !== ref) continue;
          let alive = false;
          try { process.kill(info.pid, 0); alive = true; } catch { alive = false; }
          if (alive) return { kind: "live", url: info.url };
          if (info.target) return { kind: "file", file: info.target };
          return { kind: "raw", ref };
        } catch { /* 一条坏记录不挡路 */ }
      }
    } catch { /* 无注册表目录 */ }
    return { kind: "raw", ref };
  };
  /** 要打开的文档路径：pn- 解出 target；相对路径按需求会话的项目根绝对化。null = 打不开（活的会话或解不出）。 */
  const fileTargetOf = (id: string, ref: string): { file: string } | { url: string } | null => {
    const resolved = resolveRef(ref);
    if (resolved.kind === "live") return { url: resolved.url };
    const file = resolved.kind === "file" ? resolved.file : ref;
    if (/^https?:/.test(file)) return null;
    const absolute = isAbsolute(file) ? file : options.projectRootOf ? join(options.projectRootOf(id) ?? ".", file) : file;
    return { file: absolute };
  };

  /** 登记簿里和文件对应的活 annotate 会话：按 pid 精确认领自己的子进程；没给 pid 时退而按 gate 语义匹配
   *  （门控评审页只认 gate=true，普通批注页只认非 gate；dev 2026-12-16 防串台：普通批注页「通过」不会
   *  落裁决，旧版误把门控评审点开在它上面就会「通过但审批还在」）。 */
  const aliveAnnotateOf = (file: string, match: { gate: boolean; pid?: number }): string | null => {
    const same = (a: string, b: string) => a.replaceAll("\\", "/").toLowerCase() === b.replaceAll("\\", "/").toLowerCase();
    try {
      const dir = join(options.dataDir, "sessions");
      for (const name of readdirSync(dir)) {
        if (!name.endsWith(".json")) continue;
        try {
          const info = JSON.parse(readFileSync(join(dir, name), "utf8")) as { pid: number; url: string; mode?: string; target?: string; gate?: boolean };
          if (info.mode !== "annotate" || !info.target || !same(info.target, file)) continue;
          if (match.pid !== undefined) {
            if (info.pid !== match.pid) continue;
          } else if (match.gate ? info.gate !== true : info.gate === true) {
            continue;
          }
          try { process.kill(info.pid, 0); } catch { continue; }
          return info.url;
        } catch { /* 一条坏记录不挡路 */ }
      }
    } catch { /* 无注册表目录 */ }
    return null;
  };

  /** 子进程起好后从登记簿拿地址：轮询到注册成功或子进程退出为止（15 秒兜底）。null = 没能起来。 */
  const waitForAliveUrl = (file: string, done: Promise<{ stdout: string; code: number }>, match: { gate: boolean; pid?: number }): Promise<string | null> => {
    let exited = false;
    void done.then(() => { exited = true; }, () => { exited = true; });
    return (async () => {
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        const alive = aliveAnnotateOf(file, match);
        if (alive) return alive;
        if (exited) return aliveAnnotateOf(file, match);
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      return null;
    })();
  };

  const annotateDeliverable = async (id: string, deliverableId: string): Promise<{ ok: true; url?: string } | { ok: false; status: number; error: string; code: string }> => {
    if (!options.spawnAnnotate) return { ok: false, status: 501, error: "This Inbox cannot annotate here (no annotate runtime).", code: "no_runtime" };
    const found = deliverableAt(id, deliverableId);
    if ("error" in found) return { ok: false, status: 404, error: "No such deliverable.", code: "not_found" };
    const target = fileTargetOf(id, found.deliverable.ref);
    // 幂等打开（同评审路径的规矩）先于一切锁检查：这份文档的批注页还活着（关掉标签不杀子进程），
    // 就把同一个地址还给点击处——重复点击绝不 409 死路。只复用普通批注页（gate=false），
    // 门控评审页归 /review 自己管。
    if (target && "url" in target) return { ok: true, url: target.url };
    if (target && "file" in target) {
      const alive = aliveAnnotateOf(target.file, { gate: false });
      if (alive) return { ok: true, url: alive };
    }
    if (!target || !ANNOTATABLE_SUFFIXES.some((suffix) => target.file.toLowerCase().endsWith(suffix))) {
      return { ok: false, status: 415, error: "只有文档（markdown/文本/HTML）能打开批注；这个交付物解析不出可打开的文档。", code: "not_annotatable" };
    }
    // 文件不在磁盘上（会话的工作区被删/移）：明说，而不是静默失败——同评审路径的 404。
    if (!existsSync(target.file)) return { ok: false, status: 404, error: `文档不在磁盘上：${target.file}（会话的工作区可能已删除或移动）`, code: "doc_missing" };
    const key = `${id}:${deliverableId}`;
    // 走到这里锁还占着 = 上一次 spawn 还在进行（子进程刚起、地址还没打印）：罕见且几秒内自解。
    if (reviewsInFlight.has(key)) return { ok: false, status: 409, error: "这份交付物的批注页正在打开，马上就会弹出。", code: "annotate_in_flight" };
    // 普通批注页（非门控）：没有「通过」按钮——裁决只在门控评审页/审批卡上做，批注页的「通过」
    // 没有收件人会吞掉裁决（旧版共用 --gate --json 造成的假通过）。
    const spawned = options.spawnAnnotate(target.file, { gate: false });
    reviewsInFlight.set(key, { gate: false, pid: spawned.pid });
    void spawned.done
      .then(({ stdout }) => {
        let outcome: { decision?: unknown; annotationCount?: unknown } = {};
        try {
          outcome = JSON.parse(stdout.trim().split("\n").at(-1) ?? "{}") as { decision?: unknown };
        } catch {
          outcome = {};
        }
        const count = typeof outcome.annotationCount === "number" ? `，带回批注 ${outcome.annotationCount} 条` : "";
        const words = outcome.decision === "dismissed" ? `「${found.deliverable.title ?? basename(found.deliverable.ref)}」的批注被关闭，未给结论` : `「${found.deliverable.title ?? basename(found.deliverable.ref)}」批注完成${count}`;
        try {
          // from=交付物 id：历史面板按交付物回查会话归属（同审阅裁决的路子），批注完成不再无归属。
          store.say(id, words, "批注", null, found.deliverable.id);
        } catch {
          // The requirement went away while its document was open: nothing to write back to.
        }
      })
      .catch(() => {})
      .finally(() => {
        reviewsInFlight.delete(key);
      });
    // 第一击就有回应：等会话起好从登记簿拿地址返回，窗口立刻打开同一个页（子进程不再自己开浏览器）。
    const url = await waitForAliveUrl(target.file, spawned.done, { gate: false, pid: spawned.pid });
    if (!url) return { ok: false, status: 500, error: "批注页没能启动，稍后再试。", code: "annotate_failed" };
    return { ok: true, url };
  };

  /**
   * The routes. Returns null when the path is not this module's (the caller
   * answers the unknown-route 404, as it does for Shape).
   */
  async function route(req: Request, url: URL): Promise<Response | null> {
    const path = url.pathname;
    try {
      if (path === "/api/requirements" && req.method === "GET") {
        const page = store.list(url.searchParams.get("archived") === "1");
        return json({ ...page, requirements: page.requirements.map(withWaiting) });
      }
      if (path === "/api/requirements" && req.method === "POST") {
        const input = await body(req);
        const projectId = typeof input.project_id === "string" && input.project_id.trim() ? input.project_id.trim() : null;
        const project = projectId ? (options.projectOf?.(projectId) ?? null) : null;
        if (projectId && !project) return json({ error: "没有这个项目。", code: "not_found", field: "project_id" }, 404);
        const rawAgent = input.agent;
        const agent = rawAgent === undefined || rawAgent === null || rawAgent === "" ? null : (typeof rawAgent === "string" ? rawAgent.trim() : (undefined as unknown as string));
        // 多项目（电话簿户口快照）：形状校验后原样透传，电话簿 membership 由管家动作层把（此处不认识电话簿）。
        const rawProjects = input.projects;
        const projects = rawProjects === undefined || rawProjects === null ? undefined : (
          Array.isArray(rawProjects) && rawProjects.every((entry) => entry && typeof entry === "object" && typeof (entry as RequirementProjectRef).name === "string" && typeof (entry as RequirementProjectRef).path === "string")
            ? (rawProjects as RequirementProjectRef[])
            : (undefined as unknown as RequirementProjectRef[])
        );
        if (rawProjects !== undefined && rawProjects !== null && projects === undefined) return json({ error: "projects: a list of { name, path }.", code: "validation_error", field: "projects" }, 400);
        const { project_id: _projectId, agent: _agent, projects: _projects, ...rest } = input;
        return json({ requirement: store.create({ ...rest, ...(agent !== undefined && agent !== null ? { agent } : {}), ...(project ? { project } : {}), ...(projects ? { projects } : {}) } as Parameters<RequirementStore["create"]>[0]) }, 201);
      }

      // /api/requirements/:id[/deliverables[/:did]|/suggestions[/:sid[/adopt]]|/change]
      const rest = path.startsWith("/api/requirements/") ? path.slice("/api/requirements/".length) : null;
      if (rest === null) return null;
      const [idRaw, deeper] = rest.split(/\/(.*)/s, 2);
      const id = decodeURIComponent(idRaw ?? "");
      // 变更登记（owner 2026-12-05 spec）：直行端点——管家记账用（act 通道的 record-change 同款）。
      if (deeper === "change" && req.method === "POST") {
        const input = (await body(req)) as { source?: unknown; what?: unknown; sections?: unknown; basis?: unknown };
        if (typeof input.source !== "string" || !["owner", "verdict", "agent"].includes(input.source)) return json({ error: "source: owner | verdict | agent.", code: "validation_error", field: "source" }, 422);
        if (typeof input.what !== "string" || !input.what.trim()) return json({ error: "what: a non-empty line.", code: "validation_error", field: "what" }, 422);
        try {
          const change = store.change(id, {
            source: input.source as "owner" | "verdict" | "agent",
            what: input.what,
            ...(typeof input.sections === "string" && input.sections.trim() ? { sections: input.sections } : {}),
            ...(typeof input.basis === "string" && input.basis.trim() ? { basis: input.basis } : {}),
          });
          return json({ change });
        } catch (error) {
          if (error instanceof RequirementStoreError) return json({ error: error.message, code: error.code, field: error.field }, 400);
          throw error;
        }
      }
      if (deeper === undefined || deeper === "") {
        if (req.method === "GET") {
          const found = store.get(id);
          if (!found) return json({ error: "Not found", code: "not_found" }, 404);
          syncCardFromDisk(found.requirement.id);
          return json({ ...found, requirement: withWaiting(found.requirement), card: requirementCardOf(found.requirement), card_path: cardPathOf(found.requirement.id), card_locked: store.cardLocked?.(found.requirement.id) ?? false });
        }
        if (req.method === "PATCH") {
          const input = await body(req);
          // The Workshop's compose: threads:'ADD' appends (the window's link on send).
          if (input.threads === 'ADD') {
            const found = store.get(id);
            const threadId = typeof input.thread_id === 'string' ? input.thread_id : null;
            if (found && threadId && !found.requirement.threads.includes(threadId)) {
              return json({ requirement: store.patch(id, { threads: [...found.requirement.threads, threadId] }) });
            }
            return json({ requirement: found?.requirement ?? null });
          }
          const { priority, notes, title, stage, archived, threads, project_id, agent, cardLocked } = input;
          let project: RequirementProject | null | undefined;
          if (project_id !== undefined) {
            if (project_id !== null && (typeof project_id !== "string" || !project_id.trim())) return json({ error: "project_id: a project id, or null.", code: "validation_error", field: "project_id" }, 400);
            const found = project_id === null ? null : options.projectOf?.(project_id.trim()) ?? null;
            if (project_id !== null && !found) return json({ error: "没有这个项目。", code: "not_found", field: "project_id" }, 404);
            project = found;
          }
          if (stage !== undefined && stage !== store.get(id)?.requirement.stage) store.say(id, `阶段：${requirementStageLabel(store.get(id)!.requirement.stage)} → ${requirementStageLabel(stage as RequirementStage)}（手动）`, "阶段");
          const mode = input.mode;
          if (mode !== undefined && mode !== "auto" && mode !== "review") return json({ error: "mode: one of review, auto.", code: "validation_error", field: "mode" }, 400);
          if (mode !== undefined && store.get(id)?.requirement.mode !== mode) store.say(id, `档位：${mode === "auto" ? "审核档 → 自动档（过程审批改由管家执行）" : "自动档 → 审核档"}（主人手动）`, "档位");
          return json({ requirement: store.patch(id, { ...(title !== undefined ? { title: title as string } : {}), ...(notes !== undefined ? { notes: notes as string } : {}), ...(stage !== undefined ? { stage: stage as RequirementStage } : {}), ...(priority !== undefined ? { priority: priority as RequirementPriority } : {}), ...(mode !== undefined ? { mode: mode as RequirementMode } : {}), ...(archived !== undefined ? { archived: archived as boolean } : {}), ...(threads !== undefined ? { threads: threads as string[] } : {}), ...(project !== undefined ? { project } : {}), ...(agent !== undefined ? { agent: (agent === null || agent === "") ? null : (agent as string).trim() } : {}), ...(cardLocked !== undefined ? { cardLocked: cardLocked === true } : {}) }) });
        }
        if (req.method === "DELETE") {
          store.remove(id);
          return json({ ok: true });
        }
        return json({ error: "Use GET, POST, PATCH or DELETE.", code: "method" }, 405);
      }
      // 自动档检查点（owner 2026-12-31）：状态清单（三个 kind 的现状，UI/管家同口径）与 md 原文（窗口预览）。
      if (deeper === "checkpoints" && req.method === "GET") {
        const found = store.get(id);
        if (!found) return json({ error: "Not found", code: "not_found" }, 404);
        return json({ checkpoints: checkpointStatesOf(found.requirement), round: currentCheckpointRound(found.requirement), mode: found.requirement.mode ?? "review" });
      }
      const checkpointContentMatch = /^checkpoints\/([^/]+)\/content$/.exec(deeper);
      if (checkpointContentMatch && req.method === "GET") {
        const found = store.get(id);
        if (!found) return json({ error: "Not found", code: "not_found" }, 404);
        const kind = decodeURIComponent(checkpointContentMatch[1] ?? "");
        const checkpoint = (found.requirement.checkpoints ?? []).find((entry) => entry.kind === kind);
        if (!checkpoint) return json({ error: "这个需求还没有这份检查点。", code: "not_found" }, 404);
        const text = readRequirementCheckpoint(checkpoint.ref);
        if (text === null) return json({ error: `检查点文件不在磁盘上：${checkpoint.ref}`, code: "doc_missing" }, 404);
        return new Response(text, { status: 200, headers: { "Content-Type": "text/markdown; charset=utf-8", ...NO_STORE } });
      }
      // 归档：需求退场，全部会话释放（线程解除挂载，回到收件箱本身——尤其是 Inbox 拉起的会话，
      // 留在已归档需求下会变成触达不了的终端）。历史留痕，并给每个会话捎一句话让它停手。
      const archiveMatch = deeper === "archive" && req.method === "POST";
      if (archiveMatch) {
        try {
          const outcome = await store.archive!(id);
          return json({ ok: true, ...outcome });
        } catch (error) {
          if (error instanceof RequirementStoreError && error.code === "not_found") return json({ error: "No such requirement.", code: "not_found" }, 404);
          throw error;
        }
      }
      // 手动代码评审（工坊入口）。两种形态：
      //  · 无 thread_id：常驻评审页（不下结论，比较对象页面里随时切）；
      //  · 带 thread_id：门控评审——页面自动弹出、带 关闭/通过，结论落需求历史并送达该会话。
      const codeReviewMatch = deeper === "code-review" && req.method === "POST";
      if (codeReviewMatch) {
        const input = await body(req);
        const threadId = typeof input.thread_id === "string" && input.thread_id ? input.thread_id : null;
        if (threadId) {
          if (!options.startGatedCodeReview) return json({ error: "这个收件箱无法在这里发起代码评审。", code: "no_runtime" }, 501);
          const root = options.threadProjectRootOf?.(threadId) ?? null;
          if (!root) return json({ error: "该会话没有可评审的项目目录。", code: "no_project" }, 409);
          const outcome = options.startGatedCodeReview(root, id, threadId);
          return json({ ok: true, state: outcome.state, url: outcome.url });
        }
        if (!options.startCodeReview) return json({ error: "这个收件箱无法在这里发起代码评审。", code: "no_runtime" }, 501);
        const root = options.projectRootOf?.(id) ?? null;
        if (!root) return json({ error: "该需求还没有会话，无法确定要评审的项目；先开启一个会话再发起代码评审。", code: "no_project" }, 409);
        const started = await options.startCodeReview(root, id);
        return "url" in started ? json({ url: started.url }) : json({ error: started.error, code: "review_failed" }, 500);
      }
      const deliverableMatch = /^deliverables(?:\/([^/]+))?$/.exec(deeper);
      if (deliverableMatch) {
        if (req.method === "POST" && deliverableMatch[1] === undefined) {
          const input = await body(req);
          const deliverable = store.deliver(id, { kind: input.kind as DeliverableKind, ref: input.ref as string, ...(typeof input.title === "string" ? { title: input.title } : {}), by: typeof input.by === "string" ? input.by : null, ...(typeof input.thread === "string" ? { thread: input.thread } : {}) });
          return json({ deliverable }, 201);
        }
        if (req.method === "DELETE" && deliverableMatch[1] !== undefined) {
          store.undeliver(id, decodeURIComponent(deliverableMatch[1]));
          return json({ ok: true });
        }
      }
      // A deliverable's preview (the person's own window only: the browser's own Sec-Fetch-Site) and its annotation.
      const contentMatch = /^deliverables\/([^/]+)\/content$/.exec(deeper);
      if (contentMatch && req.method === "GET") {
        if (req.headers.get("sec-fetch-site")?.trim().toLowerCase() !== "same-origin") return json({ error: "The preview answers only the Inbox window.", code: "window_only" }, 403);
        return await deliverableContent(id, decodeURIComponent(contentMatch[1]!), url.searchParams);
      }
      // 工作台多文件列表（same-origin 同 /content；只列元数据，不读内容）。
      const filesMatch = /^deliverables\/([^/]+)\/files$/.exec(deeper);
      if (filesMatch && req.method === "GET") {
        if (req.headers.get("sec-fetch-site")?.trim().toLowerCase() !== "same-origin") return json({ error: "The preview answers only the Inbox window.", code: "window_only" }, 403);
        return await deliverableFiles(id, decodeURIComponent(filesMatch[1]!));
      }
      const annotateMatch = /^deliverables\/([^/]+)\/annotate$/.exec(deeper);
      if (annotateMatch && req.method === "POST") {
        const started = await annotateDeliverable(id, decodeURIComponent(annotateMatch[1]!));
        return started.ok ? json(started) : json({ error: started.error, code: started.code }, started.status);
      }
      const reviewMatch = /^deliverables\/([^/]+)\/review$/.exec(deeper);
      if (reviewMatch && req.method === "POST") {
        if (!options.spawnAnnotate) return json({ error: "This Inbox cannot open a review here (no annotate runtime).", code: "no_runtime" }, 501);
        if (reviewsInFlight.has(`review:${id}`)) {
          // 死锁自愈（owner 2026-12-19「tab 都关了，去审阅还是进行不下去」）：子进程已死
          // （登记簿里没有它）而退出 Promise 因 stdout 管道被悬挂没落——finally 永远等不到，
          // 锁就成了永久 409。pid 探活失败 = 子进程没了：锁作废，直接往下重开一份评审。
          const stale = reviewsInFlight.get(`review:${id}`);
          if (stale?.pid !== undefined) {
            try {
              process.kill(stale.pid, 0);
            } catch {
              reviewsInFlight.delete(`review:${id}`);
            }
          }
        }
        if (reviewsInFlight.has(`review:${id}`)) {
          // 关掉了浏览器标签不会杀门控子进程：锁还在，评审页其实活着——按同一文档找回它，
          // 把地址还给点击处（重新贴上标签页），而不是把人关在门外。只找**门控**会话（按本需求
          // 评审子进程 pid），绝不把同文件上活着的普通批注页当成评审页（那页的「通过」没人收裁决）。
          const at = deliverableAt(id, decodeURIComponent(reviewMatch[1]!));
          const target = "error" in at ? null : fileTargetOf(id, at.deliverable.ref);
          const inflight = reviewsInFlight.get(`review:${id}`);
          // 兜底链：登记簿找到（正常）→ 记住的 url（登记项丢失但子进程还活着，服务端口仍在听）。
          const reopen = target && "file" in target
            ? aliveAnnotateOf(target.file, { gate: true, ...(inflight?.pid !== undefined ? { pid: inflight.pid } : {}) }) ?? inflight?.url ?? null
            : target && "url" in target ? target.url : null;
          if (reopen) return json({ ok: true, url: reopen, reopened: true });
          return json({ error: "同一需求一次只跑一份设计评审——先完成在跑的那份（提交裁决或放弃），这份再点就能打开。", code: "review_in_flight" }, 409);
        }
        const found = deliverableAt(id, decodeURIComponent(reviewMatch[1]!));
        if ("error" in found) return found.error;
        // 评审不复用：裁决必须由本次 spawn 的 stdout 捕获（复用别人的会话 = 没人读它的 verdict，
        // 批准后阶段不动）。批注端点才复用。pn- 解出文档路径后照常自起门控评审。
        const reviewTarget = fileTargetOf(id, found.deliverable.ref);
        let reviewFile = reviewTarget && "file" in reviewTarget ? reviewTarget.file : null;
        // 目录交付（owner 2026-12-19「大洪荒漂流 Only documents open for review」）：可玩原型整包
        // 交付时 ref 是 prototype/ 目录——审阅页落到目录里的 index.html（HTML 本就能门控批注，
        // 原型在评审页里照样跑，批注/批准/退回一条不少）。没有 index.html 才是不无可审文档。
        if (reviewFile && existsSync(reviewFile)) {
          try {
            if (statSync(reviewFile).isDirectory()) {
              const indexDoc = join(reviewFile, "index.html");
              reviewFile = existsSync(indexDoc) ? indexDoc : null;
            }
          } catch {
            // 探不出形态按原文件走（下面的后缀/存在检查兜底）。
          }
        }
        if (!reviewFile || !/\.(md|markdown|txt|html?)$/i.test(reviewFile)) return json({ error: "Only documents open for review.", code: "not_reviewable" }, 415);
        if (!existsSync(reviewFile)) return json({ error: `设计文档不在磁盘上：${reviewFile}（会话的工作区可能已删除或移动）`, code: "doc_missing" }, 404);
        const key = `review:${id}`;
        const doc = found.deliverable;
        const spawned = options.spawnAnnotate(reviewFile, { gate: true });
        reviewsInFlight.set(key, { gate: true, pid: spawned.pid });
        void spawned.done
          .then(({ stdout }) => {
            let outcome: { decision?: unknown; feedback?: unknown; annotationCount?: unknown } = {};
            try {
              outcome = JSON.parse(stdout.trim().split("\n").at(-1) ?? "{}") as { decision?: unknown };
            } catch {
              outcome = {};
            }
            // 裁决落账（approved → 已批准 / annotated → 已退回），阶段不动（350d4537a 的拍板）：
            // 读侧算成 deliverable.verdict，工坊的 去审阅 换成 已批准/已退回。dismissed: nothing.
            if (outcome.decision === "approved" || outcome.decision === "annotated") {
              try {
                store.reviewVerdict(id, doc.id, outcome.decision, typeof outcome.annotationCount === "number" ? outcome.annotationCount : null, typeof outcome.feedback === "string" ? outcome.feedback : null);
              } catch {
                // 需求在评审期间没了：无处落账。
              }
              // 同一步把待批的 request-review 销掉（不等事件投影器）：审批单只在材料未裁决时成立。
              try {
                options.onVerdict?.(id, doc.id, outcome.decision);
              } catch {
                // 销账回调失败不挡裁决送达。
              }
              // 裁决送达产出会话（与门控代码评审对齐，②④看齐）：交付物记的 thread 是会话归属换算后的
              // 收件箱线程 id——notifyThread 走回复框同款通道，agent 像收到任何回复一样被唤醒按结论开工。
              // dismissed（放弃批注）不发。交付物没记线程（管家 annotate-deliverable 代登记的都没记，
              // owner 2026-12-19「M0 批注谁也读不到」的另一半根因）→ 回退到需求名下最新线程：
              // 代登记的材料本来就是那个会话产出的，裁决理应送回它手上，而不是静默跳过。
              const thread = (typeof doc.thread === "string" && doc.thread.trim() ? doc.thread : null)
                ?? (store.get(id)?.requirement.threads ?? []).filter((t) => t.trim()).at(-1) ?? null;
              if (thread && options.notifyThread) {
                const label = outcome.decision === "approved" ? "已批准" : "已退回";
                const count = typeof outcome.annotationCount === "number" && outcome.annotationCount > 0 ? `（批注 ${outcome.annotationCount} 条）` : "";
                const title = (doc.title ?? doc.ref).trim() || "设计文档";
                const feedback = typeof outcome.feedback === "string" && outcome.feedback.trim() ? `\n反馈：${outcome.feedback.trim().slice(0, 400)}` : "";
                try {
                  options.notifyThread(thread, `【设计评审·${label}】${count}「${title}」${feedback}`);
                } catch { /* best effort：历史已落账，送达失败不回头 */ }
              }
            }
          })
          .catch(() => {})
          .finally(() => {
            reviewsInFlight.delete(key);
          });
        // 首击即达：等会话起好从登记簿拿地址返回（子进程不再自己开浏览器，窗口统一开）。
        // 只认自己这个子进程（pid）：同文件上别的 annotate 会话（比如早先打开的普通批注页）
        // 地址不还给评审。
        const url = await waitForAliveUrl(reviewFile, spawned.done, { gate: true, ...(spawned.pid !== undefined ? { pid: spawned.pid } : {}) });
        if (!url) return json({ error: "评审页没能启动，稍后再试。", code: "annotate_failed" }, 500);
        // 记住地址：登记项丢失（子进程被外部清理/竞态）但进程还活着时，重开还能用它。
        reviewsInFlight.set(key, { gate: true, pid: spawned.pid, url });
        return json({ ok: true, doc: doc.ref, url });
      }
      // 需求上下文 (contexts): the person adds a link, pasted text (which becomes a file in the requirement's
      // context folder), or an uploaded file (base64 in the JSON body, so the window's session check holds).
      const contextMatch = /^contexts(?:\/([^/]+)(\/content)?)?$/.exec(deeper);
      if (contextMatch) {
        if (req.method === "POST" && contextMatch[1] === undefined) {
          const input = await body(req);
          if (input.kind === "link") {
            return json({ context: store.addContext(id, { kind: "link", name: input.name as string, ref: input.ref as string }) }, 201);
          }
          if (input.kind === "text") {
            if (typeof input.text !== "string" || !input.text.trim()) return json({ error: "text: the words to keep.", code: "validation_error", field: "text" }, 400);
            if (input.text.length > 512 * 1024) return json({ error: "text: at most 512 KB.", code: "validation_error", field: "text" }, 400);
            const record = store.get(id);
            if (!record) return json({ error: "Not found", code: "not_found" }, 404);
            mkdirSync(contextDirOf(id), { recursive: true, mode: 0o700 });
            const file = join(contextDirOf(id), contextFileName(typeof input.name === "string" ? input.name : "上下文"));
            writeFileSync(file, input.text, { mode: 0o600 });
            return json({ context: store.addContext(id, { kind: "file", name: typeof input.name === "string" && input.name.trim() ? input.name : "上下文", ref: file }) }, 201);
          }
          if (input.kind === "upload") {
            if (typeof input.data !== "string" || !input.data) return json({ error: "data: the file, base64.", code: "validation_error", field: "data" }, 400);
            if (input.data.length > 12 * 1024 * 1024) return json({ error: "data: at most 9 MB or so of file.", code: "validation_error", field: "data" }, 400);
            const name = typeof input.name === "string" && input.name.trim() ? input.name.trim() : "文件";
            const record = store.get(id);
            if (!record) return json({ error: "Not found", code: "not_found" }, 404);
            mkdirSync(contextDirOf(id), { recursive: true, mode: 0o700 });
            const suffix = (/\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0] ?? "").toLowerCase();
            const file = join(contextDirOf(id), `${ulid()}${suffix}`);
            writeFileSync(file, Buffer.from(input.data, "base64"), { mode: 0o600 });
            const image = IMAGE_CONTEXT_SUFFIXES.some((entry) => suffix === entry);
            return json({ context: store.addContext(id, { kind: "file", name, ref: file, ...(image ? { image: true } : {}) }) }, 201);
          }
          return json({ error: "kind: link, text or upload.", code: "validation_error", field: "kind" }, 400);
        }
        if (req.method === "PATCH" && contextMatch[1] !== undefined && !contextMatch[2]) {
          const input = await body(req);
          const found = store.get(id);
          const context = found?.requirement.contexts.find((entry) => entry.id === decodeURIComponent(contextMatch[1]!));
          if (!found || !context) return json({ error: "No such context.", code: "not_found" }, 404);
          if (typeof input.text === "string") {
            if (context.kind !== "file" || !context.ref.startsWith(contextDirOf(id))) return json({ error: "text: only the requirement's own text files change here.", code: "validation_error", field: "text" }, 400);
            if (input.text.length > 512 * 1024) return json({ error: "text: at most 512 KB.", code: "validation_error", field: "text" }, 400);
            writeFileSync(context.ref, input.text, { mode: 0o600 });
          }
          return json({ context: store.patchContext(id, decodeURIComponent(contextMatch[1]!), { ...(typeof input.name === "string" ? { name: input.name } : {}), ...(typeof input.ref === "string" ? { ref: input.ref } : {}) }) });
        }
        if (req.method === "DELETE" && contextMatch[1] !== undefined && !contextMatch[2]) {
          const contextId = decodeURIComponent(contextMatch[1]!);
          const found = store.get(id);
          const removed = found?.requirement.contexts.find((entry) => entry.id === contextId);
          store.removeContext(id, contextId);
          // The library owns its files: taking the context off takes its file with it.
          if (removed?.kind === "file" && removed.ref.startsWith(contextDirOf(id))) rmSync(removed.ref, { force: true });
          return json({ ok: true });
        }
        if (req.method === "GET" && contextMatch[2] === "/content") {
          if (req.headers.get("sec-fetch-site")?.trim().toLowerCase() !== "same-origin") return json({ error: "The preview answers only the Inbox window.", code: "window_only" }, 403);
          const found = store.get(id);
          const context = found?.requirement.contexts.find((entry) => entry.id === decodeURIComponent(contextMatch[1]!));
          if (!context) return json({ error: "Not found", code: "not_found" }, 404);
          if (context.kind === "link") return json({ link: context.ref });
          try {
            const bytes = Bun.file(context.ref);
            if (context.image) {
              const buffer = new Uint8Array(await bytes.arrayBuffer()).slice(0, 2 * 1024 * 1024);
              return json({ image: `data:${bytes.type || "image/png"};base64,${Buffer.from(buffer).toString("base64")}` });
            }
            const text = (await bytes.text()).slice(0, 200 * 1024);
            return json({ text, html: /\.html?$/i.test(context.ref) });
          } catch {
            return json({ error: "这个上下文的文件在这台机器上读不到。", code: "unreadable" }, 404);
          }
        }
      }
      if (deeper === "suggestions" || deeper.startsWith("suggestions/")) {
        return json({ error: "suggest is retired: stages move only by hand (PATCH) or the requirement tool's stage op; a review verdict is recorded in the history, it does not move the stage.", code: "suggest_retired" }, 410);
      }
      return null;
    } catch (error) {
      return failure(error);
    }
  }

  // 卡片文件的轮询同步：管家（或任何人）直接改 cards/<req>.md，最多 2 秒后进记录与台账。
  const cardsPoll = setInterval(syncAllCards, options.cardsSyncMs ?? 2_000);
  (cardsPoll as { unref?: () => void }).unref?.();

  /** 某交付物当前读侧裁决（与 withWaiting 同源：后落覆盖先落）。 */
  const verdictOfDeliverable = (requirementId: string, deliverableId: string): "approved" | "annotated" | "ignored" | null => {
    const found = store.get(requirementId);
    if (!found) return null;
    let latest: "approved" | "annotated" | "ignored" | null = null;
    for (const event of found.events) {
      if (event.req !== requirementId || event.kind !== "say" || event.field !== "审阅裁决" || event.from !== deliverableId) continue;
      if (event.to === "approved" || event.to === "annotated" || event.to === "ignored") latest = event.to;
    }
    return latest;
  };

  /** 独立 annotate 门控页的裁决补记（见返回类型注释）。 */
  const recordExternalVerdict: (file: string, decision: "approved" | "annotated", annotationCount: number | null, pendingApprovalIds?: readonly string[]) => { requirementId: string; deliverableId: string } | null = (
    file,
    decision,
    annotationCount,
    pendingApprovalIds = [],
  ) => {
    const want = file.trim();
    if (!want) return null;
    const normalize = (path: string): string => {
      let resolved = path;
      try { resolved = resolve(path); } catch { /* 非法路径原样比较 */ }
      return process.platform === "win32" ? resolved.toLowerCase() : resolved;
    };
    const wanted = normalize(want);
    type Candidate = { requirementId: string; deliverableId: string; preferred: boolean; latest: "approved" | "annotated" | "ignored" | null };
    const candidates: Candidate[] = [];
    for (const archived of [false, true]) {
      for (const req of store.list(archived).requirements) {
        for (const doc of req.deliverables) {
          const target = fileTargetOf(req.id, doc.ref);
          if (!target || !("file" in target) || normalize(target.file) !== wanted) continue;
          candidates.push({
            requirementId: req.id,
            deliverableId: doc.id,
            preferred: pendingApprovalIds.includes(doc.id),
            latest: verdictOfDeliverable(req.id, doc.id),
          });
        }
      }
    }
    if (candidates.length === 0) return null;
    // pending 审批点名的交付物优先；否则按登记顺序取最新（deliverables unshift，同文件多版本时磁盘内容对应最新那件）。
    const chosen = candidates.find((entry) => entry.preferred) ?? candidates[0]!;
    // 同一裁决重复上报（旧页重开再点）：事件不重复落，但销账回调照走（幂等）。
    if (chosen.latest !== decision) {
      try {
        store.reviewVerdict(chosen.requirementId, chosen.deliverableId, decision, annotationCount);
      } catch {
        return null;
      }
    }
    try {
      options.onVerdict?.(chosen.requirementId, chosen.deliverableId, decision);
    } catch { /* 销账失败不挡裁决落账 */ }
    return { requirementId: chosen.requirementId, deliverableId: chosen.deliverableId };
  };

  return { route, watch, store: { ...store, threadOfSession: (session: string) => options.threadOfSession?.(session) ?? null }, recordExternalVerdict };
}

/** The `event: requirements` frame the window stream sends (ids: what changed; empty: read everything again). */
export function requirementEventFrame(ids: readonly string[]): string {
  return `event: requirements\ndata: ${JSON.stringify({ ids: [...ids] })}\n\n`;
}
