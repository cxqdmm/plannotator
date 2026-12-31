/**
 * 自动档检查点产物（owner 2026-12-31「工人干活的标准」）的落盘与读取：
 *   - 工人在项目里写好 md，交路径（`path`）或直接交 Markdown 文本（`content`）；
 *   - 服务端把内容**快照**进 `<dataDir>/requirements/checkpoints/<req>/<kind>.md`
 *     （切分支/清仓库都不丢），记录写进 Requirement.checkpoints（见 requirements.ts 的
 *     store.checkpoint），历史进需求事件 `checkpoint`；
 *   - 校验（空、体积、Markdown 结构）在 @plannotator/core/requirement-checkpoints，
 *     这里只做文件 I/O。
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { REQUIREMENT_CHECKPOINT_MAX_BYTES, type RequirementCheckpointKind } from "@plannotator/core/requirement-checkpoints";

export class RequirementCheckpointError extends Error {
  constructor(
    public code: "not_found" | "validation_error" | "not_saved",
    message: string,
    public field?: string,
  ) {
    super(message);
  }
}

const MARKDOWN_SOURCE_EXT = /\.(md|markdown)$/i;

/** 源文件路径：相对路径按需求会话的项目根绝对化（与交付物 ref 同口径）。 */
export function checkpointSourcePath(source: string, projectRoot?: string | null): string {
  const trimmed = source.trim();
  if (isAbsolute(trimmed)) return trimmed;
  return projectRoot ? join(projectRoot, trimmed) : resolve(trimmed);
}

/** 读工人的检查点 md：必须 .md/.markdown、文件存在、大小在上限内。 */
export function readCheckpointSource(source: string, projectRoot?: string | null): { text: string; resolved: string } {
  const trimmed = source.trim();
  if (!MARKDOWN_SOURCE_EXT.test(trimmed)) {
    throw new RequirementCheckpointError("validation_error", "检查点必须是 Markdown 文件（.md / .markdown）：先把内容写成 md 再交路径。", "path");
  }
  const resolved = checkpointSourcePath(trimmed, projectRoot ?? null);
  let size: number;
  try {
    const stat = statSync(resolved);
    if (!stat.isFile()) throw new Error("not a file");
    size = stat.size;
  } catch {
    throw new RequirementCheckpointError("validation_error", `找不到检查点源文件：${resolved}（先写好 md 文件再交路径）。`, "path");
  }
  if (size > REQUIREMENT_CHECKPOINT_MAX_BYTES * 2) {
    throw new RequirementCheckpointError("validation_error", `检查点文件太大（约 ${Math.round(size / 1024)} KB；上限 ${REQUIREMENT_CHECKPOINT_MAX_BYTES / 1024} KB）。`, "path");
  }
  let text: string;
  try {
    text = readFileSync(resolved, "utf8");
  } catch {
    throw new RequirementCheckpointError("validation_error", `检查点文件读不出来：${resolved}。`, "path");
  }
  return { text, resolved };
}

/** 需求自己的检查点目录（需求 id 做文件名清洗，与卡片文件同规矩）。 */
export function checkpointDirOf(requirementsDir: string, requirement: string): string {
  return join(requirementsDir, "checkpoints", requirement.replace(/[^A-Za-z0-9_-]/g, "_"));
}

/** 把检查点文本快照进需求目录；返回沉淀后的绝对路径与字节数。 */
export function writeRequirementCheckpoint(requirementsDir: string, requirement: string, kind: RequirementCheckpointKind, text: string): { ref: string; bytes: number } {
  const body = `${text.trim()}\n`;
  try {
    const dir = checkpointDirOf(requirementsDir, requirement);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
    const ref = join(dir, `${kind}.md`);
    writeFileSync(ref, body, { mode: 0o600 });
    return { ref, bytes: Buffer.byteLength(body, "utf8") };
  } catch {
    throw new RequirementCheckpointError("not_saved", "检查点文件写不进需求目录；没有改动。");
  }
}

/** 读沉淀后的检查点 md（读不到返回 null）。 */
export function readRequirementCheckpoint(ref: string): string | null {
  try {
    return readFileSync(ref, "utf8");
  } catch {
    return null;
  }
}
