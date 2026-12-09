/**
 * 数字化工厂（owner 2026-12-09「管家界面变成数字化工厂——流水线、赛博朋克、可视化看到
 * 工人们干活」→ 四轮样式纠偏定稿 →「帮我开发吧,不要改动原来的,全新页面模块」）:
 * 需求卡=工单（等距四工位装配线+对位工单槽）/ 执行会话=工人 / 管家=监控室全息工头
 * / 待审批=质检站待厂长批示 / token=能耗电表 / 台账事件=事件电报 / 交付物=出货箱 /
 * 配置与数据管理=配电箱。
 * 数据全走既有 API（butlerLedger / butlerApprovals / butlerTrace / butlerTokens /
 * butlerHistory / butlerChatStream / approvals settings / engine / data memory）,
 * 会话直播复用 EmbeddedThread;现有管家页一字未动。
 * 样式语言：秩序版赛博——双色纪律（青=系统/琥珀=待厂长）,动效只留传送带与焊花。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { inboxApi, type InboxButlerApprovalsModel, type InboxButlerGroupItem, type InboxButlerLedgerRow, type InboxButlerQueueItem, type InboxButlerTraceEntry } from '../api';
import { createInboxQueryClient } from '../data/client';
import { useListModel } from '../data/queries/list';
import { putThread } from '../data/queries/thread';
import { useRequirements } from '../requirements/useRequirements';
import { subscribeRequirementFrames } from '../requirements/frames';
import { EmbeddedThread } from '../requirements/EmbeddedThread';
import { requirementStageLabel, REQUIREMENT_STAGES } from '@plannotator/core/requirements-types';
import { noticeUnreadCount, type NoticeTurn } from '../components/ButlerNoticeRail';
import { ButlerApprovals } from '../components/ButlerApprovals';
import { GroupsView, QueueView } from '../components/LiveDuty';
import { ChatPanel, ConfigPanel, DossierPanel, DlvPanel, IntakePanel, NoticesPanel, ShipPanel, StationPanel, WatchdogPanel, fmtK, timeWord, FACTORY_DARK_VARS, type DlvEntry, type ModeAction } from './FactoryPanels';

type Usage = { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number };
const EMPTY_USAGE: Usage = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };

type PanelKey = 'foreman' | 'intake' | 'notices' | 'station-design' | 'station-build' | 'review' | 'dossier' | 'dlv' | 'ship' | 'watchdog' | 'board' | 'config';

const PANEL_META: Record<PanelKey, { t: string; s: string }> = {
  foreman: { t: '厂长办公室', s: 'OWNER ↔ BUTLER · 对话主线' },
  intake: { t: '工单投放口', s: 'INTAKE · 立卡' },
  notices: { t: '工头留言签', s: 'NOTICES · 管家消息卡片栏' },
  'station-design': { t: '设计工位', s: 'DESIGN · 工人与直播' },
  'station-build': { t: '实现工位', s: 'BUILD · 工人与直播' },
  review: { t: '质检站 · 签字台', s: 'REVIEW · 待厂长批示' },
  dossier: { t: '工单档案', s: 'DOSSIER · 台账 + 会话 + 交付物' },
  dlv: { t: '出货箱 · 交付物', s: 'DELIVERABLES · 全厂最新交付' },
  ship: { t: '出货口 & 仓库', s: 'SHIP / ARCHIVE' },
  watchdog: { t: '投递看门狗', s: 'DELIVERY WATCH · 5 分钟' },
  board: { t: '全厂看板', s: 'BOARD · 实时局面' },
  config: { t: '配电箱', s: 'CONFIG · 配置 + 引擎 + 检修' },
};

/** 阶段 → 工位（设计侧 / 实现侧）。 */
const stationOf = (stage: string): 'design' | 'build' => (stage === 'design' || stage === 'design-review' ? 'design' : 'build');
/** 阶段在生命周期里的位次（进度条用,done=满格）。 */
const stageIdx = (stage: string): number => Math.max(0, REQUIREMENT_STAGES.findIndex((entry) => entry.id === stage));

export function FactoryApp() {
  // 工厂页复用的工坊件（EmbeddedThread/ThreadPane、useListModel）都从 context 拿
  // QueryClient:本组件自带 Provider,配置与主窗同款（不重试、不聚焦重拉）。
  const [queryClient] = useState(createInboxQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <FactoryScene />
    </QueryClientProvider>
  );
}

function FactoryScene() {
  const qc = useQueryClient();
  // 会话行（工坊同源 useListModel）：会话名/状态标签的数据源。
  const list = useListModel(qc);
  const rowsByThread = useMemo(
    () => new Map([...(list?.sections ?? []).flatMap((s) => s.threads), ...(list?.snoozed ?? []), ...(list?.pins ?? [])].map((row) => [row.thread_id, row])),
    [list],
  );
  // 需求（帧实时）：threads / stage / 会话归属。
  const { requirements } = useRequirements(true, subscribeRequirementFrames);
  const reqById = useMemo(() => new Map((requirements ?? []).map((r) => [r.id, r])), [requirements]);

  const [ledgerRows, setLedgerRows] = useState<InboxButlerLedgerRow[] | null>(null);
  const [queue, setQueue] = useState<InboxButlerQueueItem[]>([]);
  const [groups, setGroups] = useState<InboxButlerGroupItem[]>([]);
  const [approvalsModel, setApprovalsModel] = useState<InboxButlerApprovalsModel | null>(null);
  const [approvalsError, setApprovalsError] = useState<string | null>(null);
  const [approvalBusy, setApprovalBusy] = useState<string | null>(null);
  const [engine, setEngine] = useState<'claude-code' | 'opencode' | null>(null);
  const [trace, setTrace] = useState<InboxButlerTraceEntry[]>([]);
  const [tokens, setTokens] = useState<{ count: number; sum: Usage; last: Usage | null }>({ count: 0, sum: EMPTY_USAGE, last: null });
  const [clock, setClock] = useState(() => new Date());

  // ── 轮询:台账+审批 5s,轨迹 6s,电表 10s（与管家页同节奏的现场感）──
  const reloadCore = () => {
    void inboxApi.butlerLedger().then((answer) => {
      setLedgerRows(answer?.ledgers ?? []);
      setQueue(answer?.queue ?? []);
      setGroups(answer?.groups ?? []);
    }).catch(() => {});
    void inboxApi.butlerApprovals().then((model) => {
      setApprovalsModel(model);
      setApprovalsError(null);
    }).catch(() => {});
  };
  useEffect(() => {
    reloadCore();
    const timer = setInterval(reloadCore, 5000);
    const traceTick = () => void inboxApi.butlerTrace(80).then((answer) => setTrace(answer?.entries ?? [])).catch(() => {});
    traceTick();
    const traceTimer = setInterval(traceTick, 6000);
    const tokenTick = () =>
      void inboxApi.butlerTokens().then((answer) => {
        const sum = (answer?.turns ?? []).reduce<Usage>(
          (acc, row) => ({ input: acc.input + row.input, output: acc.output + row.output, reasoning: acc.reasoning + row.reasoning, cacheRead: acc.cacheRead + row.cacheRead, cacheWrite: acc.cacheWrite + row.cacheWrite }),
          EMPTY_USAGE,
        );
        setTokens({ count: answer?.count ?? 0, sum, last: answer?.turns?.[0] ?? null });
      }).catch(() => {});
    tokenTick();
    const tokenTimer = setInterval(tokenTick, 10000);
    const clockTimer = setInterval(() => setClock(new Date()), 1000);
    return () => {
      clearInterval(timer);
      clearInterval(traceTimer);
      clearInterval(tokenTimer);
      clearInterval(clockTimer);
    };
  }, []);

  // ── 派生:审批（质检站挂原件,卡片与管家台同源）──
  const pending = approvalsModel?.approvals.pending ?? [];
  const autoModes = approvalsModel?.auto ?? null;
  // ── 派生:活跃/完成/归档 + 工位分桶 ──
  const active = useMemo(() => (ledgerRows ?? []).filter((row) => !row.archived && row.stage !== 'done'), [ledgerRows]);
  const doneRows = useMemo(() => (ledgerRows ?? []).filter((row) => !row.archived && row.stage === 'done'), [ledgerRows]);
  const archivedRows = useMemo(() => (ledgerRows ?? []).filter((row) => row.archived), [ledgerRows]);
  const designReqs = useMemo(() => active.filter((row) => stationOf(row.stage) === 'design'), [active]);
  const buildReqs = useMemo(() => active.filter((row) => stationOf(row.stage) === 'build'), [active]);
  const runningCount = useMemo(() => active.reduce((sum, row) => sum + (row.running || 0), 0), [active]);
  const watchdogCount = useMemo(() => trace.filter((entry) => entry.summary.includes('未开工')).length, [trace]);
  const telegram = useMemo(() => [...trace].reverse(), [trace]);
  const lastReview = useMemo(() => {
    for (let i = trace.length - 1; i >= 0; i--) if (trace[i].type === 'review') return trace[i];
    return null;
  }, [trace]);
  // 全厂交付物聚合（出货传送带 + 出货箱面板的数据源）:工坊同源 deliverables,新在前。
  const dlvEntries = useMemo<DlvEntry[]>(
    () =>
      (requirements ?? [])
        .flatMap((r) => (r.deliverables ?? []).map((d) => ({ ...d, reqTitle: r.title, reqId: r.id })))
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
    [requirements],
  );
  // 会话归档过滤:与工坊菜单同一记忆键（owner 2026-12-10 会话区换 RequirementSessions 原件）。
  const [hideArchivedSessions] = useState(() => {
    try {
      return localStorage.getItem('plannotator-workshop-hide-archived-sessions') !== '0';
    } catch {
      return true;
    }
  });

  // ── 行动区按需求分桶（owner 2026-12-10「行动区是根据需求区分的,整到一块很费劲」）:
  // 每张欠活工单一卡,卡头需求名,卡内是该单的未闭环 + 事件组;无主件归「全局」卡。──
  const actionByReq = useMemo(() => {
    const entries = new Map<string, { req: string; title: string; queue: InboxButlerQueueItem[]; groups: InboxButlerGroupItem[] }>();
    const ensure = (req: string): { req: string; title: string; queue: InboxButlerQueueItem[]; groups: InboxButlerGroupItem[] } => {
      let entry = entries.get(req);
      if (!entry) {
        entry = { req, title: ledgerRows?.find((row) => row.req === req)?.title ?? reqById.get(req)?.title ?? req, queue: [], groups: [] };
        entries.set(req, entry);
      }
      return entry;
    };
    const global: InboxButlerQueueItem[] = [];
    for (const item of queue) {
      if (item.req) ensure(item.req).queue.push(item);
      else global.push(item);
    }
    for (const group of groups) ensure(group.req).groups.push(group);
    // 已归档需求不再挂行动区（owner 2026-12-10「已归档需求的行动区就不用展示了」）:
    // 归档销账后本不该有欠活,残留的事件组/队列也不该再占杆。
    const archivedIds = new Set((ledgerRows ?? []).filter((row) => row.archived).map((row) => row.req));
    const order = active.map((row) => row.req);
    const perReq = [...entries.values()]
      .filter((entry) => !archivedIds.has(entry.req))
      .sort((a, b) => {
        const ai = order.indexOf(a.req);
        const bi = order.indexOf(b.req);
        return (ai < 0 ? 999 : ai) - (bi < 0 ? 999 : bi);
      });
    return { perReq, global };
  }, [queue, groups, active, ledgerRows, reqById]);

  // ── 面板/弹层状态 ──
  const [panel, setPanel] = useState<PanelKey | null>(null);
  const [panelReq, setPanelReq] = useState<string | null>(null);
  const [sessionThread, setSessionThread] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ lead: string; id: number } | null>(null);
  const toast = (lead: string) => setToastMsg({ lead, id: Date.now() });
  // 工坊件的 portal 宿主（RequirementSessions 的弹层挂这里;pn-inbox 壳供样式作用域）
  const [pnHost, setPnHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!toastMsg) return;
    const timer = setTimeout(() => setToastMsg(null), 4200);
    return () => clearTimeout(timer);
  }, [toastMsg]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (sessionThread) setSessionThread(null);
      else if (panel) setPanel(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [panel, sessionThread]);

  const openPanel = (key: PanelKey, req?: string) => {
    if ((key === 'foreman' || key === 'notices') && !chatLoaded.current) loadChat();
    if (key === 'config' && engine === null) void inboxApi.butlerEngine().then((answer) => setEngine(answer.engine)).catch(() => {});
    setPanelReq(req ?? null);
    setPanel(key);
  };

  // ── 厂长热线:对话引擎（面板开关之间保持状态;turns 兼作留言签数据源）──
  const [chatTurns, setChatTurns] = useState<NoticeTurn[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const chatLoaded = useRef(false);
  const loadChat = () => {
    if (chatLoaded.current) return;
    chatLoaded.current = true;
    void inboxApi.butlerHistory().then((answer) => {
      setChatTurns((answer?.history ?? []).slice(-60) as NoticeTurn[]);
    }).catch(() => {});
  };
  const chatSend = (text: string, files: { name: string; mime: string; data: string }[] = [], quote?: string) => {
    const message = text.trim();
    if (!message || chatBusy) return;
    loadChat();
    const stamp = new Date().toISOString();
    setChatTurns((turns) => [...turns, { at: stamp, role: 'you', text: message }, { at: stamp, role: 'butler', text: '' }]);
    setChatBusy(true);
    inboxApi.butlerChatStream(message, {
      onDelta: (delta) =>
        setChatTurns((turns) => {
          const next = [...turns];
          const last = next[next.length - 1];
          next[next.length - 1] = { ...last, text: last.text + delta };
          return next;
        }),
    }, files, quote)
      .then((reply) =>
        setChatTurns((turns) => {
          const next = [...turns];
          const last = next[next.length - 1];
          next[next.length - 1] = { ...last, text: reply || last.text };
          return next;
        }),
      )
      .catch((cause: unknown) =>
        setChatTurns((turns) => {
          const next = [...turns];
          const last = next[next.length - 1];
          const why = cause instanceof Error ? cause.message : String(cause);
          next[next.length - 1] = { ...last, text: (last.text ? `${last.text}\n` : '') + `（这轮没成：${why}）` };
          return next;
        }),
      )
      .finally(() => setChatBusy(false));
  };

  // ── 留言签（管家消息卡）:已读/清除与管家工作台同一对键（ib-butler-cards-*）——
  // 卡 id 是确定性散列（时间+正文前40字）,两个页面读一本已读账,互相同步 ──
  const [noticeRead, setNoticeRead] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('ib-butler-cards-read') ?? '[]') as string[]; } catch { return []; }
  });
  const [noticeDismissed, setNoticeDismissed] = useState<string[]>(() => {
    try { return JSON.parse(localStorage.getItem('ib-butler-cards-dismissed') ?? '[]') as string[]; } catch { return []; }
  });
  const persistIds = (key: string, ids: string[]) => {
    try { localStorage.setItem(key, JSON.stringify(ids)); } catch { /* 存不上就算了（私模式等） */ }
  };
  const markNoticeRead = (id: string) =>
    setNoticeRead((cur) => {
      const next = [...cur, id].slice(-200);
      persistIds('ib-butler-cards-read', next);
      return next;
    });
  const dismissNoticeRead = () => {
    const dismissedNext = [...noticeDismissed, ...noticeRead].slice(-400);
    setNoticeDismissed(dismissedNext);
    persistIds('ib-butler-cards-dismissed', dismissedNext);
    setNoticeRead([]);
    persistIds('ib-butler-cards-read', []);
  };
  const noticeUnread = noticeUnreadCount(chatTurns, noticeRead, noticeDismissed);
  const chatStop = () => {
    void inboxApi.butlerStop();
  };

  // ── 质检签字（批阅台原件的完整签法:此后一律/项目/工人/备注）──
  const decideApproval = async (id: string, decision: 'approve' | 'deny', always: boolean, projectId?: string | null, agent?: string | null, note?: string) => {
    if (approvalBusy) return;
    setApprovalBusy(id);
    setApprovalsError(null);
    try {
      await inboxApi.butlerApprovalDecide(id, {
        decision,
        ...(always ? { always: true } : {}),
        ...(projectId !== undefined ? { project_id: projectId } : {}),
        ...(agent !== undefined ? { agent } : {}),
        ...(note && note.trim() ? { note: note.trim() } : {}),
      });
      reloadCore();
    } catch (cause) {
      setApprovalsError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setApprovalBusy(null);
    }
  };
  // ── 配电箱 ──
  const setMode = (action: ModeAction, mode: 'ask' | 'auto') => {
    void inboxApi.butlerApprovalSettings(action, mode).then((answer) => setApprovalsModel((cur) => (cur ? { ...cur, auto: answer.auto } : cur))).catch(() => toast('规则没存上,再试一次'));
  };
  const saveEngine = (next: 'claude-code' | 'opencode') => {
    void inboxApi.butlerEngineSave(next).then((answer) => setEngine(answer.engine)).catch(() => toast('机型没切上,再试一次'));
  };
  const clearMemory = (tier: 'conversation' | 'ledger' | 'all') => {
    const names = { conversation: '清对话记忆', ledger: '清需求台账', all: '全部清空' } as const;
    if (!window.confirm(`${names[tier]}不可恢复，确定执行？`)) return;
    void inboxApi.butlerDataClearMemory(tier).then(() => {
      toast(`${names[tier]}完成`);
      if (tier === 'conversation' || tier === 'all') {
        chatLoaded.current = false;
        setChatTurns([]);
      }
    }).catch(() => toast('检修没执行成功'));
  };
  // ── 工位线程聚合（某侧工位的全部会话）──
  const stationThreads = (side: 'design' | 'build'): string[] => {
    const rows = side === 'design' ? designReqs : buildReqs;
    return rows.flatMap((row) => reqById.get(row.req)?.threads ?? []);
  };
  const threadLabel = (threadId: string): string => rowsByThread.get(threadId)?.subject ?? `会话 …${threadId.slice(-6)}`;

  const clockText = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}:${String(clock.getSeconds()).padStart(2, '0')}`;

  return (
    <div className="fct-root">
      <div className="fct-scanlines" />
      <div className="fct-sweep" />
      <div className="fct-hud">
        <i className="tl" /><i className="tr" /><i className="bl" /><i className="br" />
        <span className="fct-side">OWL HEAVY INDUSTRIES · 数字化工厂 · 夜班 SECTOR-07</span>
      </div>

      <header className="fct-topbar">
        <div className="fct-brand">
          <span className="fct-logo">🦉</span>
          <div><b className="fct-glitch" data-t="猫头鹰重工">猫头鹰重工</b> <small>DIGITAL FACTORY · 3 号车间</small></div>
          <span className="fct-barcode" />
        </div>
        <div className="fct-andon" onClick={() => openPanel('board')} role="button" tabIndex={0}
          onKeyDown={(e) => { if (e.key === 'Enter') openPanel('board'); }}>
          <div className="cell run"><b>{runningCount}</b><span>在跑 RUNNING</span></div>
          <div className="cell wait"><b>{pending.length}</b><span>待厂长 BOSS</span></div>
          <div className="cell err"><b>0</b><span>故障 FAULT</span></div>
          <div className="cell"><b>{active.length}</b><span>工单 ORDERS</span></div>
        </div>
        <button className={`fct-cfgbtn${noticeUnread > 0 ? ' has' : ''}`} onClick={() => openPanel('notices')}>✉ 工头留言{noticeUnread > 0 ? ` · ${noticeUnread}` : ''}</button>
        {watchdogCount > 0 && (
          <div className="fct-alarm" onClick={() => openPanel('watchdog')} role="button" tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter') openPanel('watchdog'); }}>
            <span className="fct-dot" /> 投递看门狗：{watchdogCount} 件未开工，已递卡
          </div>
        )}
        <button className="fct-cfgbtn" onClick={() => openPanel('config')}>⚙ 配电箱</button>
        <div className="fct-clock"><b className="fct-glitch" data-t={clockText}>{clockText}</b><span>当前班次 SHIFT C</span></div>
      </header>

      <main className="fct-floor">
        <section className="fct-shop">
          <div className="fct-gridfloor" />
          <Skyline />
          {/* 监控室:点工头 = 厂长热线 */}
          <div className="fct-foreman">
            <div className="fct-office" onClick={() => openPanel('foreman')} role="button" tabIndex={0}
              onKeyDown={(e) => { if (e.key === 'Enter') openPanel('foreman'); }}>
              <OwlSvg />
              <div className="fct-owlscreen">
                <h4>工头日志 · FOREMAN LOG</h4>
                {telegram.slice(0, 4).map((entry) => (
                  <p key={entry.id}><b>▸</b> {entry.summary}</p>
                ))}
                {telegram.length === 0 && <p><b>▸</b> 工厂刚开工，还没有动静。</p>}
              </div>
              <span className="fct-foremantag">管 家 · 工 头 · 点我对话</span>
            </div>
          </div>

          {/* 任务挂杆（行动区）:按需求分卡——卡头需求名,卡内该单的未闭环+事件组原件 */}
          <div className="fct-taskrod">
            <span className="fct-rodhead">行动区 · {actionByReq.perReq.length} 单在欠 · {queue.length + groups.length} 件未闭环 · 挂杆</span>
            <div className="fct-rod" />
            <div className="fct-rodtags">
              {actionByReq.perReq.map((entry) => (
                <div key={entry.req} className="fct-reqtag">
                  <div
                    className="fct-reqtag-h"
                    onClick={() => openPanel('dossier', entry.req)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter') openPanel('dossier', entry.req); }}
                  >
                    <b>{entry.title}</b>
                    <span>{entry.queue.length + entry.groups.length} 件 · 档案</span>
                  </div>
                  <div className="fct-reqtag-body ib-butler-live" style={FACTORY_DARK_VARS}>
                    {entry.queue.length > 0 && (
                      <QueueView
                        items={entry.queue}
                        tick={Math.floor(clock.getTime() / 1000)}
                        onOpenReq={() => openPanel('dossier', entry.req)}
                        onOpenApprovals={() => openPanel('review')}
                      />
                    )}
                    {entry.groups.length > 0 && <GroupsView groups={entry.groups} onOpenReq={() => openPanel('dossier', entry.req)} />}
                  </div>
                </div>
              ))}
              {actionByReq.global.length > 0 && (
                <div className="fct-reqtag">
                  <div className="fct-reqtag-h" onClick={() => openPanel('review')} role="button" tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter') openPanel('review'); }}>
                    <b>全局待批（无工单归属）</b>
                    <span>{actionByReq.global.length} 件 · 质检站</span>
                  </div>
                  <div className="fct-reqtag-body ib-butler-live" style={FACTORY_DARK_VARS}>
                    <QueueView
                      items={actionByReq.global}
                      tick={Math.floor(clock.getTime() / 1000)}
                      onOpenReq={() => {}}
                      onOpenApprovals={() => openPanel('review')}
                    />
                  </div>
                </div>
              )}
              {actionByReq.perReq.length === 0 && actionByReq.global.length === 0 && (
                <div className="fct-reqtag dim">
                  <div className="fct-reqtag-h"><b>行动区清空</b></div>
                  <div className="fct-reqtag-body"><p className="fct-fnnote">没有欠着的活。</p></div>
                </div>
              )}
            </div>
          </div>

          {/* 装配线 */}
          <div className="fct-line">
            <span className="fct-linetag">装配线 · ASSEMBLY LINE 03 · → 流向 · <b>工位 / 工单卡 / 箱子 / 工头 / ⚙ 都能点</b></span>
            <div className="fct-linegrid">
              <Station station="intake" lit={false} onClick={() => openPanel('intake')} />
              <Station station="design" lit={designReqs.some((row) => (row.live?.working ?? false))} onClick={() => openPanel('station-design')} />
              <Station station="build" lit={buildReqs.some((row) => (row.live?.working ?? false))} onClick={() => openPanel('station-build')} />
              <Station station="review" lit={false} waiting={pending.length > 0} onClick={() => openPanel('review')} />
            </div>
            <div className="fct-belt">
              <span className="fct-flow"><i>›</i><i>›</i><i>›</i></span>
              <span className="fct-legs"><i /></span>
            </div>
            <div className="fct-linegrid fct-slots">
              {/* 投放列:最新一张还没上工人的单 */}
              <div className="fct-slotcol">
                {active.filter((row) => (reqById.get(row.req)?.threads.length ?? 0) === 0).slice(0, 1).map((row) => (
                  <OrderCard key={row.req} row={row} tone="dim" onClick={() => openPanel('dossier', row.req)} />
                ))}
                {active.filter((row) => (reqById.get(row.req)?.threads.length ?? 0) === 0).length === 0 && (
                  <div className="fct-order dim"><div className="ot"><i />下一单 · 待投放</div><div className="om"><span>—</span><span className="stage">空位</span></div></div>
                )}
              </div>
              <div className="fct-slotcol">
                {designReqs.slice(0, 3).map((row) => (
                  <OrderCard key={row.req} row={row} tone={row.live?.working ? 'run' : 'dim'} onClick={() => openPanel('dossier', row.req)} />
                ))}
                {designReqs.length === 0 && <EmptySlot label="设计工位空转" />}
              </div>
              <div className="fct-slotcol">
                {buildReqs.slice(0, 3).map((row) => (
                  <OrderCard key={row.req} row={row} tone={row.live?.working ? 'run' : 'dim'} onClick={() => openPanel('dossier', row.req)} />
                ))}
                {buildReqs.length === 0 && <EmptySlot label="实现工位空转" />}
              </div>
              <div className="fct-slotcol">
                {pending.slice(0, 3).map((approval) => (
                  <div key={approval.id} className="fct-order wait" onClick={() => openPanel('review')} role="button" tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter') openPanel('review'); }}>
                    <div className="ot"><i />{approval.title}</div>
                    <div className="om"><span>待批示</span><span className="stage">点开签字</span></div>
                  </div>
                ))}
                {pending.length === 0 && <EmptySlot label="质检站无待件" />}
              </div>
            </div>
          </div>

          {/* 出货口 */}
          <div className="fct-dockside" onClick={() => openPanel('ship')} role="button" tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter') openPanel('ship'); }}>
            <span className="fct-name">出货口<small>SHIP</small></span>
            <div className="fct-chute" />
            <span className="fct-stamp">✓ 已盖章 {doneRows.length} 件</span>
          </div>
        </section>

        {/* 右侧数据面板 */}
        <aside className="fct-panels">
          <section className="fct-panel">
            <h3>生产看板 <em>BOARD</em></h3>
            {active.slice(0, 5).map((row) => (
              <div key={row.req} className="fct-kbrow" onClick={() => openPanel('dossier', row.req)} role="button" tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'Enter') openPanel('dossier', row.req); }}>
                <span className="t"><i className={row.live?.working ? 'hot' : ''} />{row.title}</span>
                <span className="pct">{stageIdx(row.stage) + 1}/{REQUIREMENT_STAGES.length}</span>
                <span className="s">{requirementStageLabel(row.stage as never)} · {row.live?.working ? '焊接中' : '待命'}</span>
                <div className="fct-segbar">
                  {REQUIREMENT_STAGES.map((stage, index) => (
                    <i key={stage.id} className={index <= stageIdx(row.stage) ? 'f' : ''} />
                  ))}
                </div>
              </div>
            ))}
            {active.length === 0 && <p className="fct-fnnote">线上没有工单。点工头,立一张。</p>}
          </section>
          <section className="fct-panel">
            <h3>能耗电表 <em>POWER</em></h3>
            <div className="fct-meter">
              <div className="mh"><span>工头脑容量</span><b>{tokens.last ? `${Math.min(100, Math.round((tokens.last.cacheRead / 128000) * 100))}%` : '—'}</b></div>
              <div className="bar"><i style={{ width: `${tokens.last ? Math.min(100, (tokens.last.cacheRead / 128000) * 100) : 0}%` }} /></div>
            </div>
            <div className="fct-meter">
              <div className="mh"><span>缓存读 CACHE</span><b>{fmtK(tokens.sum.cacheRead)}</b></div>
              <div className="bar"><i style={{ width: '78%' }} /></div>
            </div>
            <div className="fct-meter">
              <div className="mh"><span>输入 INPUT</span><b className="amb">{fmtK(tokens.sum.input)}</b></div>
              <div className="bar"><i className="amb" style={{ width: '30%' }} /></div>
            </div>
            <div className="fct-meter">
              <div className="mh"><span>输出 OUTPUT</span><b>{fmtK(tokens.sum.output)}</b></div>
              <div className="bar"><i style={{ width: '18%' }} /></div>
            </div>
            <p className="fct-meternote">口径：每轮 = 相邻快照差分 · 共 {tokens.count} 轮 · 压缩触发点 128k</p>
          </section>
          <section className="fct-panel" style={{ flex: 1, minHeight: 0 }}>
            <h3>事件电报 <em>TELEGRAM</em></h3>
            <div className="fct-tele">
              {telegram.slice(0, 30).map((entry) => (
                <p key={entry.id} className={entry.summary.includes('未开工') || entry.summary.includes('待批示') ? 'hot' : ''}>
                  <span className="tm">{timeWord(entry.at)}</span>
                  {entry.summary}
                </p>
              ))}
              {telegram.length === 0 && <p><span className="tm">—</span>还没有电报。</p>}
            </div>
          </section>
        </aside>
      </main>

      <footer className="fct-dock">
        <span className="fct-dl">出货传送带 · DELIVERY</span>
        <div className="fct-crates">
          <div className="fct-cratetrack" onClick={() => openPanel('dlv')} role="button" tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter') openPanel('dlv'); }}>
            {(dlvEntries.length > 0
              ? dlvEntries.slice(0, 6).map((entry) => ({ key: entry.id, cls: entry.verdict === 'approved' ? 'ok' : entry.verdict === 'annotated' ? 'back' : 'rev', word: entry.verdict === 'approved' ? '已批准' : entry.verdict === 'annotated' ? '已退回' : '审阅中' }))
              : [{ key: 'p1', cls: 'rev', word: '审阅中' }, { key: 'p2', cls: 'ok', word: '已批准' }, { key: 'p3', cls: 'back', word: '已退回' }]
            ).flatMap((crate) => [0, 1].map((copy) => (
              <div key={`${crate.key}-${copy}`} className={`fct-crate ${crate.cls}`}><b>{crate.word}</b></div>
            )))}
          </div>
        </div>
        {pending.length > 0 && (
          <div className="fct-bosscall" onClick={() => openPanel('review')} role="button" tabIndex={0}
            onKeyDown={(e) => { if (e.key === 'Enter') openPanel('review'); }}>⚠ 厂长呼叫 · {pending.length} 件待批示</div>
        )}
      </footer>

      {/* 功能面板弹层 */}
      {panel && createPortal(
        <div className="fct-pop" onClick={(e) => { if (e.target === e.currentTarget) setPanel(null); }}>
          <div className={`fct-popcard${panel === 'review' ? ' wide' : ''}`}>
            <div className="fct-pophead">
              <h2>{PANEL_META[panel].t}</h2>
              <span className="fct-popsub">{PANEL_META[panel].s}</span>
              <button className="fct-popclose" onClick={() => setPanel(null)}>收起 ESC</button>
            </div>
            <div className="fct-popbody">
              {panel === 'foreman' && <ChatPanel turns={chatTurns} busy={chatBusy} onSend={chatSend} onStop={chatStop} />}
              {panel === 'intake' && (
                <IntakePanel
                  recent={telegram}
                  onSend={(text) => {
                    chatSend(text, []);
                    setPanel('foreman');
                  }}
                />
              )}
              {panel === 'notices' && (
                <NoticesPanel
                  turns={chatTurns}
                  readIds={noticeRead}
                  onMarkRead={markNoticeRead}
                  onQuickSend={(quote, words) => {
                    chatSend(words, [], quote);
                    setPanel('foreman');
                  }}
                  dismissedIds={noticeDismissed}
                  onDismissRead={dismissNoticeRead}
                />
              )}
              {panel === 'station-design' && (
                <StationPanel station="设计工位" threads={stationThreads('design')} threadLabel={threadLabel} onOpenThread={(tid) => setSessionThread(tid)} />
              )}
              {panel === 'station-build' && (
                <StationPanel station="实现工位" threads={stationThreads('build')} threadLabel={threadLabel} onOpenThread={(tid) => setSessionThread(tid)} />
              )}
              {panel === 'review' && (
                <>
                  <span className="fct-fntag">承载：审批批阅台（ButlerApprovals 原件——卡片全文、此后一律、项目/工人指定、备注，与管家台同源）</span>
                  {/* 批阅台暗色化（owner 2026-12-09「纸面台与赛博风不一致」）:全量主题变量
                      拨成工厂色——卡片深蓝底、墨色浅青,黑字根因是变量链,这次拨全 */}
                  <div className="fct-darkwrap" style={FACTORY_DARK_VARS}>
                    <ButlerApprovals
                      model={approvalsModel}
                      error={approvalsError}
                      busy={approvalBusy}
                      onDecide={(id, decision, always, projectId, agent, note) => void decideApproval(id, decision, always, projectId, agent, note)}
                      onRefresh={reloadCore}
                    />
                  </div>
                </>
              )}
              {panel === 'dossier' && panelReq && (
                <DossierPanel
                  req={panelReq}
                  requirement={reqById.get(panelReq) ?? null}
                  rowsByThread={rowsByThread}
                  pnHost={pnHost}
                  hideArchivedSessions={hideArchivedSessions}
                  onOpenThread={(tid) => setSessionThread(tid)}
                  onArchive={() => {
                    reloadCore();
                    toast('已入仓（归档）');
                  }}
                  onToast={toast}
                />
              )}
              {panel === 'dlv' && <DlvPanel entries={dlvEntries} onToast={toast} />}
              {panel === 'ship' && (
                <ShipPanel
                  done={doneRows.map((row) => ({ req: row.req, title: row.title, stage: row.stage }))}
                  archived={archivedRows.map((row) => ({ req: row.req, title: row.title, stage: row.stage }))}
                  onDossier={(req) => openPanel('dossier', req)}
                />
              )}
              {panel === 'watchdog' && <WatchdogPanel entries={trace} />}
              {panel === 'board' && (
                <>
                  <span className="fct-fntag">承载：台账 + 审批 + 会话实时（GET /butler/*，每次现查）</span>
                  <div className="fct-mrow"><span className="grow">待厂长批示</span><b style={{ color: 'var(--amber)' }}>{pending.length} 件</b></div>
                  <div className="fct-mrow"><span className="grow">在跑工人</span><b style={{ color: 'var(--green)' }}>{runningCount} 位</b></div>
                  {lastReview && (
                    <div className="fct-mrow">
                      <span className="grow">最近回顾巡检</span>
                      <small>{timeWord(lastReview.at)} · {lastReview.summary}</small>
                    </div>
                  )}
                  {active.map((row) => (
                    <div key={row.req} className="fct-mrow">
                      <span className="grow">{row.title}</span>
                      <small>{requirementStageLabel(row.stage as never)} · {row.live?.working ? '在出活' : row.running > 0 ? `${row.running} 会话活着` : '停着'}</small>
                    </div>
                  ))}
                </>
              )}
              {panel === 'config' && (
                <ConfigPanel auto={autoModes} engine={engine} onMode={setMode} onEngine={saveEngine} onClearMemory={clearMemory} onDeleteRequirement={() => reloadCore()} onToast={toast} />
              )}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* 工位直播（ThreadPane 需要主窗样式作用域:pn-inbox 壳） */}
      {sessionThread && createPortal(
        <div className="fct-pop" onClick={(e) => { if (e.target === e.currentTarget) setSessionThread(null); }}>
          <div className="fct-threadcard">
            <div className="pn-inbox">
              <EmbeddedThread
                threadId={sessionThread}
                requirement={null}
                onClose={() => setSessionThread(null)}
                onChanged={() => {
                  void inboxApi.thread(sessionThread).then((read) => putThread(qc, sessionThread, read));
                }}
              />
            </div>
          </div>
        </div>,
        document.body,
      )}

      {toastMsg && <div className="fct-toast">{toastMsg.lead}</div>}
      {/* 工坊件的弹层宿主（RequirementSessions 的下拉/菜单挂这里;pn-inbox 壳供样式作用域） */}
      <div className="pn-inbox fct-pnhost" ref={setPnHost} />
    </div>
  );
}

/* ── 场景零件 ── */

function OrderCard({ row, tone, onClick }: { row: InboxButlerLedgerRow; tone: 'run' | 'dim'; onClick: () => void }) {
  return (
    <div className={`fct-order ${tone}`} onClick={onClick} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') onClick(); }}>
      <div className="ot"><i />{row.title}</div>
      <div className="om">
        <span>{requirementStageLabel(row.stage as never)}</span>
        <span className="stage">{row.live?.working ? '焊接中' : '待命'}</span>
      </div>
    </div>
  );
}

function EmptySlot({ label }: { label: string }) {
  return <div className="fct-order dim"><div className="ot"><i />{label}</div><div className="om"><span>—</span><span className="stage">空位</span></div></div>;
}

function Station({ station, lit, waiting, onClick }: { station: 'intake' | 'design' | 'build' | 'review'; lit: boolean; waiting?: boolean; onClick: () => void }) {
  const meta = {
    intake: { name: '工单投放', en: 'INTAKE' },
    design: { name: '设计工位', en: 'DESIGN' },
    build: { name: '实现工位', en: 'BUILD' },
    review: { name: '质检站', en: 'REVIEW' },
  }[station];
  const welding = station === 'design' || station === 'build';
  return (
    <div className={`fct-station${station === 'review' ? ' w' : ''}${lit ? '' : ' idle'}`} onClick={onClick} role="button" tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') onClick(); }}>
      <span className="fct-lamps">
        <i className={lit ? 'on-g' : ''} />
        <i className={waiting ? 'on-a' : ''} />
        <i />
      </span>
      <WorkerSvg welding={welding && lit} accent={station === 'review' ? 'amber' : 'cyan'} />
      {/* 工位放大（owner 2026-12-09「页面太空」:工人 74px,挂杆填补上方空带） */}
      <span className="fct-name">{meta.name}<small>{meta.en}</small></span>
      {station === 'review' && waiting && <span className="fct-await">待厂长批示 · 点开签字</span>}
    </div>
  );
}

function WorkerSvg({ welding, accent }: { welding: boolean; accent: 'cyan' | 'amber' }) {
  const hot = accent === 'amber' ? '#f5a524' : '#22d3ee';
  const sparkColor = accent === 'amber' ? '#ffd28a' : '#a5f3fc';
  return (
    <svg className={`fct-worker${welding ? ' welding' : ''}`} width="74" height="68" viewBox="0 0 72 66" aria-hidden="true">
      <rect x="24" y="58" width="24" height="6" rx="2" fill="#1a2338" stroke="#26365a" />
      <rect x="30" y="34" width="12" height="26" rx="3" fill="#131c30" stroke="#2c3d61" />
      <g>
        <rect x="26" y="18" width="20" height="14" rx="4" fill="#16203a" stroke="#33456b" />
        <rect x="29" y="22" width="14" height="5" rx="2.5" fill={hot} opacity="0.85" />
      </g>
      <g className="fct-wkarm">
        <rect x="33" y="38" width="26" height="5" rx="2.5" fill="#22304a" stroke="#3d517c" />
        <circle cx="60" cy="40" r="2.5" fill={hot} />
      </g>
      {welding && (
        <g>
          <circle className="fct-spark s1" cx="61" cy="41" r="1.4" fill={sparkColor} />
          <circle className="fct-spark s2" cx="61" cy="41" r="1.1" fill={hot} />
          <circle className="fct-spark s3" cx="61" cy="41" r="1.3" fill={sparkColor} />
        </g>
      )}
    </svg>
  );
}

function OwlSvg() {
  return (
    <svg width="76" height="76" viewBox="0 0 96 96" aria-hidden="true">
      <line x1="14" y1="82" x2="82" y2="82" stroke="rgba(34,211,238,0.3)" strokeWidth="2" />
      <path d="M30 30 L38 18 L44 30 Z" fill="rgba(18,26,44,0.9)" stroke="#2b3d68" />
      <path d="M66 30 L58 18 L52 30 Z" fill="rgba(18,26,44,0.9)" stroke="#2b3d68" />
      <ellipse cx="48" cy="52" rx="26" ry="28" fill="rgba(16,24,44,0.92)" stroke="#2b3d68" strokeWidth="1.5" />
      <ellipse cx="48" cy="46" rx="19" ry="15" fill="rgba(10,15,27,0.95)" />
      <g className="fct-owleye">
        <circle cx="41" cy="45" r="7.5" fill="rgba(8,12,22,0.9)" stroke="#22d3ee" />
        <circle cx="41" cy="45" r="3" fill="#22d3ee" />
        <circle cx="55" cy="45" r="7.5" fill="rgba(8,12,22,0.9)" stroke="#22d3ee" />
        <circle cx="55" cy="45" r="3" fill="#22d3ee" />
      </g>
      <rect className="fct-owllid" x="31" y="37" width="32" height="16" fill="rgba(16,24,44,0.95)" />
      <path d="M45 52 L48 57 L51 52 Z" fill="#f5a524" />
      <path d="M38 66 L36 78 M58 66 L60 78" stroke="#2b3d68" strokeWidth="2.5" />
    </svg>
  );
}

function Skyline() {
  return (
    <svg className="fct-skyline" viewBox="0 0 1200 130" preserveAspectRatio="none" aria-hidden="true">
      <g fill="#0a101f" stroke="#182440" strokeWidth="1">
        <rect x="60" y="48" width="90" height="82" />
        <rect x="200" y="26" width="60" height="104" />
        <rect x="330" y="62" width="110" height="68" />
        <rect x="500" y="16" width="70" height="114" />
        <rect x="640" y="52" width="95" height="78" />
        <rect x="800" y="34" width="64" height="96" />
        <rect x="930" y="60" width="120" height="70" />
        <rect x="1090" y="38" width="70" height="92" />
        <path d="M460 130 L460 44 L540 44 M460 56 L494 44" fill="none" stroke="#1a2748" strokeWidth="3" />
      </g>
      <g fill="#0e7490" opacity="0.7">
        <rect x="76" y="64" width="6" height="3" /><rect x="104" y="78" width="6" height="3" />
        <rect x="222" y="44" width="6" height="3" /><rect x="246" y="62" width="6" height="3" />
        <rect x="362" y="80" width="6" height="3" /><rect x="520" y="36" width="6" height="3" />
        <rect x="546" y="56" width="6" height="3" /><rect x="672" y="70" width="6" height="3" />
        <rect x="822" y="52" width="6" height="3" /><rect x="962" y="80" width="6" height="3" />
        <rect x="1114" y="58" width="6" height="3" />
      </g>
    </svg>
  );
}
