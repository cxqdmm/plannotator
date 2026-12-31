/**
 * 需求卡文档（doc/管家审批与需求卡-方案.html）：the requirement card is ONE Markdown
 * document. Its body is the requirement's `notes`; its context section is rendered from
 * the structured `contexts`; the launch card, the approval preview and the Workshop all
 * read this same renderer, so the person approves exactly what the session receives.
 *
 * The six sections are the format's spine. The butler's `butler-requirement-card` skill,
 * the create action's missing-section warning, the Workshop editor's template and the
 * card renderer all read this module — never a second copy of the format.
 *
 * The words here are browser/agent text in Simplified Chinese in place (this fork's rule):
 * the card is read by the person and by the execution agent.
 */
import {
  REQUIREMENT_PRIORITIES,
  requirementStageLabel,
  type Requirement,
  type RequirementChange,
  type RequirementContext,
  type RequirementMode,
  type RequirementProject,
  type RequirementProjectRef,
} from "./requirements-types";
import {
  REQUIREMENT_CHECKPOINT_HINTS,
  REQUIREMENT_CHECKPOINT_KINDS,
  REQUIREMENT_CHECKPOINT_LABELS,
  REQUIREMENT_CHECKPOINT_WHEN,
} from "./requirement-checkpoints";
import { INBOX_HOST_NAMES } from "./inbox-types";

/** The fixed sections, in order. `hint` is what the skill tells the butler to write there. */
export const REQUIREMENT_CARD_SECTIONS: readonly { id: string; heading: string; hint: string }[] = [
  { id: "background", heading: "背景 / 为什么", hint: "现状、问题、为什么现在做。" },
  { id: "goals", heading: "目标", hint: "可验证的结果。" },
  { id: "scope", heading: "范围", hint: "做什么、不做什么。" },
  { id: "constraints", heading: "约束", hint: "技术、时间、兼容性，不能动的东西。" },
  { id: "acceptance", heading: "验收", hint: "可以检查的通过条件。" },
  { id: "open", heading: "开放问题", hint: "需要主人拍板的点；不知道就先写待补充。" },
];

export const REQUIREMENT_CARD_TITLE_PREFIX = "# 需求卡：";

/** The blank document a new card starts from (the Workshop's template, the skill's skeleton). */
export function requirementCardTemplate(): string {
  return REQUIREMENT_CARD_SECTIONS.map((section) => `## ${section.heading}\n\n（待补充：${section.hint}）`).join("\n\n") + "\n";
}

/** The body headings a notes text actually has (## / ###), trimmed. */
export function requirementCardHeadings(notes: string): string[] {
  return [...notes.matchAll(/^#{2,3}\s+(.+)$/gm)].map((match) => match[1]!.trim());
}

/** The fixed section headings the notes do not cover yet. A plain note (no headings) counts as background only. */
export function missingRequirementCardSections(notes: string): string[] {
  const headings = requirementCardHeadings(notes).map((heading) => heading.split(" / ")[0]!.trim());
  // A plain note (no `##`) becomes the background paragraph in the document, so that section is covered.
  const plainBackground = notes.trim().length > 0 && headings.length === 0;
  return REQUIREMENT_CARD_SECTIONS.filter((section) => {
    if (plainBackground && section.id === "background") return false;
    const names = [section.heading, section.heading.split(" / ")[0]!];
    return !headings.some((heading) => names.includes(heading));
  }).map((section) => section.heading);
}

/** The body of the card: the notes as written. A plain note (no `##`) is kept as the background, so old cards stay readable. */
export function requirementCardBody(notes: string): string {
  const text = notes.trim();
  // A new card shows the whole skeleton, so the owner and the session see every section.
  if (!text) return requirementCardTemplate().trim();
  return /^#{2,3}\s+\S/m.test(text) ? text : `## ${REQUIREMENT_CARD_SECTIONS[0]!.heading}\n\n${text}`;
}

export interface RequirementCardInput {
  id: string;
  title: string;
  notes: string;
  stage: Requirement["stage"];
  priority: Requirement["priority"];
  project?: RequirementProject | null;
  /** 电话簿关联的多项目（owner 2026-12-04 spec 管家电话簿 US 4）；有它时项目行按它渲染。 */
  projects?: readonly RequirementProjectRef[] | null;
  /** 变更记录（owner 2026-12-05 spec 需求变更与收敛）：机器追加的段，最新一轮在前。 */
  changes?: readonly RequirementChange[] | null;
  /** The card's default launch agent (`claude-code`, `opencode`, …); shown on the card when set. */
  agent?: string | null;
  contexts: readonly RequirementContext[];
  /** 需求档位（自动档的卡附「自动档检查点」段；审核档不附）。 */
  mode?: RequirementMode | null;
}

/** 变更记录段（机器生成）：卡片文件与渲染器共用同一份排版——最新一轮在前。 */
export function changeLogSection(changes: readonly RequirementChange[]): string {
  if (changes.length === 0) return "";
  const sourceWord: Record<string, string> = { owner: "主人", verdict: "裁决退回", agent: "会话提议" };
  const lines = [...changes].sort((a, b) => b.no - a.no).map((change) => {
    const bits = [
      `来源:${sourceWord[change.source] ?? change.source}`,
      ...(change.sections ? [`影响:${change.sections}`] : []),
      ...(change.open ? ["未决"] : []),
    ];
    return `- **R${change.no}** ${change.at.slice(0, 10)} · ${bits.join(" · ")}\n  ${change.what}${change.basis ? `（依据：${change.basis}）` : ""}`;
  });
  return `## 变更记录\n\n${lines.join("\n")}\n`;
}

/** The card document, exactly as the execution session receives it. */
/** 自动档检查点段（owner 2026-12-31「工人干活的标准」）：渲染卡和卡片文件（cards/<req>.md）
 *  共用同一段——工人按卡文件重读也能看到三份 md 的要求与交法；审核档不出现这段。 */
export function requirementCheckpointGuide(id: string): string {
  return [
    "## 自动档检查点（必须沉淀的 md）",
    "",
    "本需求是自动档：计划与交付由管家对照验收标准自审。三份 Markdown 必须沉淀进需求里（缺了管家会向你要；验收裁决前缺检查点不能通过）——先写好 md 文件，再执行：",
    "",
    `\`plannotator requirement checkpoint ${id} <kind> <md文件路径>\`（或 MCP requirement 工具 op=checkpoint）`,
    "",
    ...REQUIREMENT_CHECKPOINT_KINDS.map((kind) => `- \`${kind}\`（${REQUIREMENT_CHECKPOINT_LABELS[kind]}，${REQUIREMENT_CHECKPOINT_WHEN[kind]}）：${REQUIREMENT_CHECKPOINT_HINTS[kind]}`),
    "",
    "变更轮（R 号）返工后 `self-test`、`standards` 要按本轮重交；`spec` 有一份即可。",
  ].join("\n");
}

/** 卡片文件里机器管理的段起首行（同步回 notes 时要剥掉）：变更记录 + 自动档检查点。 */
export const REQUIREMENT_CARD_MACHINE_MARKERS = ["\n## 变更记录", "\n## 自动档检查点（必须沉淀的 md）"] as const;

export function renderRequirementCard(input: RequirementCardInput): string {
  const priority = REQUIREMENT_PRIORITIES.find((entry) => entry.id === input.priority)?.label ?? "无";
  // 项目行：多项目（电话簿快照）优先；否则旧单值；都没有不渲染。
  const projectLine = input.projects && input.projects.length > 0
    ? `**项目**：${input.projects.map((entry) => `${entry.name}（\`${entry.path}\`）`).join("、")}`
    : input.project ? `**项目**：${input.project.name}（\`${input.project.root}\`）` : null;
  const lines: string[] = [
    `${REQUIREMENT_CARD_TITLE_PREFIX}${input.title}`,
    "",
    `**需求 ID**：\`${input.id}\`　**阶段**：${requirementStageLabel(input.stage)}　**优先级**：${priority}`,
    ...(projectLine ? ["", projectLine] : []),
    ...(input.agent ? [`**执行 agent**：${INBOX_HOST_NAMES[input.agent] ?? input.agent}`] : []),
    "",
    requirementCardBody(input.notes),
  ];
  // 自动档检查点（owner 2026-12-31）：工人开工就知道三份 md 必须沉淀、怎么交——审核档不出现这段。
  if (input.mode === "auto") lines.push("", requirementCheckpointGuide(input.id));
  if (input.contexts.length > 0) {
    lines.push("", "## 相关上下文", "", "> 以下都是引用：链接直接访问，文件按路径读取（图片可直接看）。动手前先读一遍。", "");
    for (const context of input.contexts) {
      lines.push(context.kind === "link" ? `- 链接：${context.ref} —— ${context.name}` : `- 文件：${context.ref} —— ${context.name}`);
    }
  }
  const changeLog = input.changes && input.changes.length > 0 ? changeLogSection(input.changes) : "";
  if (changeLog) lines.push("", ...changeLog.trimEnd().split("\n"));
  const steps = [
    ...(input.mode === "auto" ? ["自动档：按上节把检查点 md 交齐——`spec` 写代码前交；`self-test`、`standards` 交付验收前交；"] : []),
    "读完上下文再动手；有不清楚的先用 Ask 提问，不要猜；",
    "阶段性产出用 deliver 挂回本需求；较大进展完成时（如每个大步骤落地）用 progress 汇报一句；该进下一阶段时 suggest，由人采纳。",
  ];
  lines.push(
    "",
    "## 开始吧",
    "",
    ...steps.map((step, index) => `${index + 1}. ${step}`),
    `（本会话已自动挂到需求 \`${input.id}\`，无需再 link。）`,
  );
  return lines.join("\n");
}

/** 派活开场白（owner 2026-12-31 复盘）：管家的话术在前、需求卡全文附后——话术不能整段盖掉卡
 *  （自动档检查点段等硬性要求必须随派活到工人手里）。话术里已带卡（含「## 开始吧」/「## 自动档检查点」）不重复附。 */
export function composeLaunchMessage(asked: string, card: string): string {
  const a = asked.trim();
  const c = card.trim();
  if (!a) return c;
  if (!c) return a;
  if (a.includes("## 开始吧") || a.includes("## 自动档检查点")) return a;
  return `${a}\n\n---\n\n以下是需求卡全文（规格与硬性要求以它为准）：\n\n${c}`;
}

/** The card for a stored requirement. */
export function requirementCardFromRecord(requirement: Requirement): string {
  return renderRequirementCard({
    id: requirement.id,
    title: requirement.title,
    notes: requirement.notes,
    stage: requirement.stage,
    priority: requirement.priority,
    project: requirement.project ?? null,
    projects: requirement.projects ?? null,
    changes: requirement.changes ?? null,
    agent: requirement.agent ?? null,
    contexts: requirement.contexts,
    mode: requirement.mode ?? null,
  });
}

/** What the butler's skill shows as the document skeleton (headings + hints). */
export function requirementCardGuide(): string {
  return REQUIREMENT_CARD_SECTIONS.map((section, index) => `${index + 1}. ## ${section.heading} —— ${section.hint}`).join("\n");
}
