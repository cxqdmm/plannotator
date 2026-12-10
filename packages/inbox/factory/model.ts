/**
 * 数字化工厂 · 视图模型（纯函数，无 React / Pixi）：原始数据 → 场景画什么。
 *
 * 场景（scene/）只认这里出来的 `FactoryView`，不认任何 API 形状；React 侧把轮询
 * 到的数据喂进来，把 `diffViews` 吐出的事件交给场景做演出（飘字 / 彩带 / 音效）。
 * 规则全在这一个文件里，改玩法不用碰画。
 *
 * 工厂隐喻（owner 2026-12-09 定稿）：需求卡=工单箱 / 执行会话=工人 / 管家=工头猫头鹰 /
 * 待审批=签字台 / 交付物=出货带上的箱子 / token=电表 / 轨迹=电报 / 归档=仓库。
 */
import type { InboxButlerApprovalsModel, InboxButlerGroupItem, InboxButlerLedgerRow, InboxButlerQueueItem, InboxButlerTraceEntry } from '../api';
import { REQUIREMENT_STAGES, requirementStageLabel, type Deliverable, type Requirement } from '@plannotator/core/requirements-types';

/** 一轮 token 用量（电表读数）。 */
export interface Usage {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

/** 工单箱在线上的站位：投放口 → 设计工位 → 实现工位 → 出货平台；归档的进仓库。 */
export type StationId = 'intake' | 'design' | 'build' | 'dock' | 'store';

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

/** 需求 → 站位。还没派会话的停在投放口；做完了上出货平台；归档的进仓库。 */
export function stationOf(row: Pick<InboxButlerLedgerRow, 'stage' | 'archived'>, hasThreads: boolean): StationId {
  if (row.archived) return 'store';
  if (row.stage === 'done') return 'dock';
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
}

/** 一位工人 = 一个执行会话。 */
export interface WorkerView {
  id: string;
  req: string;
  label: string;
  working: boolean;
}

/** 出货带上的一只箱子 = 一件交付物。 */
export interface BoxView {
  id: string;
  title: string;
  reqId: string;
  reqTitle: string;
  verdict: 'approved' | 'annotated' | null;
}

export interface TelegramView {
  id: string;
  at: string;
  text: string;
  /** 要紧的（看门狗超时 / 熔断）用醒目色。 */
  hot: boolean;
}

export interface FactoryView {
  /** 全部工单箱（含出货平台与仓库里的）。 */
  crates: CrateView[];
  workers: WorkerView[];
  boxes: BoxView[];
  /** 签字台上等厂长的件数。 */
  pending: number;
  /** 工头最近一句话（没有就空串）。 */
  foremanText: string;
  foremanUnread: number;
  foremanBusy: boolean;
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
  rowsByThread: Map<string, { subject?: string | null }>;
  foremanText: string;
  foremanUnread: number;
  foremanBusy: boolean;
}

const MAX_WORKERS = 24;
const MAX_BOXES = 12;
const MAX_TELEGRAM = 40;

function shortName(title: string, max: number): string {
  const clean = title.trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

function boxTitle(deliverable: Deliverable): string {
  const named = deliverable.title?.trim();
  if (named) return named;
  const tail = deliverable.ref.split(/[\\/]/).pop();
  return tail || '交付物';
}

/** 原始数据 → 场景视图。ledger 还没读到时返回 null（场景先空着）。 */
export function buildView(input: FactoryInput): FactoryView | null {
  const rows = input.ledger;
  if (!rows) return null;
  const reqById = new Map((input.requirements ?? []).map((r) => [r.id, r]));
  const pending = input.approvals?.approvals.pending ?? [];
  const signingReqs = new Set(pending.map((entry) => entry.detail.requirement).filter((id): id is string => !!id));

  // 欠活按需求分桶（与管家台同一口径：未闭环 + 事件组）。
  const flags = new Map<string, number>();
  for (const item of input.queue) {
    if (item.req) flags.set(item.req, (flags.get(item.req) ?? 0) + 1);
    if (item.req && (item.kind === 'approve' || item.kind === 'review')) signingReqs.add(item.req);
  }
  for (const group of input.groups) flags.set(group.req, (flags.get(group.req) ?? 0) + 1);

  const crates: CrateView[] = [];
  const workers: WorkerView[] = [];
  let running = 0;
  let activeCount = 0;
  let sessions = 0;
  for (const row of rows) {
    const threads = reqById.get(row.req)?.threads ?? [];
    const station = stationOf(row, threads.length > 0);
    const working = station !== 'dock' && station !== 'store' && row.live?.working === true;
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
      signing: signingReqs.has(row.req),
    });
    if (station !== 'dock' && station !== 'store') {
      activeCount++;
      if (working) running++;
      sessions += row.live?.sessions ?? 0;
    }
    for (const threadId of threads) {
      if (workers.length >= MAX_WORKERS) break;
      // 会话粒度的工作状态（owner 2026-12-10「一个单两个会话只有一个在干,两个小人都在跳舞」）:
      // 行上的 busy 才是「这个会话正在出活」;需求的 live.working 只是"单上有人在干",
      // 不能拿它让全员共舞——闲着的工人要站住。
      const threadRow = input.rowsByThread.get(threadId) as { busy?: true } | undefined;
      workers.push({
        id: threadId,
        req: row.req,
        label: shortName(input.rowsByThread.get(threadId)?.subject?.trim() || `会话 …${threadId.slice(-6)}`, 14),
        working: threadRow?.busy === true,
      });
    }
  }

  const boxes: BoxView[] = (input.requirements ?? [])
    .flatMap((r) => (r.deliverables ?? []).map((d) => ({ d, r })))
    .sort((a, b) => (a.d.created_at < b.d.created_at ? 1 : -1))
    .slice(0, MAX_BOXES)
    .map(({ d, r }) => ({
      id: d.id,
      title: shortName(boxTitle(d), 12),
      reqId: r.id,
      reqTitle: r.title,
      verdict: d.verdict ?? null,
    }));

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
    boxes,
    pending: pending.length,
    foremanText: shortName(input.foremanText, 40),
    foremanUnread: input.foremanUnread,
    foremanBusy: input.foremanBusy,
    telegram,
    watchdog: telegram.filter((entry) => entry.hot).length,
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
  | { kind: 'deliver'; id: string; title: string; xp: number }
  | { kind: 'verdict'; id: string; title: string; approved: boolean; xp: number }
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
      if (crate.station !== 'dock' && crate.station !== 'store') events.push({ kind: 'new-order', req: crate.req, title: crate.title, xp: XP.step * crate.step });
      continue;
    }
    if (crate.station !== was.station) {
      if (crate.station === 'dock') events.push({ kind: 'ship', req: crate.req, title: crate.title, xp: XP.ship });
      else if (crate.station === 'store') events.push({ kind: 'store', req: crate.req, title: crate.title });
      else events.push({ kind: 'advance', req: crate.req, title: crate.title, label: crate.stageLabel, xp: XP.step * Math.max(0, crate.step - was.step) });
    } else if (crate.step > was.step && crate.station !== 'store') {
      events.push({ kind: 'advance', req: crate.req, title: crate.title, label: crate.stageLabel, xp: XP.step * (crate.step - was.step) });
    }
    if (crate.working && !was.working) events.push({ kind: 'start', req: crate.req, title: crate.title });
  }
  // 被删掉的单（按单销毁）不演出，场景里自己淡出。

  const boxesBefore = new Map(prev.boxes.map((box) => [box.id, box]));
  for (const box of next.boxes) {
    const was = boxesBefore.get(box.id);
    if (!was) {
      events.push({ kind: 'deliver', id: box.id, title: box.title, xp: XP.deliver });
    } else if (box.verdict !== was.verdict && box.verdict) {
      events.push({ kind: 'verdict', id: box.id, title: box.title, approved: box.verdict === 'approved', xp: box.verdict === 'approved' ? XP.approved : XP.annotated });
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
