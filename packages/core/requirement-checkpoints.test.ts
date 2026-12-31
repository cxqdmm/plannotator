/**
 * 自动档检查点的纯函数口径（owner 2026-12-31「工人干活的标准」）：到期判断、缺件/过期
 * （变更轮重交）、Markdown 入库校验、摘要文本。
 */
import { describe, expect, test } from "bun:test";
import type { RequirementCheckpoint, RequirementCheckpointKind } from "./requirements-types";
import {
  checkpointDueForReview,
  checkpointDueOf,
  checkpointStatesOf,
  checkpointSummaryText,
  currentCheckpointRound,
  missingCheckpoints,
  validateCheckpointText,
} from "./requirement-checkpoints";

const cp = (kind: RequirementCheckpointKind, round = 0): RequirementCheckpoint => ({
  kind,
  ref: `/data/requirements/checkpoints/req_x/${kind}.md`,
  round,
  at: "2026-12-31T10:00:00.000Z",
  bytes: 100,
});

describe("到期口径（checkpointDueOf）", () => {
  const base = { mode: "auto" as const, stage: "design", deliverables: [{ id: "dlv_final", kind: "checklist" }, { id: "dlv_doc", kind: "design-doc" }] };
  test("审核档 / 已归档 → none", () => {
    expect(checkpointDueOf({ ...base, mode: "review" }, { pending: [{ kind: "plan" }] })).toBe("none");
    expect(checkpointDueOf({ ...base, archived_at: "2026-12-31T00:00:00Z" }, { pending: [{ kind: "plan" }] })).toBe("none");
  });
  test("计划审阅挂起 / 设计提案验收 / 阶段 dev → spec", () => {
    expect(checkpointDueOf(base, { pending: [{ kind: "plan" }] })).toBe("spec");
    expect(checkpointDueOf(base, { pending: [{ kind: "deliverable", deliverableRef: "dlv_doc" }] })).toBe("spec");
    expect(checkpointDueOf({ ...base, stage: "dev" }, { pending: [] })).toBe("spec");
  });
  test("终验（非 design-doc 交付验收）或阶段 qa / code-review → all", () => {
    expect(checkpointDueOf(base, { pending: [{ kind: "deliverable", deliverableRef: "dlv_final" }] })).toBe("all");
    expect(checkpointDueOf(base, { pending: [{ kind: "deliverable", deliverableRef: "dlv_unknown" }] })).toBe("all");
    expect(checkpointDueOf({ ...base, stage: "qa" }, { pending: [] })).toBe("all");
    expect(checkpointDueOf({ ...base, stage: "code-review" }, { pending: [] })).toBe("all");
  });
  test("设计阶段还没送审 → none；done → none", () => {
    expect(checkpointDueOf(base, { pending: [] })).toBe("none");
    expect(checkpointDueOf({ ...base, stage: "done" }, { pending: [] })).toBe("none");
  });
  test("审阅级口径：计划/设计提案只要 spec，其余交付验收要三件", () => {
    expect(checkpointDueForReview({ kind: "plan" })).toBe("spec");
    expect(checkpointDueForReview({ kind: "deliverable" }, "design-doc")).toBe("spec");
    expect(checkpointDueForReview({ kind: "deliverable" }, "checklist")).toBe("all");
    expect(checkpointDueForReview({ kind: "deliverable" }, "test-report")).toBe("all");
    expect(checkpointDueForReview({ kind: "deliverable" }, "file")).toBe("all");
  });
});

describe("缺件与轮次（missingCheckpoints / checkpointStatesOf）", () => {
  test("spec 有一份即可；self-test / standards 要本轮（变更轮返工后上一轮算缺/过期）", () => {
    const stale = { changes: [{ no: 2 }], checkpoints: [cp("spec", 0), cp("self-test", 1), cp("standards", 1)] };
    expect(currentCheckpointRound(stale)).toBe(2);
    expect(missingCheckpoints(stale, "spec")).toEqual([]);
    expect(missingCheckpoints(stale, "all")).toEqual(["self-test", "standards"]);
    const states = checkpointStatesOf(stale);
    expect(states.map((entry) => entry.state)).toEqual(["ok", "stale", "stale"]);
    expect(missingCheckpoints({ changes: [], checkpoints: [] }, "all")).toEqual(["spec", "self-test", "standards"]);
    expect(missingCheckpoints({ checkpoints: [] }, "none")).toEqual([]);
  });
  test("本轮重交后齐了；摘要文本按三件固定顺序", () => {
    const fresh = { changes: [{ no: 2 }], checkpoints: [cp("spec", 0), cp("self-test", 2), cp("standards", 2)] };
    expect(missingCheckpoints(fresh, "all")).toEqual([]);
    expect(checkpointSummaryText(fresh)).toBe("需求规格 ✓｜自测用例 ✓｜开发规范符合性 ✓");
    expect(checkpointSummaryText({ checkpoints: [cp("spec")] })).toContain("自测用例 ✗ 缺");
    expect(checkpointSummaryText({ checkpoints: [cp("self-test", 0)], changes: [{ no: 1 }] })).toContain("自测用例 ~ 上一轮（需重交）");
  });
});

describe("入库校验（validateCheckpointText）", () => {
  test("空、超大被拒", () => {
    expect(validateCheckpointText("spec", "  ").ok).toBe(false);
    expect(validateCheckpointText("spec", `# 标题\n${"a".repeat(300 * 1024)}`).ok).toBe(false);
  });
  test("spec：要有 Markdown 标题；短/没 ## 只警告", () => {
    expect(validateCheckpointText("spec", "没有标题的散文").ok).toBe(false);
    const short = validateCheckpointText("spec", "# 规格\n目标：导出");
    expect(short.ok).toBe(true);
    if (short.ok) expect(short.warnings.length).toBeGreaterThan(0);
    const good = validateCheckpointText("spec", "## 目标\n导出十万行\n## 方案\n流式写\n## 验收对照\n- 十万行不出错\n".repeat(10));
    expect(good.ok).toBe(true);
    if (good.ok) expect(good.warnings).toEqual([]);
  });
  test("self-test：要列表；缺预期/验收对照只警告；好用例零警告", () => {
    expect(validateCheckpointText("self-test", "测了一下没问题").ok).toBe(false);
    const bare = validateCheckpointText("self-test", "- 导出一次能成功");
    expect(bare.ok).toBe(true);
    if (bare.ok) expect(bare.warnings.length).toBeGreaterThan(0);
    const good = validateCheckpointText("self-test", "## 自测用例\n- [x] 十万行导出：输入 10 万行 → 预期 5 秒内完成、无报错；实际 3.2 秒；对应验收标准 1\n- [x] 空表导出：预期 空文件；实际 空文件；对应验收标准 2\n");
    expect(good.ok).toBe(true);
    if (good.ok) expect(good.warnings).toEqual([]);
  });
  test("standards：要列表/checkbox；缺证据只警告", () => {
    expect(validateCheckpointText("standards", "规范都符合").ok).toBe(false);
    const bare = validateCheckpointText("standards", "- 命名");
    expect(bare.ok).toBe(true);
    if (bare.ok) expect(bare.warnings.length).toBeGreaterThan(0);
    const good = validateCheckpointText("standards", "- [x] lint 通过：`bun run lint` 0 error，证据见输出\n- [x] typecheck 通过：`bun x tsc --noEmit` 干净\n- [x] 单测通过：`bun test` 全绿\n");
    expect(good.ok).toBe(true);
    if (good.ok) expect(good.warnings).toEqual([]);
  });
});
