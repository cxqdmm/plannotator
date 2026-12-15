import { describe, expect, test } from "bun:test";
import type { InboxButlerTraceEntry } from "../api";
import { contextTextOf, eventsOf, parseTraceContext } from "./traceContext";

const SNAPSHOT = [
  "【需求上下文】《调研业务自助建页平台方案——Agent 对话生成页面（代码规范与组件风格一致）》（req_01M9X0KJMQKNBXA7K6Z2S527GA）",
  "阶段：需求设计 · 优先级：高 · 卡已锁（改卡走 update-requirement）",
  "变更：R1未决（换调研范围）；R2已消化（补来源）",
  "交付物（2）：",
  "- dlv_01｜待裁决｜[设计文档]《调研大纲 v1（spec）》｜by Claude Code｜22:30｜审批 apr_01｜ref: docs/spec-调研大纲.md",
  "- dlv_02｜已批准｜[代码]《原型页》｜by 未知｜21:02｜ref: C:/work/proto.html",
  "挂着的审批（1）：",
  "- apr_01｜request-review｜调研大纲 v1（spec）｜22:31",
  "活会话（1）：",
  "- 做登录页（claude-code）· 在出活",
  "待处理：",
  "- 待裁决：调研大纲（dlv_01）",
  "- 管家待办：给 dlv_01《调研大纲》挂 request-review",
  "- 台账·等你：选一个方案",
  "- 台账·等会话：补测试",
  "- 台账·等管家：盯进度",
  "最近进展（2 条，旧的在前）：",
  "- 22:09 新需求",
  "- 22:30 交付提案",
  "上次回顾：awaiting_owner——等主人裁决（复核点：22:31 挂的审阅）",
  "⚠ 数据异常：同一 ref 重复交付物（code:a）：dlv_1、dlv_2 —— 不要重复登记/送审，必要时告诉主人清理",
].join("\n");

const entry = (patch: Partial<InboxButlerTraceEntry>): InboxButlerTraceEntry => ({
  id: "trc_1",
  at: "2026-12-15T14:30:00.000Z",
  type: "group",
  summary: "批处理说完",
  outcome: "spoken",
  ...patch,
});

describe("parseTraceContext", () => {
  test("解析标准【需求上下文】段为结构化小节", () => {
    const parsed = parseTraceContext(SNAPSHOT);
    expect(parsed.isSnapshot).toBe(true);
    expect(parsed.title).toBe("调研业务自助建页平台方案——Agent 对话生成页面（代码规范与组件风格一致）");
    expect(parsed.req).toBe("req_01M9X0KJMQKNBXA7K6Z2S527GA");
    expect(parsed.stage).toBe("需求设计");
    expect(parsed.priority).toBe("高");
    expect(parsed.locked).toBe(true);
    expect(parsed.archived).toBe(false);
    expect(parsed.changeItems).toEqual([
      { no: "1", open: true, what: "换调研范围" },
      { no: "2", open: false, what: "补来源" },
    ]);
    expect(parsed.deliverables).toHaveLength(2);
    expect(parsed.deliverables[0]).toMatchObject({
      id: "dlv_01",
      verdict: "待裁决",
      kind: "设计文档",
      title: "调研大纲 v1（spec）",
      by: "Claude Code",
      time: "22:30",
      approval: "apr_01",
      ref: "docs/spec-调研大纲.md",
    });
    expect(parsed.deliverables[1].approval).toBeNull();
    expect(parsed.approvals).toEqual([
      { id: "apr_01", action: "request-review", actionLabel: "送审", title: "调研大纲 v1（spec）", time: "22:31" },
    ]);
    expect(parsed.sessions).toEqual([{ label: "做登录页", host: "claude-code", status: "在出活", busy: "busy" }]);
    expect(parsed.todos.map((todo) => [todo.kind, todo.text])).toEqual([
      ["owner", "待裁决：调研大纲（dlv_01）"],
      ["butler", "给 dlv_01《调研大纲》挂 request-review"],
      ["ledger-owner", "选一个方案"],
      ["ledger-session", "补测试"],
      ["ledger-butler", "盯进度"],
    ]);
    expect(parsed.timeline).toEqual([
      { time: "22:09", text: "新需求" },
      { time: "22:30", text: "交付提案" },
    ]);
    expect(parsed.lastReview).toBe("awaiting_owner——等主人裁决（复核点：22:31 挂的审阅）");
    expect(parsed.warnings).toHaveLength(1);
    expect(parsed.warnings[0]).toContain("数据异常");
    expect(parsed.leftover).toEqual([]);
  });

  test("待处理统一为 等你 / 管家 / 等会话 标签；旧快照的 实时· / 台账· 标签仍兼容", () => {
    const parsed = parseTraceContext([
      "【需求上下文】《桌宠》（req_1）",
      "阶段：需求设计 · 优先级：无",
      "交付物（1）：",
      "- dlv_1｜待裁决｜[设计文档]《Spec v1》｜by Claude Code｜22:30｜ref: docs/spec.md",
      "待处理：",
      "- 等你：待裁决：Spec v1（dlv_1）",
      "- 管家：给 dlv_1《Spec v1》挂 request-review（deliverable 传 dlv_1）",
      "- 等你：回答：配色？",
      "- 等会话：桌宠：会话正在干活",
      "- 管家：别的事",
    ].join("\n"));
    expect(parsed.todos).toEqual([
      { kind: "owner", tag: "等你", text: "待裁决：Spec v1（dlv_1）" },
      { kind: "butler", tag: "管家", text: "给 dlv_1《Spec v1》挂 request-review（deliverable 传 dlv_1）" },
      { kind: "owner", tag: "等你", text: "回答：配色？" },
      { kind: "session", tag: "等会话", text: "桌宠：会话正在干活" },
      { kind: "butler", tag: "管家", text: "别的事" },
    ]);
    const legacy = parseTraceContext([
      "【需求上下文】《桌宠》（req_1）",
      "待处理：",
      "- 实时·等你：等审批：Spec v1（dlv_1｜审批 apr_1）",
      "- 台账·管家：别的事",
    ].join("\n"));
    expect(legacy.todos).toEqual([
      { kind: "owner", tag: "实时·等你", text: "等审批：Spec v1（dlv_1｜审批 apr_1）" },
      { kind: "ledger-butler", tag: "台账·管家", text: "别的事" },
    ]);
  });

  test("非【需求上下文】的动态原文原样落到 leftover", () => {
    const parsed = parseTraceContext("台账（存量——还站着的球与待办）：C:/butler/ledger/req_1.md——先读它再动手。");
    expect(parsed.isSnapshot).toBe(false);
    expect(parsed.leftover).toHaveLength(1);
    expect(parsed.leftover[0]).toContain("台账（存量");
  });

  test("旧记录被截断在交付物中间时仍能解析已出现的部分", () => {
    const truncated = SNAPSHOT.slice(0, SNAPSHOT.indexOf("挂着的审批")).trimEnd();
    const parsed = parseTraceContext(truncated);
    expect(parsed.isSnapshot).toBe(true);
    expect(parsed.deliverables).toHaveLength(2);
    expect(parsed.approvals).toEqual([]);
  });
});

describe("contextTextOf", () => {
  test("优先用新字段 context 快照", () => {
    const got = contextTextOf(entry({ context: SNAPSHOT, detail: "无关" }));
    expect(got.source).toBe("stored");
    expect(got.text).toBe(SNAPSHOT);
  });

  test("旧记录从 detail 里抽【需求上下文】段，切掉后面的指令", () => {
    const detail = [
      "【需求组批处理】《x》（req_1）",
      "未处理事件 1 条（时间序，旧的在前）：",
      "- [10:00] 有事发生",
      "",
      SNAPSHOT,
      "请处理这一组事件：该答的答……",
      "对主人开口：【等你】或【知会】",
    ].join("\n");
    const got = contextTextOf(entry({ detail }));
    expect(got.source).toBe("legacy");
    expect(got.text.startsWith("【需求上下文】")).toBe(true);
    expect(got.text.endsWith("不要重复登记/送审，必要时告诉主人清理")).toBe(true);
    expect(got.text).not.toContain("请处理这一组事件");
  });

  test("既没有 context 也没有【需求上下文】时返回 none", () => {
    const got = contextTextOf(entry({ detail: "只是普通详情" }));
    expect(got.source).toBe("none");
    expect(got.text).toBe("");
  });
});

describe("eventsOf", () => {
  test("优先用新字段 events", () => {
    expect(eventsOf(entry({ events: ["[22:21] 挂上了会话", "[22:21] 打开会话"] }))).toEqual(["[22:21] 挂上了会话", "[22:21] 打开会话"]);
  });

  test("旧记录从 detail 的「未处理事件」段抽事件行", () => {
    const detail = [
      "【需求组批处理】《x》（req_1）",
      "未处理事件 2 条（时间序，旧的在前）：",
      "- [22:21] 挂上了会话",
      "- [22:21] 开好了执行会话",
      "",
      "【需求上下文】《x》（req_1）",
      "- 这行不是事件",
    ].join("\n");
    expect(eventsOf(entry({ detail }))).toEqual(["[22:21] 挂上了会话", "[22:21] 开好了执行会话"]);
  });

  test("没有事件段的普通条目返回空数组", () => {
    expect(eventsOf(entry({ detail: "错误信息" }))).toEqual([]);
  });
});
