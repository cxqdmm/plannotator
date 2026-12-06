/**
 * 收敛看护（doc/管家需求变更与收敛-spec.md，owner 2026-12-05；第二程收臂见下）：
 * 裁决退回 → 自动记 R（source=verdict，批注为依据）：裁决退回也是一轮，不靠管家
 *    记得（spec 原文说管家顺手登记；机械记账更可靠，管家照旧转达批注——它只管 PM）。
 *    记账只记 R、解锁、解档——阶段不再随它动。
 *
 * 原臂②（裁决批准 → 收敛判定 → set-stage done 自动标记完成）已拆（owner 2026-12-06
 * 第二程 阶段编排全量去自动化：「所有的阶段推进，不要用自动化流程来做」）——完成是
 * 管家按判断推（set-stage 动作通道）或主人亲手（工坊 PATCH），机器只算收敛这个事实
 * （convergedRequirement 纯函数保留在 core，读侧随时可用）。
 * 管家在本模块里没有任何话语权——它只看结果（变更事件进事件组，它的回顾/组处理里
 * 自然知道这一单退回了一轮）。
 */
import type { RequirementStore } from "./requirements";

export interface ButlerConvergenceOptions {
  /** 需求事件流（store.watch 的 subscribeEvents 同款）。 */
  watch: { subscribeEvents?: (listener: (event: Record<string, unknown>) => void) => (() => void) | undefined };
  store: Pick<RequirementStore, "get" | "change">;
}

export function createButlerConvergence(options: ButlerConvergenceOptions) {
  let stopWatch: (() => void) | undefined;

  const onEvent = (event: Record<string, unknown>): void => {
    if (event.kind !== "say" || event.field !== "审阅裁决" || typeof event.req !== "string") return;
    const req = event.req;
    if (event.to === "annotated") {
      // 退回也是一轮：自动记 R，未决起算——下一件交付消化它。阶段不随行（去自动化）。
      const note = typeof event.note === "string" ? event.note : null;
      try {
        options.store.change(req, { source: "verdict", what: note ? `退回返工：${note.slice(0, 80)}` : "退回返工", ...(note ? { basis: note.slice(0, 200) } : {}) });
      } catch {
        // 记不上不阻断裁决本身（比如需求已删）；下一轮看护再看。
      }
      return;
    }
    // 批准臂已拆（去自动化）：收敛不再自动标记完成，阶段原地不动。
  };

  return {
    start(): void {
      stopWatch = options.watch.subscribeEvents?.(onEvent as never) ?? undefined;
    },
    stop(): void {
      stopWatch?.();
      stopWatch = undefined;
    },
  };
}
