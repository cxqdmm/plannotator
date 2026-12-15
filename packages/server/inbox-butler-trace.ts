/**
 * 管家的行为 trace（owner 2026-11-28「缺少对管家本身的监控…接收了某个事件后，后面触发了
 * 什么」）：一条 append-only 的 jsonl（管家文件夹 trace.jsonl），记下——
 *
 *  - `event`  事件入账（管家看到的每一笔：交付、阶段、会话提问……）
 *  - `wake`   唤醒的处置决定：开口了 / 延迟了（没有会话、正在说话）/ 被静默（连醒熔断）
 *  - `turn`   管家开口（一句摘要；正文在对话历史 history.jsonl，这里只是索引）
 *  - `action` 动作执行与结果（类型、关键参数、ok/错误码——排障的主现场）
 *  - `fuse`   熔断与自愈（工具循环熔断、过期会话重建、主人打断）
 *
 * 平铺时间线 + 因果引用：`cause` 指向引发本条的事件 id，UI 展开一行就能看到
 * 「因为什么 → 做了什么 → 结果如何」。读时裁剪（最近 14 天 / 2000 条，先到先截）。
 * 追加从不抛错——trace 挂了不能连累管家本体。
 */

import { appendFileSync, existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { ulid } from "@plannotator/core/inbox-types";

export interface ButlerTraceEntry {
  /** 事件条目沿用事件自己的语义 id（因果能对上）；其余 `trc_` + ULID。 */
  id: string;
  at: string;
  type: "event" | "wake" | "turn" | "action" | "fuse" | "group" | "review";
  /** 二级分类（owner 2026-12-05「标记太粗,要有二级」）：事件的语义 kind（五路感官
   *  各自的产物）、动作的动作名——读侧映射中文小签。旧数据没有它,按无二级渲染。 */
  subtype?: string;
  summary: string;
  /** 排障细节：动作参数、错误码、失败原因、喂给管家的完整原文。 */
  detail?: string;
  /** 动态上下文快照（owner 2026-12-15「不知道管家的动态上下文是什么」）：处理这一轮时
   *  现算并注入给管家的上下文原文（需求上下文 / 台账指针）。旧记录没有，读侧可从 detail 兜底抽。 */
  context?: string;
  /** 组处理喂给他的事件行（时间序）——展开「这一组事件」直接展示。 */
  events?: string[];
  /** 引发本条的事件（或 trace 条目）id。 */
  cause?: string;
  /** 处置结果：spoken / deferred / suppressed / ok / error:<code> … */
  outcome?: string;
  refs?: { requirement?: string; thread?: string };
}

export interface ButlerTrace {
  append: (entry: Omit<ButlerTraceEntry, "id"> & { id?: string }) => void;
  read: (options?: { days?: number; limit?: number }) => ButlerTraceEntry[];
}

const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
const KEEP_ENTRIES = 2000;
/** 单行上限：摘要/详情/上下文都放全文后放宽到 20000，仍拦病理性超长。 */
const MAX_LINE = 20000;

/** 序列化成一行且保证 ≤ MAX_LINE：超了逐项截字符串字段，截完仍是合法 JSON
 *  （旧实现直接 slice 整行，超长会把 JSON 拦腰截断，读侧整条静默丢弃）。 */
function encodeTraceLine(full: ButlerTraceEntry): string {
  const cut = (value: string, max: number): string =>
    value.length <= max ? value : `${value.slice(0, Math.max(0, max - 12))}\n…（已截断）`;
  const build = (entry: ButlerTraceEntry) => JSON.stringify(entry);
  let entry: ButlerTraceEntry = { ...full };
  if (typeof entry.detail === "string") entry = { ...entry, detail: cut(entry.detail, 9000) };
  if (typeof entry.context === "string") entry = { ...entry, context: cut(entry.context, 7000) };
  let line = build(entry);
  if (line.length <= MAX_LINE) return line;
  entry = {
    ...entry,
    summary: cut(entry.summary, 400),
    ...(entry.detail ? { detail: cut(entry.detail, 2500) } : {}),
    ...(entry.context ? { context: cut(entry.context, 2500) } : {}),
  };
  line = build(entry);
  if (line.length <= MAX_LINE) return line;
  // 保底：只留最小骨架，绝不写出半截 JSON。
  return build({
    id: full.id,
    at: full.at,
    type: full.type,
    summary: cut(full.summary, 300),
    ...(full.subtype ? { subtype: full.subtype } : {}),
    ...(full.cause ? { cause: full.cause } : {}),
    ...(full.outcome ? { outcome: full.outcome } : {}),
    ...(full.refs ? { refs: full.refs } : {}),
  });
}

const byDir = new Map<string, ButlerTrace>();

/** 按管家目录取 trace（同一目录同一份文件，三个模块各取各的、写的是同一条流）。 */
export function butlerTraceOf(dir: string): ButlerTrace {
  const known = byDir.get(dir);
  if (known) return known;
  const path = join(dir, "trace.jsonl");
  const trace: ButlerTrace = {
    append(entry) {
      try {
        const full: ButlerTraceEntry = { id: entry.id ?? `trc_${ulid()}`, ...entry } as ButlerTraceEntry;
        appendFileSync(path, `${encodeTraceLine(full)}\n`, { mode: 0o600 });
      } catch {
        // trace 挂了不连累管家本体（文件夹还没建、磁盘满……）。
      }
    },
    read(options) {
      const days = options?.days ?? 14;
      const limit = options?.limit ?? KEEP_ENTRIES;
      try {
        if (!existsSync(path)) return [];
        // 大文件只读尾部（stat 估行数不可靠，直接整读再裁——文件被 KEEP 限着，不会失控）。
        statSync(path);
        const lines = readFileSync(path, "utf8").split("\n").filter(Boolean);
        const floor = Date.now() - days * 24 * 60 * 60 * 1000;
        const parsed: ButlerTraceEntry[] = [];
        for (const line of lines) {
          try {
            const entry = JSON.parse(line) as ButlerTraceEntry;
            if ((Date.parse(entry.at) || 0) >= floor) parsed.push(entry);
          } catch {
            // 一行坏了跳过那一行。
          }
        }
        return parsed.slice(-limit);
      } catch {
        return [];
      }
    },
  };
  byDir.set(dir, trace);
  return trace;
}

/** 一句摘要工具：首行 + 截断（wake/turn 的正文都可能是多段）。 */
export function traceBrief(text: string, max = 80): string {
  const first = text.trim().split("\n").find((line) => line.trim()) ?? "";
  return first.length > max ? `${first.slice(0, max)}…` : first;
}
