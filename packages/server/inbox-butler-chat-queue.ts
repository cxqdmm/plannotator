/**
 * 主人发给厂长的消息队列（owner 2026-12-17「连续发两条，第二条会被正在请求挡掉：
 * 消息要能排队，主任手动发的优先级最高，热线里展示排队的主任问题，消费掉就消失」）。
 *
 * 一条 FIFO 队列 + 一个泵：只有 `canRun()` 说厂长空闲时才弹出一条交给 `run`；
 * 被弹出即「已消费」（`view()` 立刻不再包含它），后续回合收尾再 call `pump()` 消费下一条。
 * 厂长在跑事件批处理/上一轮对话时，主人消息就安静待在队列里等，不并发撞同一个大脑会话；
 * 事件通道在入队/唤醒前看 `hasPending()` 让路，保证主人消息永远先于下一轮事件被处理。
 *
 * 纯内存：一次守护进程生命周期内的待办；SSE 流由调用方挂在条目上，队列本身不碰 IO。
 */
export interface ButlerQueuedOwnerChat {
  id: string;
  at: string;
  /** 主人原话（用来记 history；纯附件时调用方传空串，展示文案由 view 的映射函数给）。 */
  message: string;
}

export interface ButlerOwnerChatView {
  id: string;
  at: string;
  text: string;
  files?: string[];
  quote?: string;
}

export interface ButlerOwnerChatQueue<T extends ButlerQueuedOwnerChat> {
  /** 入队并尝试立刻消费（厂长空闲时同步启动下一轮）。 */
  enqueue(item: T): void;
  /** 一次回合收尾后调用：空闲且队列非空就消费下一条。可重复调用。 */
  pump(): void;
  /** 是否还有主人在排队（事件/唤醒据此让路）。 */
  hasPending(): boolean;
  /** 排队中的条数。 */
  size(): number;
  /** 热线上展示的排队列表（已弹出/消费的条目不在里面）。 */
  view(mapper: (item: T) => ButlerOwnerChatView): ButlerOwnerChatView[];
}

export interface ButlerOwnerChatQueueOptions<T extends ButlerQueuedOwnerChat> {
  /** 厂长现在能否开始下一轮（无进行中回合、大脑会话不活跃）。 */
  canRun: () => boolean;
  /** 真正跑一条（内部负责落 history / 推 SSE / 收尾）；返回的 Promise 结束代表这一轮完事。 */
  run: (item: T) => Promise<void>;
}

export function createButlerOwnerChatQueue<T extends ButlerQueuedOwnerChat>(
  options: ButlerOwnerChatQueueOptions<T>,
): ButlerOwnerChatQueue<T> {
  const pending: T[] = [];
  let pumping = false;
  let retry: ReturnType<typeof setTimeout> | null = null;

  const clearRetry = (): void => {
    if (retry !== null) {
      clearTimeout(retry);
      retry = null;
    }
  };

  /** 忙时（比如大脑刚结束、isActive 还没翻回 false）稍后再试一下，别让队列卡死。 */
  const scheduleRetry = (): void => {
    if (retry !== null) return;
    retry = setTimeout(() => {
      retry = null;
      pump();
    }, 40);
    (retry as { unref?: () => void }).unref?.();
  };

  const pump = (): void => {
    if (pumping || pending.length === 0) return;
    if (!options.canRun()) {
      scheduleRetry();
      return;
    }
    clearRetry();
    const next = pending.shift()!;
    // 弹出即消费：排队列表里立刻消失；即使 SSE 断线，这一轮也会照常跑完并落历史。
    pumping = true;
    let running: Promise<void>;
    try {
      running = options.run(next);
    } catch (error) {
      running = Promise.reject(error);
    }
    void Promise.resolve(running)
      .catch(() => {
        // 单轮失败不拖死队列；run 自己负责把错误告诉页面/落 trace。
      })
      .finally(() => {
        pumping = false;
        pump();
      });
  };

  return {
    enqueue(item) {
      pending.push(item);
      pump();
    },
    pump,
    hasPending: () => pending.length > 0,
    size: () => pending.length,
    view: (mapper) => pending.map(mapper),
  };
}
