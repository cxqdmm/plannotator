/**
 * 收敛看护（doc/管家需求变更与收敛-spec.md，owner 2026-12-05）：裁决事件上的两个机械
 * 动作——
 * ① 裁决退回 → 自动记 R（source=verdict，批注为依据）：裁决退回也是一轮，不靠管家
 *    记得（spec 原文说管家顺手登记；机械记账更可靠，管家照旧转达批注——它只管 PM）。
 * ② 裁决批准 → 收敛判定（最新交付获批准 且 变更无未决，纯函数 convergedRequirement）
 *    通过 → 自动归档：归档是收敛的机械结果，不再是主人的决定（「归档需求」退出审批面板）。
 * 管家在本模块里没有任何话语权——它只看结果（归档事件进事件组，它的回顾/组处理里
 * 自然知道这一单收了）。
 */
import { convergedRequirement } from "@plannotator/core/requirements-types";
import type { RequirementStore } from "./requirements";

export interface ButlerConvergenceOptions {
  /** 需求事件流（store.watch 的 subscribeEvents 同款）。 */
  watch: { subscribeEvents?: (listener: (event: Record<string, unknown>) => void) => (() => void) | undefined };
  store: Pick<RequirementStore, "get" | "change">;
  /** 归档执行体（inbox.ts 接 butler-actions 的 archive-requirement 执行路径）。 */
  archive: (requirement: string) => boolean | Promise<boolean>;
}

export function createButlerConvergence(options: ButlerConvergenceOptions) {
  let stopWatch: (() => void) | undefined;

  const onEvent = (event: Record<string, unknown>): void => {
    if (event.kind !== "say" || event.field !== "审阅裁决" || typeof event.req !== "string") return;
    const req = event.req;
    if (event.to === "annotated") {
      // 退回也是一轮：自动记 R，未决起算——下一件交付消化它。
      const note = typeof event.note === "string" ? event.note : null;
      try {
        options.store.change(req, { source: "verdict", what: note ? `退回返工：${note.slice(0, 80)}` : "退回返工", ...(note ? { basis: note.slice(0, 200) } : {}) });
      } catch {
        // 记不上不阻断裁决本身（比如需求已删）；下一轮看护再看。
      }
      return;
    }
    if (event.to === "approved") {
      const found = options.store.get(req);
      if (!found) return;
      if (convergedRequirement(found.requirement, found.events as never)) {
        void Promise.resolve(options.archive(req)).catch(() => {});
      }
    }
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
