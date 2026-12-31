/**
 * 管家回顾机制（doc/管家回顾机制-spec.md，owner 2026-12-05「定时器只负责叫管家开站会」）：
 * 每 15 分钟整板一包 review packet，管家一个回合按 butler-review 技能判断「球在谁手里」。
 * 本文件测纯函数层：packet 组装（含上次决定回带）、提示词行渲染、【对主人说】提取。
 */
import { describe, expect, test } from "bun:test";
import { reviewPacketOf, reviewPacketLine, speechForOwner, type ReviewPacketInput } from "./inbox-butler-review";

const base: ReviewPacketInput = {
  req: "req_a",
  title: "登录页改版",
  stage: "design-review",
  deliverables: [{ verdict: "approved" }, { verdict: null }, { verdict: null }],
  live: { sessions: 1, working: false, idleMs: 47 * 60_000 },
  pendingApprovals: [{ id: "apr_1", title: "审阅：登录页设计" }],
  balls: ["用哪个配色？"],
  lastReview: null,
};

describe("review packet 组装（纯函数）", () => {
  test("事实聚拢：裁决挂账数、会话闲置 hint、待批、球、上次决定回带", () => {
    const packet = reviewPacketOf({ ...base, lastReview: { decision: "holding", why: "等主人裁决", checkpoint: "批后收尾", at: "2026-12-05T09:04:00.000Z" } });
    expect(packet).toMatchObject({
      req: "req_a",
      title: "登录页改版",
      deliverables: 3,
      pendingVerdict: 2,
      sessions: 1,
      working: false,
      idleMinutes: 47,
      pendingApprovals: 1,
      balls: ["用哪个配色？"],
    });
    expect(packet.lastReview).toMatchObject({ decision: "holding", checkpoint: "批后收尾" });
  });

  test("无活会话/无待批/无上次决定照样成包（hint 为空）", () => {
    const packet = reviewPacketOf({ ...base, live: { sessions: 0, working: false, idleMs: null }, pendingApprovals: [], balls: [], deliverables: [] });
    expect(packet.sessions).toBe(0);
    expect(packet.idleMinutes).toBeNull();
    expect(packet.lastReview).toBeNull();
    expect(packet.converged).toBe(false); // 缺省不报收敛
  });

  test("提示臂（owner 2026-12-06 第二程去自动化「管家推」）：converged 进包进行，扳阶段留给管家判断", () => {
    const packet = reviewPacketOf({ ...base, converged: true });
    expect(packet.converged).toBe(true);
    const line = reviewPacketLine(packet);
    expect(line).toContain("已收敛·未标完成");
    expect(line).toContain("set-stage done");
    // 未收敛的单子行里不出这段（降噪）。
    expect(reviewPacketLine(reviewPacketOf({ ...base }))).not.toContain("已收敛");
  });
});

describe("提示词行渲染（整板回顾的一行一需求）", () => {
  test("待裁决交付物带精确 id、重复 ref 标异常（模型直接拿 id 送审，不再重登记）", () => {
    const packet = reviewPacketOf({
      ...base,
      deliverables: [
        { id: "dlv_a", kind: "design-doc", ref: "/x/spec.md", verdict: null },
        { id: "dlv_b", kind: "design-doc", ref: "/x/spec.md", verdict: "approved" },
      ],
    });
    expect(packet.pendingDeliverableIds).toEqual(["dlv_a"]);
    expect(packet.duplicateRefs).toHaveLength(1);
    const line = reviewPacketLine(packet);
    expect(line).toContain("待裁决1（dlv_a）");
    expect(line).toContain("重复交付");
    expect(line).toContain("dlv_a、dlv_b");
  });

  test("一行带齐事实与上次决定，供管家一个回合逐行判断", () => {
    const line = reviewPacketLine(reviewPacketOf({ ...base, lastReview: { decision: "holding", why: "等主人裁决", at: "2026-12-05T09:04:00.000Z" } }));
    expect(line).toContain("登录页改版");
    expect(line).toContain("req_a");
    expect(line).toContain("交付3·待裁决2");
    expect(line).toContain("闲置47分");
    expect(line).toContain("待批1");
    expect(line).toContain("上次回顾:按约定待命——等主人裁决");
  });
});

describe("【对主人说】提取（静默回合的唯一开口通道）", () => {
  test("无标记 → null（全静默，不进聊天）", () => {
    expect(speechForOwner("回顾完毕。")).toBeNull();
    expect(speechForOwner("")).toBeNull();
  });

  test("末尾带标记 → 只提取该段正文", () => {
    const reply = "req_a 球在主人手里，温提一次。\nreq_b 待命。\n【对主人说】登录页设计等您裁决快两小时了，方便时批一下。";
    expect(speechForOwner(reply)).toBe("登录页设计等您裁决快两小时了，方便时批一下。");
  });

  test("多行标记都提取（换行拼接）", () => {
    const reply = "【对主人说】第一件。\n中间判断。\n【对主人说】第二件。";
    expect(speechForOwner(reply)).toBe("第一件。\n第二件。");
  });
});

describe("自动档检查点进回顾包（owner 2026-12-31「工人干活的标准」）", () => {
  test("带 checkpoints 的包：行里出现现状与缺件催法；缺省不带", () => {
    const packet = reviewPacketOf({
      ...base,
      checkpoints: { due: "all", missing: ["自测用例", "开发规范符合性"], summary: "需求规格 ✓｜自测用例 ✗ 缺｜开发规范符合性 ✗ 缺" },
    });
    expect(packet.checkpoints).toEqual({ due: "all", missing: ["自测用例", "开发规范符合性"], summary: "需求规格 ✓｜自测用例 ✗ 缺｜开发规范符合性 ✗ 缺" });
    const line = reviewPacketLine(packet);
    expect(line).toContain("自动档检查点(交付验收要三件齐全)");
    expect(line).toContain("自测用例 ✗ 缺");
    expect(line).toContain("缺自测用例、开发规范符合性(tell-session 让工人补交)");
    // 齐了：不出现「缺…」
    const ready = reviewPacketLine(reviewPacketOf({ ...base, checkpoints: { due: "spec", missing: [], summary: "需求规格 ✓｜自测用例 ✓｜开发规范符合性 ✓" } }));
    expect(ready).toContain("自动档检查点(计划通过前要 spec)");
    expect(ready).not.toContain("让工人补交");
    // 审核档/无到期：不带这段
    expect(reviewPacketLine(reviewPacketOf({ ...base }))).not.toContain("自动档检查点");
  });
});
