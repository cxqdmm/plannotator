/**
 * 回顾定时器引擎（owner 2026-12-06「引擎带起停,inbox.ts 只剩一行接线」）:
 * 节奏（start 后按 REVIEW_EVERY_MS 触发）、让路（管家忙不跑）、空板不跑、
 * stop 后不再触发。引擎用 20ms 短周期实测触发,断言留余量。
 */
import { describe, expect, test } from "bun:test";
import { createReviewEngine } from "./inbox-butler-review-engine";

const TICK = 15;

async function settle(ms = 80): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

describe("回顾定时器引擎", () => {
  test("start 后按周期跑:管家空闲且有 packet 就消费行", async () => {
    let boards = 0;
    const engine = createReviewEngine({
      butler: { canProcessGroup: true, reviewBoard: async () => { boards += 1; } },
      packets: () => ["- 需求「桌宠」：无球"],
      intervalMs: TICK,
    });
    engine.start();
    await settle();
    engine.stop();
    expect(boards).toBeGreaterThan(0);
  });

  test("管家忙(canProcessGroup false)让路;空板不跑", async () => {
    let boards = 0;
    const engine = createReviewEngine({
      butler: { canProcessGroup: false, reviewBoard: async () => { boards += 1; } },
      packets: () => ["- 需求「桌宠」：无球"],
      intervalMs: TICK,
    });
    engine.start();
    await settle();
    engine.stop();
    expect(boards).toBe(0);

    const empty = createReviewEngine({
      butler: { canProcessGroup: true, reviewBoard: async () => { boards += 1; } },
      packets: () => [],
      intervalMs: TICK,
    });
    empty.start();
    await settle();
    empty.stop();
    expect(boards).toBe(0); // 空板不跑（设计如此:没有进行中的需求,无事可回顾）
  });

  test("stop 后不再触发", async () => {
    let boards = 0;
    const engine = createReviewEngine({
      butler: { canProcessGroup: true, reviewBoard: async () => { boards += 1; } },
      packets: () => ["- 需求「桌宠」：无球"],
      intervalMs: TICK,
    });
    engine.start();
    await settle();
    const atStop = boards;
    engine.stop();
    await settle();
    expect(boards).toBe(atStop);
  });
});
