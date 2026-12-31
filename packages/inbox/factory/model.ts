/**
 * 数字化工厂 · 视图模型（纯函数，无 React / Pixi）：原始数据 → 场景画什么。
 *
 * 场景（scene/）只认这里出来的 `FactoryView`，不认任何 API 形状；React 侧把轮询
 * 到的数据喂进来，把 `diffViews` 吐出的事件交给场景做演出（飘字 / 彩带 / 音效）。
 * 规则全在这一个文件里，改玩法不用碰画。
 *
 * 工厂隐喻（owner 2026-12-09 定稿）：需求卡=工单箱 / 执行会话=工人 / 管家=工头猫头鹰 /
 * 待审批=签字台 / 交付物=桌角的小箱子 / token=电表 / 轨迹=电报 / 归档=仓库。
 */
import type { InboxButlerApprovalsModel, InboxButlerGroupItem, InboxButlerLedgerRow, InboxButlerQueueItem, InboxButlerTraceEntry } from '../api';
import { REQUIREMENT_STAGES, requirementStageLabel, type Requirement, type RequirementCheckpointKind } from '@plannotator/core/requirements-types';
import { checkpointStatesOf } from '@plannotator/core/requirement-checkpoints';

/** 一轮 token 用量（电表读数）。 */
export interface Usage {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

/** 工单箱的站位：广场桌上（投放口坑 / 设计侧 / 实现侧）；归档的进仓库。 */
export type StationId = 'intake' | 'design' | 'build' | 'store';

/** 线上工单箱的颜色（按需求 id 稳定散列，别的单进出不换色）。 */
const CRATE_COLORS = [0x4a90d9, 0xe8833a, 0x3a9ba8, 0x9b6dd6, 0x6fbf5a, 0xe05d75, 0xd9b23a, 0x7f6dd6, 0x57b8c4, 0xc9705c] as const;

export function colorOf(req: string): number {
  let hash = 0;
  for (let i = 0; i < req.length; i++) hash = (hash * 31 + req.charCodeAt(i)) >>> 0;
  return CRATE_COLORS[hash % CRATE_COLORS.length];
}

/** 阶段在生命周期里的位次（1 起；done=满格）。triage 是历史遗留值，按设计算。 */
export function stageStep(stage: string): number {
  if (stage === 'triage') return 1;
  const at = REQUIREMENT_STAGES.findIndex((entry) => entry.id === stage);
  return at < 0 ? 1 : at + 1;
}

/** 需求 → 站位。归档的进仓库；其余都留在广场桌上（完工的单桌上亮「完工」，等入仓）。 */
export function stationOf(row: Pick<InboxButlerLedgerRow, 'stage' | 'archived'>, hasThreads: boolean): StationId {
  if (row.archived) return 'store';
  if (!hasThreads) return 'intake';
  return row.stage === 'design' || row.stage === 'design-review' ? 'design' : 'build';
}

/** 一张工单箱。 */
export interface CrateView {
  req: string;
  title: string;
  color: number;
  station: StationId;
  /** 原始阶段 id 与中文名（箱子上的小字）。 */
  stage: string;
  stageLabel: string;
  /** 阶段进度 1..6。 */
  step: number;
  /** 名下有会话正在出活。 */
  working: boolean;
  /** 欠活件数（未闭环 + 事件组）。 */
  flag: number;
  /** 有待批件等厂长签字。 */
  signing: boolean;
  /** 名下的待批件数量（签字台里属于这张单的件数）。 */
  signingCount: number;
  /** 这张单做完了（还没归档）：桌上亮「完工」，等厂长入仓。 */
  done: boolean;
  /** 自动档（owner 2026-12-31 spec）：这张单走自闭环（计划/交付管家审）。 */
  auto: boolean;
  /** 这个需求名下「等你」未读留言数（owner 2026-12-15「等你留言只展示未读」）。 */
  waiting: number;
  /** 同需求已读的等你留言数（已读折叠在面板里,木牌上以灰条提示）。 */
  waitingRead: number;
  /** 最新一条等你留言的纯文本摘要（优先未读;木牌上直接展示；空串=没有）。 */
  waitingSummary: string;
  /** 名下交付物（新在前）：桌角堆小箱子，裁决上色。 */
  dlvs: { id: string; verdict: 'approved' | 'annotated' | 'ignored' | null }[];
  /** 自动档检查点（owner 2026-12-31「工人干活的标准」）：三个 kind 的现状（固定顺序；卡上只对自动档显示 1/3 进度）。 */
  checkpoints: { kind: RequirementCheckpointKind; label: string; state: 'ok' | 'stale' | 'missing' }[];
}

/** 一位工人 = 一个执行会话。 */
export interface WorkerView {
  id: string;
  req: string;
  label: string;
  working: boolean;
  /** 这个需求名下「等你」未读留言数（机器人头上的数字徽章，owner 2026-12-17「谁有问题一眼看到」）。 */
  waiting: number;
}

export interface TelegramView {
  id: string;
  at: string;
  text: string;
  /** 要紧的（看门狗超时 / 熔断）用醒目色。 */
  hot: boolean;
}

export interface FactoryView {
  /** 全部工单箱（广场桌上与仓库里的）。 */
  crates: CrateView[];
  workers: WorkerView[];
  /** 签字台上等厂长的件数。 */
  pending: number;
  /** 工头最近一句话（没有就空串）。 */
  foremanText: string;
  /** 留言未读分档（owner 2026-12-12）:waiting=【等你】,info=【知会】。 */
  foremanWaiting: number;
  foremanInfo: number;
  foremanBusy: boolean;
  /** 管家闲满 10 分钟（工作台同款口径）→ 看台上的猫头鹰打盹。 */
  foremanSleeping: boolean;
  telegram: TelegramView[];
  /** 看门狗超时件数（狗叫不叫）。 */
  watchdog: number;
  tokens: { input: number; output: number; cache: number; sessions: number; lastOutput: number };
  /** 运转率 0..100：线上工单里正在出活的占比。 */
  load: number;
  running: number;
  activeCount: number;
}

export interface FactoryInput {
  ledger: InboxButlerLedgerRow[] | null;
  queue: InboxButlerQueueItem[];
  groups: InboxButlerGroupItem[];
  approvals: InboxButlerApprovalsModel | null;
  trace: InboxButlerTraceEntry[];
  tokens: { count: number; sum: Usage; last: Usage | null };
  requirements: Requirement[] | null;
  /** 会话 id → 列表行（取会话名）。 */
  rowsByThread: Map<string, { subject?: string | null; busy?: boolean | null; run?: string | null }>;
  /** 活跃会话 id 集合（列表已加载时给出：归档/删除的会话不在里面，工人不再站到需求旁；
   *  缺省/null = 会话列表还没读到，按旧行为把需求挂的线程都画出来）。 */
  activeThreadIds?: ReadonlySet<string> | null;
  foremanText: string;
  /** 留言未读分档（owner 2026-12-12）:waiting=【等你】,info=【知会】。 */
  foremanWaiting: number;
  foremanInfo: number;
  foremanBusy: boolean;
  /** 管家闲满 10 分钟（工作台同款,可选:缺省不打盹）。 */
  foremanSleeping?: boolean;
  /** 每个需求名下的「等你」留言（owner 2026-12-15）:req → { count=未读条数, read=已读条数, excerpt }。 */
  waitingByReq?: Map<string, { count: number; read?: number; excerpt: string }>;
}

const MAX_WORKERS = 24;
const MAX_TELEGRAM = 40;

function shortName(title: string, max: number): string {
  const clean = title.trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/** 需求名下的交付物（新在前）：桌角小箱子的数据。 */
function dlvsOf(requirement: Requirement | undefined): { id: string; verdict: 'approved' | 'annotated' | 'ignored' | null }[] {
  return (requirement?.deliverables ?? [])
    .slice()
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .map((d) => ({ id: d.id, verdict: d.verdict ?? null }));
}

/** 原始数据 → 场景视图。ledger 还没读到时返回 null（场景先空着）。 */
export function buildView(input: FactoryInput): FactoryView | null {
  const rows = input.ledger;
  if (!rows) return null;
  const reqById = new Map((input.requirements ?? []).map((r) => [r.id, r]));
  const pending = input.approvals?.approvals.pending ?? [];
  // 待签口径（owner 2026-12-13「点待签进签字台是空的」）:只认已挂审批（approvals）——
  // 队列里的 review/approve 事件是球还在管家手里的审阅待办（管家去 request-review 挂上）,
  // 只算欠活角标,不亮待签;待签亮 = 签字台必有件,点进去不会扑空。
  const signingCounts = new Map<string, number>();
  for (const entry of pending) {
    const req = entry.detail.requirement;
    if (req) signingCounts.set(req, (signingCounts.get(req) ?? 0) + 1);
  }

  // 欠活按需求分桶（与管家台同一口径：未闭环 + 事件组）;队列 review/approve 只算欠活,不亮待签。
  const flags = new Map<string, number>();
  for (const item of input.queue) {
    if (item.req) flags.set(item.req, (flags.get(item.req) ?? 0) + 1);
  }
  for (const group of input.groups) flags.set(group.req, (flags.get(group.req) ?? 0) + 1);

  const crates: CrateView[] = [];
  const workers: WorkerView[] = [];
  let running = 0;
  let activeCount = 0;
  let sessions = 0;
  for (const row of rows) {
    const requirement = reqById.get(row.req);
    const threads = requirement?.threads ?? [];
    // 工人 = 活跃会话：归档或删除的会话不再站在需求旁边（列表加载后按活跃 id 过滤）；
    // 名下没有活跃会话了就退回投放口坑，等重新派活。
    const visibleThreads = input.activeThreadIds ? threads.filter((threadId) => input.activeThreadIds!.has(threadId)) : threads;
    const station = stationOf(row, visibleThreads.length > 0);
    const done = row.stage === 'done';
    // 会话真正在跑就算出活，阶段 done 不压掉它（owner 2026-12-16「完工的机器人站着不动」：
    // 管家台会话明明「工作中」，机器人却不能既不算干活也不算打盹）。运转率/分母下面仍不含完工单。
    const working = station !== 'store' && visibleThreads.length > 0 && row.live?.working === true;
    const wait = input.waitingByReq?.get(row.req);
    crates.push({
      req: row.req,
      title: row.title,
      color: colorOf(row.req),
      station,
      stage: row.stage,
      stageLabel: requirementStageLabel(row.stage as never),
      step: stageStep(row.stage),
      working,
      flag: flags.get(row.req) ?? 0,
      signing: (signingCounts.get(row.req) ?? 0) > 0,
      signingCount: signingCounts.get(row.req) ?? 0,
      done,
      auto: reqById.get(row.req)?.mode === 'auto',
      waiting: wait?.count ?? 0,
      waitingRead: wait?.read ?? 0,
      waitingSummary: wait?.excerpt ?? '',
      dlvs: dlvsOf(requirement),
      checkpoints: checkpointStatesOf(requirement ?? {}).map((entry) => ({ kind: entry.kind, label: entry.label, state: entry.state })),
    });
    // 运转口径只算还要干的单：完工的与仓库里的都不占「在跑」分母。
    if (station !== 'store' && !done) {
      activeCount++;
      if (working) running++;
      sessions += row.live?.sessions ?? 0;
    }
    for (const threadId of visibleThreads) {
      if (workers.length >= MAX_WORKERS) break;
      // 会话粒度的工作状态（owner 2026-12-10「一个单两个会话只有一个在干,两个小人都在跳舞」）:
      // 与管家工作台的会话行「工作中」同一口径（RequirementsPanel：run === 'working' || busy === true）——
      // 行上的 run 字（launch 启动的会话）或 busy（连接的 poll 说有回合在跑）都算在出活;
      // 需求级 live.working 只是"单上有人在干",不能拿来让全员共舞——闲着的工人要站住。
      const threadRow = input.rowsByThread.get(threadId);
      workers.push({
        id: threadId,
        req: row.req,
        label: shortName(threadRow?.subject?.trim() || `会话 …${threadId.slice(-6)}`, 14),
        working: threadRow?.run === 'working' || threadRow?.busy === true,
        waiting: wait?.count ?? 0,
      });
    }
  }

  const telegram: TelegramView[] = [...input.trace]
    .reverse()
    .slice(0, MAX_TELEGRAM)
    .map((entry) => ({
      id: entry.id,
      at: entry.at,
      text: shortName(entry.summary, 46),
      hot: entry.summary.includes('未开工') || entry.subtype === 'delivery.unstarted' || entry.type === 'fuse',
    }));

  return {
    crates,
    workers,
    pending: pending.length,
    foremanText: shortName(input.foremanText, 40),
    foremanWaiting: input.foremanWaiting,
    foremanInfo: input.foremanInfo,
    foremanBusy: input.foremanBusy,
    foremanSleeping: input.foremanSleeping === true,
    telegram,
    // 看门狗角标与 WatchdogPanel 同口径（owner 2026-12-27「为啥看门狗上一直有一个 1」）：
    // 只数最近 24 小时内「派话 5 分钟没开工」的吠——旧口径数的是最近 40 条电报里的历史
    // 狂吠，一条上个月的超时会一直在窗口里顶着角标不掉。历史账在电报里翻，狗只管现在。
    watchdog: input.trace.filter(
      (entry) => Date.now() - Date.parse(entry.at) < 24 * 60 * 60_000 && (entry.summary.includes('未开工') || entry.subtype === 'delivery.unstarted'),
    ).length,
    tokens: {
      input: input.tokens.sum.input,
      output: input.tokens.sum.output,
      cache: input.tokens.sum.cacheRead,
      sessions,
      lastOutput: input.tokens.last?.output ?? 0,
    },
    load: activeCount > 0 ? Math.round((running / activeCount) * 100) : 0,
    running,
    activeCount,
  };
}

/* ═══ 事件：两次视图之间的变化 → 演出 ═══ */

/** 经验值（progress.ts 同源口径：阶段每进一格 20、出货 200、交付 30、批准 70、退回 10）。 */
export const XP = { step: 20, ship: 200, deliver: 30, approved: 70, annotated: 10 } as const;

export type FxEvent =
  | { kind: 'new-order'; req: string; title: string; xp: number }
  | { kind: 'advance'; req: string; title: string; label: string; xp: number }
  | { kind: 'ship'; req: string; title: string; xp: number }
  | { kind: 'store'; req: string; title: string }
  | { kind: 'start'; req: string; title: string }
  | { kind: 'alarm'; count: number }
  | { kind: 'stamp'; count: number }
  | { kind: 'deliver'; req: string; xp: number }
  | { kind: 'verdict'; req: string; approved: boolean; xp: number }
  | { kind: 'speech'; text: string }
  | { kind: 'telegram'; text: string; hot: boolean }
  /** 升级 / 解锁成就：不由 diffViews 产生，由成长面板（progress.ts）的变化产生。 */
  | { kind: 'levelup'; level: number; title: string }
  | { kind: 'trophy'; name: string; icon: string };

/** 上一帧视图 → 这一帧视图，吐出该演出的事件（首次加载没有事件）。 */
export function diffViews(prev: FactoryView | null, next: FactoryView): FxEvent[] {
  if (!prev) return [];
  const events: FxEvent[] = [];
  const before = new Map(prev.crates.map((crate) => [crate.req, crate]));
  for (const crate of next.crates) {
    const was = before.get(crate.req);
    if (!was) {
      if (crate.station !== 'store') events.push({ kind: 'new-order', req: crate.req, title: crate.title, xp: XP.step * crate.step });
      continue;
    }
    if (crate.done && !was.done) {
      // 完工留在桌上（owner 2026-12-11）：桌上盖章庆祝，归档才进仓库。
      events.push({ kind: 'ship', req: crate.req, title: crate.title, xp: XP.ship });
    } else if (crate.station !== was.station) {
      if (crate.station === 'store') events.push({ kind: 'store', req: crate.req, title: crate.title });
      else events.push({ kind: 'advance', req: crate.req, title: crate.title, label: crate.stageLabel, xp: XP.step * Math.max(0, crate.step - was.step) });
    } else if (crate.step > was.step && crate.station !== 'store' && !crate.done) {
      events.push({ kind: 'advance', req: crate.req, title: crate.title, label: crate.stageLabel, xp: XP.step * (crate.step - was.step) });
    }
    if (crate.working && !was.working) events.push({ kind: 'start', req: crate.req, title: crate.title });
  }
  // 被删掉的单（按单销毁）不演出，场景里自己淡出。

  // 交付物挂在需求桌上：新交付落一只小箱子，裁决变色给经验。
  const dlvsBefore = new Map(prev.crates.map((crate) => [crate.req, crate.dlvs]));
  for (const crate of next.crates) {
    if (crate.station === 'store') continue;
    const before = dlvsBefore.get(crate.req) ?? [];
    const ids = new Set(before.map((d) => d.id));
    const verdicts = new Map(before.map((d) => [d.id, d.verdict]));
    for (const dlv of crate.dlvs) {
      if (!ids.has(dlv.id)) events.push({ kind: 'deliver', req: crate.req, xp: XP.deliver });
      else if ((dlv.verdict === 'approved' || dlv.verdict === 'annotated') && verdicts.get(dlv.id) !== dlv.verdict) {
        events.push({ kind: 'verdict', req: crate.req, approved: dlv.verdict === 'approved', xp: dlv.verdict === 'approved' ? XP.approved : XP.annotated });
      }
    }
  }

  if (next.pending > prev.pending) events.push({ kind: 'alarm', count: next.pending });
  if (next.pending < prev.pending) events.push({ kind: 'stamp', count: prev.pending - next.pending });

  const newest = next.telegram[0];
  if (newest && newest.id !== prev.telegram[0]?.id) events.push({ kind: 'telegram', text: newest.text, hot: newest.hot });
  // 工头正在流式回话时不逐字演：等这轮说完（busy 落下）才冒一次气泡。
  if (next.foremanText && next.foremanText !== prev.foremanText && !next.foremanBusy) events.push({ kind: 'speech', text: next.foremanText });

  return events;
}
