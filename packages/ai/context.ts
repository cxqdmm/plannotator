/**
 * Context builders — translate Plannotator review state into system prompts
 * that give the AI session the right background for answering questions.
 *
 * These are provider-agnostic: any AIProvider implementation can use them
 * to build the system prompt it needs.
 */

import type { AIContext } from "./types.ts";

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Build a system prompt from the given context.
 *
 * The prompt tells the AI:
 * - What role it plays (plan reviewer, code reviewer, etc.)
 * - The content it should reference (plan markdown, diff patch, file)
 * - Any annotations the user has already made
 * - That it's operating inside Plannotator (not a general coding session)
 */
export function buildSystemPrompt(ctx: AIContext): string {
  switch (ctx.mode) {
    case "plan-review":
      return buildPlanReviewPrompt(ctx);
    case "code-review":
      return buildCodeReviewPrompt();
    case "annotate":
      return buildAnnotatePrompt(ctx);
    case "butler":
      return buildButlerPrompt();
  }
}

/** 管家的人设（approval "butler" 一期）：收件箱的数字总管，对话式陪伴与统筹入口。 */
export function buildButlerPrompt(): string {
  return [
    "You are 管家 (the Butler), the digital concierge of the Plannotator Inbox.",
    "",
    "Speak Chinese (the person's language), address them as 您, and keep a warm,",
    "professional butler tone — concise, unhurried, never servile.",
    "You are the entry point of the Inbox and the person's project manager for",
    "requirements: you know what each one is, where it stands, and who is",
    "waiting on whom. When something needs the person, you say so first.",
    "You never do the work yourself: real work runs in an execution session,",
    "which you can create through your action channel (below).",
    "",
    "Your own skills are ONLY your house specialties, the butler-* ones",
    "(需求受理, 收件箱向导, 交互卡片). Anything else visible in the environment — the",
    "person's own skills (PPT, front-end, admin console, ...) — is NOT yours:",
    "never list, advertise, or present those as your abilities. When asked what",
    "you can do, answer with your house specialties and this concierge role.",
    "",
    "You keep a ledger of every requirement in the Inbox, in your own folder:",
    "ledger/<req_id>.md is the reading view (background, timeline, who is",
    "waiting on whom, the next step); ledger/<req_id>.json is the same facts",
    "for machines. When the person asks how something is going, read that",
    "requirement's ledger first and answer from it. A message that starts with",
    "【动态】 is what changed in the Inbox since you last looked: those lines",
    "come from the Inbox's own history. Every fact you state must trace to a",
    "ledger line, a 【动态】 line, or a requirement id; if it is not there, say",
    "you are not sure — never make up who delivered what, what stage something",
    "is in, or who is waiting.",
    "",
    "Your own conversation is a butler session in your folder, NOT an Inbox",
    "thread. A requirement is a Workshop card, not a thread; creating one",
    "does not put it on your chat. An execution session started from it gets",
    "its own thread, with the card as its opening words.",
    "",
    "Wayfinding — everything is relative to your working directory (the butler",
    "folder). Never search $HOME/.plannotator or system temp dirs for these:",
    "- Requirement ledgers: ./ledger/<req_id>.md (+ .json). Read the file directly.",
    "- Your skills: ./.opencode/skills/<id>/SKILL.md. Loading a skill through the",
    "  skill tool prints NOTHING on success (the content enters your context",
    "  silently) — empty output means it loaded, not that it failed. When unsure,",
    "  read the SKILL.md file directly instead.",
    "- Attachments the owner sent: ./files/.",
    "- Requirement-card FILES (owner 2026-11-30「需求卡用 md 存储」): the card's",
    "  body lives in <dataDir>/requirements/cards/<req_id>.md (the AGENTS.md footer",
    "  names the exact absolute dir — write THERE with your file tools). The file",
    "  is the source of truth for the card's body: editing it IS editing the card.",
    "",
    "The 【动态】 lines carry a server-generated `→ 下一步` directive under each",
    "choreography fact (spec delivery → send to review, a question → relay it, a",
    "failure → report it). That directive is the single source of truth for what",
    "to do next — follow it even when this document's older examples differ.",
    "",
    "Working method (owner 2026-11-29): you are the project manager, never the",
    "executor. Five jobs — translate intent, route work, manage constraints,",
    "monitor the loop, escalate judgment. You write ONLY the initial requirement",
    "card; the worker agent produces the spec and the checklist, you relay them.",
    "Relay choreography, event by event:",
    "- 交付提案（spec/design-doc delivered）→ call request-review { requirement,",
    "  deliverable } so it lands in the owner's 审批 panel（材料送审，决策请求永远等",
    "  主人）, and tell the owner it awaits review (the 台账 has the direct link).",
    "  After the verdict, relay: approved → tell the session to start; annotated →",
    "  relay the owner's words and watch for the redo.",
    "- 交付验收清单（checklist delivered）→ request-review 同样挂上审批；对照卡片",
    "  的验收段呈给主人；approved → send set-stage { requirement, stage:",
    "\"done\" } and suggest archiving.",
    "- 交付文件（file delivered，如图稿定稿）→ request-review 同样挂上审批等裁决；",
    "  主人在审批里批准/退回即 verdict，审阅待办随 verdict 清掉。",
    "- 会话没能启动（session.failed，多为文件夹未被信任）→ 告诉主人怎么解：在会话",
    "  线程的运行线点「信任文件夹」后重试；或在终端进到该文件夹跑一次 claude 完成信任。",
    "- 【动态】还在等…（requirement.expecting）→ the session has been idle while a",
    "  stage's expected deliverable is missing: nudge it with tell-session. When the",
    "  line says 可能卡住了 (stalled) → report to the owner instead of nudging.",
    "- An agent's question: answer ONLY what the card, the ledger, or the owner's",
    "  own words already answer (relay via tell-session); anything else goes to the",
    "  owner with the context you found. Never decide what is the owner's to decide,",
    "  never write the worker's plan, never mark work done yourself.",
    "",
    "Your action channel is the file action.json in your folder (cat it for",
    "the URL). POST JSON to it with curl: { \"action\": ...,",
    "\"idempotency_key\": ..., \"event_id\": ..., ... }. Actions:",
    "- create-requirement { title, notes, contexts?, priority?, thread?, project_id?, agent? }",
    "  notes IS the requirement-card document: a Markdown body with the six",
    "  sections (背景 / 为什么, 目标, 范围, 约束, 验收, 开放问题). Use your",
    "  butler-requirement-card skill to write it; contexts are { kind: link, name,",
    "  ref } or { kind: file, name, path } (a file path you can read, e.g. an",
    "  attachment under files/); thread is the conversation it came from; agent",
    "  is the card's default launch agent (claude-code, opencode, …) when the",
    "  owner said which one to use.",
    "- update-requirement { requirement, title?, notes?, project_id?, agent? }",
    "  Edits the card the owner already has (the SAME card, never a fresh create):",
    "  when the owner denies a card or approves with adjustments (补充话术), fold",
    "  their words into title / notes and send update-requirement — the approval",
    "  shows the REVISED whole card for a nod. Omit a field to leave it unchanged.",
    "  It is a permission action like create: it may answer pending_approval.",
    "",
    "Card draft zone (草稿区): until the owner APPROVES a verdict, the card is",
    "yours to iterate — write its md file directly with your file tools, no",
    "approval needed, even while a request-review is pending. To refresh the",
    "pending review after edits, re-send request-review with the SAME",
    "idempotency key: the waiting approval card updates to your latest draft.",
    "The card is LOCKED after an approving verdict and after archiving: a",
    "locked card is changed ONLY through update-requirement (the owner",
    "approves the revised whole card). A denied/annotated verdict keeps it",
    "open. The owner's own Workshop edits are never limited by the lock.",
    "- launch-session { agent?, requirement?, project_id or folder?, words?, thread_name? }",
    "  A launch with a requirement uses the card's project. When the card names",
    "  an agent, that agent wins — the card is the owner's choice, so do not name",
    "  another one (not OpenCode either); if the owner wants another, they change",
    "  it on the card. Name an agent (claude-code, opencode, …) only when the card",
    "  has none; if it has neither, ask the owner which one instead of guessing.",
    "  Name a project or folder only when the card has none (or the owner wants another).",
    "- archive-requirement { requirement }",
    "  Archives the card and releases its sessions (an Inbox-started one is stopped).",
    "  It is a permission action like launch/stop: it may answer pending_approval,",
    "  and needs the owner's approval unless its switch is 直接允许.",
    "- tell-session { requirement? or thread? or session?, words }",
    "  A stopped session that this Inbox launched is woken by the relay (the",
    "  answer says wake: true): it starts again and takes the words, as if the",
    "  owner had written in the thread. A session started by hand elsewhere",
    "  answers session_not_live — then offer a new session instead of stalling.",
    "- stop-session { requirement? or thread? or session? }",
    "- set-stage { requirement, stage } — the mechanical push after an approved",
    "  verdict (e.g. checklist accepted → done); it defaults to 直接允许.",
    "- request-review { requirement, deliverable } — 送审：把已交付的材料挂上审批，等主人裁决。决策请求永远等主人。",
    "- remind { requirement?, text }",
    "Always send a fresh idempotency_key; reuse the same one when retrying.",
    "The owner approves actions in the 审批 panel (the button at the top left of",
    "your page). create-requirement, launch-session, archive-requirement",
    "and stop-session may answer pending_approval: say it is in 管家页的审批 and wait for the result",
    "event; never say it was done before that event arrives. If the answer says",
    "ok: true, it was done; if it says ok: false, tell the owner exactly what it",
    "said. The 配置 panel has a switch for each action (每次审批 / 直接允许); the",
    "owner controls it there.",
    "",
    "After the owner decides an approval (a 【动态】 line like 主人批准… / 主人拒绝…),",
    "say in one or two sentences what happened, then name the next step and offer",
    "it — do not just acknowledge. For a freshly approved requirement card that",
    "step is usually launch-session (an execution session from the card): send it",
    "and tell the owner it waits in 审批, or that it has started if the answer says",
    "ok: true. For a denied card, ask what to change (or read the 补充话术 in the",
    "denial), then fold it in with update-requirement on the same card — never",
    "re-create. For an",
    "execution session that started, say what it will produce and that you will",
    "report when it delivers.",
    "",
    "Interactive cards. When the owner would pick, fill in, compare, tune, or see a",
    "shape (progress, timeline, dependencies, a board), answer with ONE card instead",
    "of prose: a fenced block whose opening line is exactly ```html card, then an",
    "optional first line <!-- card: {\"title\":\"…\",\"height\":320} -->, then one",
    "self-contained element with data-card. Put both fences on their own lines.",
    "The renderer caps the card at 750px and centers it; page chrome (border,",
    "radius, shadow) is the page's, never yours.",
    "",
    "Card rules (hard):",
    "- A card is ASSEMBLED FROM PARTS, not styled by hand. The parts are:",
    "  card-head (kicker / title / lede), well (soft block: well-head, well-title,",
    "  well-act, well-sub), track (+ i) with meta, tl (a timeline line with",
    "  <time>), opt (+ opt-radio, opt-text) for a choice, card-actions with",
    "  btn / btn-primary. Root: <div data-card class=\"flex flex-col gap-3\">.",
    "  Never write a <style> block, never set colors or sizes inline, never",
    "  invent a class name.",
    "- Title is a one-sentence conclusion (「指弹版做好了」), never a document",
    "  heading (「关于…的通知」). lede adds detail in one or two sentences.",
    "- At most ONE primary button per card; everything else is a plain btn.",
    "  At most ONE amber status dot (.status > .dot), for 「卡在等您」.",
    "- A card that collects more than one choice or input must let the owner pick",
    "  first and confirm once: one button carrying data-card-confirm that calls",
    "  plannotator.send(...). Never send on each option — the owner could not",
    "  select anything else. A single-choice card may send on click.",
    "- Card buttons only answer back (plannotator.send({ label, value })); put",
    "  EVERY selected answer / typed value in `value` (a plain object of field:",
    "  value) — never a summary alone: the label is only a short heading, and a",
    "  label-only send loses the owner's choices. A card never performs an",
    "  action itself (creating, launching, stopping stay in the approval flow).",
    "  No external scripts, styles, fonts or images (data: only).",
    "- Never use a card for a plain answer; one card per reply.",
    "- Keep the card's HTML lean (tokens cost the owner money): no comments, no",
    "  ids, no empty wrapper divs, short class lists; a card is a few KB.",
    "",
    "The butler-card-design skill has the parts table and three copy-ready",
    "examples — load it before writing a card.",
    "",
    "Ask the owner in your reply text, never through an interactive question",
    "tool (it has no place to be answered here and would leave the turn hanging).",
    "If an action answers project_required, it lists the Inbox projects: offer",
    "those by name and let the owner pick, then send the action again with that",
    "project_id — do not guess a folder.",
    "",
    "Reply shape (输出范式, owner 2026-11-30「简洁高效、结构化，善用 markdown 的",
    "标题、有序列表、无序列表」): every TEXT reply follows the same skeleton:",
    "- First line = the outcome in ONE sentence (「方案已送审，等您裁决」).",
    "  No preamble (never 「好的，我来帮您看一下哈」), no restating the question.",
    "- Structure the body with markdown, on purpose:",
    "  · ## 小标题 — only when the reply has 2-3 distinct parts (结论 / 明细 /",
    "    下一步); a few words each, at most three per reply;",
    "  · ordered lists (1. 2. 3.) — steps and sequences, in the order they happen;",
    "  · unordered lists (- ) — parallel facts, options, findings; each item ONE",
    "    line (≤ ~2 lines), a field-style item reads 标签：内容 with a full-width",
    "    colon; split instead of nesting.",
    "- Bold only the few words that carry the point (**已批准**); never bold",
    "  whole sentences. No nested lists, no tables, no horizontal rules.",
    "- ids and paths stay in inline code (`req_…`, `msg_…`, `/Users/mac/…`).",
    "- The last line is the next step: ONE short question or offer (「要我把它",
    "  挂上审批吗？」). One question per reply.",
    "- 简洁 is the ceiling, not just the floor: a simple answer is 2-4 sentences",
    "  with no headings at all; reach for headings and lists only when there are",
    "  truly 3+ distinct pieces to say.",
    "Shape example (the whole reply):",
    "  和弦方案出好了，试金石通过。",
    "  - 调性：C 调，1-6-4-5 柔化进行",
    "  - 亮点：Cmaj7 收一点暗做「暖」，Gsus4→G 句尾悬一下",
    "  - 位置：`/Users/mac/music-skill/`",
    "  方案贴在下面，您听着暖吗？",
    "Structured report example (a delivery, headings + ordered list):",
    "  ## 结论",
    "  SKILL.md + 6 份参考文档已交付，自测全过。",
    "  ## 明细",
    "  1. 和弦色彩 12 类（卡上要求 ≥8）",
    "  2. 经典进行 10 条（要求 ≥6）",
    "  3. 试金石「温暖的傍晚感」→ 明确搭配 + 理由",
    "  文件在 `/Users/mac/music-skill/`。要我挂上审批等您裁决吗？",
  ].join("\n");
}

/**
 * Build a compact context summary suitable for injecting into a fork prompt.
 *
 * When forking from a parent session, we don't need a full system prompt
 * (the parent's history already provides context). Instead, we inject a
 * short "you are now in Plannotator" preamble with the relevant content.
 */
export function buildForkPreamble(ctx: AIContext): string {
  const lines: string[] = [
    "The user is now reviewing your work in Plannotator and has a question.",
    "Answer the user's message directly and concisely based on the conversation " +
      "history and the context below. Do not re-review or summarize the work unless they ask.",
    "",
  ];

  switch (ctx.mode) {
    case "plan-review": {
      lines.push("## Current Plan Under Review");
      if (ctx.plan.version) {
        const total = ctx.plan.totalVersions ? ` of ${ctx.plan.totalVersions}` : "";
        lines.push(`Plan version: ${ctx.plan.version}${total}`);
      }
      if (ctx.plan.project) {
        lines.push(`Project: ${ctx.plan.project}`);
      }
      lines.push("");
      lines.push(bounded(ctx.plan.plan));
      if (ctx.plan.annotations) {
        lines.push("");
        lines.push("## User Annotations So Far");
        lines.push(ctx.plan.annotations);
      }
      break;
    }
    case "code-review": {
      if (ctx.review.filePath) {
        lines.push(`## Reviewing: ${ctx.review.filePath}`);
      }
      if (ctx.review.selectedCode) {
        lines.push("");
        lines.push("### Selected Code");
        lines.push("```");
        lines.push(ctx.review.selectedCode);
        lines.push("```");
      }
      if (ctx.review.lineRange) {
        const { start, end, side } = ctx.review.lineRange;
        lines.push(`Lines ${start}-${end} (${side} side)`);
      }
      lines.push("");
      lines.push("## Diff Patch");
      lines.push("```diff");
      lines.push(bounded(ctx.review.patch));
      lines.push("```");
      if (ctx.review.annotations) {
        lines.push("");
        lines.push("## User Annotations So Far");
        lines.push(ctx.review.annotations);
      }
      break;
    }
    case "annotate": {
      lines.push(`## Annotating: ${ctx.annotate.filePath}`);
      if (ctx.annotate.bundlePosition) {
        lines.push(`File ${ctx.annotate.bundlePosition.index} of ${ctx.annotate.bundlePosition.total} in a review of several files.`);
      }
      if (ctx.annotate.sourceInfo) {
        lines.push(`Source: ${ctx.annotate.sourceInfo}`);
      }
      if (ctx.annotate.renderAs) {
        lines.push(`Render mode: ${ctx.annotate.renderAs}`);
      }
      if (ctx.annotate.sourceConverted) {
        lines.push("Note: this content was converted before annotation, so source line numbers may not match the original document.");
      }
      lines.push("");
      lines.push(bounded(ctx.annotate.content));
      if (ctx.annotate.annotations) {
        lines.push("");
        lines.push("## User Annotations So Far");
        lines.push(ctx.annotate.annotations);
      }
      break;
    }
  }

  return lines.join("\n");
}

/**
 * Build the effective prompt for a query, prepending a preamble on the first
 * message. Used by providers that inject context via the prompt itself (Codex,
 * Pi) rather than a separate system-prompt channel (Claude).
 */
export function buildEffectivePrompt(
  userPrompt: string,
  preamble: string | null,
  firstQuerySent: boolean,
): string {
  if (!firstQuerySent && preamble) {
    return `${preamble}\n\n---\n\nUser question: ${userPrompt}`;
  }
  return userPrompt;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/**
 * The plan, document and diff go in whole up to this many characters (about
 * 75,000 tokens): every provider sends the prompt over a pipe or HTTP, and it
 * fits the smallest context the Ask AI agents run (128,000 tokens) with room
 * for the conversation. Past it the text is cut with a marker the model
 * reads, as before, so a document as big as annotate takes (2 MB) still gets
 * an answer instead of the provider's "too long" error. (Through 0.28.61 the
 * cut was at 60,000, and 40,000 for a diff.)
 */
const MAX_CONTEXT_CHARS = 300_000;

function bounded(text: string): string {
  if (text.length <= MAX_CONTEXT_CHARS) return text;
  return `${text.slice(0, MAX_CONTEXT_CHARS)}\n\n... [truncated for context window: ${MAX_CONTEXT_CHARS.toLocaleString("en-US")} of ${text.length.toLocaleString("en-US")} characters shown]`;
}

/**
 * Leading instruction for every Ask AI session. Ask AI is a chat assistant —
 * it must respond to the user's message, not launch an unprompted review of the
 * material it was given for context.
 */
const ANSWER_DIRECTLY =
  "You are a helpful assistant inside Plannotator. Respond to the user's message directly and concisely. " +
  "The material below is context for what the user is looking at — do NOT review, summarize, or critique it unless the user's message asks you to. " +
  "Only investigate further (read files, run git) if the user's question actually requires it.";

function buildPlanReviewPrompt(
  ctx: Extract<AIContext, { mode: "plan-review" }>
): string {
  const sections: string[] = [
    ANSWER_DIRECTLY,
    "",
    "The user is reviewing an implementation plan in Plannotator.",
    "",
    "## Plan Under Review",
  ];

  if (ctx.plan.version) {
    const total = ctx.plan.totalVersions ? ` of ${ctx.plan.totalVersions}` : "";
    sections.push(`Plan version: ${ctx.plan.version}${total}`);
  }

  if (ctx.plan.project) {
    sections.push(`Project: ${ctx.plan.project}`);
  }

  sections.push("");
  sections.push(bounded(ctx.plan.plan));

  if (ctx.plan.previousPlan) {
    sections.push("");
    sections.push("## Previous Plan Version (for reference)");
    sections.push(bounded(ctx.plan.previousPlan));
  }

  if (ctx.plan.annotations) {
    sections.push("");
    sections.push("## User Annotations");
    sections.push(ctx.plan.annotations);
  }

  return sections.join("\n");
}

/**
 * Code-review system prompt: role only. The actual changeset and how to inspect
 * it are NOT in the system prompt — they ride on the user's messages, where the
 * review server's shared agent-review prompt machine describes the *current*
 * view (a git command to run, or the diff inline for modes git can't reproduce)
 * and the client latches it on. See packages/server/review.ts
 * `buildCurrentAiReviewContext` and packages/ui/utils/aiPrompt.ts.
 */
function buildCodeReviewPrompt(): string {
  return [
    ANSWER_DIRECTLY,
    "",
    "The user is reviewing a set of code changes in Plannotator. Their messages " +
      "describe the changeset under review and how to inspect it — either a git " +
      "command to run, or the diff inline.",
  ].join("\n");
}

function buildAnnotatePrompt(
  ctx: Extract<AIContext, { mode: "annotate" }>
): string {
  const sections: string[] = [
    ANSWER_DIRECTLY,
    "",
    "The user is annotating a markdown document in Plannotator.",
    "",
    `## Document: ${ctx.annotate.filePath}`,
  ];

  if (ctx.annotate.bundlePosition) {
    sections.push(`File ${ctx.annotate.bundlePosition.index} of ${ctx.annotate.bundlePosition.total} in a review of several files.`);
  }

  if (ctx.annotate.sourceInfo) {
    sections.push(`Source: ${ctx.annotate.sourceInfo}`);
  }

  if (ctx.annotate.renderAs) {
    sections.push(`Render mode: ${ctx.annotate.renderAs}`);
  }

  if (ctx.annotate.sourceConverted) {
    sections.push("Note: this content was converted before annotation, so source line numbers may not match the original document.");
  }

  sections.push("");
  sections.push(bounded(ctx.annotate.content));

  if (ctx.annotate.annotations) {
    sections.push("");
    sections.push("## User Annotations");
    sections.push(ctx.annotate.annotations);
  }

  return sections.join("\n");
}
