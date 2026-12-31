/**
 * 管家审批（doc/管家审批与需求卡-方案.html）：the switch + the one place where a
 * butler action waits for the owner. Phase 1 gates `create-requirement`; launch/stop
 * keep the M2 conversational L3 until they move here in Phase 2.
 *
 *   GET  /api/inbox/butler/approvals            the window's list + the auto switches
 *   POST /api/inbox/butler/approvals/:id/decide  { decision: 'approve'|'deny', always?, note? }
 *   POST /api/inbox/butler/approvals/settings    { action, mode: 'ask'|'auto' }
 *
 * The window only (same origin; writes carry the page's serverSession). The stored
 * `payload` is the action body and never leaves this file; the window gets `detail`
 * (the card document and context names). Approving executes the action through the
 * same executor the action channel uses, then records a butler event with the result,
 * so the butler can report truthfully instead of guessing.
 *
 * The records live in `<dataDir>/approvals.json` (0600), apart from the event log and
 * the MCP surface; the switches live in `~/plannotator-butler/preferences.json`.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ulid } from "@plannotator/core/inbox-types";
import { checkServerSession, INBOX_SERVER_SESSION_MISMATCH_ERROR, serverSessionMismatchBody } from "@plannotator/core/server-session";
import { butlerAuto, setButlerAuto } from "./inbox-butler-preferences";
import type { ButlerEvent } from "./inbox-butler-events";

export type InboxApprovalAction = "create-requirement" | "update-requirement" | "launch-session" | "stop-session" | "set-stage" | "set-automation" | "request-review" | "annotate-deliverable" | "register-project" | "record-review" | "record-change" | "register-panel" | "remove-panel";
export type InboxApprovalStatus = "pending" | "approved" | "denied" | "failed" | "ignored";

/** What the executor answers; only this reaches the approval record and the window. */
export interface InboxApprovalResult {
  ok: boolean;
  requirement_id?: string;
  thread_id?: string;
  message_id?: string;
  session?: string;
  warnings?: string[];
  archived?: boolean;
  released?: number;
  stopped?: number;
  error?: string;
  code?: string;
}

/** What the owner sees: the document and the references, never the raw payload. */
export interface InboxApprovalDetail {
  requirement?: string;
  thread?: string;
  event_id?: string;
  /** The complete requirement-card document as Markdown (the same renderer as the session). */
  card?: string;
  contexts?: { kind: string; name: string }[];
  /** 归档：the sessions that will be released. */
  released?: number;
  /** Missing card sections, or other advice; never blocks the approval. */
  warnings?: string[];
  project_id?: string;
  project_name?: string;
  project_root?: string;
  /** request-review：交付物 id / 种类 / 引用路径（审阅卡与服务端销账用）。 */
  deliverable?: string;
  kind?: string;
  ref?: string;
  folder?: string;
  agent?: string;
  session?: string;
  words?: string;
}

export interface InboxApproval {
  id: string;
  kind: "butler-action";
  action: InboxApprovalAction;
  status: InboxApprovalStatus;
  /** 「管家想建一张需求卡」 */
  title: string;
  /** One line for the face of the card. */
  summary: string;
  detail: InboxApprovalDetail;
  /** Server-only action body (paths, words); never sent to the window. */
  payload: Record<string, unknown>;
  idempotency_key: string;
  requested_at: string;
  decided_at: string | null;
  result: InboxApprovalResult | null;
  note: string | null;
}

export interface InboxApprovalRequest {
  action: InboxApprovalAction;
  title: string;
  summary: string;
  detail: InboxApprovalDetail;
  payload: Record<string, unknown>;
  idempotency_key: string;
  event_id: string | null;
}

export interface InboxApprovals {
  readonly request: (input: InboxApprovalRequest) => InboxApproval;
  /** The approval a key already made (pending or decided), for the action channel's replay. */
  readonly byKey: (key: string) => InboxApproval | null;
  /** 待审稿刷新：同 key 重发的新 title/summary/detail 覆盖还在等批准的那张；已裁决的返回 false。 */
  readonly refresh: (key: string, patch: { title: string; summary: string; detail: Record<string, unknown> }) => boolean;
  /** 评审页裁决销账（owner 2026-11-30 审阅按钮流程）：主人在 annotator 里提交批准/退回后，
   *  对应的待审 request-review 单自动销账（verdict 即决定，不再重复点批准）。 */
  readonly resolveRequestReview: (deliverableId: string, approved: boolean, note?: string | null) => boolean;
  /** 需求归档销账（owner 2026-12-06「归档了，但归档需求的审批还在」）：需求被主人亲手
   *  归档后，它名下所有待批单随之作废——全部销掉（记已拒+作废注记），孤儿单绝根。 */
  readonly resolveByRequirement: (requirementId: string, note?: string | null) => number;
  readonly auto: (action: string) => boolean;
  readonly setAuto: (action: string, on: boolean) => void;
  readonly list: () => { pending: InboxApproval[]; decided: InboxApproval[]; auto: Record<string, boolean> };
  /** 服务端内部的待批视图（带 payload）：同交付物防重挂用（owner 2026-12-05 现场修复）。 */
  readonly pendingForGate: () => { pending: { id: string; action: string; payload: Record<string, unknown> }[] };
  readonly decide: (id: string, decision: "approve" | "deny" | "ignore", options?: { always?: boolean; note?: string | null; project_id?: string | null; agent?: string | null }) => Promise<{ ok: true; approval: InboxApproval } | { ok: false; code: string; error: string }>;
  /** Retry an approval that was approved but never executed (a daemon crash between the mark and the call). */
  readonly resume: () => Promise<void>;
  /** 清空全部审批单（挂单与已决；owner 2026-12-04「我把管家所有的信息都清除了，审批还在」
   *  ——数据管理的「全部清空」要连审批一起清，待审批不该在一片空白里还挂着）。 */
  readonly clear: () => void;
  /** The routes above. */
  readonly route: (req: Request, url: URL) => Promise<Response | null>;
  readonly onChange: (listener: () => void) => () => void;
}

export interface InboxApprovalOptions {
  dataDir: string;
  /** The butler folder: preferences.json's auto switches. */
  butlerDir: string;
  serverSession: string;
  execute: (action: InboxApprovalAction, payload: Record<string, unknown>, meta: { approved: boolean; approvalId: string; eventId: string | null; idempotencyKey: string; note?: string | null }) => Promise<InboxApprovalResult>;
  recordEvent: (event: ButlerEvent) => void;
  /** 主人忽略了一次审批（不批准也不退回）：把「已忽略」写进需求历史，让上下文/台账知道翻篇。 */
  onIgnored?: (approval: InboxApproval) => void;
  now?: () => number;
}

interface ApprovalsFile {
  v: 1;
  approvals: InboxApproval[];
}

const APPROVALS_KEEP_DECIDED = 60;

function iso(now: () => number): string {
  return new Date(now()).toISOString();
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" },
  });
}

/** The window's copy of a record: no payload, ever. */
function publicApproval(approval: InboxApproval): Omit<InboxApproval, "payload"> {
  const { payload: _payload, ...rest } = approval;
  return rest;
}

export function createInboxApprovals(options: InboxApprovalOptions): InboxApprovals {
  const now = options.now ?? Date.now;
  const filePath = join(options.dataDir, "approvals.json");
  const listeners = new Set<() => void>();

  const load = (): ApprovalsFile => {
    try {
      const parsed = JSON.parse(readFileSync(filePath, "utf8")) as Partial<ApprovalsFile>;
      const approvals = Array.isArray(parsed.approvals) ? parsed.approvals.filter((entry): entry is InboxApproval => !!entry && typeof entry.id === "string" && typeof entry.action === "string") : [];
      return { v: 1, approvals };
    } catch {
      return { v: 1, approvals: [] };
    }
  };
  let file = load();

  const save = () => {
    // Pending always stays; decided history is a short recent window, not a log.
    const pending = file.approvals.filter((entry) => entry.status === "pending");
    const decided = file.approvals
      .filter((entry) => entry.status !== "pending")
      .sort((a, b) => (a.decided_at ?? a.requested_at).localeCompare(b.decided_at ?? b.requested_at))
      .slice(-APPROVALS_KEEP_DECIDED);
    file = { v: 1, approvals: [...pending, ...decided] };
    try {
      mkdirSync(join(filePath, ".."), { recursive: true, mode: 0o700 });
      const staged = `${filePath}.tmp`;
      writeFileSync(staged, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
      renameSync(staged, filePath);
    } catch {
      // The in-memory record still answers; the next decision tries again.
    }
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // A listener's failure never fails a decision.
      }
    }
  };

  const find = (id: string): InboxApproval | null => file.approvals.find((entry) => entry.id === id) ?? null;

  const byKey = (key: string): InboxApproval | null => {
    const wanted = key.trim();
    if (!wanted) return null;
    return file.approvals.find((entry) => entry.idempotency_key === wanted) ?? null;
  };

  /** 待审稿的刷新（owner 2026-11-30「主人没批之前管家都可以改」）：同 key 重发时，
   *  用新准备的 title/summary/detail 覆盖**还在等批准**的那张——审批里看到的永远是
   *  最新稿。已裁决的（approved/denied）不可变：重放照旧返回原结果。 */
  /** 评审页裁决销账（owner 2026-11-30 审阅按钮流程）：主人在 annotator 里提交批准/退回后，
   *  对应的待审 request-review 单自动销账——verdict 即决定，不再重复点批准。
   *  **全部匹配一起销**（owner 2026-12-05 现场：重复挂单年代 find 只清第一张，第二张漏网
   *  挂在已归档需求上）。没有匹配的待审单（已销/从未挂）返回 false，安静。 */
  const resolveRequestReview = (deliverableId: string, approved: boolean, note?: string | null): boolean => {
    const matching = file.approvals.filter(
      (item) => item.status === "pending" && item.action === "request-review" && (item.payload as { deliverable?: string } | undefined)?.deliverable === deliverableId,
    );
    if (matching.length === 0) return false;
    for (const entry of matching) {
      entry.status = approved ? "approved" : "denied";
      entry.result = { ok: true, requirement_id: entry.detail?.requirement ?? undefined };
      entry.decided_at = new Date().toISOString();
      recordDecision(entry, approved ? "butler.action.approved" : "butler.action.denied", `主人在评审页裁决了：${entry.title}${note ? `（${note}）` : ""}`);
    }
    save();
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // 面板刷新失败不影响销账。
      }
    }
    return true;
  };

  /** 需求归档销账（owner 2026-12-06）：某需求被主人亲手归档后，名下所有待批单
   *  （request-review 等）随之作废——记「已拒 + 作废注记」（审批模型没有「作废」态,
   *  注记说明真相）。返回销掉的张数。 */
  const resolveByRequirement = (requirementId: string, note?: string | null): number => {
    const matching = file.approvals.filter(
      (item) => item.status === "pending" && item.detail?.requirement === requirementId,
    );
    if (matching.length === 0) return 0;
    for (const entry of matching) {
      entry.status = "denied";
      entry.note = `需求已归档（主人亲手），本单随之作废${note ? `（${note}）` : ""}`;
      entry.result = { ok: true, requirement_id: entry.detail?.requirement ?? undefined };
      entry.decided_at = new Date().toISOString();
      recordDecision(entry, "butler.action.denied", entry.note);
    }
    save();
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // 面板刷新失败不影响销账。
      }
    }
    return matching.length;
  };

  const refresh = (key: string, patch: { title: string; summary: string; detail: Record<string, unknown>; payload?: Record<string, unknown> }): boolean => {
    const wanted = key.trim();
    if (!wanted) return false;
    const entry = file.approvals.find((item) => item.idempotency_key === wanted);
    if (!entry || entry.status !== "pending") return false;
    entry.title = patch.title;
    entry.summary = patch.summary;
    entry.detail = patch.detail;
    if (patch.payload) entry.payload = patch.payload;
    entry.requested_at = new Date().toISOString();
    save();
    return true;
  };

  const request = (input: InboxApprovalRequest): InboxApproval => {
    const existing = byKey(input.idempotency_key);
    if (existing) return existing;
    const approval: InboxApproval = {
      id: `apr_${ulid()}`,
      kind: "butler-action",
      action: input.action,
      status: "pending",
      title: input.title,
      summary: input.summary,
      detail: input.detail,
      payload: input.payload,
      idempotency_key: input.idempotency_key,
      requested_at: iso(now),
      decided_at: null,
      result: null,
      note: null,
    };
    file.approvals.push(approval);
    save();
    return approval;
  };

  const auto = (action: string): boolean => butlerAuto(options.butlerDir, action);

  const setAuto = (action: string, on: boolean) => {
    setButlerAuto(options.butlerDir, action, on);
    for (const listener of listeners) {
      try {
        listener();
      } catch {
        // See save().
      }
    }
  };

  const list = () => {
    const pending = file.approvals.filter((entry) => entry.status === "pending").sort((a, b) => b.requested_at.localeCompare(a.requested_at));
    const decided = file.approvals.filter((entry) => entry.status !== "pending").sort((a, b) => (b.decided_at ?? b.requested_at).localeCompare(a.decided_at ?? a.requested_at)).slice(0, 20);
    return {
      pending: pending.map(publicApproval) as InboxApproval[],
      decided: decided.map(publicApproval) as InboxApproval[],
      auto: {
        "create-requirement": butlerAuto(options.butlerDir, "create-requirement"),
        "update-requirement": butlerAuto(options.butlerDir, "update-requirement"),
        "launch-session": butlerAuto(options.butlerDir, "launch-session"),
        "stop-session": butlerAuto(options.butlerDir, "stop-session"),
        // set-stage / annotate-deliverable / register-project（owner 2026-12-04）：机械簿记类，
        // 默认直接允许——开关照常可关（spec 管家电话簿 Q4/US 2、管家工作流 §8）。
        "set-stage": butlerAuto(options.butlerDir, "set-stage"),
        "annotate-deliverable": butlerAuto(options.butlerDir, "annotate-deliverable"),
        // 面板动作（pluginize M0）：机械簿记类，默认直落——可再生、可移除，不值得每次审批。
        "register-panel": butlerAuto(options.butlerDir, "register-panel"),
        "remove-panel": butlerAuto(options.butlerDir, "remove-panel"),
        "register-project": butlerAuto(options.butlerDir, "register-project"),
        "record-review": butlerAuto(options.butlerDir, "record-review"),
        "record-change": butlerAuto(options.butlerDir, "record-change"),
      },
    };
  };

  /** 服务端内部的待批视图（owner 2026-12-05 现场修复：同交付物防重要读 payload）：
   *  带 payload——窗口的 list() 刻意剥掉载荷（安全决定），但管家动作层的防重比对
   *  `payload.deliverable`，没有载荷防重就是空转（现场 01:00：同一交付物两张待批）。 */
  const pendingForGate = () => ({
    pending: file.approvals
      .filter((entry) => entry.status === "pending")
      .sort((a, b) => b.requested_at.localeCompare(a.requested_at))
      .map((entry) => ({ id: entry.id, action: entry.action, payload: entry.payload, idempotency_key: entry.idempotency_key, detail: entry.detail, title: entry.title, requested_at: entry.requested_at })),
  });

  /** The event the butler receives after a decision — the loop's closing line. */
  const recordDecision = (approval: InboxApproval, kind: "butler.action.approved" | "butler.action.denied" | "butler.action.failed" | "butler.action.ignored", summary: string) => {
    const requirement = approval.result?.requirement_id ?? approval.detail.requirement;
    const thread = approval.result?.thread_id ?? approval.detail.thread;
    const session = approval.result?.session ?? approval.detail.session;
    try {
      options.recordEvent({
        id: `be_butler_approval_${approval.id}`,
        at: iso(now),
        domain: requirement ? "requirement" : session ? "session" : "thread",
        kind,
        subject: { ...(requirement ? { requirement } : {}), ...(thread ? { thread } : {}), ...(session ? { session } : {}) },
        actor: "butler",
        summary,
        dedupe: `butler:approval:${approval.id}`,
        level: "notify",
      });
    } catch {
      // The result is still in the approval record; the ledger is best effort here.
    }
  };

  /** 主人随批准/拒绝写的话：跟着决定事件送到管家，让它在下一步照着办。 */
  const noteSuffix = (approval: InboxApproval): string => (approval.note ? `（补充：${approval.note}）` : "");

  const execute = async (approval: InboxApproval): Promise<void> => {
    let result: InboxApprovalResult;
    try {
      result = await options.execute(approval.action, approval.payload, { approved: true, approvalId: approval.id, eventId: approval.detail.event_id ?? null, idempotencyKey: approval.idempotency_key });
    } catch (error) {
      result = { ok: false, code: "action_failed", error: error instanceof Error ? error.message : String(error) };
    }
    approval.result = result;
    approval.status = result.ok ? "approved" : "failed";
    approval.decided_at = approval.decided_at ?? iso(now);
    save();
    const title = approval.title;
    if (result.ok) {
      const extra = result.warnings && result.warnings.length > 0 ? `（注意：${result.warnings.join("；")}）` : "";
      recordDecision(approval, "butler.action.approved", `主人批准，管家完成了：${title}${extra}${noteSuffix(approval)}`);
    } else {
      recordDecision(approval, "butler.action.failed", `主人批准了，但执行失败：${title}（${result.error ?? result.code ?? "未知原因"}）${noteSuffix(approval)}`);
    }
  };

  const decide = async (id: string, decision: "approve" | "deny" | "ignore", settings: { always?: boolean; note?: string | null; project_id?: string | null; agent?: string | null } = {}): Promise<{ ok: true; approval: InboxApproval } | { ok: false; code: string; error: string }> => {
    const approval = find(id);
    if (!approval) return { ok: false, code: "approval_not_found", error: `没有审批 ${id}。` };
    if (approval.status !== "pending") return { ok: false, code: "already_decided", error: "这件事已经决定过了。" };
    approval.decided_at = iso(now);
    approval.note = typeof settings.note === "string" && settings.note.trim() ? settings.note.trim().slice(0, 500) : null;
    // 忽略本次审批（owner 2026-12-17）：不批准也不退回、不执行动作、不改交付物裁决，只把待批单从签字台移走。
    if (decision === "ignore") {
      approval.status = "ignored";
      approval.result = { ok: true, requirement_id: approval.detail?.requirement ?? undefined };
      try {
        options.onIgnored?.(approval);
      } catch {
        // 需求历史写失败不挡审批销账。
      }
      save();
      recordDecision(approval, "butler.action.ignored", `主人忽略了本次审批：${approval.title}${noteSuffix(approval)}`);
      return { ok: true, approval };
    }
    if (settings.always === true) setAuto(approval.action, true);
    // The owner may adjust the card's project at decision time (create or update).
    if ((approval.action === "create-requirement" || approval.action === "update-requirement") && settings.project_id !== undefined) {
      const projectId = typeof settings.project_id === "string" && settings.project_id.trim() ? settings.project_id.trim() : null;
      const payload = { ...approval.payload };
      if (projectId) payload.project_id = projectId;
      else delete payload.project_id;
      approval.payload = payload;
      approval.detail = { ...approval.detail, ...(projectId ? { project_id: projectId } : {}) };
    }
    // The card's launch agent, chosen in the approval card the same way (null: the launch names one).
    if ((approval.action === "create-requirement" || approval.action === "update-requirement") && settings.agent !== undefined) {
      const agent = typeof settings.agent === "string" && settings.agent.trim() ? settings.agent.trim().slice(0, 32) : null;
      const payload = { ...approval.payload };
      if (agent) payload.agent = agent;
      else delete payload.agent;
      approval.payload = payload;
      approval.detail = { ...approval.detail, ...(agent ? { agent } : {}) };
    }
    if (decision === "deny") {
      approval.status = "denied";
      approval.result = { ok: false, code: "denied", error: "主人拒绝了。" };
      // request-review 的拒绝 = 裁决退回（owner 2026-11-30 废弃流程；docstring 本就写着
      // 「退回执行 = 裁决退回」但 deny 分支从不执行——审阅待办与在办条目永远清不掉）。
      // 其余动作的拒绝维持不执行（拒绝建卡 = 不建，什么都不发生）。
      if (approval.action === "request-review") {
        try {
          await options.execute(approval.action, approval.payload, { approved: false, approvalId: approval.id, eventId: approval.detail.event_id ?? null, idempotencyKey: approval.idempotency_key, note: approval.note });
        } catch {
          // 执行失败不阻塞决定落账：verdict 缺失由主人在会话里另行处理。
        }
      }
      save();
      recordDecision(approval, "butler.action.denied", `主人拒绝了：${approval.title}${noteSuffix(approval)}`);
      return { ok: true, approval };
    }
    // Mark first, then execute: a second window's click finds a decided record, never a second run.
    approval.status = "approved";
    save();
    await execute(approval);
    return { ok: true, approval };
  };

  /** Resume approvals marked approved without a result (a crash between the mark and the call). */
  const resume = async () => {
    for (const approval of file.approvals.filter((entry) => entry.status === "approved" && entry.result === null)) {
      await execute(approval);
    }
  };

  const windowOnlyRead = (req: Request): boolean => req.headers.get("sec-fetch-site")?.trim().toLowerCase() === "same-origin";
  const windowWrite = (req: Request, body: Record<string, unknown>): Response | null => {
    if (req.headers.get("sec-fetch-site")?.trim().toLowerCase() !== "same-origin") {
      return json({ error: "审批只在本机窗口里操作。", code: "window_only" }, 403);
    }
    if (checkServerSession(body, options.serverSession) === "mismatch") return json(serverSessionMismatchBody(INBOX_SERVER_SESSION_MISMATCH_ERROR), 409);
    return null;
  };

  return {
    request,
    byKey,
    refresh,
    resolveRequestReview,
    resolveByRequirement,
    auto,
    setAuto,
    list,
    pendingForGate,
    clear() {
      file = { v: 1, approvals: [] };
      save();
      for (const listener of listeners) listener();
    },
    resume,
    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    decide,
    async route(req, url) {
      if (url.pathname === "/api/inbox/butler/approvals" && req.method === "GET") {
        if (!windowOnlyRead(req)) return json({ error: "审批只在本机窗口里读。", code: "window_only" }, 403);
        const { pending, decided, auto: switches } = list();
        return json({ approvals: { pending, decided }, auto: switches });
      }
      const decideMatch = /^\/api\/inbox\/butler\/approvals\/([A-Za-z0-9_]+)\/decide$/.exec(url.pathname);
      if (decideMatch && req.method === "POST") {
        let body: Record<string, unknown>;
        try {
          body = (await req.json()) as Record<string, unknown>;
        } catch {
          return json({ error: "body: a JSON object.", code: "validation_error" }, 422);
        }
        const refused = windowWrite(req, body);
        if (refused) return refused;
        const decision = body.decision === "approve" || body.decision === "deny" || body.decision === "ignore" ? body.decision : null;
        if (!decision) return json({ error: "decision: approve, deny or ignore.", code: "validation_error" }, 422);
        if (body.always !== undefined && typeof body.always !== "boolean") return json({ error: "always: a boolean.", code: "validation_error" }, 422);
        if (body.note !== undefined && body.note !== null && typeof body.note !== "string") return json({ error: "note: a string.", code: "validation_error" }, 422);
        if (body.project_id !== undefined && body.project_id !== null && typeof body.project_id !== "string") {
          return json({ error: "project_id: a project id, or null.", code: "validation_error" }, 422);
        }
        if (body.agent !== undefined && body.agent !== null && (typeof body.agent !== "string" || body.agent.trim().length === 0 || body.agent.length > 32)) {
          return json({ error: "agent: a launch agent id (at most 32 characters), or null.", code: "validation_error" }, 422);
        }
        const result = await decide(decideMatch[1]!, decision, {
          ...(body.always === true ? { always: true } : {}),
          ...(typeof body.note === "string" ? { note: body.note } : {}),
          ...(body.project_id !== undefined ? { project_id: body.project_id as string | null } : {}),
          ...(body.agent !== undefined ? { agent: body.agent as string | null } : {}),
        });
        if (!result.ok) {
          const status = result.code === "approval_not_found" ? 404 : 409;
          return json({ error: result.error, code: result.code }, status);
        }
        return json({ approval: publicApproval(result.approval) });
      }
      if (url.pathname === "/api/inbox/butler/approvals/settings" && req.method === "POST") {
        let body: Record<string, unknown>;
        try {
          body = (await req.json()) as Record<string, unknown>;
        } catch {
          return json({ error: "body: a JSON object.", code: "validation_error" }, 422);
        }
        const refused = windowWrite(req, body);
        if (refused) return refused;
        const action = body.action;
        if (action !== "create-requirement" && action !== "update-requirement" && action !== "launch-session" && action !== "stop-session" && action !== "set-stage" && action !== "set-automation" && action !== "annotate-deliverable" && action !== "register-project" && action !== "record-review" && action !== "record-change" && action !== "register-panel" && action !== "remove-panel") {
          return json({ error: "action: create-requirement, update-requirement, launch-session, stop-session, set-stage, annotate-deliverable or register-project.", code: "validation_error" }, 422);
        }
        if (body.mode !== "ask" && body.mode !== "auto") return json({ error: "mode: ask or auto.", code: "validation_error" }, 422);
        setAuto(action, body.mode === "auto");
        return json({ auto: list().auto });
      }
      return null;
    },
  };
}
