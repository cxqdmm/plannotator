import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { butlerTraceOf } from "./inbox-butler-trace";

const freshDir = () => mkdtempSync(join(tmpdir(), "plannotator-trace-"));

describe("butlerTraceOf", () => {
  test("context / events 字段随条目落盘并能读回", () => {
    const dir = freshDir();
    try {
      butlerTraceOf(dir).append({
        at: new Date().toISOString(),
        type: "group",
        summary: "批处理《req_1》说完（2 条）",
        outcome: "spoken",
        detail: "完整提示词",
        context: "【需求上下文】《桌宠》（req_1）\n阶段：需求设计 · 优先级：无",
        events: ["[10:00] 会话汇报", "[10:01] 交付"],
        refs: { requirement: "req_1" },
      });
      const rows = butlerTraceOf(dir).read();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        type: "group",
        detail: "完整提示词",
        context: "【需求上下文】《桌宠》（req_1）\n阶段：需求设计 · 优先级：无",
        events: ["[10:00] 会话汇报", "[10:01] 交付"],
        refs: { requirement: "req_1" },
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("超长行按字段安全截断：仍是合法 JSON，不把整条记录截腰丢掉", () => {
    const dir = freshDir();
    try {
      const huge = "长".repeat(40_000);
      butlerTraceOf(dir).append({
        at: new Date().toISOString(),
        type: "group",
        summary: "批处理《req_1》说完（1 条）",
        outcome: "spoken",
        detail: `开头${huge}`,
        context: `【需求上下文】《桌宠》（req_1）\n${huge}`,
        events: ["[10:00] 事件"],
        refs: { requirement: "req_1" },
      });
      const raw = readFileSync(join(dir, "trace.jsonl"), "utf8").trim();
      expect(raw.length).toBeLessThanOrEqual(20_000);
      const parsedLine = JSON.parse(raw) as { summary: string; detail?: string; context?: string; refs?: { requirement?: string } };
      expect(parsedLine.summary).toContain("批处理《req_1》说完");
      expect(parsedLine.detail?.startsWith("开头")).toBe(true);
      expect(parsedLine.detail).toContain("已截断");
      expect(parsedLine.context?.startsWith("【需求上下文】")).toBe(true);
      expect(parsedLine.context).toContain("已截断");
      expect(parsedLine.refs?.requirement).toBe("req_1");
      const rows = butlerTraceOf(dir).read();
      expect(rows).toHaveLength(1);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
