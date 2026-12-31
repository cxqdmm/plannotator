/**
 * 管家的行动面（doc/管家-事件机制设计.md，M2）：the butler's own write channel —
 * 建卡 / 派活 / 转达 / 停止 / 提醒 — kept apart from the observation face and
 * from the agents' MCP tools.
 *
 *   POST /api/inbox/butler/act
 *   { action, idempotency_key, event_id?, authorized?, … }
 *
 * Local trust only: a request with no browser headers (the butler's own curl) or
 * the Inbox window's own origin passes; another site's page is refused. The
 * endpoint never asks an agent to write through MCP: the butler has its channel.
 *
 * The four rules of the doc:
 *   - each action is written into the requirement's history with `by: 管家`
 *     (the projector reads that prefix as `actor: butler`), or, with no
 *     requirement, as a butler event;
 *   - a failure is answered as a failure, never as a success to be reported;
 *   - L3 actions (launch-session, stop-session) need the owner's word once,
 *     remembered in `preferences.json`; the first call answers
 *     `needs_authorization`, and the butler asks before retrying with
 *     `authorized: true`;
 *   - every action carries an idempotency key, so a retry never makes a second
 *     card or starts a second session (`actions.json` keeps the answers).
 *
 * Files, all in the butler folder (`~/plannotator-butler/`, 0600):
 *   preferences.json   the L3 grants
 *   actions.json       recent action answers, by idempotency key
 *   action.json        the URL this run's endpoint answers on (rewritten at start)
 *
 * The heavy lifting (starting a session, writing into a thread, interrupting one)
 * stays in packages/server/inbox.ts, passed in as narrow functions: this module
 * owns only the protocol, the authorization and the audit.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { butlerTraceOf } from "./inbox-butler-trace";
import { homedir } from "node:os";
import { join } from "node:path";
import { ulid } from "@plannotator/core/inbox-types";
import { DELIVERABLE_KIND_LABELS, isRequirementPriority, isRequirementStage, requirementStageLabel, type DeliverableKind, type Requirement, type RequirementContext, type RequirementPriority, type RequirementProject, type RequirementStage } from "@plannotator/core/requirements-types";
import { RequirementPanelError } from "./requirement-panels";
import { AutoLoopError } from "./inbox-auto-loop";
import { missingRequirementCardSections, renderRequirementCard } from "@plannotator/core/requirement-card";
import { INBOX_CROSS_SITE_BODY, isCrossSiteRequest } from "./inbox-cross-site";
import type { ButlerEvent } from "./inbox-butler-events";
import { readButlerPreferences } from "./inbox-butler-preferences";
import { normalizeRef, verdictsOf } from "./inbox-butler-context";
import { RequirementStoreError, type RequirementStore } from "./requirements";
import { type ButlerPhonebook } from "./butler-phonebook";
import { isReviewDecision, REVIEW_DECISION, type ReviewDecisionKey } from "./inbox-butler-review";

// ─────────────────────────────── protocol ─────────────────────────────────

export type ButlerActionName = "create-requirement" | "update-requirement" | "launch-session" | "tell-session" | "stop-session" | "remind" | "set-stage" | "set-automation" | "review-verdict" | "escalate-blocker" | "request-review" | "annotate-deliverable" | "register-project" | "record-review" | "record-change" | "register-panel" | "remove-panel";

export interface ButlerActionLaunchInput {
  agent: string;
  project_id?: string;
  folder?: string;
  requirement?: string;
  words?: string;
  thread_name?: string;
  idempotency_key: string;
}

export interface ButlerActionTellInput {
  session?: string;
  host?: string;
  requirement?: string;
  thread?: string;
  words: string;
  idempotency_key: string;
}

export interface ButlerActionStopInput {
  session?: string;
  host?: string;
  requirement?: string;
  thread?: string;
}

/** What an action answers. `ok: false` is always safe to repeat to the owner. */
export type ButlerActionOutcome =
  | { ok: true; replayed?: boolean; thread_id?: string; message_id?: string; session?: string; launch_id?: string; requirement?: Requirement; requirement_id?: string; warnings?: string[]; archived?: boolean; released?: number; stopped?: number; /** set-stage：推进到的阶段。 */ stage?: string; /** set-automation：拨到的档位。 */ mode?: "auto" | "review";
  /** review-verdict：裁决的审阅与连续不通过计数。 */ review_id?: string; streak?: number; message?: string;
  /** request-review：裁决结果与交付物 id。 */ verdict?: "approved" | "annotated"; deliverable_id?: string; /** tell-session: the session was not live and the Inbox is resuming it. */ wake?: boolean; /** register-project：登记后的户口。 */ project?: { name: string; path: string }; /** record-change：登记后的轮次。 */ change?: { no: number; open: boolean } }
  | { ok: false; code: string; error: string; status?: number };

/**
 * 管家转达的目标：会话在线就正常送；本收件箱启动的会话停了，转达同时是点火
 * （launch 的 respawn 会把它重新拉起来，和主人在线程里回一句同一条路）；
 * 手动在外面起的会话没有 launch 记录，点不着，仍明确拒绝。
 */
export function butlerTellTarget(alive: boolean, resumable: boolean): { ok: true; wake: boolean } | { ok: false; code: "session_not_live"; error: string } {
  if (alive) return { ok: true, wake: false };
  if (resumable) return { ok: true, wake: true };
  return { ok: false, code: "session_not_live", error: "会话不在线，而且不是本收件箱启动的会话，管家点不着；请主人重开，或让我开一个新会话。" };
}

/** The approval tab, as the action channel needs it (Phase 1: create-requirement). *//** The approval tab, as the action channel needs it (Phase 1: create-requirement). */
export interface ButlerApprovalGate {
  auto(action: string): boolean;
  byKey(key: string): {
    id: string;
    status: string;
    result: { ok: boolean; requirement_id?: string; thread_id?: string; message_id?: string; session?: string; warnings?: string[]; error?: string; code?: string } | null;
  } | null;
  /** 待审稿刷新（owner 2026-11-30「主人没批之前管家都可以改」）：同 key 重发覆盖待审内容。 */
  refresh?(key: string, patch: { title: string; summary: string; detail: Record<string, unknown>; payload?: Record<string, unknown> }): boolean;
  /** 待批清单（同交付物/同目标防重挂用）。缺了 = 不做防重检查。 */
  list?(): {
    pending: {
      id: string;
      action: string;
      payload: Record<string, unknown>;
      idempotency_key?: string;
      detail?: Record<string, unknown>;
      title?: string;
      requested_at?: string;
    }[];
  };
  request(input: {
    action: "create-requirement" | "update-requirement" | "launch-session" | "stop-session" | "set-stage" | "set-automation" | "request-review" | "annotate-deliverable" | "register-project" | "record-review" | "record-change" | "register-panel" | "remove-panel";
    title: string;
    summary: string;
    detail: Record<string, unknown>;
    payload: Record<string, unknown>;
    idempotency_key: string;
    event_id: string | null;
  }): { id: string; status: string; result: { ok: boolean; requirement_id?: string; thread_id?: string; message_id?: string; session?: string; warnings?: string[]; error?: string; code?: string } | null };
}

export interface ButlerActionDeps {
  /** The butler folder: preferences, the action answers, the endpoint hint. */
  dir: string;
  /** The Workshop's switch; off: no card actions, while a launch without a card still works. */
  requirementsOn: boolean;
  requirements: RequirementStore;
  /** 管家电话簿（owner 2026-11-30「项目=人，会话id=号码」）：project 寻址用它查号/登记。
   *  缺了 = tell-session 的 project 寻址不可用（明确报错，不静默）。 */
  phonebook?: ButlerPhonebook | null;
  /** 回顾决定落账（owner 2026-12-05 spec 管家回顾机制）：record-review 的执行体，
   *  接事件面的台账（review 字段 + 进展行）。缺了 = record-review 不可用。 */
  recordReview?: (req: string, input: { decision: string; why?: string; checkpoint?: string }) => boolean;
  /** 会话引擎（owner 2026-12-04 spec 管家电话簿 US 6）：全局统一配置，启动没有点名时用它。
   *  每次现读（配置页切完立即生效）；缺了走默认 claude-code。 */
  defaultEngine?: () => "claude-code" | "opencode";
  /** 自动档回路（owner 2026-12-31 spec）：review-verdict / escalate-blocker 的执行体。
   *  缺了 = 这两个动作明确报错（自动档能力未接线）。 */
  autoLoop?: {
    verdict(input: { reviewId: string; decision: "approved" | "rejected"; feedback?: string; by?: string }): Promise<{ ok: true; reviewId: string; streak: number }>;
    escalateBlocker(input: { requirement: string; reason: string; by?: string }): Promise<{ ok: true }>;
    requestDeliverableReview(input: { requirement: string; deliverableRef: string; summary: string }): { reviewId: string };
    /** 主人意志落地即解阻塞（record-change 重开 / 拨档 / set-stage 推进）。 */
    clearBlocked(requirement: string): void;
  } | null;
  /** A butler-only semantic event (for actions that name no requirement). */
  recordEvent: (event: ButlerEvent) => void;
  launch(input: ButlerActionLaunchInput): Promise<ButlerActionOutcome>;
  tell(input: ButlerActionTellInput): Promise<ButlerActionOutcome>;
  /** 投递看门狗（owner 2026-12-06「投递≠开工,我睁眼瞎几分钟到几小时」）:转达成功后
   *  由调用方挂 N 分钟核验——无 working 事件就给管家递「投递未开工」卡,立刻能分辨
   *  「该重开会话」还是「继续等」。 */
  onTold?: (info: { thread?: string; requirement?: string }) => void;
  stop(input: ButlerActionStopInput): Promise<ButlerActionOutcome>;
  /** The approval tab (absent in a bare test): create-requirement asks it when its switch is off. */
  approvals?: ButlerApprovalGate | null;
  /** Link the source conversation to the new card; absent: the card is still made, without that link. */
  linkThread?: ((requirement: string, thread: string) => void) | null;
  /** Whether a thread id exists in this Inbox (a source thread the butler names). */
  threadExists?: ((thread: string) => boolean) | null;
  /** An Inbox project by id, for the card's project at creation or by the approval selector. */
  projectOf?: ((id: string) => RequirementProject | null) | null;
  /** The project of a requirement's linked thread, for a launch with no explicit project. */
  projectOfThread?: ((thread: string) => RequirementProject | null) | null;
  /** The Inbox's projects, offered by name when a launch needs one and the card has none. */
  listProjects?: (() => RequirementProject[]) | null;
  /** 需求个性化面板（pluginize M0）：register-panel / remove-panel 的执行体
   *  （requirement-panels.ts 的方法；缺了 = 面板动作不可用，明确报错）。 */
  panels?: {
    register(input: { requirement: string; html: unknown; summary?: unknown; generatedBy?: string }): { version: number; summary: string };
    remove(requirement: string): void;
  } | null;
  now?: () => number;
}

export interface ButlerActions {
  /** The one route: `/api/inbox/butler/act`. */
  route(req: Request, url: URL): Promise<Response | null>;
  /** Write `action.json` for this run (after the port is known). */
  publish(port: number): void;
  /** The Inbox is stopping: the hint goes, so the butler never curls a dead port. */
  stop(): void;
  /** The grants, for tests and a later Settings read. */
  preferences(): Readonly<Record<string, { granted_at: string }>>;
  /** The approval tab's executor: the same create path, without the switch. */
  execute(action: ButlerActionName, payload: Record<string, unknown>, meta: { approved?: boolean; eventId?: string | null; idempotencyKey?: string; note?: string | null }): Promise<ButlerActionOutcome>;
}

const ACTION_NAMES: readonly ButlerActionName[] = ["create-requirement", "update-requirement", "launch-session", "tell-session", "stop-session", "remind", "set-stage", "set-automation", "review-verdict", "escalate-blocker", "request-review", "annotate-deliverable", "register-project", "record-review", "record-change", "register-panel", "remove-panel"];
const ACTION_RESULTS_KEEP = 200;

interface ActionResultsFile {
  v: 1;
  results: Record<string, { action: string; at: string; outcome: ButlerActionOutcome }>;
}

/** Read a JSON file, or null (missing/unreadable). */
function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

/** Atomic write (a temp file in the same folder, then rename), 0600. */
function writeJson(path: string, value: unknown): boolean {
  try {
    mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
    const staged = `${path}.tmp`;
    writeFileSync(staged, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    renameSync(staged, path);
    return true;
  } catch {
    return false;
  }
}

function answer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

// ─────────────────────────────── validation ───────────────────────────────

type FieldResult = { value: string } | { error: string };

/** A string field: trimmed, required or not, with a maximum length. */
function text(value: unknown, field: string, max: number, required = false): FieldResult {
  if (value === undefined || value === null) {
    return required ? { error: `${field}: 必须有这个字段。` } : { value: "" };
  }
  if (typeof value !== "string") return { error: `${field}: 必须是字符串。` };
  const trimmed = value.trim();
  if (!trimmed && required) return { error: `${field}: 不能为空。` };
  if (trimmed.length > max) return { error: `${field}: 最多 ${max} 个字符。` };
  return { value: trimmed };
}

function short(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

// ─────────────────────────────── the service ──────────────────────────────

export function createButlerActions(deps: ButlerActionDeps): ButlerActions {
  const now = deps.now ?? Date.now;
  const iso = () => new Date(now()).toISOString();
  const resultsPath = join(deps.dir, "actions.json");
  const hintPath = join(deps.dir, "action.json");

  const loadResults = (): ActionResultsFile => {
    const parsed = readJson<Partial<ActionResultsFile>>(resultsPath);
    return { v: 1, results: parsed && typeof parsed.results === "object" && parsed.results !== null && !Array.isArray(parsed.results) ? (parsed.results as ActionResultsFile["results"]) : {} };
  };
  let results = loadResults();

  const priorOf = (key: string): { action: string; outcome: ButlerActionOutcome } | null => {
    const entry = results.results[key];
    return entry ? { action: entry.action, outcome: entry.outcome } : null;
  };

  const remember = (key: string, action: ButlerActionName, outcome: ButlerActionOutcome) => {
    results.results[key] = { action, at: iso(), outcome };
    const keys = Object.keys(results.results);
    if (keys.length > ACTION_RESULTS_KEEP) {
      // Oldest first: the file is a short retry window, not a log (the history is the log).
      keys
        .sort((a, b) => (results.results[a]!.at < results.results[b]!.at ? -1 : 1))
        .slice(0, keys.length - ACTION_RESULTS_KEEP)
        .forEach((old) => delete results.results[old]);
    }
    // A failed write must not fail the action the owner asked for; a retry may then repeat it.
    writeJson(resultsPath, results);
  };

  /** The requirement history line every action leaves (`by: 管家` → actor butler in the ledger). */
  const audit = (requirement: string, words: string, thread: string | null, eventId: string | null) => {
    try {
      deps.requirements.say(requirement, short(words, 450), "管家", thread, eventId);
    } catch {
      // The requirement went away while the action ran: the action itself still happened.
    }
  };

  /** An action with no requirement to write into: a butler event, for the ledger and the trace. */
  const recordAction = (input: { summary: string; subject: ButlerEvent["subject"]; dedupe: string }) => {
    try {
      deps.recordEvent({
        id: `be_butler_${ulid()}`,
        at: iso(),
        domain: input.subject.requirement ? "requirement" : "session",
        kind: "butler.action",
        subject: input.subject,
        actor: "butler",
        summary: input.summary,
        dedupe: input.dedupe,
        level: "record",
      });
    } catch {
      // The audit never fails the action.
    }
  };

  const failure = (code: string, error: string, status: number): Extract<ButlerActionOutcome, { ok: false }> => ({ ok: false, code, error, status });

  /**
   * 行为 trace 的动作页（owner 2026-11-28「监控管家本身」）：需求时间线里的 audit 短句
   * 是给主人看的叙事；这里记排障要的——动作类型、参数摘要、结果与错误码、由哪笔事件
   * 引发（cause）。失败也算数：launch 的 422 和 tell 的 session_not_live 都该可查。
   */
  /** 动作轨迹的人话摘要（owner 2026-12-05「所有管家动作要在最近50条记录里体现」）：
   *  小签（subtype）管分类,摘要要讲清楚干了什么;没配的退回动词名。 */
  const actionTraceSummary = (action: string, body: Record<string, unknown>, outcome: ButlerActionOutcome): string => {
    const titleOf = (id: unknown): string => (typeof id === "string" ? (deps.requirements.get(id)?.requirement.title ?? id) : "");
    const clip = (value: unknown, max = 40): string => (typeof value === "string" ? (value.length > max ? `${value.slice(0, max)}…` : value) : "");
    switch (action) {
      case "create-requirement":
        return `建卡《${clip(body.title, 40)}》`;
      case "update-requirement":
        return `改卡《${titleOf(body.requirement)}》`;
      case "launch-session":
        return `开工会话（《${titleOf(body.requirement)}》）`;
      case "tell-session":
        return `转达给会话：${clip(body.words, 40)}`;
      case "stop-session":
        return `停止会话（《${titleOf(body.requirement)}》）`;
      case "remind":
        return `提醒会话（《${titleOf(body.requirement)}》）`;
      case "set-stage": {
        const stage = "stage" in outcome && typeof outcome.stage === "string" ? outcome.stage : typeof body.stage === "string" ? body.stage : "";
        return `阶段推进：《${titleOf(body.requirement)}》→ ${stage ? requirementStageLabel(stage as RequirementStage) : clip(body.stage, 20)}`;
      }
      case "request-review":
        return `送审（《${titleOf(body.requirement)}》）`;
      case "annotate-deliverable":
        return `登记交付物 ${clip(body.ref ?? body.title, 40)}（《${titleOf(body.requirement)}》）`;
      case "register-project":
        return `登记项目「${clip(body.name ?? body.path, 40)}」进电话簿`;
      case "record-review":
        return `落回顾：${clip(body.decision, 30)}（《${titleOf(body.requirement)}》）`;
      case "record-change":
        return `记变更：${clip(body.what, 40)}（《${titleOf(body.requirement)}》）`;
      case "register-panel":
        return `生成个性化面板（《${titleOf(body.requirement)}》）`;
      case "set-automation":
        return `拨${body.mode === "auto" ? "自动档" : "回审核档"}（《${titleOf(body.requirement)}》）`;
      case "review-verdict":
        return `自动档裁决：${body.decision === "approved" ? "通过" : "打回"}（${String(body.review_id ?? "").slice(0, 26)}）`;
      case "escalate-blocker":
        return `声明不可抗力（《${titleOf(body.requirement)}》）`;
      case "remove-panel":
        return `移除个性化面板（《${titleOf(body.requirement)}》）`;
      default:
        return action;
    }
  };

  const traceAction = async (action: string, body: Record<string, unknown>, eventId: string | null, runIt: () => ButlerActionOutcome | Promise<ButlerActionOutcome>): Promise<ButlerActionOutcome> => {
    const outcome = await runIt();
    try {
      // 电报按需求可筛（dev 2026-12-15）：动作条目也带上需求归属。
      const requirement = typeof body.requirement === "string" && body.requirement
        ? body.requirement
        : outcome.ok && typeof (outcome as { requirement_id?: string }).requirement_id === "string"
          ? (outcome as { requirement_id?: string }).requirement_id!
          : null;
      const thread = outcome.ok && "thread_id" in outcome && outcome.thread_id
        ? outcome.thread_id
        : typeof body.thread === "string" && body.thread ? body.thread : null;
      const refs = requirement || thread ? { ...(requirement ? { requirement } : {}), ...(thread ? { thread } : {}) } : null;
      butlerTraceOf(deps.dir).append({
        at: iso(),
        type: "action",
        subtype: action,
        summary: `${actionTraceSummary(action, body, outcome)}${outcome.ok ? "" : "（没成）"}`,
        detail: `${short(JSON.stringify(body), 500)}${outcome.ok ? "" : ` → ${outcome.code ?? "error"}: ${outcome.error ?? ""}`}`,
        outcome: outcome.ok ? "ok" : `error:${outcome.code ?? "error"}`,
        ...(eventId ? { cause: eventId } : {}),
        ...(refs ? { refs } : {}),
      });
    } catch {
      // The trace never fails the action.
    }
    return outcome;
  };

  /** The Workshop's switch, for the actions that write a requirement. */
  const cardWritesOpen = (requirement: string | undefined): ButlerActionOutcome | null => {
    if (!deps.requirementsOn) return failure("requirements_off", "工坊的需求面板关着，这次没有建卡也没写进需求。", 409);
    if (requirement && !deps.requirements.get(requirement)) return failure("requirement_not_found", `没有需求 ${requirement}。`, 404);
    return null;
  };

  /** A context the card request carries: a link, or a file copied into the requirement's own folder. */
  interface CardContextInput { kind: "link" | "file"; name: string; ref?: string; path?: string }
  interface CardPayload {
    title: string;
    notes: string;
    priority?: RequirementPriority;
    /** 自动档（owner 2026-12-31 spec）：建卡即拨档——审批卡 = 主人同意拨档的唯一关口。 */
    mode?: "auto" | "review";
    project_id?: string;
    /** 电话簿户口快照（多项目，owner 2026-12-04 spec 管家电话簿 US 4）。 */
    projects?: { name: string; path: string }[];
    agent?: string;
    contexts: CardContextInput[];
    thread?: string;
    event_id?: string;
    idempotency_key: string;
  }
  interface PreparedCard {
    payload: CardPayload;
    title: string;
    summary: string;
    detail: Record<string, unknown>;
    warnings: string[];
  }
  type Prepared = PreparedCard | { error: Extract<ButlerActionOutcome, { ok: false }> };

  const homeOf = (path: string): string => (path.startsWith("~/") ? join(homedir(), path.slice(2)) : path);

  /**
   * Validate a card request and build what the approval tab shows. The card preview is the
   * same document renderer the session will read; a file context is copied only on approval.
   */
  const prepareCreate = (body: Record<string, unknown>, key: string, eventId: string | null): Prepared => {
    if (!deps.requirementsOn) return { error: failure("requirements_off", "工坊的需求面板关着，这次没有建卡。", 409) };
    const title = text(body.title, "title", 200, true);
    if ("error" in title) return { error: failure("validation_error", title.error, 422) };
    const notes = text(body.notes, "notes", 20_000);
    if ("error" in notes) return { error: failure("validation_error", notes.error, 422) };
    // 自动档建卡（owner 2026-12-31 spec）：主人说「自动档」时管家带 mode:"auto"——
    // 审批卡 = 主人同意拨档的唯一关口（建卡批准即拨档，不再二次 set-automation）。
    // 无验收标准不许 auto（没有客观标尺，管家自审就是自说自话）。
    let mode: "auto" | "review" | undefined;
    if (body.mode !== undefined && body.mode !== null) {
      if (body.mode !== "auto" && body.mode !== "review") return { error: failure("validation_error", `mode: "auto" 或 "review"（收到 ${JSON.stringify(body.mode)}）。`, 422) };
      if (body.mode === "auto" && !/验收标准/.test(notes.value)) return { error: failure("validation_error", "自动档建卡必须带「验收标准」（notes 里写一节 ## 验收标准，逐条可检验）——没有标尺管家没法自审。先跟主人要标准再建卡。", 422) };
      mode = body.mode;
    }
    let priority: RequirementPriority | undefined;
    if (body.priority !== undefined && body.priority !== null) {
      if (!isRequirementPriority(body.priority)) return { error: failure("validation_error", "priority: urgent / high / medium / low / none。", 422) };
      priority = body.priority;
    }
    const thread = text(body.thread, "thread", 100);
    if ("error" in thread) return { error: failure("validation_error", thread.error, 422) };
    const projectId = text(body.project_id, "project_id", 100);
    if ("error" in projectId) return { error: failure("validation_error", projectId.error, 422) };
    let project: RequirementProject | null = null;
    if (projectId.value) {
      project = deps.projectOf?.(projectId.value) ?? null;
      if (!project) return { error: failure("project_not_found", `没有项目 ${projectId.value}。`, 404) };
    }
    // 多项目（owner 2026-12-04 spec 管家电话簿 US 4/Q10）：路径列表，电话簿是唯一户口
    // （Q12）——没登记的路径不收，先 register-project。快照（名+路径）随卡落盘。
    const projects: { name: string; path: string }[] = [];
    const rawProjects = body.projects;
    if (rawProjects !== undefined && rawProjects !== null) {
      if (!Array.isArray(rawProjects)) return { error: failure("validation_error", "projects: 一个路径列表（最多 8 个）。", 422) };
      if (rawProjects.length > 8) return { error: failure("validation_error", "projects: 最多 8 个。", 422) };
      for (const [index, raw] of rawProjects.entries()) {
        const value = text(raw, `projects[${index}]`, 400, true);
        if ("error" in value) return { error: failure("validation_error", value.error, 422) };
        const entry = deps.phonebook?.resolve(value.value);
        if (!entry) {
          return { error: failure("project_not_found", `电话簿里没有项目 ${value.value}——先让我登记（register-project 带上名字和路径），或确认路径写对了。`, 404) };
        }
        projects.push({ name: entry.name, path: entry.path });
      }
    }
    // 卡上默认的执行 agent（claude-code / opencode / …）：启动时没有点名就用它。
    const agent = text(body.agent, "agent", 32);
    if ("error" in agent) return { error: failure("validation_error", agent.error, 422) };
    if (thread.value && deps.threadExists && !deps.threadExists(thread.value)) {
      return { error: failure("thread_unknown", `没有线程 ${thread.value}；来源线程不挂到卡上。`, 422) };
    }
    const contexts: CardContextInput[] = [];
    const rawContexts = body.contexts;
    if (rawContexts !== undefined && rawContexts !== null) {
      if (!Array.isArray(rawContexts)) return { error: failure("validation_error", "contexts: 一个列表。", 422) };
      if (rawContexts.length > 20) return { error: failure("validation_error", "contexts: 最多 20 个。", 422) };
      for (const [index, raw] of rawContexts.entries()) {
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { error: failure("validation_error", `contexts[${index}]: 一个对象。`, 422) };
        const value = raw as Record<string, unknown>;
        const name = text(value.name, `contexts[${index}].name`, 200, true);
        if ("error" in name) return { error: failure("validation_error", name.error, 422) };
        if (value.kind === "link") {
          const ref = text(value.ref, `contexts[${index}].ref`, 2000, true);
          if ("error" in ref) return { error: failure("validation_error", ref.error, 422) };
          if (!/^https?:\/\//i.test(ref.value)) return { error: failure("validation_error", `contexts[${index}].ref: 完整 http(s) 链接。`, 422) };
          contexts.push({ kind: "link", name: name.value, ref: ref.value });
          continue;
        }
        if (value.kind === "file") {
          const path = text(value.path, `contexts[${index}].path`, 400, true);
          if ("error" in path) return { error: failure("validation_error", path.error, 422) };
          const source = homeOf(path.value);
          if (!existsSync(source)) return { error: failure("validation_error", `contexts[${index}].path: 读不到 ${path.value}。`, 422) };
          try {
            if (statSync(source).size > 9 * 1024 * 1024) return { error: failure("validation_error", `contexts[${index}].path: 文件超过 9 MB。`, 422) };
          } catch {
            return { error: failure("validation_error", `contexts[${index}].path: 读不到 ${path.value}。`, 422) };
          }
          contexts.push({ kind: "file", name: name.value, path: path.value });
          continue;
        }
        return { error: failure("validation_error", `contexts[${index}].kind: link 或 file。`, 422) };
      }
    }
    const previewContexts: RequirementContext[] = contexts.map((context, index) => ({
      id: `preview_${index}`,
      kind: context.kind,
      name: context.name,
      ref: (context.kind === "link" ? context.ref : context.path)!,
      by: "管家",
      created_at: iso(),
    }));
    const card = renderRequirementCard({
      id: "req_待创建",
      title: title.value,
      notes: notes.value,
      stage: "design",
      priority: priority ?? "none",
      project,
      projects,
      agent: agent.value || null,
      contexts: previewContexts,
      mode: mode ?? null,
    });
    const missing = missingRequirementCardSections(notes.value);
    const warnings = missing.length > 0 ? [`缺少章节：${missing.join("、")}`] : [];
    const firstLine = notes.value.split("\n").map((line) => line.trim()).find((line) => line && !line.startsWith("#")) ?? title.value;
    const summary = `${short(firstLine, 80)}${contexts.length > 0 ? ` · ${contexts.length} 个上下文` : ""}`;
    return {
      payload: {
        title: title.value,
        notes: notes.value,
        ...(priority ? { priority } : {}),
        ...(mode ? { mode } : {}),
        ...(project ? { project_id: project.id } : {}),
        ...(projects.length > 0 ? { projects } : {}),
        ...(agent.value ? { agent: agent.value } : {}),
        contexts,
        ...(thread.value ? { thread: thread.value } : {}),
        ...(eventId ? { event_id: eventId } : {}),
        idempotency_key: key,
      },
      title: `建需求卡${mode === "auto" ? "（自动档）" : ""}《${title.value}》`,
      ...(mode === "auto" ? { summary: `【自动档】${summary}——批准即拨档：计划/交付由管家对照验收标准自审，连续 3 次不通过熔断等您` } : { summary }),
      detail: {
        ...(mode ? { mode } : {}),
        ...(thread.value ? { thread: thread.value } : {}),
        ...(project ? { project_id: project.id, project_name: project.name } : {}),
        ...(projects.length > 0 ? { projects } : {}),
        ...(agent.value ? { agent: agent.value } : {}),
        ...(eventId ? { event_id: eventId } : {}),
        card,
        contexts: contexts.map((context) => ({ kind: context.kind, name: context.name })),
        ...(warnings.length > 0 ? { warnings } : {}),
      },
      warnings,
    };
  };

  /** The one create path, called by the action directly (auto) or by the approval tab (approved). */
  const executeCreate = (payload: CardPayload, meta: { approved?: boolean; eventId?: string | null }): ButlerActionOutcome => {
    try {
      const project = payload.project_id ? deps.projectOf?.(payload.project_id) ?? null : null;
      if (payload.project_id && !project) return failure("project_not_found", `没有项目 ${payload.project_id}。`, 404);
      const requirement = deps.requirements.create({ title: payload.title, notes: payload.notes, ...(payload.priority ? { priority: payload.priority } : {}), ...(payload.mode ? { mode: payload.mode } : {}), ...(project ? { project } : {}), ...(payload.projects && payload.projects.length > 0 ? { projects: payload.projects } : {}), ...(payload.agent ? { agent: payload.agent } : {}) });
      if (payload.mode === "auto") deps.requirements.say(requirement.id, "自动档已开（建卡批准即拨档）：计划/交付改由管家对照验收标准自审（连续 3 次不通过熔断等主人）", "主人");
      const warnings: string[] = [];
      for (const context of payload.contexts) {
        try {
          if (context.kind === "link") {
            deps.requirements.addContext(requirement.id, { kind: "link", name: context.name, ref: context.ref!, by: "管家" });
          } else if (deps.requirements.addFileContext) {
            deps.requirements.addFileContext(requirement.id, { name: context.name, path: context.path!, by: "管家" });
          } else {
            warnings.push(`${context.name} 没挂上：没有文件上下文通道`);
          }
        } catch (error) {
          warnings.push(`${context.name} 没挂上：${error instanceof Error ? error.message : String(error)}`);
        }
      }
      if (payload.thread && deps.linkThread) {
        try {
          deps.linkThread(requirement.id, payload.thread);
        } catch {
          warnings.push("来源线程没挂上");
        }
      }
      audit(requirement.id, meta.approved ? "替主人建了这张卡（主人批准）" : "替主人建了这张卡", payload.thread ?? null, payload.event_id ?? meta.eventId ?? null);
      const outcome: ButlerActionOutcome = { ok: true, requirement, requirement_id: requirement.id, ...(warnings.length > 0 ? { warnings } : {}) };
      if (payload.idempotency_key) remember(payload.idempotency_key, "create-requirement", outcome);
      return outcome;
    } catch (error) {
      if (error instanceof RequirementStoreError) {
        return failure(error.code, error.message, error.code === "not_found" ? 404 : error.code === "not_saved" ? 500 : 400);
      }
      return failure("not_saved", error instanceof Error ? error.message : String(error), 500);
    }
  };

  interface UpdatePayload {
    requirement: string;
    title?: string;
    notes?: string;
    project_id?: string;
    agent?: string;
    idempotency_key: string;
  }

  /**
   * update-requirement（owner 2026-11-30「主人批复了调整意见，管家会改需求卡么」）：
   * 主人在审批里拒绝/批复时写的调整意见，管家照着改**已有的**卡——不再只能重建新卡。
   * 走审批（同 create）：审批卡上呈改后的完整卡文档，主人看着改后的样子点头。
   */
  const prepareUpdate = (body: Record<string, unknown>, key: string, eventId: string | null): PreparedApproval | { error: Extract<ButlerActionOutcome, { ok: false }> } => {
    if (!deps.requirementsOn) return { error: failure("requirements_off", "工坊的需求面板关着，这次没有改卡。", 409) };
    const requirement = text(body.requirement, "requirement", 100, true);
    if ("error" in requirement) return { error: failure("validation_error", requirement.error, 422) };
    const record = deps.requirements.get(requirement.value)?.requirement ?? null;
    if (!record) return { error: failure("requirement_not_found", `没有需求 ${requirement.value}。`, 404) };
    if (record.archived_at) return { error: failure("already_archived", `需求《${record.title}》已归档，不能改卡。`, 409) };
    const title = text(body.title, "title", 200);
    if ("error" in title) return { error: failure("validation_error", title.error, 422) };
    const notes = text(body.notes, "notes", 20_000);
    if ("error" in notes) return { error: failure("validation_error", notes.error, 422) };
    const projectId = text(body.project_id, "project_id", 100);
    if ("error" in projectId) return { error: failure("validation_error", projectId.error, 422) };
    let project = record.project ?? null;
    if (projectId.value) {
      project = deps.projectOf?.(projectId.value) ?? null;
      if (!project) return { error: failure("project_not_found", `没有项目 ${projectId.value}。`, 404) };
    }
    const agent = text(body.agent, "agent", 32);
    if ("error" in agent) return { error: failure("validation_error", agent.error, 422) };
    const nextTitle = title.value ?? record.title;
    const nextNotes = notes.value ?? record.notes;
    const nextAgent = (agent.value !== "" ? (agent.value || record.agent) : null) ?? null;
    const changed: string[] = [];
    if (title.value && title.value !== record.title) changed.push("标题");
    if (notes.value && notes.value !== record.notes) changed.push("内容");
    if ((project?.id ?? null) !== (record.project?.id ?? null)) changed.push("项目");
    if ((nextAgent ?? null) !== (record.agent ?? null)) changed.push("agent");
    if (changed.length === 0) return { error: failure("nothing_to_change", "内容和现状一样，没有要改的；要改就给出 title / notes / project_id / agent。", 422) };
    const card = renderRequirementCard({
      id: record.id,
      title: nextTitle,
      notes: nextNotes,
      stage: record.stage,
      priority: record.priority,
      project,
      agent: nextAgent,
      contexts: record.contexts,
      mode: record.mode ?? null,
    });
    const missing = missingRequirementCardSections(nextNotes);
    const warnings = missing.length > 0 ? [`缺少章节：${missing.join("、")}`] : [];
    return {
      payload: {
        requirement: record.id,
        ...(title.value ? { title: title.value } : {}),
        ...(notes.value ? { notes: notes.value } : {}),
        ...(projectId.value ? { project_id: projectId.value } : {}),
        ...(agent.value !== "" ? { agent: agent.value } : {}),
        idempotency_key: key,
      },
      title: `修改需求卡《${record.title}》`,
      summary: `改 ${changed.join("、")} · 改后见审批卡`,
      detail: {
        requirement: record.id,
        fields: changed,
        card,
        ...(eventId ? { event_id: eventId } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
      },
    };
  };

  const executeUpdate = async (payload: UpdatePayload, meta: { approved?: boolean; eventId?: string | null; idempotencyKey?: string }): Promise<ButlerActionOutcome> => {
    const record = deps.requirements.get(payload.requirement)?.requirement ?? null;
    if (!record) return failure("requirement_not_found", `没有需求 ${payload.requirement}。`, 404);
    const project = payload.project_id ? deps.projectOf?.(payload.project_id) ?? null : undefined;
    if (payload.project_id && !project) return failure("project_not_found", `没有项目 ${payload.project_id}。`, 404);
    const moved = deps.requirements.patch(payload.requirement, {
      ...(payload.title ? { title: payload.title } : {}),
      ...(payload.notes ? { notes: payload.notes } : {}),
      ...(project ? { project } : {}),
      ...(payload.agent !== undefined ? { agent: payload.agent === "" ? null : payload.agent } : {}),
    });
    const touched = [payload.title ? "标题" : null, payload.notes ? "内容" : null, payload.project_id ? "项目" : null, payload.agent !== undefined ? "agent" : null].filter(Boolean).join("、");
    audit(payload.requirement, `改了这张卡的${touched}${meta.approved ? "（主人批准）" : ""}`, null, meta.eventId ?? null);
    const result: ButlerActionOutcome = { ok: true, requirement_id: payload.requirement, requirement: moved };
    remember(meta.idempotencyKey ?? payload.idempotency_key, "update-requirement", result);
    return result;
  };

  interface LaunchPayload {
    agent: string;
    project_id?: string;
    folder?: string;
    requirement?: string;
    words?: string;
    thread_name?: string;
    idempotency_key: string;
  }
  interface PreparedApproval {
    payload: Record<string, unknown>;
    title: string;
    summary: string;
    detail: Record<string, unknown>;
  }

  /** A launch request as the approval card shows it: the requirement card, the agent and the words. */
  const prepareLaunch = (body: Record<string, unknown>, key: string, eventId: string | null): PreparedApproval | { error: Extract<ButlerActionOutcome, { ok: false }> } => {
    const requirement = text(body.requirement, "requirement", 100);
    if ("error" in requirement) return { error: failure("validation_error", requirement.error, 422) };
    const closed = requirement.value ? cardWritesOpen(requirement.value) : null;
    if (closed) return { error: closed as Extract<ButlerActionOutcome, { ok: false }> };
    const asked = text(body.agent, "agent", 64);
    if ("error" in asked) return { error: failure("validation_error", asked.error, 422) };
    const projectId = text(body.project_id, "project_id", 100);
    if ("error" in projectId) return { error: failure("validation_error", projectId.error, 422) };
    const folder = text(body.folder, "folder", 400);
    if ("error" in folder) return { error: failure("validation_error", folder.error, 422) };
    const words = text(body.words, "words", 4_000);
    if ("error" in words) return { error: failure("validation_error", words.error, 422) };
    if (!requirement.value && !words.value) return { error: failure("validation_error", "没有需求卡时，要给出这次执行要做什么（words）。", 422) };
    const threadName = text(body.thread_name, "thread_name", 60);
    if ("error" in threadName) return { error: failure("validation_error", threadName.error, 422) };
    const record = requirement.value ? deps.requirements.get(requirement.value)?.requirement ?? null : null;
    // 引擎不再由卡决定（owner 2026-12-04 spec 管家电话簿 US 6「全局统一配置，不再逐次选」）：
    // 点名的（主人原话要求这一次用别的）赢；没点名用全局配置，现读现用；缺配置走默认。
    // 永不报 agent_required——「该问主人」的时代结束了，这就是那个开关存在的意义。
    const agent = { value: (asked.value.trim() ? asked.value : null) || deps.defaultEngine?.() || "claude-code" };
    // The card's project, or the project of its linked session, when no project was named.
    const derivedProject = !projectId.value && !folder.value
      ? record?.project ?? (record?.threads[0] ? deps.projectOfThread?.(record.threads[0]) ?? null : null)
      : null;
    if (!projectId.value && !folder.value && !derivedProject) {
      // 给出可选项目，管家就能在回复里报名字让主人挑（页面看得见），而不是去用交互式提问。
      const choices = (deps.listProjects?.() ?? []).slice(0, 8).map((project) => `${project.name}（${project.id}）`);
      const hint = choices.length > 0 ? `可选项目：${choices.join("、")}。` : "工坊里还没有项目，先在需求卡上选一个项目或给一个文件夹。";
      return { error: failure("project_required", `这个需求还没有项目。${hint}`, 422) };
    }
    const resolvedProject = projectId.value ? deps.projectOf?.(projectId.value) ?? null : derivedProject;
    if (projectId.value && !resolvedProject) return { error: failure("project_not_found", `没有项目 ${projectId.value}。`, 404) };
    // 引擎已在上面解析（点名赢，否则全局配置）。
    const engine = agent.value;
    const card = record ? deps.requirements.card?.(record.id) ?? renderRequirementCard(record) : undefined;
    const detail: Record<string, unknown> = {
      ...(requirement.value ? { requirement: requirement.value } : {}),
      ...(resolvedProject ? { project_id: resolvedProject.id, project_name: resolvedProject.name } : projectId.value ? { project_id: projectId.value } : {}),
      ...(folder.value ? { folder: folder.value } : {}),
      agent: engine,
      ...(words.value ? { words: words.value } : {}),
      ...(card ? { card } : {}),
      ...(eventId ? { event_id: eventId } : {}),
    };
    return {
      payload: {
        agent: engine,
        ...((resolvedProject?.id ?? projectId.value) ? { project_id: resolvedProject?.id ?? projectId.value } : {}),
        ...(folder.value ? { folder: folder.value } : {}),
        ...(requirement.value ? { requirement: requirement.value } : {}),
        ...(words.value ? { words: words.value } : {}),
        ...(threadName.value ? { thread_name: threadName.value } : {}),
        idempotency_key: key,
      },
      title: `启动执行会话（${engine}）`,
      summary: record ? `《${record.title}》 · ${engine}` : words.value ? short(words.value, 80) : engine,
      detail,
    };
  };

  const executeLaunch = async (payload: LaunchPayload, meta: { approved?: boolean; eventId?: string | null; idempotencyKey?: string }): Promise<ButlerActionOutcome> => {
    const outcome = await deps.launch({
      agent: payload.agent,
      ...(payload.project_id ? { project_id: payload.project_id } : {}),
      ...(payload.folder ? { folder: payload.folder } : {}),
      ...(payload.requirement ? { requirement: payload.requirement } : {}),
      ...(payload.words ? { words: payload.words } : {}),
      ...(payload.thread_name ? { thread_name: payload.thread_name } : {}),
      idempotency_key: payload.idempotency_key,
    });
    if (!outcome.ok) return outcome;
    if (payload.requirement && outcome.thread_id) {
      try {
        deps.requirements.link(payload.requirement, outcome.thread_id, "管家");
      } catch {
        // The session runs; the link is what may fail (the requirement's thread limit).
      }
      audit(payload.requirement, `开好了执行会话${meta.approved ? "（主人批准）" : ""}`, outcome.thread_id, meta.eventId ?? null);
    } else {
      recordAction({
        summary: `管家开了执行会话（${payload.agent}）`,
        subject: { ...(outcome.thread_id ? { thread: outcome.thread_id } : {}), ...(outcome.session ? { session: outcome.session } : {}) },
        dedupe: `butler:launch:${meta.idempotencyKey ?? payload.idempotency_key}`,
      });
    }
    const result: ButlerActionOutcome = { ...outcome, ...(payload.requirement ? { requirement_id: payload.requirement } : {}) };
    remember(meta.idempotencyKey ?? payload.idempotency_key, "launch-session", result);
    return result;
  };

  /* 归档动词已拆（owner 2026-12-05「收回归档的能力,管家彻底忘记归档,只能标记成已完成」）：
   * archive-requirement 从管家的动作词汇里整体移除——归档是主人在工坊的私权,管家够不着。
   * 历史轨迹里的旧 subtype 由读侧词表继续渲染（ButlerTrace 的 SUBTYPE_WORDS 不删）。 */

  /**
   * set-stage（owner 2026-11-29 spec 管家工作流 §8）：checklist 裁决批准后，管家做的机械阶段推进——
   * 裁决是人的行为，这里只执行；审计行照写。默认"直接允许"，主人可改回每次审批。
   */
  const prepareSetStage = (body: Record<string, unknown>, key: string, eventId: string | null): PreparedApproval | { error: Extract<ButlerActionOutcome, { ok: false }> } => {
    const requirement = text(body.requirement, "requirement", 100);
    if ("error" in requirement) return { error: failure("validation_error", requirement.error, 422) };
    const stage = text(body.stage, "stage", 30);
    if ("error" in stage) return { error: failure("validation_error", stage.error, 422) };
    if (!isRequirementStage(stage.value)) return { error: failure("validation_error", `stage: ${stage.value} 不是已知阶段。`, 422) };
    const record = deps.requirements.get(requirement.value)?.requirement ?? null;
    if (!record) return { error: failure("requirement_not_found", `没有需求 ${requirement.value}。`, 404) };
    const payload = { requirement: requirement.value, stage: stage.value, idempotency_key: key };
    return {
      title: `推进阶段：${record.title}`,
      summary: `把《${record.title}》推进到 ${requirementStageLabel(stage.value)}`,
      detail: { requirement: requirement.value, stage: stage.value },
      payload,
    };
  };

  const executeSetStage = async (payload: { requirement: string; stage: string; idempotency_key: string }, meta: { approved?: boolean; eventId?: string | null; idempotencyKey?: string }): Promise<ButlerActionOutcome> => {
    const record = deps.requirements.get(payload.requirement)?.requirement ?? null;
    if (!record) return failure("requirement_not_found", `没有需求 ${payload.requirement}。`, 404);
    // 完成闸（owner 2026-12-31 现场「送审 pending 时管家自己把阶段推到 done」）：卡上还有
    // 没裁决的送审（request-review 待批），不许直落推到 done——嘴上说 done 的路也被堵死。
    // 主人手动在工坊推进不受此限（那是主人的卡，主人的决定）。
    if (payload.stage === "done" && deps.approvals?.list) {
      const pendingReviews = deps.approvals.list().pending.filter((entry) => entry.action === "request-review" && String((entry.payload as { requirement?: unknown } | undefined)?.requirement ?? (entry.detail as { requirement?: unknown } | undefined)?.requirement ?? "") === payload.requirement);
      if (pendingReviews.length > 0) {
        return failure("review_pending", `有 ${pendingReviews.length} 份送审材料还没裁决（${pendingReviews.map((entry) => String((entry.payload as { deliverable?: unknown } | undefined)?.deliverable ?? entry.id)).join("、")}）——先等主人在审批栏裁决（批准/退回），才能推到已完成。`, 409);
      }
    }
    const moved = deps.requirements.patch(payload.requirement, { stage: payload.stage as Requirement["stage"] });
    deps.autoLoop?.clearBlocked(payload.requirement);
    audit(payload.requirement, `推进到${requirementStageLabel(payload.stage as RequirementStage)}`, null, meta.eventId ?? null);
    const result: ButlerActionOutcome = { ok: true, requirement_id: payload.requirement, stage: moved.stage ?? payload.stage };
    remember(meta.idempotencyKey ?? payload.idempotency_key, "set-stage", result);
    return result;
  };

  /** set-automation（owner 2026-12-31 自动档 spec）：拨需求档位——主人独有动作，永不直落
   *  （连 auto 档也不豁免；butlerAuto 里硬编码 false）。拨 auto 前置校验：卡上要有验收标准
   *  （notes 带「验收标准」段，或已有验收清单交付物）——没有客观标尺，管家自审就是自说自话。 */
  const prepareSetAutomation = (body: Record<string, unknown>, key: string, eventId: string | null): PreparedApproval | { error: Extract<ButlerActionOutcome, { ok: false }> } => {
    const requirement = text(body.requirement, "requirement", 64);
    if ("error" in requirement) return { error: failure("validation_error", requirement.error, 422) };
    const record = deps.requirements.get(requirement.value)?.requirement ?? null;
    if (!record) return { error: failure("requirement_not_found", `没有需求 ${requirement.value}。`, 404) };
    const mode = body.mode;
    if (mode !== "auto" && mode !== "review") return { error: failure("validation_error", `mode: "auto" 或 "review"（收到 ${JSON.stringify(mode)}）。`, 422) };
    if (mode === "auto" && record.mode === "auto") return { error: failure("validation_error", "这张卡已经是自动档。", 422) };
    if (mode === "auto") {
      const hasCriteria = /验收标准/.test(record.notes) || record.deliverables.some((deliverable) => deliverable.kind === "checklist");
      if (!hasCriteria) return { error: failure("validation_error", "这张卡没有验收标准（notes 里没有「验收标准」段，也没有验收清单交付物）——先写清「做到什么算完成」，才能拨自动档。", 422) };
    }
    const payload = { requirement: requirement.value, mode, idempotency_key: key };
    return {
      title: `${mode === "auto" ? "拨自动档" : "拨回审核档"}《${record.title}》`,
      summary: mode === "auto"
        ? "自动档：计划与交付由管家对照验收标准自审，您零介入；连续 3 次审阅不通过会熔断等您"
        : "拨回审核档：过程审批恢复主人裁决",
      detail: { ...payload },
      payload,
    };
  };

  const executeSetAutomation = (payload: { requirement: string; mode: "auto" | "review"; idempotency_key: string }, meta: { approved?: boolean; eventId?: string | null; idempotencyKey?: string }): ButlerActionOutcome => {
    const record = deps.requirements.get(payload.requirement)?.requirement ?? null;
    if (!record) return failure("requirement_not_found", `没有需求 ${payload.requirement}。`, 404);
    const moved = deps.requirements.patch(payload.requirement, { mode: payload.mode });
    deps.autoLoop?.clearBlocked(payload.requirement);
    deps.requirements.say(payload.requirement, payload.mode === "auto"
      ? "自动档已开：计划/交付改由管家对照验收标准自审（连续 3 次不通过熔断等主人）"
      : "已拨回审核档：过程审批恢复主人裁决", "主人");
    audit(payload.requirement, payload.mode === "auto" ? "拨自动档（主人批准）" : "拨回审核档（主人批准）", null, meta.eventId ?? null);
    const result: ButlerActionOutcome = { ok: true, requirement_id: payload.requirement, mode: moved.mode ?? payload.mode };
    remember(meta.idempotencyKey ?? payload.idempotency_key, "set-automation", result);
    return result;
  };

  /** auto-loop 错误 → HTTP 语义（422 自纠 / 409 幂等冲突 / 404 不存在 / 502 代理失败）。 */
  const autoLoopFailure = (error: unknown): ButlerActionOutcome => {
    if (error instanceof AutoLoopError) {
      const status = error.code === "not_found" ? 404 : error.code === "validation_error" ? 422 : error.code === "already_decided" ? 409 : 502;
      return failure(error.code, error.message, status);
    }
    return failure("failed", error instanceof Error ? error.message : String(error), 500);
  };

  /** review-verdict（owner 2026-12-31 自动档 spec）：管家的审阅裁决——代理回审阅页 +
   *  熔断计数。不走审批闸（auto 档里管家就是审阅者）；不在 auto 档的审阅由模块拒。 */
  const executeReviewVerdict = async (payload: { review_id: string; decision: string; feedback?: string }, meta: { eventId?: string | null; idempotencyKey?: string }): Promise<ButlerActionOutcome> => {
    if (!deps.autoLoop) return failure("auto_loop_off", "自动档回路未接线（这个进程没有 autoLoop）。", 409);
    if (payload.decision !== "approved" && payload.decision !== "rejected") return failure("validation_error", `decision: "approved" 或 "rejected"（收到 ${JSON.stringify(payload.decision)}）。`, 422);
    try {
      const result = await deps.autoLoop.verdict({ reviewId: payload.review_id, decision: payload.decision, feedback: payload.feedback, by: "管家" });
      const outcome: ButlerActionOutcome = { ok: true, review_id: result.reviewId, streak: result.streak, message: result.streak > 0 ? `已记打回（连续第 ${result.streak} 次，3 次熔断）` : "已通过，工人自动继续" };
      remember(meta.idempotencyKey ?? `review-verdict:${payload.review_id}`, "review-verdict", outcome);
      return outcome;
    } catch (error) {
      return autoLoopFailure(error);
    }
  };

  /** escalate-blocker（owner 2026-12-31 自动档 spec）：管家自认不可抗力——停会话 +
   *  【等你】，这是自动档唯一的终止口（除连续 3 次不通过的熔断）。 */
  const executeEscalateBlocker = async (payload: { requirement: string; reason: string }, meta: { eventId?: string | null; idempotencyKey?: string }): Promise<ButlerActionOutcome> => {
    if (!deps.autoLoop) return failure("auto_loop_off", "自动档回路未接线（这个进程没有 autoLoop）。", 409);
    try {
      const result = await deps.autoLoop.escalateBlocker({ requirement: payload.requirement, reason: payload.reason, by: "管家" });
      const outcome: ButlerActionOutcome = { ok: true, requirement_id: payload.requirement, message: "已熔断：会话已停，【等你】已发给主人" };
      remember(meta.idempotencyKey ?? `escalate-blocker:${payload.requirement}`, "escalate-blocker", outcome);
      void result;
      return outcome;
    } catch (error) {
      return autoLoopFailure(error);
    }
  };

  /**
   * register-project（owner 2026-11-30 电话簿 US 2「电话簿随对话生长」）：把项目登记进
   * 电话簿（名+路径）。登记是机械簿记（不是裁决）→ 默认直接允许；同路径重登记 = upsert
   * 改名，一个文件夹永远一个户口。
   */
  const prepareRegisterProject = (body: Record<string, unknown>, key: string, eventId: string | null): PreparedApproval | { error: Extract<ButlerActionOutcome, { ok: false }> } => {
    const name = text(body.name, "name", 200);
    if ("error" in name) return { error: failure("validation_error", name.error, 422) };
    const path = text(body.path, "path", 400, true);
    if ("error" in path) return { error: failure("validation_error", path.error, 422) };
    if (!deps.phonebook) return { error: failure("phonebook_off", "电话簿还没装上（这个进程没带电话簿）。", 409) };
    const payload = { name: name.value || path.value, path: path.value, idempotency_key: key };
    return {
      title: `登记项目《${payload.name}》`,
      summary: `电话簿新户口：${path.value}`,
      detail: { name: payload.name, path: path.value },
      payload,
    };
  };

  const executeRegisterProject = async (payload: { name: string; path: string; idempotency_key: string }, meta: { approved?: boolean; eventId?: string | null; idempotencyKey?: string }): Promise<ButlerActionOutcome> => {
    if (!deps.phonebook) return failure("phonebook_off", "电话簿还没装上（这个进程没带电话簿）。", 409);
    const entry = deps.phonebook.register({ name: payload.name, path: payload.path });
    const result: ButlerActionOutcome = { ok: true, project: { name: entry.name, path: entry.path } };
    remember(meta.idempotencyKey ?? payload.idempotency_key, "register-project", result);
    return result;
  };

  /**
   * record-review（owner 2026-12-05 spec 管家回顾机制）：定期回顾的结论落台账——
   * 决定/理由/复核点。机械簿记（不是裁决）→ 默认直接允许；决定变化或该行动才落
   * （技能纪律），同局面不重落。
   */
  const prepareRecordReview = (body: Record<string, unknown>, key: string, eventId: string | null): PreparedApproval | { error: Extract<ButlerActionOutcome, { ok: false }> } => {
    const requirement = text(body.requirement, "requirement", 100, true);
    if ("error" in requirement) return { error: failure("validation_error", requirement.error, 422) };
    if (!isReviewDecision(body.decision)) {
      return { error: failure("validation_error", `decision: 六键之一（${Object.keys(REVIEW_DECISION).join(" / ")}）。`, 422) };
    }
    const why = text(body.why, "why", 200);
    if ("error" in why) return { error: failure("validation_error", why.error, 422) };
    const checkpoint = text(body.checkpoint, "checkpoint", 100);
    if ("error" in checkpoint) return { error: failure("validation_error", checkpoint.error, 422) };
    const record = deps.requirements.get(requirement.value)?.requirement ?? null;
    if (!record) return { error: failure("requirement_not_found", `没有需求 ${requirement.value}。`, 404) };
    const payload = { requirement: requirement.value, decision: body.decision as string, ...(why.value ? { why: why.value } : {}), ...(checkpoint.value ? { checkpoint: checkpoint.value } : {}), idempotency_key: key };
    return {
      title: `回顾《${record.title}》：${REVIEW_DECISION[body.decision as string]}`,
      summary: `${why.value || checkpoint.value ? `${why.value}${checkpoint.value ? `（复核点：${checkpoint.value}）` : ""}` : "结论落台账"}`,
      detail: { requirement: requirement.value, decision: body.decision, ...(why.value ? { why: why.value } : {}), ...(checkpoint.value ? { checkpoint: checkpoint.value } : {}) },
      payload,
    };
  };

  /**
   * record-change（owner 2026-12-05 spec 管家需求变更与收敛）：变更登记——管家只记账。
   *  R 号自增、重开一轮（阶段回 dev+解锁）、卡片文件带变更记录段、requirement.changed
   *  事件进组（管家转达会话本轮 delta）。主人发起不走审批（他的话就是授权）。
   */
  /** register-panel / remove-panel（纯 HTML 面板）：机械簿记直落——面板文件 + 进展一行。
   *  校验失败按 validation_error 报回（管家能看到原因改了再发）。 */
  const executeRegisterPanel = async (payload: { requirement: string; html: unknown; summary?: unknown; idempotency_key?: string }, meta: { eventId?: string | null; idempotencyKey?: string }): Promise<ButlerActionOutcome> => {
    if (!deps.panels) return failure("panels_unavailable", "面板能力未接线（Inbox 启动缺 panels 依赖）。", 500);
    try {
      const document = deps.panels.register({ requirement: payload.requirement, html: payload.html, summary: payload.summary, generatedBy: "管家" });
      const result = { ok: true as const, requirement_id: payload.requirement, panel: { version: document.version, summary: document.summary } };
      remember(meta.idempotencyKey ?? payload.idempotency_key ?? "register-panel", "register-panel", result as unknown as ButlerActionOutcome);
      return result as unknown as ButlerActionOutcome;
    } catch (error) {
      if (error instanceof RequirementPanelError) return failure(error.code, error.message, 422);
      return failure("failed", error instanceof Error ? error.message : String(error), 500);
    }
  };

  const executeRemovePanel = async (payload: { requirement: string; idempotency_key?: string }, meta: { eventId?: string | null; idempotencyKey?: string }): Promise<ButlerActionOutcome> => {
    if (!deps.panels) return failure("panels_unavailable", "面板能力未接线（Inbox 启动缺 panels 依赖）。", 500);
    try {
      deps.panels.remove(payload.requirement);
      const result = { ok: true as const, requirement_id: payload.requirement };
      remember(meta.idempotencyKey ?? payload.idempotency_key ?? "remove-panel", "remove-panel", result as unknown as ButlerActionOutcome);
      return result as unknown as ButlerActionOutcome;
    } catch (error) {
      if (error instanceof RequirementPanelError) return failure(error.code, error.message, 422);
      return failure("failed", error instanceof Error ? error.message : String(error), 500);
    }
  };

  /** 面板动作的审批预备卡（只在开关被主人调成「每次审批」时才会走到）：机械动作，详情透传。 */
  const preparePanel = (body: Record<string, unknown>, key: string, eventId: string | null, action: "register-panel" | "remove-panel"): PreparedApproval | { error: Extract<ButlerActionOutcome, { ok: false }> } => {
    const requirement = text(body.requirement, "requirement", 64);
    if ("error" in requirement) return { error: failure("validation_error", requirement.error, 422) };
    const record = deps.requirements.get(requirement.value)?.requirement ?? null;
    if (!record) return { error: failure("requirement_not_found", `没有需求 ${requirement.value}。`, 404) };
    const payload = { ...body, requirement: requirement.value, idempotency_key: key };
    return {
      title: `${action === "register-panel" ? "生成" : "移除"}个性化面板《${record.title}》`,
      summary: action === "register-panel" ? `管家为这张卡生成 HTML 面板${typeof body.summary === "string" ? `：${String(body.summary).slice(0, 60)}` : ""}` : "摘掉这张卡的个性化面板（历史保留）",
      detail: { ...payload, html: typeof body.html === "string" ? `HTML 片段 ×${body.html.length} 字符` : undefined },
      payload,
    };
  };

  const prepareRecordChange = (body: Record<string, unknown>, key: string, eventId: string | null): PreparedApproval | { error: Extract<ButlerActionOutcome, { ok: false }> } => {
    const requirement = text(body.requirement, "requirement", 100, true);
    if ("error" in requirement) return { error: failure("validation_error", requirement.error, 422) };
    const source = text(body.source, "source", 10, true);
    if ("error" in source) return { error: failure("validation_error", source.error, 422) };
    if (!["owner", "verdict", "agent"].includes(source.value)) return { error: failure("validation_error", "source: owner | verdict | agent（主人发话 / 裁决退回 / 会话提议经主人同意）。", 422) };
    const what = text(body.what, "what", 200, true);
    if ("error" in what) return { error: failure("validation_error", what.error, 422) };
    const sections = text(body.sections, "sections", 50);
    if ("error" in sections) return { error: failure("validation_error", sections.error, 422) };
    const basis = text(body.basis, "basis", 200);
    if ("error" in basis) return { error: failure("validation_error", basis.error, 422) };
    const record = deps.requirements.get(requirement.value)?.requirement ?? null;
    if (!record) return { error: failure("requirement_not_found", `没有需求 ${requirement.value}。`, 404) };
    const payload = { requirement: requirement.value, source: source.value as string, what: what.value, ...(sections.value ? { sections: sections.value } : {}), ...(basis.value ? { basis: basis.value } : {}), idempotency_key: key };
    return {
      title: `变更登记《${record.title}》：${what.value.slice(0, 40)}`,
      summary: `来源${source.value === "owner" ? "主人" : source.value === "verdict" ? "裁决退回" : "会话提议"}——重开一轮`,
      detail: payload as unknown as Record<string, unknown>,
      payload,
    };
  };

  const executeRecordChange = async (payload: { requirement: string; source: string; what: string; sections?: string; basis?: string; idempotency_key: string }, meta: { approved?: boolean; eventId?: string | null; idempotencyKey?: string }): Promise<ButlerActionOutcome> => {
    try {
      const entry = deps.requirements.change(payload.requirement, { source: payload.source as "owner" | "verdict" | "agent", what: payload.what, ...(payload.sections ? { sections: payload.sections } : {}), ...(payload.basis ? { basis: payload.basis } : {}) });
      // 主人意志落地（R 号重开一轮）= 解除自动档阻塞：看门狗恢复推进（owner 2026-12-31）。
      deps.autoLoop?.clearBlocked(payload.requirement);
      const result: ButlerActionOutcome = { ok: true, requirement_id: payload.requirement, change: { no: entry.no, open: entry.open ?? true } } as unknown as ButlerActionOutcome;
      remember(meta.idempotencyKey ?? payload.idempotency_key, "record-change", result);
      return result;
    } catch (error) {
      if (error instanceof RequirementStoreError) return failure(error.code, error.message, 422);
      return failure("failed", error instanceof Error ? error.message : String(error), 500);
    }
  };

  const executeRecordReview = async (payload: { requirement: string; decision: string; why?: string; checkpoint?: string; idempotency_key: string }, meta: { approved?: boolean; eventId?: string | null; idempotencyKey?: string }): Promise<ButlerActionOutcome> => {
    if (!deps.recordReview) return failure("review_off", "回顾落账通道还没接上。", 409);
    const written = deps.recordReview(payload.requirement, { decision: payload.decision as ReviewDecisionKey, ...(payload.why ? { why: payload.why } : {}), ...(payload.checkpoint ? { checkpoint: payload.checkpoint } : {}) });
    if (!written) return failure("requirement_not_found", `没有需求 ${payload.requirement} 的台账。`, 404);
    const result: ButlerActionOutcome = { ok: true, requirement_id: payload.requirement };
    remember(meta.idempotencyKey ?? payload.idempotency_key, "record-review", result);
    return result;
  };

  /**
   * annotate-deliverable（owner 2026-11-30「1和2都是很好的方案，我都需要」）：管家看到
   * 汇报里像交付的东西（Agent 只在聊天里说「已交付」而没走交付工具），代为**登记**交付物。
   * 登记是机械事实补录（不是裁决）→ 默认直接允许；登记 → delivered 事件 → 送审编排自动
   * 挂 request-review——真正的拍板点在送审审批里。
   */
  const prepareAnnotateDeliverable = (body: Record<string, unknown>, key: string, eventId: string | null): PreparedApproval | { error: Extract<ButlerActionOutcome, { ok: false }> } => {
    if (!deps.requirementsOn) return { error: failure("requirements_off", "工坊的需求面板关着，没有可登记的交付物。", 409) };
    const requirement = text(body.requirement, "requirement", 100, true);
    if ("error" in requirement) return { error: failure("validation_error", requirement.error, 422) };
    const record = deps.requirements.get(requirement.value)?.requirement ?? null;
    if (!record) return { error: failure("requirement_not_found", `没有需求 ${requirement.value}。`, 404) };
    if (record.archived_at) return { error: failure("already_archived", "需求已归档，不能登记交付物。", 409) };
    const kind = text(body.kind, "kind", 24, true);
    if ("error" in kind) return { error: failure("validation_error", kind.error, 422) };
    const ref = text(body.ref, "ref", 500, true);
    if ("error" in ref) return { error: failure("validation_error", ref.error, 422) };
    const title = text(body.title, "title", 200);
    if ("error" in title) return { error: failure("validation_error", title.error, 422) };
    const payload = { requirement: requirement.value, kind: kind.value, ref: ref.value, ...(title.value ? { title: title.value } : {}), idempotency_key: key };
    return {
      title: `登记交付物：${title.value || ref.value.slice(0, 60)}`,
      summary: `《${record.title}》管家代为登记交付物（${kind.value}）；登记后按送审编排挂审批`,
      detail: { requirement: requirement.value, kind: kind.value, ref: ref.value },
      payload,
    };
  };

  /** 同 (kind, 归一化 ref) 的既有交付物（dev 2026-12-15：重复登记是重复审批的根因）。 */
  const sameDeliverableOf = (requirement: string, kind: string, ref: string) => {
    const found = deps.requirements.get(requirement);
    const record = found?.requirement ?? null;
    if (!found || !record) return { record: null, existing: null, verdicts: new Map<string, "approved" | "annotated" | "ignored">() };
    const wanted = normalizeRef(ref);
    const existing = (record.deliverables ?? []).find((entry) => entry.kind === kind && normalizeRef(entry.ref) === wanted) ?? null;
    return { record, existing, verdicts: verdictsOf(found.events ?? []) };
  };

  const pendingReviewOf = (deliverableId: string) =>
    deps.approvals?.list?.().pending.find((entry) => entry.action === "request-review" && (entry.payload as { deliverable?: string } | undefined)?.deliverable === deliverableId) ?? null;

  /** 审批防重的目标键（dev 2026-12-15）：同一对象已有待批单 → 刷新它而不是再挂一张。 */
  const pendingTargetOf = (action: string, payload: Record<string, unknown>): string | null => {
    if (action === "update-requirement") return typeof payload.requirement === "string" ? `req:${payload.requirement}` : null;
    if (action === "create-requirement") return typeof payload.title === "string" ? `title:${payload.title.trim().toLowerCase()}` : null;
    if (action === "stop-session") {
      const session = typeof payload.session === "string" ? payload.session : "";
      const thread = typeof payload.thread === "string" ? payload.thread : "";
      const requirement = typeof payload.requirement === "string" ? payload.requirement : "";
      const target = session ? `session:${session}` : thread ? `thread:${thread}` : requirement ? `req:${requirement}` : "";
      return target || null;
    }
    return null;
  };

  const executeAnnotateDeliverable = (payload: { requirement: string; kind: string; ref: string; title?: string }, meta: { eventId?: string | null; idempotencyKey?: string }): ButlerActionOutcome => {
    const { record, existing, verdicts } = sameDeliverableOf(payload.requirement, payload.kind, payload.ref);
    if (!record) return failure("requirement_not_found", `没有需求 ${payload.requirement}。`, 404);
    try {
      let deliverable = existing;
      if (!deliverable) {
        deliverable = deps.requirements.deliver(payload.requirement, { kind: payload.kind as DeliverableKind, ref: payload.ref, ...(payload.title ? { title: payload.title } : {}), by: "管家" });
        audit(payload.requirement, `管家代为登记交付物《${payload.title || payload.ref}》（${payload.kind}）——把聊天里的交付补录进正式通道`, null, meta.eventId ?? null);
      }
      // 送审联动（现场 2026-12-02 20:51；dev 2026-12-15 补防重）：同一交付物已批准或已有
      // 待审单就不再挂——复用既有交付物、不重复入队。
      const verdict = verdicts.get(deliverable.id) ?? deliverable.verdict ?? null;
      // 自动档改道（owner 2026-12-31）：auto 卡的送审联动不挂主人审批——交付验收改由
      // 管家对照验收标准执行（act review-verdict，连败熔断）。
      if (deps.autoLoop && record.mode === "auto" && verdict !== "approved" && verdict !== "ignored") {
        const made = deps.autoLoop.requestDeliverableReview({ requirement: payload.requirement, deliverableRef: deliverable.id, summary: deliverable.title || payload.title || payload.ref });
        butlerTraceOf(deps.dir).append({ at: iso(), type: "action", subtype: "annotate-deliverable", summary: `送审联动：自动档改道管家验收（${made.reviewId}）`, detail: String(meta.idempotencyKey ?? "annotate-deliverable"), outcome: "ok", refs: { requirement: payload.requirement } });
      } else if (deps.approvals && verdict !== "approved" && verdict !== "ignored" && !pendingReviewOf(deliverable.id)) {
        const reviewKey = `${meta.idempotencyKey ?? "annotate-deliverable"}-rr`;
        const prepared = prepareRequestReview({ requirement: payload.requirement, deliverable: deliverable.id }, reviewKey, meta.eventId ?? null);
        if (!("error" in prepared)) {
          deps.approvals.request({
            action: "request-review",
            title: prepared.title,
            summary: prepared.summary,
            detail: prepared.detail,
            payload: prepared.payload as Record<string, unknown>,
            idempotency_key: reviewKey,
            event_id: meta.eventId ?? null,
          });
        }
      }
      const result: ButlerActionOutcome = { ok: true, requirement_id: payload.requirement, deliverable_id: deliverable.id, ...(existing ? { replayed: true } : {}) };
      remember(meta.idempotencyKey ?? "annotate-deliverable", "annotate-deliverable", result);
      return result;
    } catch (error) {
      if (error instanceof RequirementStoreError) return failure(error.code, error.message, 422);
      return failure("failed", error instanceof Error ? error.message : String(error), 500);
    }
  };

  /**
   * request-review（owner 2026-11-29 spec 管家工作流）：把交付材料作为**决策请求**送进
   * 审批——永远等主人（决策请求没有"直接允许"档）。批准执行 = 裁决通过；退回执行 =
   * 裁决退回（附意见）。何时调它由管家按提示词判断（交付到达且需要主人拍板时）。
   */
  const prepareRequestReview = (body: Record<string, unknown>, key: string, eventId: string | null): PreparedApproval | { error: Extract<ButlerActionOutcome, { ok: false }> } => {
    const requirement = text(body.requirement, "requirement", 100);
    if ("error" in requirement) return { error: failure("validation_error", requirement.error, 422) };
    const deliverableId = text(body.deliverable, "deliverable", 100);
    if ("error" in deliverableId) return { error: failure("validation_error", deliverableId.error, 422) };
    const record = deps.requirements.get(requirement.value)?.requirement ?? null;
    if (!record) return { error: failure("requirement_not_found", `没有需求 ${requirement.value}。`, 404) };
    const deliverable = record.deliverables.find((entry) => entry.id === deliverableId.value);
    if (!deliverable) return { error: failure("validation_error", `没有交付物 ${deliverableId.value}。`, 404) };
    if (deliverable.kind !== "design-doc" && deliverable.kind !== "checklist" && deliverable.kind !== "file") {
      return { error: failure("validation_error", `${deliverable.kind} 不是可送审的材料（提案/验收清单/交付文件才需要主人拍板）。`, 422) };
    }
    const payload = { requirement: requirement.value, deliverable: deliverable.id, idempotency_key: key };
    return {
      title: `审阅：${deliverable.title || deliverable.id}`,
      summary: `《${record.title}》的${DELIVERABLE_KIND_LABELS[deliverable.kind]}已交付，等主人裁决`,
      detail: { requirement: requirement.value, deliverable: deliverable.id, kind: deliverable.kind, ref: deliverable.ref },
      payload,
    };
  };

  const executeRequestReview = async (payload: { requirement: string; deliverable: string; idempotency_key?: string }, meta: { approved: boolean; note?: string | null; eventId?: string | null; idempotencyKey?: string }): Promise<ButlerActionOutcome> => {
    const record = deps.requirements.get(payload.requirement)?.requirement ?? null;
    const deliverable = record?.deliverables.find((entry) => entry.id === payload.deliverable);
    if (!record || !deliverable) return failure("deliverable_not_found", `交付物不存在（${payload.deliverable}）。`, 404);
    const decision = meta.approved ? "approved" : "annotated";
    deps.requirements.reviewVerdict(payload.requirement, payload.deliverable, decision, null);
    audit(payload.requirement, meta.approved ? `主人通过了交付物《${deliverable.title || payload.deliverable}》的裁决` : `主人退回了交付物《${deliverable.title || payload.deliverable}》：${meta.note ?? "无具体意见"}`, deliverable.thread ?? null, meta.eventId ?? null);
    const result: ButlerActionOutcome = { ok: true, requirement_id: payload.requirement, verdict: decision, deliverable_id: payload.deliverable };
    remember(meta.idempotencyKey ?? payload.idempotency_key ?? "request-review", "request-review", result);
    return result;
  };

  /** request-review 的送审入口（直行动词）：永远进审批（决策请求没有"直接允许"档）。 */
  const requestReview = (body: Record<string, unknown>, key: string, eventId: string | null): ButlerActionOutcome => {
    const prepared = prepareRequestReview(body, key, eventId);
    if ("error" in prepared) return { ...prepared.error, action: "request-review", replayed: false } as unknown as ButlerActionOutcome;
    if (!deps.approvals) return failure("approvals_unavailable", "审批通道不可用。", 500);
    // 主人已经忽略过这份交付物的审阅：这是明确决定，绝不自动重挂、也不要去问主人要不要重挂。
    const wantedReq = String(prepared.payload.requirement ?? "");
    const wantedDlv = String(prepared.payload.deliverable ?? "");
    const found = deps.requirements.get(wantedReq);
    const settled = verdictsOf(found?.events ?? []).get(wantedDlv)
      ?? found?.requirement.deliverables.find((entry) => entry.id === wantedDlv)?.verdict
      ?? null;
    if (settled === "ignored") {
      return failure("review_ignored", "主人已忽略这份交付物的本次审阅（未批准也未退回）——不要重挂，也不要再问主人；按主人已有交代继续即可。", 409);
    }
    // 自动档改道（owner 2026-12-31 spec）：需求在 auto 档，交付验收不走主人送审——
    // 改给管家对照验收标准验收（act review-verdict，连败熔断）；通过后由管家 set-stage 推进。
    if (deps.autoLoop && found?.requirement.mode === "auto") {
      const title = found.requirement.deliverables.find((entry) => entry.id === wantedDlv)?.title ?? "";
      const made = deps.autoLoop.requestDeliverableReview({ requirement: wantedReq, deliverableRef: wantedDlv, summary: title });
      butlerTraceOf(deps.dir).append({ at: iso(), type: "action", subtype: "request-review", summary: `request-review：自动档改道管家验收（${made.reviewId}）`, detail: String(prepared.payload.idempotency_key ?? key), outcome: "ok", refs: { requirement: wantedReq } });
      return { ok: true, requirement_id: wantedReq, review_id: made.reviewId, message: "自动档：交付验收已改由管家对照验收标准执行（通过后记得 set-stage 推进；连续 3 次不通过熔断等主人）" } as unknown as ButlerActionOutcome;
    }
    const existing = deps.approvals.byKey(String(prepared.payload.idempotency_key ?? key));
    // 同交付物防重（送审联动的姊妹保险）：登记联动已挂的同一张待审单在先时，
    // 管家再手动补挂也是同一条——不重复入队。
    if (!existing && deps.approvals.list) {
      const duplicate = deps.approvals.list().pending.find((entry) => entry.action === "request-review" && (entry.payload as { deliverable?: string } | undefined)?.deliverable === prepared.payload.deliverable);
      if (duplicate) return { ok: false, code: "pending_approval", error: "该交付物已在审批里（登记联动挂的送审单）。", action: "request-review", approval_id: duplicate.id, status: 202, replayed: true } as unknown as ButlerActionOutcome;
    }
    // 待审稿刷新（owner 2026-11-30）：材料有修订时同 key 重发即覆盖待审内容。
    if (existing && existing.status === "pending") {
      const refreshed = deps.approvals.refresh?.(String(prepared.payload.idempotency_key ?? key), { title: prepared.title, summary: prepared.summary, detail: prepared.detail });
      butlerTraceOf(deps.dir).append({ at: iso(), type: "action", subtype: "request-review", summary: `request-review：重发${refreshed ? "已刷新待审稿" : "未刷新"}`, detail: String(prepared.payload.idempotency_key ?? key), outcome: refreshed ? "pending" : "replayed", refs: { requirement: String(prepared.payload.requirement) } });
      return { ok: false, code: "pending_approval", error: "送审稿已更新为最新版，还在等主人裁决。", action: "request-review", approval_id: existing.id, status: 202, replayed: true } as unknown as ButlerActionOutcome;
    }
    if (existing) return { ok: false, code: "pending_approval", error: "决策请求已在审批里（重放）。", action: "request-review", approval_id: existing.id, status: 202, replayed: true } as unknown as ButlerActionOutcome;
    const approval = deps.approvals.request({
      action: "request-review",
      title: prepared.title,
      summary: prepared.summary,
      detail: prepared.detail,
      payload: prepared.payload as Record<string, unknown>,
      idempotency_key: String(prepared.payload.idempotency_key),
      event_id: eventId,
    });
    // 卡片锁改为「批准才锁」（owner 2026-11-30「主人没批之前管家都可以改」）：
    // 送审不再上锁——主人可能边聊边让管家改卡，待审稿随同 key 重发刷新；
    // 批准（verdict approved）才上锁定稿，退回保持解锁。锁的读写见 requirements.reviewVerdict。
    butlerTraceOf(deps.dir).append({
      at: iso(),
      type: "action",
      subtype: "request-review",
      summary: "request-review：材料送审",
      detail: prepared.title,
      outcome: "pending",
      ...(eventId ? { cause: eventId } : {}),
      refs: { requirement: String(prepared.payload.requirement) },
    });
    return { ok: false, code: "pending_approval", error: "材料已送到管家页的审批，等主人裁决。", action: "request-review", approval_id: approval.id, status: 202, replayed: false } as unknown as ButlerActionOutcome;
  };


  const tellSession = async (body: Record<string, unknown>, key: string, eventId: string | null): Promise<ButlerActionOutcome> => {
    const requirement = text(body.requirement, "requirement", 100);
    if ("error" in requirement) return failure("validation_error", requirement.error, 422);
    const closed = requirement.value ? cardWritesOpen(requirement.value) : null;
    if (closed) return closed;
    const session = text(body.session, "session", 200);
    if ("error" in session) return failure("validation_error", session.error, 422);
    const host = text(body.host, "host", 64);
    if ("error" in host) return failure("validation_error", host.error, 422);
    const thread = text(body.thread, "thread", 100);
    if ("error" in thread) return failure("validation_error", thread.error, 422);
    const words = text(body.words, "words", 2_000, true);
    if ("error" in words) return failure("validation_error", words.error, 422);
    // 项目寻址（owner 2026-11-30 电话簿：项目=人，会话id=号码）：按项目找人——
    // 有号直呼，无号开工+传话一体（owner「找不到会话就直接开新会话，新 id 关联回项目」）。
    const project = text(body.project, "project", 400);
    if ("error" in project) return failure("validation_error", project.error, 422);
    if (project.value && deps.phonebook) {
      const entry = deps.phonebook.resolve(project.value);
      if (!entry) return failure("project_not_found", `电话簿里没有项目 ${project.value}——告诉管家它的路径，或先登记。`, 404);
      const engine = deps.defaultEngine?.() ?? entry.engine;
      // 换运营商就换号（spec 管家电话簿）：簿上的活号码是旧引擎的，不沿用——重开取新号。
      if (entry.sessionId && entry.engine === engine) {
        const told = await deps.tell({ session: entry.sessionId, host: entry.engine, ...(requirement.value ? { requirement: requirement.value } : {}), words: words.value, idempotency_key: key });
        if (requirement.value) audit(requirement.value, `转达：${short(words.value, 80)}`, entry.path, eventId);
        const tid = "thread_id" in told && typeof told.thread_id === "string" ? told.thread_id : undefined;
        deps.onTold?.({ thread: tid, requirement: requirement.value ?? undefined });
        return told;
      }
      // 无号（或主人换了引擎）：开工+传话一体——话随开工带上，开完新号记回电话簿（由 session.started 落账后同步）。
      const launched = await deps.launch({ agent: engine, folder: entry.path, ...(requirement.value ? { requirement: requirement.value } : {}), words: words.value, idempotency_key: key });
      if (requirement.value) audit(requirement.value, `项目无活号码，管家直接开工：${short(words.value, 80)}`, entry.path, eventId);
      return { ok: launched.ok, launched: true, ...(launched.ok ? {} : { error: launched.error, code: "launch_failed" }) } as unknown as ButlerActionOutcome;
    }
    if (!session.value && !thread.value && !requirement.value) {
      return failure("target_required", "转达要有目标：requirement、thread 或 session 至少一个。", 422);
    }
    const outcome = await deps.tell({
      ...(session.value ? { session: session.value } : {}),
      ...(host.value ? { host: host.value } : {}),
      ...(requirement.value ? { requirement: requirement.value } : {}),
      ...(thread.value ? { thread: thread.value } : {}),
      words: words.value,
      idempotency_key: key,
    });
    if (!outcome.ok) return outcome;
    const where = outcome.thread_id ?? thread.value;
    const woke = outcome.wake ? "（会话没在线，已让它重新醒来）" : "";
    if (requirement.value) audit(requirement.value, `转达${woke}：${short(words.value, 80)}`, where || null, eventId);
    else recordAction({ summary: `管家转达${woke}：${short(words.value, 80)}`, subject: { ...(where ? { thread: where } : {}), ...(outcome.session ? { session: outcome.session } : {}) }, dedupe: `butler:tell:${key}` });
    // 投递看门狗挂点（owner 2026-12-06「投递≠开工,我睁眼瞎几分钟到几小时」）:转达成功
    // 不等于开工——调用方据此挂 N 分钟核验。
    deps.onTold?.({ thread: where ?? undefined, requirement: requirement.value ?? undefined });
    return outcome;
  };

  interface StopPayload {
    session?: string;
    host?: string;
    requirement?: string;
    thread?: string;
    idempotency_key: string;
  }

  /** A stop request as the approval card shows it: what will be interrupted. */
  const prepareStop = (body: Record<string, unknown>, key: string, eventId: string | null): PreparedApproval | { error: Extract<ButlerActionOutcome, { ok: false }> } => {
    const requirement = text(body.requirement, "requirement", 100);
    if ("error" in requirement) return { error: failure("validation_error", requirement.error, 422) };
    const closed = requirement.value ? cardWritesOpen(requirement.value) : null;
    if (closed) return { error: closed as Extract<ButlerActionOutcome, { ok: false }> };
    const session = text(body.session, "session", 200);
    if ("error" in session) return { error: failure("validation_error", session.error, 422) };
    const host = text(body.host, "host", 64);
    if ("error" in host) return { error: failure("validation_error", host.error, 422) };
    const thread = text(body.thread, "thread", 100);
    if ("error" in thread) return { error: failure("validation_error", thread.error, 422) };
    if (!session.value && !thread.value && !requirement.value) {
      return { error: failure("target_required", "停止要有目标：requirement、thread 或 session 至少一个。", 422) };
    }
    const record = requirement.value ? deps.requirements.get(requirement.value)?.requirement ?? null : null;
    const card = record ? deps.requirements.card?.(record.id) ?? renderRequirementCard(record) : undefined;
    const detail: Record<string, unknown> = {
      ...(requirement.value ? { requirement: requirement.value } : {}),
      ...(thread.value ? { thread: thread.value } : {}),
      ...(session.value ? { session: session.value } : {}),
      ...(card ? { card } : {}),
      ...(eventId ? { event_id: eventId } : {}),
    };
    return {
      payload: {
        ...(session.value ? { session: session.value } : {}),
        ...(host.value ? { host: host.value } : {}),
        ...(requirement.value ? { requirement: requirement.value } : {}),
        ...(thread.value ? { thread: thread.value } : {}),
        idempotency_key: key,
      },
      title: `停止会话${record ? `（${record.title}）` : ""}`,
      summary: record ? `《${record.title}》` : session.value ? `会话 ${session.value}` : thread.value ? `线程 ${thread.value}` : "停止当前回合",
      detail,
    };
  };

  const executeStop = async (payload: StopPayload, meta: { approved?: boolean; eventId?: string | null; idempotencyKey?: string }): Promise<ButlerActionOutcome> => {
    const outcome = await deps.stop({
      ...(payload.session ? { session: payload.session } : {}),
      ...(payload.host ? { host: payload.host } : {}),
      ...(payload.requirement ? { requirement: payload.requirement } : {}),
      ...(payload.thread ? { thread: payload.thread } : {}),
    });
    if (!outcome.ok) return outcome;
    const where = outcome.thread_id ?? payload.thread;
    if (payload.requirement) audit(payload.requirement, `打断已送出（会话下一次轮询时停下）${meta.approved ? "（主人批准）" : ""}`, where || null, meta.eventId ?? null);
    else recordAction({ summary: "管家让会话停下了", subject: { ...(where ? { thread: where } : {}), ...(outcome.session ? { session: outcome.session } : {}) }, dedupe: `butler:stop:${meta.idempotencyKey ?? payload.idempotency_key}` });
    const result: ButlerActionOutcome = { ...outcome, ...(payload.requirement ? { requirement_id: payload.requirement } : {}) };
    remember(meta.idempotencyKey ?? payload.idempotency_key, "stop-session", result);
    return result;
  };

  const remind = (body: Record<string, unknown>, eventId: string | null): ButlerActionOutcome => {
    const requirement = text(body.requirement, "requirement", 100);
    if ("error" in requirement) return failure("validation_error", requirement.error, 422);
    const textValue = text(body.text ?? body.words, "text", 500, true);
    if ("error" in textValue) return failure("validation_error", textValue.error, 422);
    const thread = text(body.thread, "thread", 100);
    if ("error" in thread) return failure("validation_error", thread.error, 422);
    if (requirement.value) {
      if (!deps.requirementsOn) return failure("requirements_off", "工坊的需求面板关着，没有可写的需求。", 409);
      if (!deps.requirements.get(requirement.value)) return failure("requirement_not_found", `没有需求 ${requirement.value}。`, 404);
      audit(requirement.value, `提醒：${textValue.value}`, thread.value || null, eventId);
    } else {
      recordAction({ summary: `管家提醒：${short(textValue.value, 80)}`, subject: { ...(thread.value ? { thread: thread.value } : {}) }, dedupe: `butler:remind:${short(textValue.value, 80)}` });
    }
    return { ok: true };
  };

  const approvalResponse = (prior: { id: string; status: string; result: { ok: boolean; requirement_id?: string; thread_id?: string; message_id?: string; session?: string; warnings?: string[]; error?: string; code?: string } | null }, action: string): Response => {
    const base = { action, approval_id: prior.id, replayed: true };
    if (prior.status === "pending") return answer({ ok: false, code: "pending_approval", error: "还在等主人批准。", ...base, status: "pending" }, 202);
    if (prior.status === "denied") return answer({ ok: false, code: "approval_denied", error: "主人拒绝了这次操作。", ...base, status: "denied" }, 403);
    if (prior.status === "ignored") return answer({ ok: false, code: "approval_ignored", error: "主人忽略了这次审批。", ...base, status: "ignored" }, 403);
    if (prior.status === "failed") return answer({ ok: false, code: "approval_failed", error: prior.result?.error ?? "执行失败。", ...base, status: "failed" }, 502);
    if (prior.result?.ok) return answer({ ...prior.result, ...base }, 200);
    return answer({ ok: false, code: "approval_failed", error: "审批记录没有结果。", ...base }, 502);
  };

  const run = async (action: ButlerActionName, body: Record<string, unknown>, key: string, eventId: string | null): Promise<ButlerActionOutcome> => {
    switch (action) {
      case "tell-session":
        return await traceAction(action, body, eventId, () => tellSession(body, key, eventId));
      case "remind":
        return await traceAction(action, body, eventId, () => remind(body, eventId));
      case "request-review":
        return requestReview(body, key, eventId);
      default:
        return failure("unsupported", `${action} 走审批通道，不在这里直接执行。`, 400);
    }
  };

  const executeAction = async (action: ButlerActionName, payload: Record<string, unknown>, meta: { approved?: boolean; eventId?: string | null; idempotencyKey?: string; note?: string | null }): Promise<ButlerActionOutcome> => {
    if (action === "create-requirement") return await traceAction(action, payload, meta.eventId ?? null, () => executeCreate(payload as unknown as CardPayload, meta));
    if (action === "update-requirement") return await traceAction(action, payload, meta.eventId ?? null, () => executeUpdate(payload as unknown as UpdatePayload, meta));
    if (action === "launch-session") return await traceAction(action, payload, meta.eventId ?? null, () => executeLaunch(payload as unknown as LaunchPayload, meta));
    if (action === "set-stage") return await traceAction(action, payload, meta.eventId ?? null, () => executeSetStage(payload as unknown as { requirement: string; stage: string; idempotency_key: string }, meta));
    if (action === "set-automation") return await traceAction(action, payload, meta.eventId ?? null, () => executeSetAutomation(payload as unknown as { requirement: string; mode: "auto" | "review"; idempotency_key: string }, meta));
    if (action === "review-verdict") return await traceAction(action, payload, meta.eventId ?? null, () => executeReviewVerdict(payload as unknown as { review_id: string; decision: string; feedback?: string }, meta));
    if (action === "escalate-blocker") return await traceAction(action, payload, meta.eventId ?? null, () => executeEscalateBlocker(payload as unknown as { requirement: string; reason: string }, meta));
    if (action === "annotate-deliverable") return await traceAction(action, payload, meta.eventId ?? null, () => executeAnnotateDeliverable(payload as unknown as { requirement: string; kind: string; ref: string; title?: string }, meta));
    if (action === "request-review") return await traceAction(action, payload, meta.eventId ?? null, () => executeRequestReview(payload as unknown as { requirement: string; deliverable: string; idempotency_key: string }, { ...meta, approved: meta.approved ?? true }));
    if (action === "stop-session") return await traceAction(action, payload, meta.eventId ?? null, () => executeStop(payload as unknown as StopPayload, meta));
    if (action === "register-project") return await traceAction(action, payload, meta.eventId ?? null, () => executeRegisterProject(payload as unknown as { name: string; path: string; idempotency_key: string }, meta));
    if (action === "record-review") return await traceAction(action, payload, meta.eventId ?? null, () => executeRecordReview(payload as unknown as { requirement: string; decision: string; why?: string; checkpoint?: string; idempotency_key: string }, meta));
    if (action === "record-change") return await traceAction(action, payload, meta.eventId ?? null, () => executeRecordChange(payload as unknown as { requirement: string; source: string; what: string; sections?: string; basis?: string; idempotency_key: string }, meta));
    if (action === "register-panel") return await traceAction(action, payload, meta.eventId ?? null, () => executeRegisterPanel(payload as unknown as { requirement: string; html: unknown; summary?: string; idempotency_key?: string }, meta));
    if (action === "remove-panel") return await traceAction(action, payload, meta.eventId ?? null, () => executeRemovePanel(payload as unknown as { requirement: string; idempotency_key?: string }, meta));
    return failure("unsupported", `审批执行暂不支持 ${action}。`, 400);
  };

  return {
    async route(req, url) {
      if (url.pathname !== "/api/inbox/butler/act") return null;
      if (req.method !== "POST") return answer({ error: "Use POST.", code: "method" }, 405);
      // The butler's own curl (no browser headers) and the Inbox window pass; another
      // site's page (Sec-Fetch-Site: cross-site/same-site, or a foreign Origin) does not.
      if (isCrossSiteRequest(req)) return answer(INBOX_CROSS_SITE_BODY, 403);
      let body: Record<string, unknown>;
      try {
        // Windows 上模型用 curl 发中文时，命令行编码可能是 GBK（cmd 的代码页），UTF-8 严格解码会失败；
        // 直接把字节当 UTF-8 解会把中文全变成 U+FFFD（现场 2026-11-27：审批卡「要说的话」乱码）。
        // 先严格试 UTF-8，失败再按 GBK 解一次——同一份 JSON 两种编码都能落地。
        const bytes = new Uint8Array(await req.arrayBuffer());
        let text: string;
        try {
          text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
        } catch {
          text = new TextDecoder("gbk").decode(bytes);
        }
        const parsed = JSON.parse(text) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return answer({ error: "body: a JSON object.", code: "validation_error" }, 422);
        body = parsed as Record<string, unknown>;
      } catch {
        return answer({ error: "body: a JSON object.", code: "validation_error" }, 422);
      }
      const action = body.action;
      if (typeof action !== "string" || !(ACTION_NAMES as readonly string[]).includes(action)) {
        return answer({ error: `action: one of ${ACTION_NAMES.join(", ")}.`, code: "validation_error" }, 422);
      }
      const keyValue = text(body.idempotency_key, "idempotency_key", 200, true);
      if ("error" in keyValue) return answer({ error: keyValue.error, code: "validation_error" }, 422);
      const key = keyValue.value;
      const eventId = text(body.event_id, "event_id", 100);
      const event = "error" in eventId ? null : eventId.value || null;

      const prior = priorOf(key);
      if (prior) {
        if (prior.action !== action) return answer({ error: `这个 idempotency_key 已经用于 ${prior.action}，不能再用于 ${action}。`, code: "idempotency_conflict" }, 409);
        return answer({ ...prior.outcome, action, replayed: true });
      }

      const name = action as ButlerActionName;
      if (name === "create-requirement" || name === "update-requirement" || name === "launch-session" || name === "stop-session" || name === "set-stage" || name === "set-automation" || name === "annotate-deliverable" || name === "register-project" || name === "record-review" || name === "record-change" || name === "register-panel" || name === "remove-panel") {
        const prepared = name === "create-requirement" ? prepareCreate(body, key, event) : name === "update-requirement" ? prepareUpdate(body, key, event) : name === "launch-session" ? prepareLaunch(body, key, event) : name === "set-stage" ? prepareSetStage(body, key, event) : name === "set-automation" ? prepareSetAutomation(body, key, event) : name === "annotate-deliverable" ? prepareAnnotateDeliverable(body, key, event) : name === "register-project" ? prepareRegisterProject(body, key, event) : name === "record-review" ? prepareRecordReview(body, key, event) : name === "record-change" ? prepareRecordChange(body, key, event) : name === "register-panel" ? preparePanel(body, key, event, "register-panel") : name === "remove-panel" ? preparePanel(body, key, event, "remove-panel") : prepareStop(body, key, event);
        if ("error" in prepared) return answer({ ...prepared.error, action: name, replayed: false }, prepared.error.status ?? 400);
        // 同材料已登记（dev 2026-12-15）：annotate-deliverable 复用既有交付物，不建第二张卡/第二张送审单。
        if (name === "annotate-deliverable") {
          const annotate = prepared.payload as { requirement: string; kind: string; ref: string };
          const same = sameDeliverableOf(annotate.requirement, annotate.kind, annotate.ref).existing;
          if (same) {
            const outcome = await executeAction("annotate-deliverable", prepared.payload as Record<string, unknown>, { approved: false, eventId: event, idempotencyKey: key });
            return answer({ ...outcome, action: name, replayed: true, message: `同材料已登记，复用现有交付物 ${same.id}。` }, outcome.ok ? 200 : outcome.status ?? 400);
          }
        }
        if (deps.approvals) {
          const existing = deps.approvals.byKey(key);
          // 待审稿刷新（owner 2026-11-30「主人没批之前管家都可以改」）：同 key 重发 =
          // 用新稿覆盖还在等批准的那张——审批里永远看到最新版；已裁决的不可变。
          const preparedReq = typeof (prepared.detail as { requirement?: unknown } | undefined)?.requirement === "string" ? (prepared.detail as { requirement: string }).requirement : null;
          if (existing && existing.status === "pending" && (name === "create-requirement" || name === "update-requirement")) {
            const refreshed = deps.approvals.refresh?.(key, { title: prepared.title, summary: prepared.summary, detail: prepared.detail, payload: prepared.payload as Record<string, unknown> });
            // 行为 trace：重发要么刷新了稿、要么被挡，都得留痕——不然「说重发了」查无实据（现场 2026-11-30）。
            butlerTraceOf(deps.dir).append({ at: iso(), type: "action", subtype: name, summary: `${name}：重发${refreshed ? "已刷新待审稿" : "未刷新（非待审或通道不支持）"}`, detail: key, outcome: refreshed ? "pending" : "replayed", ...(preparedReq ? { refs: { requirement: preparedReq } } : {}) });
          } else if (existing) {
            butlerTraceOf(deps.dir).append({ at: iso(), type: "action", subtype: name, summary: `${name}：重放被挡（${existing.status}）`, detail: key, outcome: "replayed", ...(preparedReq ? { refs: { requirement: preparedReq } } : {}) });
          }
          if (existing) return approvalResponse(existing, name);
          // 同目标防重（dev 2026-12-15）：同类审批已在等主人（同需求改卡 / 同标题建卡 /
          // 同一会话停止）→ 刷新那张待批的内容，不再叠一张（换 key 重发也不例外）。
          const target = pendingTargetOf(name, prepared.payload as Record<string, unknown>);
          if (target && deps.approvals.list) {
            const duplicate = deps.approvals.list().pending.find((entry) => entry.action === name && entry.idempotency_key !== key && pendingTargetOf(entry.action, entry.payload) === target);
            if (duplicate) {
              const refreshed = duplicate.idempotency_key
                ? (deps.approvals.refresh?.(duplicate.idempotency_key, {
                    title: prepared.title,
                    summary: prepared.summary,
                    detail: prepared.detail,
                    payload: { ...(prepared.payload as Record<string, unknown>), idempotency_key: duplicate.idempotency_key },
                  }) ?? false)
                : false;
              butlerTraceOf(deps.dir).append({ at: iso(), type: "action", summary: `${name}：同目标已有待批（${duplicate.id}），${refreshed ? "已刷新为最新内容" : "不重复入队"}`, detail: key, outcome: "pending" });
              return answer(
                {
                  ok: false,
                  code: "pending_approval",
                  error: `同类审批已在等主人（${duplicate.title ?? duplicate.id}），已${refreshed ? "更新为" : "沿用"}最新内容。`,
                  action: name,
                  approval_id: duplicate.id,
                  status: "pending",
                  replayed: true,
                },
                202,
              );
            }
          }
          // 自动档直落（owner 2026-12-31 自动档 spec）：需求在 auto 档时，该需求的机械动作
          // 免主人审批（审批闸被需求档位旁路）。永不旁路：set-automation（拨案权只归主人）、
          // update-requirement（改卡内容——包括改「验收标准」自己给自己换标尺——仍要主人批）、
          // request-review（不在本 prepare 链里，天然不受影响）。准备链里无需求归属的动作
          // preparedReq 为 null，自然不旁路。
          const autoByMode = preparedReq !== null
            && name !== "set-automation"
            && name !== "update-requirement"
            && deps.requirements.get(preparedReq)?.requirement.mode === "auto";
          if (autoByMode && !deps.approvals.auto(name)) {
            butlerTraceOf(deps.dir).append({
              at: iso(),
              type: "action",
              subtype: name,
              summary: `${name}：自动档直落（需求 ${preparedReq} 在 auto，免主人审批）`,
              detail: key,
              outcome: "ok",
              ...(event ? { cause: event } : {}),
              ...(preparedReq ? { refs: { requirement: preparedReq } } : {}),
            });
          }
          if (!deps.approvals.auto(name) && !autoByMode) {
            const approval = deps.approvals.request({
              action: name,
              title: prepared.title,
              summary: prepared.summary,
              detail: prepared.detail,
              payload: prepared.payload as Record<string, unknown>,
              idempotency_key: key,
              event_id: event,
            });
            // 行为 trace：提交审批本身也要留痕（现场 2026-11-30：送审没记录，主人以为的
            // 重发和真实的提交对不上账）。
            butlerTraceOf(deps.dir).append({
              at: iso(),
              type: "action",
              subtype: name,
              summary: `${name}：提交审批（待主人裁决）`,
              detail: key,
              outcome: "pending",
              ...(event ? { cause: event } : {}),
              ...(preparedReq ? { refs: { requirement: preparedReq } } : {}),
            });
            return answer(
              {
                ok: false,
                code: "pending_approval",
                error: "已送到管家页的审批，等主人批准。",
                action: name,
                approval_id: approval.id,
                status: "pending",
                ...("warnings" in prepared && prepared.warnings.length > 0 ? { warnings: prepared.warnings } : {}),
                replayed: false,
              },
              202,
            );
          }
        }
        const outcome = await executeAction(name, prepared.payload as Record<string, unknown>, { approved: false, eventId: event, idempotencyKey: key });
        return answer({ ...outcome, action: name, replayed: false }, outcome.ok ? 200 : outcome.status ?? 400);
      }

      let outcome: ButlerActionOutcome;
      try {
        outcome = await run(name, body, key, event);
      } catch (error) {
        outcome = failure("action_failed", error instanceof Error ? error.message : String(error), 500);
      }
      if (outcome.ok) remember(key, name, outcome);
      return answer({ ...outcome, action: name, replayed: false }, outcome.ok ? 200 : outcome.status ?? 400);
    },

    publish(port) {
      // The butler reads this file to find the channel; a stale file would curl a dead port, so it
      // is written for this run and removed when the Inbox stops.
      writeJson(hintPath, { v: 1, url: `http://127.0.0.1:${port}/api/inbox/butler/act`, pid: process.pid, at: iso() });
    },

    stop() {
      try {
        rmSync(hintPath, { force: true });
      } catch {
        // Already gone.
      }
    },

    preferences() {
      return readButlerPreferences(deps.dir).l3;
    },

    async execute(action, payload, meta) {
      return executeAction(action, payload, meta);
    },
  };
}
