/**
 * 管家的偏好文件（~/plannotator-butler/preferences.json）：one file for both kinds of
 * authorization —
 *   - `l3`: the actions whose one-time conversational grant is remembered (launch/stop,
 *     the M2 behaviour kept until the approval tab takes them over);
 *   - `auto`: the "直接允许" switches (Phase 1: create-requirement; the approval tab owns
 *     the switch, the action path reads it).
 *
 * The file is small and written synchronously: a daemon serves one person, so a
 * read-modify-write in the same tick is enough. Always read before writing, so the two
 * writers (the action channel and the approval tab) never clobber each other.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface ButlerPreferences {
  v: 1;
  l3: Record<string, { granted_at: string }>;
  /** The actions allowed without approval. Absent/false: every call needs approval. */
  auto: Record<string, boolean>;
  /** 期望未达定时器的节奏（owner 2026-11-29「闲置 20 分钟要做成配置」）；缺省用代码常量。 */
  expecting?: { idleMinutes?: number; cooldownMinutes?: number; maxNags?: number; everyMinutes?: number };
  /** 会话引擎（owner 2026-12-04 spec 管家电话簿 US 6）：全局统一配置，主人不再逐次选 agent。 */
  engine?: ButlerEngine;
  updated_at: string | null;
}

/** 会话引擎的全集：新需求/开工用哪个 agent 起（claude-code | opencode）。 */
export type ButlerEngine = "claude-code" | "opencode";
const ENGINES: readonly ButlerEngine[] = ["claude-code", "opencode"];
/** 未配置时的引擎（与电话簿登记的旧默认一致）。 */
export const BUTLER_DEFAULT_ENGINE: ButlerEngine = "claude-code";

/** The preferences of a butler folder, normalized (a missing/unreadable file is empty). */
export function readButlerPreferences(dir: string): ButlerPreferences {
  let parsed: Partial<ButlerPreferences> | null = null;
  try {
    parsed = JSON.parse(readFileSync(join(dir, "preferences.json"), "utf8")) as Partial<ButlerPreferences>;
  } catch {
    parsed = null;
  }
  const l3 = parsed && typeof parsed.l3 === "object" && parsed.l3 !== null && !Array.isArray(parsed.l3) ? (parsed.l3 as ButlerPreferences["l3"]) : {};
  const auto = parsed && typeof parsed.auto === "object" && parsed.auto !== null && !Array.isArray(parsed.auto) ? (parsed.auto as Record<string, boolean>) : {};
  const expecting = parsed && typeof parsed.expecting === "object" && parsed.expecting !== null && !Array.isArray(parsed.expecting) ? (parsed.expecting as ButlerPreferences["expecting"]) : {};
  const engine = parsed && ENGINES.includes(parsed.engine as ButlerEngine) ? (parsed.engine as ButlerEngine) : undefined;
  return {
    v: 1,
    l3,
    auto,
    expecting,
    engine,
    updated_at: typeof parsed?.updated_at === "string" ? parsed.updated_at : null,
  };
}

/** Atomic write, 0600. False when the folder/file could not be written. */
export function writeButlerPreferences(dir: string, preferences: ButlerPreferences): boolean {
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const path = join(dir, "preferences.json");
    const staged = `${path}.tmp`;
    writeFileSync(staged, `${JSON.stringify({ ...preferences, updated_at: new Date().toISOString() }, null, 2)}\n`, { mode: 0o600 });
    renameSync(staged, path);
    return true;
  } catch {
    return false;
  }
}

/** "直接允许" for one action. */
export function butlerAuto(dir: string, action: string): boolean {
  // set-automation（owner 2026-12-31 自动档 spec）：拨需求档位主人独有，读任何偏好之前就
  // 硬否——偏好文件/L3 授权都盖不过它（拨案权只归主人，连需求 auto 档的直落旁路也排除它）。
  if (action === "set-automation") return false;
  const preferences = readButlerPreferences(dir);
  // An M2 one-time L3 grant reads as "直接允许" in the Phase 2 switch, so an owner who
  // already said yes is not asked again.
  if (preferences.auto[action] !== undefined) return preferences.auto[action] === true;
  if (Object.hasOwn(preferences.l3, action)) return true;
  // request-review（owner 2026-11-29 spec 管家工作流）：决策请求按定义必须到主人——永不直接允许。
  if (action === "request-review") return false;
  // set-stage（owner 2026-11-29 spec 管家工作流 §8）：裁决批准后的机械推进，默认直接允许——主人可关。
  if (action === "set-stage") return true;
  // annotate-deliverable（owner 2026-11-30「1和2都是很好的方案」）：代为登记交付物是机械
  // 事实补录，默认直接允许——真正的拍板点在随后的送审审批里。
  if (action === "annotate-deliverable") return true;
  // launch-session（owner 2026-12-04 spec 管家电话簿 Q4「launch 默认直接允许」）：开工是
  // 管家找人干活的常规动作，每次都批等于主人替管家点鼠标——默认直接允许，偏好可改回。
  // 幂等键与信任文件夹检查照旧（信任门仍归主人）。
  if (action === "launch-session") return true;
  // register-project（owner 2026-12-04 spec 管家电话簿 US 2「对话即登记」）：电话簿登记是
  // 机械簿记，默认直接允许。
  if (action === "register-project") return true;
  // record-review（owner 2026-12-05 spec 管家回顾机制）：回顾结论落台账是机械簿记，
  // 默认直接允许——真正的判断在管家脑子里，这里只管留痕。
  if (action === "record-review") return true;
  // record-change（owner 2026-12-05 spec 需求变更与收敛）：变更登记是管家记账,
  // 默认直接允许——变更的决定权在源头（主人的话或裁决）,登记只是誊写。
  if (action === "record-change") return true;
  // register-panel / remove-panel（pluginize M0，owner 2026-12-31）：面板是可再生的
  // 簿记产物——注册/移除都默认直接允许；真正的判断在管家生成 schema 时，主人随时
  // 可以在工厂里移除或让管家重做。
  if (action === "register-panel" || action === "remove-panel") return true;
  // 归档动词已整体退役（owner 2026-12-05「收回归档的能力,管家彻底忘记归档,
  // 只能标记成已完成」）：管家到头的动作是 set-stage 到 done;归档是主人在
  // 工坊的私权。
  return false;
}

/** Set one action's switch; returns the updated preferences (also when the write failed — callers can read again). */
export function setButlerAuto(dir: string, action: string, on: boolean): ButlerPreferences {
  const preferences = readButlerPreferences(dir);
  preferences.auto[action] = on;
  // Turning the switch off also drops an old M2 one-time grant, or butlerAuto would keep saying yes.
  if (!on) delete preferences.l3[action];
  writeButlerPreferences(dir, preferences);
  return preferences;
}

/** Whether the one-time L3 grant for an action is recorded. */
export function butlerL3Granted(dir: string, action: string): boolean {
  return Object.hasOwn(readButlerPreferences(dir).l3, action);
}

/** Remember the owner's one-time L3 grant for an action. */
export function grantButlerL3(dir: string, action: string): ButlerPreferences {
  const preferences = readButlerPreferences(dir);
  preferences.l3[action] = { granted_at: new Date().toISOString() };
  writeButlerPreferences(dir, preferences);
  return preferences;
}

/** 当前会话引擎（owner 2026-12-04 spec 管家电话簿 US 6「在配置页统一切换」）：未配置走默认。 */
export function butlerEngine(dir: string): ButlerEngine {
  return readButlerPreferences(dir).engine ?? BUTLER_DEFAULT_ENGINE;
}

/** 切换会话引擎；返回更新后的偏好（写失败也返回，调用方可重读）。 */
export function setButlerEngine(dir: string, engine: ButlerEngine): ButlerPreferences {
  const preferences = readButlerPreferences(dir);
  preferences.engine = engine;
  writeButlerPreferences(dir, preferences);
  return preferences;
}
