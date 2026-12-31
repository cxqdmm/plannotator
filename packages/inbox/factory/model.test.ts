/**
 * 数字化工厂的视图模型（model.ts）。要挡住的问题：工单站错站位、欠活 / 待签漏标、
 * 两次轮询之间的变化漏演或乱演（多飘经验、升级弹错、工头说话时逐字冒气泡）。
 */
import { expect, test } from 'bun:test';
import type { InboxButlerApprovalsModel, InboxButlerLedgerRow } from '../api';
import type { Requirement } from '@plannotator/core/requirements-types';
import { XP, buildView, diffViews, stationOf, type FactoryInput } from './model';

const row = (req: string, over: Partial<InboxButlerLedgerRow> = {}): InboxButlerLedgerRow => ({
  req, title: req, stage: 'design', archived: false, next_action: null, waiting: 0, running: 0, ...over,
});
const requirement = (id: string, over: Partial<Requirement> = {}): Requirement => ({
  id, title: id, notes: '', stage: 'design', priority: 'none', deliverables: [], threads: [], suggestions: [], contexts: [],
  created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...over,
});
const approvals = (pending: { requirement?: string }[]): InboxButlerApprovalsModel => ({
  approvals: { pending: pending.map((detail, i) => ({ id: `ap_${i}`, detail })) as never, decided: [] },
  auto: {},
});
const input = (over: Partial<FactoryInput> = {}): FactoryInput => ({
  ledger: [],
  queue: [],
  groups: [],
  approvals: null,
  trace: [],
  tokens: { count: 0, sum: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, last: null },
  requirements: [],
  rowsByThread: new Map(),
  foremanText: '',
  foremanWaiting: 0,
  foremanInfo: 0,
  foremanBusy: false,
  ...over,
});
const working = { running: 1, live: { sessions: 1, working: true, idleMs: null } };

test('站位：没派会话的停在投放口坑，完工留在桌上，归档的进仓库', () => {
  expect(stationOf({ stage: 'design', archived: false }, false)).toBe('intake');
  expect(stationOf({ stage: 'design', archived: false }, true)).toBe('design');
  expect(stationOf({ stage: 'design-review', archived: false }, true)).toBe('design');
  expect(stationOf({ stage: 'dev', archived: false }, true)).toBe('build');
  expect(stationOf({ stage: 'qa', archived: false }, true)).toBe('build');
  expect(stationOf({ stage: 'code-review', archived: false }, true)).toBe('build');
  // 完工不换桌（owner 2026-12-11「出货口退役」）：留在自己坑位上等入仓。
  expect(stationOf({ stage: 'done', archived: false }, true)).toBe('build');
  // 归档优先于一切：进仓库。
  expect(stationOf({ stage: 'done', archived: true }, true)).toBe('store');
  expect(stationOf({ stage: 'dev', archived: true }, true)).toBe('store');
});

test('台账没读到之前没有视图', () => {
  expect(buildView(input({ ledger: null }))).toBeNull();
});

test('视图：站位、完工标记、工人、欠活角标、待签气泡、运转率', () => {
  const view = buildView(input({
    ledger: [
      row('a', { stage: 'design', ...working }),
      row('b', { stage: 'dev' }),
      row('c', { stage: 'done' }),
      row('d', { stage: 'done', archived: true }),
    ],
    requirements: [requirement('a', { threads: ['t1', 't2'] }), requirement('b', { threads: ['t3'] }), requirement('c'), requirement('d')],
    queue: [
      { kind: 'approve', req: 'b', title: '送审', directive: '', since: '', seen: false },
      { kind: 'nag', req: null, title: '不归任何单', directive: '', since: '', seen: true },
    ],
    groups: [{ req: 'a', count: 2, firstAt: null, lastAt: null, level: 'notify', state: 'pending', events: [] }],
    approvals: approvals([{ requirement: 'a' }]),
    rowsByThread: new Map([['t1', { subject: '会话一', busy: true }]]),
  }))!;
  // c 完工没会话 → 停在投放口坑；d 归档 → 仓库。
  expect(view.crates.map((crate) => crate.station)).toEqual(['design', 'build', 'intake', 'store']);
  expect(view.crates.map((crate) => crate.done)).toEqual([false, false, true, true]);
  // a：事件组 1 件欠活 + 名下有张待批单（真审批→待签）。
  expect(view.crates[0]).toMatchObject({ working: true, flag: 1, signing: true, step: 1 });
  // b：队列 approve 只算欠活,不亮待签（owner 2026-12-13「点待签进签字台是空的」——
  // 球还在管家手里的审阅待办,等 request-review 挂上才亮待签）。
  expect(view.crates[1]).toMatchObject({ working: false, flag: 1, signing: false, step: 3 });
  expect(view.crates[2]).toMatchObject({ working: false, flag: 0, signing: false, step: 6 });
  // 工人是会话粒度（owner 2026-12-10「一个单两个会话只有一个在干,两个小人都在跳舞」）:
  // t1 行上有 busy＝在出活,跳舞;t2/t3 没在出活,站着打瞌睡——需求级 live.working 不共享。
  expect(view.workers.map((worker) => [worker.id, worker.req, worker.label, worker.working])).toEqual([
    ['t1', 'a', '会话一', true],
    ['t2', 'a', '会话 …t2', false],
    ['t3', 'b', '会话 …t3', false],
  ]);
  // 头上「等你」数字徽章（owner 2026-12-17）：工人带上需求名下的未读等你数，谁有问题一眼看到。
  expect(view.workers.map((worker) => [worker.id, worker.waiting])).toEqual([
    ['t1', 0],
    ['t2', 0],
    ['t3', 0],
  ]);
  expect(view.pending).toBe(1);
  // 运转口径不含完工单：c 完工、d 入仓，都不占分母。
  expect(view.activeCount).toBe(2);
  expect(view.running).toBe(1);
  expect(view.load).toBe(50);
  expect(view.tokens.sessions).toBe(1);
});

test('工人干活与管家工作台会话行同一口径：run === working 或 busy === true', () => {
  const view = buildView(input({
    ledger: [row('a', { stage: 'dev' })],
    requirements: [requirement('a', { threads: ['t1', 't2', 't3'] })],
    rowsByThread: new Map([
      ['t1', { subject: '启动的会话', run: 'working' }],
      ['t2', { subject: '手动起的会话', busy: true }],
      ['t3', { subject: '刚启动的会话', run: 'starting' }],
    ]),
  }))!;
  expect(view.workers.map((worker) => [worker.id, worker.working])).toEqual([
    ['t1', true],
    ['t2', true],
    ['t3', false],
  ]);
});

test('完工需求的会话仍在干活：工人照常出活、工单也标 working（不被 stage done 压成站桩）', () => {
  const view = buildView(input({
    ledger: [row('c', { stage: 'done', ...working })],
    requirements: [requirement('c', { stage: 'done', threads: ['t1'] })],
    rowsByThread: new Map([['t1', { subject: '还在干活的会话', busy: true }]]),
  }))!;
  expect(view.crates[0]).toMatchObject({ done: true, working: true });
  expect(view.workers.map((worker) => [worker.id, worker.working])).toEqual([['t1', true]]);
  // 运转率/分母仍不把完工单算进去。
  expect(view.activeCount).toBe(0);
  expect(view.running).toBe(0);
  // 同单会话闲下来就交给场景打盹（working=false）。
  const idle = buildView(input({
    ledger: [row('c', { stage: 'done' })],
    requirements: [requirement('c', { stage: 'done', threads: ['t1'] })],
    rowsByThread: new Map([['t1', { subject: '闲着的会话', busy: false, run: 'waiting' }]]),
  }))!;
  expect(idle.crates[0]).toMatchObject({ done: true, working: false });
  expect(idle.workers.map((worker) => worker.working)).toEqual([false]);
});

test('待签数量：同一需求多张待批单按需求聚合计数，待签气泡显示数量', () => {
  const view = buildView(input({
    ledger: [row('a', { stage: 'design' }), row('b', { stage: 'dev' })],
    requirements: [requirement('a'), requirement('b')],
    approvals: approvals([{ requirement: 'a' }, { requirement: 'a' }, { requirement: 'b' }]),
  }))!;
  expect(view.crates[0]).toMatchObject({ signing: true, signingCount: 2 });
  expect(view.crates[1]).toMatchObject({ signing: true, signingCount: 1 });
  expect(view.pending).toBe(3);

  const none = buildView(input({ ledger: [row('a')], requirements: [requirement('a')], approvals: approvals([]) }))!;
  expect(none.crates[0]).toMatchObject({ signing: false, signingCount: 0 });
});

test('归档/删除的会话不再当工人站在需求旁；名下没有活跃会话退回投放口', () => {
  const view = buildView(input({
    ledger: [row('a', { stage: 'dev', ...working })],
    requirements: [requirement('a', { threads: ['t1', 't2', 't3'] })],
    rowsByThread: new Map([['t1', { subject: '还在的会话', busy: true }]]),
    // t2 已归档（不在活跃列表）、t3 已删除（也不在）——只留 t1 一个工人。
    activeThreadIds: new Set(['t1']),
  }))!;
  expect(view.workers.map((worker) => worker.id)).toEqual(['t1']);
  expect(view.crates[0]).toMatchObject({ station: 'build', working: true });
  const none = buildView(input({
    ledger: [row('a', { stage: 'dev', ...working })],
    requirements: [requirement('a', { threads: ['t2'] })],
    rowsByThread: new Map(),
    activeThreadIds: new Set(),
  }))!;
  expect(none.workers).toEqual([]);
  expect(none.crates[0]).toMatchObject({ station: 'intake', working: false });
});

test('活跃会话列表还没读到（activeThreadIds 缺省/null）：按旧行为把线程都画出来', () => {
  const view = buildView(input({
    ledger: [row('a', { stage: 'dev' })],
    requirements: [requirement('a', { threads: ['t1'] })],
    rowsByThread: new Map(),
  }))!;
  expect(view.workers.map((worker) => worker.id)).toEqual(['t1']);
});

test('交付物挂在需求桌上：新在前，带裁决', () => {
  const deliverables = Array.from({ length: 6 }, (_, i) => ({
    id: `d${i}`, kind: 'file' as const, ref: `f${i}.md`, created_at: new Date(Date.UTC(2026, 11, 1 + i)).toISOString(), ...(i === 5 ? { verdict: 'approved' as const } : {}),
  }));
  const view = buildView(input({ ledger: [row('a')], requirements: [requirement('a', { deliverables })] }))!;
  expect(view.crates[0].dlvs.map((dlv) => dlv.id)).toEqual(['d5', 'd4', 'd3', 'd2', 'd1', 'd0']);
  expect(view.crates[0].dlvs[0]).toEqual({ id: 'd5', verdict: 'approved' });
  expect(view.crates[0].dlvs[1].verdict).toBeNull();
  // 仓库里的单也带交付物数据（桌上已不画，数据不丢）。
  const stored = buildView(input({ ledger: [row('a', { archived: true })], requirements: [requirement('a', { deliverables: deliverables.slice(0, 1) })] }))!;
  expect(stored.crates[0].dlvs).toHaveLength(1);
});

test('电报：最新在最前，超时与熔断标成要紧的', () => {
  const view = buildView(input({
    ledger: [],
    // 轨迹接口给的是旧在前。
    trace: [
      { id: 'old', at: '2026-12-10T01:00:00Z', type: 'event', summary: '开工' },
      { id: 'fuse', at: '2026-12-10T02:00:00Z', type: 'fuse', summary: '熔断' },
      { id: 'new', at: '2026-12-10T03:00:00Z', type: 'event', subtype: 'delivery.unstarted', summary: '派单 5 分钟未开工' },
    ],
  }))!;
  expect(view.telegram.map((entry) => entry.id)).toEqual(['new', 'fuse', 'old']);
  expect(view.telegram.map((entry) => entry.hot)).toEqual([true, true, false]);
  expect(view.watchdog).toBe(2);
});

test('演出：首次加载没有事件；换站、开工、新交付、新待批各有各的事件', () => {
  const base = buildView(input({ ledger: [row('a')], requirements: [requirement('a', { threads: ['t1'] })] }))!;
  expect(diffViews(null, base)).toEqual([]);

  const next = buildView(input({
    ledger: [row('a', { stage: 'dev', ...working })],
    requirements: [requirement('a', { stage: 'dev', threads: ['t1'], deliverables: [{ id: 'd1', kind: 'file', ref: 'x', created_at: '2026-12-10T00:00:00Z' }] })],
    approvals: approvals([{ requirement: 'a' }]),
  }))!;
  const events = diffViews(base, next);
  expect(events.map((event) => event.kind).sort()).toEqual(['advance', 'alarm', 'deliver', 'start']);
  // 设计（1）→ 开发（3）：进两格，经验按格数算。
  expect(events.find((event) => event.kind === 'advance')).toMatchObject({ req: 'a', label: '需求开发', xp: XP.step * 2 });
  expect(events.find((event) => event.kind === 'deliver')).toMatchObject({ req: 'a', xp: XP.deliver });
  expect(events.find((event) => event.kind === 'alarm')).toMatchObject({ count: 1 });
  expect(diffViews(next, next)).toEqual([]);
});

test('演出：完工在桌上庆祝（不换站、不再叠 advance），归档是入仓，删掉不演', () => {
  const active = buildView(input({ ledger: [row('a', { stage: 'code-review' })], requirements: [requirement('a', { threads: ['t1'] })] }))!;
  const done = buildView(input({ ledger: [row('a', { stage: 'done' })], requirements: [requirement('a', { threads: ['t1'], stage: 'done' })] }))!;
  // 完工那刻只演 ship：桌子不动，advance 被 done 拦住（5→6 格不再另算）。
  expect(diffViews(active, done)).toEqual([{ kind: 'ship', req: 'a', title: 'a', xp: XP.ship }]);
  const stored = buildView(input({ ledger: [row('a', { stage: 'done', archived: true })], requirements: [requirement('a', { threads: ['t1'], stage: 'done' })] }))!;
  expect(diffViews(done, stored)).toEqual([{ kind: 'store', req: 'a', title: 'a' }]);
  const gone = buildView(input({ ledger: [] }))!;
  expect(diffViews(active, gone)).toEqual([]);
});

test('演出：签字台件数下降是盖章；裁决变化按批准 / 退回给经验', () => {
  const waiting = buildView(input({
    ledger: [row('a')],
    requirements: [requirement('a', { deliverables: [{ id: 'd1', kind: 'file', ref: 'x', created_at: '2026-12-10T00:00:00Z' }] })],
    approvals: approvals([{ requirement: 'a' }, { requirement: 'a' }]),
  }))!;
  const approved = buildView(input({
    ledger: [row('a')],
    requirements: [requirement('a', { deliverables: [{ id: 'd1', kind: 'file', ref: 'x', created_at: '2026-12-10T00:00:00Z', verdict: 'approved' }] })],
  }))!;
  expect(diffViews(waiting, approved)).toEqual([
    { kind: 'verdict', req: 'a', approved: true, xp: XP.approved },
    { kind: 'stamp', count: 2 },
  ]);
  const annotated = buildView(input({
    ledger: [row('a')],
    requirements: [requirement('a', { deliverables: [{ id: 'd1', kind: 'file', ref: 'x', created_at: '2026-12-10T00:00:00Z', verdict: 'annotated' }] })],
  }))!;
  expect(diffViews(waiting, annotated)).toEqual([
    { kind: 'verdict', req: 'a', approved: false, xp: XP.annotated },
    { kind: 'stamp', count: 2 },
  ]);
});

test('演出：工头正在回话时不逐字冒气泡，说完才冒一次', () => {
  const base = buildView(input({ ledger: [], foremanText: '' }))!;
  const streaming = buildView(input({ ledger: [], foremanText: '正在', foremanBusy: true }))!;
  expect(diffViews(base, streaming)).toEqual([]);
  const settled = buildView(input({ ledger: [], foremanText: '正在说话', foremanBusy: false }))!;
  expect(diffViews(streaming, settled)).toEqual([{ kind: 'speech', text: '正在说话' }]);
});

test('等你留言挂在需求上：按需求数条数+摘要，信箱只算待批示（owner 2026-12-15）', () => {
  const view = buildView(input({
    ledger: [row('a'), row('b')],
    requirements: [requirement('a', { threads: ['t1', 't2'] }), requirement('b', { threads: ['t3'] })],
    rowsByThread: new Map([['t1', { subject: '会话一' }], ['t2', {}], ['t3', {}]] as never),
    approvals: approvals([{ requirement: 'b' }]),
    foremanWaiting: 2,
    waitingByReq: new Map([['a', { count: 2, read: 3, excerpt: '要主人拍板' }]]),
  }))!;
  expect(view.crates[0]).toMatchObject({ req: 'a', waiting: 2, waitingRead: 3, waitingSummary: '要主人拍板' });
  expect(view.crates[1]).toMatchObject({ req: 'b', waiting: 0, waitingRead: 0, waitingSummary: '' });
  // 需求 a 的两个工人都亮「等你 ×2」徽章（owner 2026-12-17「每个机器人头上展示数字标记」）。
  expect(view.workers.filter((worker) => worker.req === 'a').map((worker) => worker.waiting)).toEqual([2, 2]);
  expect(view.workers.filter((worker) => worker.req === 'b').map((worker) => worker.waiting)).toEqual([0]);
  // 待批示照旧（信箱入口退役后仍由厂长呼叫/签字台承接）。
  expect(view.pending).toBe(1);
  expect(view.foremanWaiting).toBe(2);
});

test('转达判档：标记写在过程叙述之后也认得出等你（owner 2026-12-15 现场）', async () => {
  const { relayTierOf } = await import('../components/ButlerNoticeRail');
  expect(relayTierOf('【等你】请定夺').tier).toBe('waiting');
  expect(relayTierOf('【知会】已处理').tier).toBe('info');
  // 「卡已批准——…：【等你】派工卡在项目户口…」曾被误判成知会（标记不在开头）。
  const mis = relayTierOf('卡已批准——照规矩先看板确认没有活会话，随即派工：【等你】派工卡在项目户口——这张卡还没挂项目');
  expect(mis.tier).toBe('waiting');
  expect(mis.body).toContain('派工卡在项目户口');
  expect(mis.body).not.toContain('【等你】');
  expect(relayTierOf('【对主人说】【等你】有事').tier).toBe('waiting');
  expect(relayTierOf('没有任何标记的旧消息').tier).toBe('info');
});

test('自动档检查点进工单视图（卡上进度角标）：三件固定顺序、上一轮标 stale；审核档不显示进度', () => {
  const cp = (kind: 'spec' | 'self-test' | 'standards', round = 0) => ({ kind, ref: `/d/${kind}.md`, round, at: '2026-12-31T00:00:00Z', bytes: 10 });
  const auto = requirement('auto', {
    mode: 'auto',
    changes: [{ no: 1, at: '2026-12-31T00:00:00Z', source: 'owner', what: '改范围' }],
    checkpoints: [cp('spec', 0), cp('self-test', 0)],
  });
  const review = requirement('review');
  const view = buildView(input({ ledger: [row('auto'), row('review')], requirements: [auto, review] }))!;
  const crate = view.crates.find((entry) => entry.req === 'auto')!;
  expect(crate.auto).toBe(true);
  expect(crate.checkpoints.map((entry) => entry.label)).toEqual(['需求规格', '自测用例', '开发规范符合性']);
  expect(crate.checkpoints.map((entry) => `${entry.kind}:${entry.state}`)).toEqual(['spec:ok', 'self-test:stale', 'standards:missing']);
  const plain = view.crates.find((entry) => entry.req === 'review')!;
  expect(plain.auto).toBe(false);
  expect(plain.checkpoints.every((entry) => entry.state === 'missing')).toBe(true);
});
