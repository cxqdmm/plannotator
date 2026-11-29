/**
 * 需求词表（owner 2026-11-29 spec「管家工作流」）：交付物种类与阶段期望的公共词汇。
 * 只断言词表本身——被接受、有标签、阶段声明了期望；不测任何流程行为。
 */
import { describe, expect, test } from "bun:test";
import { DELIVERABLE_KIND_LABELS, isDeliverableKind, REQUIREMENT_STAGES } from "./requirements-types";

describe("交付物词表", () => {
  test("checklist 是被接受的交付物种类，中文标签为 验收清单", () => {
    expect(isDeliverableKind("checklist")).toBe(true);
    expect(DELIVERABLE_KIND_LABELS.checklist).toBe("验收清单");
  });

  test("qa 阶段的期望交付物是验收清单（checklist）", () => {
    const qa = REQUIREMENT_STAGES.find((stage) => stage.id === "qa");
    expect(qa?.wants).toBe("验收清单");
  });
});
