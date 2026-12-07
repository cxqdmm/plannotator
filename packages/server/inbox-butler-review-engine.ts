/**
 * 回顾定时器引擎（owner 2026-12-06「引擎带起停,inbox.ts 只剩一行接线」）:
 * 回顾机制的纯函数层在 inbox-butler-review（packet 组装/提示词/【对主人说】提取），
 * 事件与台账在 inbox-butler-events——这个模块只管节奏：整板 15 分钟一包 packet，
 * 管家空闲时（canProcessGroup）一个静默回合按 butler-review 技能判断「球在谁手里」。
 * inbox.ts 只剩一行 createReviewEngine({...}).start() / .stop()。
 */
import { REVIEW_EVERY_MS } from "./inbox-butler-review";

export interface ReviewEngineDeps {
  /** 谁来跑这个静默回合（Butler 实例:canProcessGroup 让路,reviewBoard 消费 packet 行）。 */
  butler: { canProcessGroup: boolean; reviewBoard(lines: readonly string[]): Promise<boolean | void> } | null;
  /** 组装当前整板的 packet 行（事件面 reviewBoard() 的产物经 reviewPacketLine 渲染）。 */
  packets: () => string[];
  /** 周期（默认 REVIEW_EVERY_MS = 15 分钟;测试用短周期注入）。 */
  intervalMs?: number;
}

export function createReviewEngine(deps: ReviewEngineDeps): { start(): void; stop(): void } {
  let timer: ReturnType<typeof setInterval> | null = null;
  const tick = (): void => {
    const butler = deps.butler;
    if (!butler?.canProcessGroup) return; // 管家忙:让路,下一拍再来
    const packets = deps.packets();
    if (packets.length === 0) return; // 没有进行中的需求:无事可回顾
    void butler.reviewBoard(packets);
  };
  return {
    start() {
      if (timer) return;
      timer = setInterval(tick, deps.intervalMs ?? REVIEW_EVERY_MS);
      (timer as unknown as { unref?: () => void }).unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
