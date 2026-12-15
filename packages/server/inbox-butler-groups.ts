/**
 * 管家事件组（doc/管家事件管理-spec.md，owner 2026-12-05「事件有没有被消费很重要」）：
 * 一需求一组的事件收件箱 + 租约式批处理消费。消费三动作——认领（claim，内存租约：
 * 事件离开可见收件箱、同组不重复拉起、崩溃即蒸发=自动归还）、确认（ack，回合成功
 * 自动持久化组游标并清箱，不需要 LLM 配合）、归还（release，失败/超时丢租约事件回组）。
 *
 * 分组规则：`subject.requirement` 有值的事件进组（归属解析在事件面 ingest 完成）；
 * 组是需求事件的唯一消费路径。存储：管家文件夹下 groups.json，崩溃恢复 = 重读文件。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { butlerTraceOf } from "./inbox-butler-trace";

export type GroupEventLevel = "record" | "notify" | "act";

/** 入箱的事件行：语义事件的最小完整形态（提示词与实况页都够用）。 */
export interface GroupInboxEvent {
  id: string;
  at: string;
  kind: string;
  level: GroupEventLevel;
  summary: string;
  /** 谁产生的（owner 2026-12-05「每个事件的来源要可追溯」）：主人/会话/管家/系统。 */
  actor?: "person" | "agent" | "butler" | "system";
  subject: { requirement?: string; thread?: string; session?: string };
  /** 事实指向的具体对象（如 deliverable: dlv_…）——模型看事件行即知精确 id，不再去猜/重登记。 */
  ref?: { kind: string; id: string };
}

/** 单组的持久形态。 */
export interface GroupRecord {
  inbox: GroupInboxEvent[];
  /** 消费游标：最近一次 ack 的批内最大事件时间。at ≤ 它的重放事件不再入箱。 */
  consumedAt: string | null;
}

interface GroupFile {
  v: 1;
  groups: Record<string, GroupRecord>;
}

/** inbox 保存上限（spec：超限丢最老——正常运营中批处理会及时清箱）。 */
const GROUP_INBOX_KEEP = 100;

const levelRank: Record<GroupEventLevel, number> = { record: 0, notify: 1, act: 2 };

/**
 * 选组策略（纯函数，spec「调度」）：只有含 notify/act 事件的组是候选——record-only
 * 的组攒着，等下次 notify/act 带着一起处理。候选中含 act 级事件的组插队（多条 act
 * 取最新），否则最老未消费事件（inbox 首条 at 最小）优先——先老后新。
 */
export function selectEventGroup(groups: readonly { req: string; events: readonly GroupInboxEvent[] }[]): { req: string; events: readonly GroupInboxEvent[] } | null {
  const candidates = groups.filter((group) => group.events.some((event) => levelRank[event.level] >= levelRank.notify));
  if (candidates.length === 0) return null;
  const withAct = candidates.filter((group) => group.events.some((event) => event.level === "act"));
  if (withAct.length > 0) {
    return withAct.reduce((best, group) => {
      const newestAct = (entry: { events: readonly GroupInboxEvent[] }) => Math.max(...entry.events.filter((event) => event.level === "act").map((event) => Date.parse(event.at) || 0));
      return newestAct(group) > newestAct(best) ? group : best;
    });
  }
  return candidates.reduce((best, group) => {
    const oldest = (entry: { events: readonly GroupInboxEvent[] }) => Math.min(...entry.events.map((event) => Date.parse(event.at) || 0));
    return oldest(group) < oldest(best) ? group : best;
  });
}

export interface ButlerGroupsOptions {
  /** 管家文件夹：groups.json 落这里。 */
  dir: string;
  now?: () => number;
  /** 调度一拍的间隔（默认 30s）。 */
  tickMs?: number;
  /** 认领租约时长（默认 10 分钟：超时视为回合卡死，归还）。 */
  leaseMs?: number;
  /** 管家空闲判定（回合进行中 → false 让路）。缺省恒空。 */
  canProcess?: () => boolean;
  /** 批处理执行体：拿到整组事件，回合成功返回 true（→ ack）。 */
  process?: (group: { req: string; events: GroupInboxEvent[] }) => Promise<boolean>;
}

/** 实况页/台账路由看到的组快照。 */
export interface ButlerGroupView {
  req: string;
  count: number;
  firstAt: string | null;
  lastAt: string | null;
  level: GroupEventLevel;
  state: "pending" | "claimed";
  events: GroupInboxEvent[];
}

export function createButlerEventGroups(options: ButlerGroupsOptions) {
  const path = join(options.dir, "groups.json");
  const now = options.now ?? (() => Date.now());
  const tickMs = options.tickMs ?? 30_000;
  const leaseMs = options.leaseMs ?? 10 * 60_000;
  const canProcess = options.canProcess ?? (() => true);

  const load = (): GroupFile => {
    try {
      const parsed = JSON.parse(readFileSync(path, "utf8")) as Partial<GroupFile>;
      if (parsed && typeof parsed.groups === "object" && parsed.groups !== null) {
        return { v: 1, groups: parsed.groups as Record<string, GroupRecord> };
      }
    } catch {
      // No groups yet: first attach.
    }
    return { v: 1, groups: {} };
  };

  let file = load();

  const save = (): void => {
    try {
      if (!existsSync(options.dir)) mkdirSync(options.dir, { recursive: true, mode: 0o700 });
      writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
    } catch {
      // 写失败不抛：内存态仍可用，下一次 ack/入箱再试。
    }
  };

  const recordOf = (req: string): GroupRecord => (file.groups[req] ??= { inbox: [], consumedAt: null });

  // ── 引擎态（全部内存：崩溃即蒸发 = 认领自动归还）──
  const trace = () => butlerTraceOf(options.dir);
  const iso = (ms: number) => new Date(ms).toISOString();
  let claim: { req: string; until: number } | null = null;
  /** 认领代数：归还时 +1，让在途回合的迟到结果作废（租约超时后不得 ack）。 */
  let generation = 0;
  let inflight: Promise<void> | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let actTimer: ReturnType<typeof setTimeout> | null = null;
  const started = () => timer !== null;

  /** 调度一拍：租约检查 → 认领中让路 → 不空闲让路 → 选组 → 认领 → 批处理。 */
  const tick = (): void => {
    // 租约超时：回合卡死——归还（在途结果按代数作废），本拍继续往下走。
    if (claim && now() > claim.until) {
      trace().append({ at: iso(now()), type: "group", summary: `租约超时：《${claim.req}》批处理卡死，事件归还`, outcome: "returned", detail: claim.req, refs: { requirement: claim.req } });
      claim = null;
      generation += 1;
      inflight = null;
    }
    if (claim || inflight) return;
    if (!options.process) return;
    if (!canProcess()) return;
    const pick = selectEventGroup(Object.entries(file.groups).map(([req, record]) => ({ req, events: record.inbox })));
    if (!pick) return;
    const req = pick.req;
    claim = { req, until: now() + leaseMs };
    const myGeneration = ++generation;
    const count = pick.events.length;
    trace().append({ at: iso(now()), type: "group", summary: `认领《${req}》：${count} 条事件待批处理`, outcome: "claimed", detail: req, refs: { requirement: req } });
    inflight = options
      .process!({ req, events: [...pick.events] })
      .then((spoken) => {
        if (myGeneration !== generation || claim?.req !== req) return; // 已被归还/换手：迟到结果作废
        claim = null;
        if (spoken) {
          ack(req);
          trace().append({ at: iso(now()), type: "group", summary: `消费《${req}》：${count} 条事件已处理`, outcome: "consumed", detail: req, refs: { requirement: req } });
        } else {
          trace().append({ at: iso(now()), type: "group", summary: `归还《${req}》：回合未成功，${count} 条事件回组`, outcome: "returned", detail: req, refs: { requirement: req } });
        }
      })
      .catch(() => {
        if (myGeneration !== generation) return;
        claim = null; // 归还：事件仍在 inbox
        trace().append({ at: iso(now()), type: "group", summary: `归还《${req}》：批处理异常，事件回组`, outcome: "returned", detail: req, refs: { requirement: req } });
      })
      .finally(() => {
        if (myGeneration === generation) inflight = null;
      });
  };

  const ack = (req: string): void => {
    const record = file.groups[req];
    if (!record) return;
    const newest = record.inbox.reduce((max, event) => ((Date.parse(event.at) || 0) > (Date.parse(max) || 0) ? event.at : max), record.inbox[0]?.at ?? "");
    if (newest) record.consumedAt = newest;
    record.inbox = [];
    save();
  };

  return {
    /** 事件入账（事件面 ingest 已解析出 requirement 才会到这）：重放（at ≤ 游标）与
     *  同 id 重复不入箱；上限 100 丢最老。act 级事件入箱即安排一次加急选组（2 秒
     *  合并，spec「act 级即时触发」）——阻塞类事件不睡一个整拍。 */
    ingest(event: GroupInboxEvent & { dedupe?: string }): void {
      const req = event.subject.requirement;
      if (!req) return;
      const record = recordOf(req);
      if (record.consumedAt && (Date.parse(event.at) || 0) <= (Date.parse(record.consumedAt) || 0)) return;
      if (record.inbox.some((entry) => entry.id === event.id)) return;
      record.inbox.push({ id: event.id, at: event.at, kind: event.kind, level: event.level, summary: event.summary, ...(event.actor ? { actor: event.actor } : {}), subject: event.subject, ...(event.ref ? { ref: event.ref } : {}) });
      if (record.inbox.length > GROUP_INBOX_KEEP) record.inbox.splice(0, record.inbox.length - GROUP_INBOX_KEEP);
      save();
      if (event.level === "act" && started() && !actTimer) {
        actTimer = setTimeout(() => {
          actTimer = null;
          tick();
        }, 2_000);
        (actTimer as { unref?: () => void }).unref?.();
      }
    },

    /** 消费确认：组游标推到批内最大 at，清箱。 */
    ack,

    /** 遗忘一个组（需求删除联动，owner 2026-12-04 同款语义）：组整个从簿上消失。 */
    forget(req: string): void {
      delete file.groups[req];
      save();
    },

    /** 全部遗忘（管家记忆「全部清空」联动）：groups.json 回到空簿。 */
    forgetAll(): void {
      file = { v: 1, groups: {} };
      claim = null;
      generation += 1;
      inflight = null;
      save();
    },

    /** 调度一拍（测试与生产定时器共用同一入口）。 */
    tick,

    /** 等在途批处理落定（测试用；无在途立即返回）。 */
    async settled(): Promise<void> {
      if (inflight) await inflight;
    },

    start(): void {
      if (timer) return;
      timer = setInterval(tick, tickMs);
      (timer as { unref?: () => void }).unref?.();
    },

    stop(): void {
      if (timer) clearInterval(timer);
      if (actTimer) clearTimeout(actTimer);
      timer = null;
      actTimer = null;
    },

    /** 组快照（实况页/路由用）：只给仍有内容的组，时间序；认领中的组标 claimed。 */
    groups(): ButlerGroupView[] {
      return Object.entries(file.groups)
        .filter(([, record]) => record.inbox.length > 0)
        .map(([req, record]) => ({
          req,
          count: record.inbox.length,
          firstAt: record.inbox[0]?.at ?? null,
          lastAt: record.inbox.at(-1)?.at ?? null,
          level: record.inbox.reduce<GroupEventLevel>((max, event) => (levelRank[event.level] > levelRank[max] ? event.level : max), "record"),
          state: claim?.req === req ? ("claimed" as const) : ("pending" as const),
          events: [...record.inbox],
        }))
        .sort((a, b) => (a.firstAt ?? "").localeCompare(b.firstAt ?? ""));
    },
  };
}

export type ButlerEventGroups = ReturnType<typeof createButlerEventGroups>;
