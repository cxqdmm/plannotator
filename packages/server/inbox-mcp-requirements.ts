/**
 * The workshop (需求) panel's `requirement` tool: the one-line calls an agent working a
 * requirement uses to keep it current — see what it is (get/mine), attach what it just
 * finished (deliver), and record a line of progress (progress). Stages move only by the
 * butler's judgment (its set-stage action) or the person's hand (the workshop's PATCH)
 * — owner 2026-12-06 第二程 阶段编排全量去自动化: no mechanical stage pushes, and the
 * agent's progress no longer carries one. A review verdict is recorded (已批准/已退回)
 * but never moves one.
 *
 * The agent never creates a requirement and never ties one to a thread: 立项与会话挂靠
 * are the person's moves, made in the workshop (a card-started session is tied on send
 * by the store). `create` and `link` were removed from the tool (owner decision,
 * req_01M81N2V88RZK9TX0T1VW0HHJW): an older client calling them gets the op-enum error
 * and nothing is written.
 *
 * Reached by the `plannotator_inbox` tool's action "requirement" (the Claude
 * Code mod, Pi, OpenCode), the stdio shim, and `plannotator requirement …`
 * (the CLI's thin client). Served only while the module is on (the store is
 * on the context only then).
 */

import type { McpServer } from "@modelcontextprotocol/server";
import * as z from "zod";
import { DELIVERABLE_KINDS, DELIVERABLE_KIND_LABELS, REQUIREMENT_CHECKPOINT_KINDS, REQUIREMENT_CHECKPOINT_LABELS, isRequirementCheckpointKind, requirementStageLabel, type DeliverableKind, type Requirement } from "@plannotator/core/requirements-types";
import { checkpointSummaryText } from "@plannotator/core/requirement-checkpoints";
import { InboxError } from "@plannotator/shared/inbox/schema";
import { RequirementStoreError, type RequirementStore } from "./requirements";
import { guarded, okComplete } from "./inbox-mcp-result";

export const INBOX_REQUIREMENT_OPS = ["mine", "get", "deliver", "progress", "checkpoint"] as const;
export type InboxRequirementOp = (typeof INBOX_REQUIREMENT_OPS)[number];

/** For raw MCP clients; the agent tool words its action line itself (INBOX_AGENT_ACTION_LEADS.requirement). */
export const REQUIREMENT_DESCRIPTION =
  'Work the person\'s requirements (the workshop board). Requirements are created and tied to threads by the person in the workshop — never by you. A feature the person asks for in a requirement\'s session stacks onto THAT requirement: deliver there, never ask for a new one. op: mine (the requirements of a thread you are in: thread_id; without one, every active requirement), get (one requirement: requirement — its stage, deliverables and their review verdicts), deliver (attach what you just finished to the requirement you are working — the one tied to this thread; mine with your thread_id lists it: kind one of design-doc, test-report, checklist, link, file, and ref — a path, URL or PR; a link ref is a full http(s) URL; a design-doc ref is the document itself, a .md/.markdown/.txt/.html path or URL you saved, NEVER a session id like pn-…: the review opens the document, so anything else is refused. A design-doc is a DECISION artifact the person must confirm before you continue — a plan, a design with real alternatives, acceptance criteria. Reference material they only need to read (analyses, inventories, how-things-work notes) is NOT a design-doc: send it as a link or file, or just say it in the thread), progress (record a line of progress: note — call it whenever a stretch of work is done; stages are NOT set here); checkpoint (auto-mode checkpoints: deposit the three required Markdown artifacts into the requirement — kind one of spec | self-test | standards, with path = the .md file in your project (relative to the project root or absolute) or content = the Markdown text. spec = the requirement spec written before coding (Markdown headings: scope, design, acceptance-criteria mapping, task breakdown); self-test = the Markdown list of self-test cases (case / steps / expected / actual / which acceptance item); standards = the dev-standards compliance checklist with evidence (lint, typecheck, test output, file locations). Auto-mode acceptance is blocked until the due checkpoints are delivered; the butler asks you for any missing one. Review-mode requirements accept checkpoints too but never require them). Stages: design, design-review, dev, qa, code-review, done. Workflow with the butler: the spec you write before coding is delivered as a design-doc (the butler relays it for review); when development is done, deliver a checklist — an acceptance list of checkable items the owner ticks through (not a test report). DELIVERY IS THE TOOL CALL, not words: saying 「已交付 SPEC.md」 in a thread message does NOT register a deliverable — the owner review and approval pipeline only sees what you deliver here, so always call deliver for anything awaiting the owner decision. Questions and blockers go to the butler in the thread; it answers what the card answers and escalates the rest. They move only by the butler (its set-stage action) or by the person in the workshop — never by you; a review verdict (已批准/已退回) is recorded but never moves one.';


/** One requirement as one line of text: every fact an agent acts on. */
export function requirementLineText(requirement: Requirement): string {
  const parts = [`- ${requirement.id}`, JSON.stringify(requirement.title), requirementStageLabel(requirement.stage)];
  if (requirement.threads.length > 0) parts.push(`threads ${requirement.threads.join(", ")}`);
  parts.push(`deliverables ${requirement.deliverables.length}`);
  return parts.join(" ");
}

/** One requirement as its full text answer: stage, threads, deliverables (with verdicts), notes. */
function requirementFullText(requirement: Requirement): string {
  const lines = [requirementLineText(requirement)];
  for (const deliverable of requirement.deliverables) {
    const verdict = deliverable.verdict === "approved" ? "（已批准）" : deliverable.verdict === "annotated" ? "（已退回）" : deliverable.verdict === "ignored" ? "（已忽略）" : "";
    const of = deliverable.thread ? `（会话 ${deliverable.thread}）` : "";
    lines.push(`- ${DELIVERABLE_KIND_LABELS[deliverable.kind]}: ${deliverable.title ?? deliverable.ref}${deliverable.title ? ` (${deliverable.ref})` : ""}${deliverable.by ? ` by ${deliverable.by}` : ""}${verdict}${of}`);
  }
  if (requirement.notes.trim()) lines.push(`备注: ${requirement.notes.length > 300 ? `${requirement.notes.slice(0, 300)}…` : requirement.notes}`);
  if (requirement.mode === "auto") lines.push(`自动档检查点：${checkpointSummaryText(requirement)}`);
  return lines.join("\n");
}

/** The `by` an author-recording call signs with: the agent's name, else null (the person). */
function authorOf(input: { agent_name?: string }): string | null {
  return typeof input.agent_name === "string" && input.agent_name.trim() ? input.agent_name.trim() : null;
}

async function runRequirementCall(context: { requirements?: RequirementStore }, input: Record<string, unknown>): Promise<{ text: string }> {
  const store = context.requirements;
  if (!store) return { text: "requirements_off: The person's workshop panel is off, so nothing was read or written." };
  const op = input.op as InboxRequirementOp;
  const requirementId = typeof input.requirement === "string" ? input.requirement : null;

  if (op === "mine") {
    const threadId = typeof input.thread_id === "string" && input.thread_id.trim() ? input.thread_id.trim() : null;
    const { requirements } = store.list(false);
    const mine = threadId ? requirements.filter((requirement) => requirement.threads.includes(threadId)) : requirements;
    if (mine.length === 0) return { text: threadId ? "No requirement is tied to that thread." : "No active requirements." };
    return { text: mine.slice(0, 20).map(requirementLineText).join("\n") + (mine.length > 20 ? `\n… and ${mine.length - 20} more` : "") };
  }
  if (!requirementId) return { text: "requirement: the requirement's id (req_…), for every op but mine." };
  const found = store.get(requirementId);
  if (!found) return { text: `No such requirement: ${requirementId}` };

  /** 会话归属：agent 上报的 agent_session 是引擎会话 id，事件记收件箱线程 id（工坊按线程挂会话行）；
   *  从未在收件箱露面的会话解析不到，落「无归属」。 */
  const resolveThread = (): string | null => {
    const session = typeof input.agent_session === "string" && input.agent_session.trim() ? input.agent_session.trim() : null;
    return session ? (store.threadOfSession?.(session) ?? null) : null;
  };
  /** 归档即终结：归档需求不再收 agent 的交付与进展（读不受限，人的恢复后再来）。 */
  const archivedGuard = (): { text: string } | null =>
    found.requirement.archived_at ? { text: "已归档的需求不再收交付与进展；人在工坊「恢复」后再来。" } : null;

  if (op === "get") return { text: requirementFullText(found.requirement) };
  if (op === "deliver") {
    const stopped = archivedGuard();
    if (stopped) return stopped;
    // 产出会话：解析出的收件箱线程 id 记进交付物——工坊会话条的去审阅 只挂产出它的那条会话。
    const deliverable = store.deliver(requirementId, {
      kind: input.kind as DeliverableKind,
      ref: input.ref as string,
      ...(typeof input.title === "string" ? { title: input.title } : {}),
      by: authorOf(input),
      thread: resolveThread(),
    });
    return { text: `Attached ${DELIVERABLE_KIND_LABELS[deliverable.kind]}: ${deliverable.title ?? deliverable.ref}` };
  }
  if (op === "progress") {
    const stopped = archivedGuard();
    if (stopped) return stopped;
    const note = typeof input.note === "string" ? input.note.trim() : "";
    if (!note) return { text: "progress: a note — one line of what moved. Stages are not set here (stage moves by the butler's judgment or the person's hand)." };
    const thread = resolveThread();
    store.say(requirementId, note, authorOf(input), thread);
    return { text: `Noted. Stage unchanged (${requirementStageLabel(found.requirement.stage)}). ${requirementLineText(found.requirement)}` };
  }
  // 自动档检查点（owner 2026-12-31「工人干活的标准」）：工人把三份 md 沉淀进需求——
  // spec（需求规格）/ self-test（自测用例）/ standards（开发规范符合性）。自动档缺了管家会来要。
  if (op === "checkpoint") {
    const stopped = archivedGuard();
    if (stopped) return stopped;
    const kind = typeof input.kind === "string" ? input.kind.trim() : "";
    if (!isRequirementCheckpointKind(kind)) {
      throw new InboxError(
        "validation_error",
        `checkpoint: kind one of ${REQUIREMENT_CHECKPOINT_KINDS.map((entry) => `${entry}（${REQUIREMENT_CHECKPOINT_LABELS[entry]}）`).join(" / ")}。`,
      );
    }
    const path = typeof input.path === "string" ? input.path.trim() : "";
    const content = typeof input.content === "string" ? input.content : "";
    if (!path && !content.trim()) {
      throw new InboxError("validation_error", "checkpoint: 给 path（项目里写好的 md 文件路径）或 content（Markdown 文本）。");
    }
    try {
      const made = store.checkpoint(requirementId, {
        kind,
        ...(path ? { path } : {}),
        ...(content.trim() ? { content } : {}),
        ...(typeof input.title === "string" && input.title.trim() ? { title: input.title } : {}),
        by: authorOf(input),
        thread: resolveThread(),
      });
      const label = REQUIREMENT_CHECKPOINT_LABELS[made.checkpoint.kind];
      const warn = made.warnings.length > 0 ? `\n提醒（已收下，建议补齐）：\n- ${made.warnings.join("\n- ")}` : "";
      const note = found.requirement.mode === "auto" ? "" : "\n（本需求是审核档：检查点只作沉淀，不强制。）";
      return { text: `已沉淀检查点「${label}」→ ${made.checkpoint.ref}（第 ${made.checkpoint.round} 轮）${warn}${note}` };
    } catch (error) {
      if (error instanceof RequirementStoreError) throw new InboxError(error.code, error.message);
      throw error;
    }
  }
  return { text: `op: one of ${INBOX_REQUIREMENT_OPS.join(", ")}.` };
}

export function registerInboxRequirementTool(server: McpServer, context: { requirements?: RequirementStore }): void {
  server.registerTool(
    "requirement",
    {
      title: "Work the person's requirements",
      description: REQUIREMENT_DESCRIPTION,
      inputSchema: z
        .object({
          op: z.enum(INBOX_REQUIREMENT_OPS),
          requirement: z.string().optional().describe("The requirement (req_…); every op but mine."),
          thread_id: z.string().optional().describe("mine: the thread you are in."),
          kind: z.enum([...DELIVERABLE_KINDS, ...REQUIREMENT_CHECKPOINT_KINDS]).optional().describe("deliver: design-doc | test-report | checklist | link | file. checkpoint: spec | self-test | standards."),
          ref: z.string().optional().describe("deliver: what it points at — a session id, owner/repo#123, a URL or a path."),
          title: z.string().optional().describe("deliver / checkpoint: its name."),
          path: z.string().optional().describe("checkpoint: the .md file in your project to deposit (relative to the project root or absolute)."),
          content: z.string().optional().describe("checkpoint: the Markdown text directly (instead of path)."),
          note: z.string().optional().describe("progress: one line of progress."),
          stage: z.string().optional().describe("progress: ignored. Stages move only by the butler (its set-stage action) or by the person in the workshop — never by you; progress records the note only."),
          agent_name: z.string().optional().describe("How the person sees you, e.g. \"Claude Code\"."),
          agent_host: z.string().optional().describe("Your agent host, e.g. claude-code, codex, cursor."),
          agent_session: z.string().optional().describe("Your session id; the `plannotator inbox mcp` shim fills it."),
        })
        .strict(),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
    },
    async (input) =>
      guarded(async () => {
        const { text } = await runRequirementCall(context, input as unknown as Record<string, unknown>);
        return okComplete(text, {});
      }),
  );
}
