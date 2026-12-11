/**
 * 数字化工厂（owner 2026-12-09「管家界面变成数字化工厂」→ 12-10「卡通 Q 版俯视 + 游戏的体验」）：
 * 需求卡=工单箱 / 执行会话=工人 / 管家=工头猫头鹰 / 待审批=签字台 / 交付物=出货带上的箱子 /
 * token=电表 / 轨迹=电报 / 归档=仓库。整页是一块会动的场景（scene/），HUD 与面板盖在上面。
 *
 * 这个文件只做接线：取数（useFactoryData / useRequirements）、把数据变成视图（model.ts）、
 * 把变化变成演出（diffViews → 场景）、面板开关。画在 scene/，零件在 FactoryPanels / FactoryHud。
 * 数据全走既有 API，现有管家页一字未动。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { inboxApi } from '../api';
import { createInboxQueryClient } from '../data/client';
import { putList, useListModel } from '../data/queries/list';
import { putThread } from '../data/queries/thread';
import { useRequirements } from '../requirements/useRequirements';
import { subscribeRequirementFrames } from '../requirements/frames';
import { EmbeddedThread } from '../requirements/EmbeddedThread';
import { noticeUnreadCount, type NoticeTurn } from '../components/ButlerNoticeRail';
import { FactoryScene } from './FactoryScene';
import { ActionModal, FactoryHud, OrdersPanel, ProgressPanel, type ActionBucket, type Banner } from './FactoryHud';
import { buildView, diffViews, type FactoryView, type FxEvent } from './model';
import { PANEL_META, type PanelKey } from './panels';
import { computeProgress, type Progress } from './progress';
import { useFactoryData } from './useFactoryData';
import { ChatPanel, ConfigPanel, DossierPanel, DlvPanel, IntakePanel, NoticesPanel, PowerPanel, ReviewPanel, ShipPanel, StationPanel, TracePanel, WatchdogPanel, timeWord, type ChatTurn, type FctProcess, type DlvEntry, type ModeAction } from './FactoryPanels';
import type { FactoryWorld } from './scene/world';
import './factory.css';

const SEEN_KEY = 'plannotator-factory-seen-achievements';
const MUTE_KEY = 'plannotator-factory-muted';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 存不上就算了（私模式等） */
  }
}

export function FactoryApp() {
  // 工厂页复用的工坊件（EmbeddedThread / RequirementSessions / useListModel）都从 context 拿
  // QueryClient：本组件自带 Provider，配置与主窗同款（不重试、不聚焦重拉）。
  const [queryClient] = useState(createInboxQueryClient);
  return (
    <QueryClientProvider client={queryClient}>
      <FactoryPage />
    </QueryClientProvider>
  );
}

function FactoryPage() {
  const qc = useQueryClient();
  // 会话行（工坊同源 useListModel）：会话名。
  const list = useListModel(qc);
  const rowsByThread = useMemo(
    () => new Map([...(list?.sections ?? []).flatMap((section) => section.threads), ...(list?.snoozed ?? []), ...(list?.pins ?? [])].map((row) => [row.thread_id, row])),
    [list],
  );
  // 需求（帧实时）：阶段 / 会话归属 / 交付物。
  // 工厂页自带的 QueryClient 里没有主窗那份会话列表：进页读一次，工人名牌才有会话名。
  useEffect(() => {
    let alive = true;
    void inboxApi.list().then((model) => {
      if (alive) putList(qc, model);
    }).catch(() => {});
    return () => {
      alive = false;
    };
  }, [qc]);
  const { requirements, archived } = useRequirements(true, subscribeRequirementFrames);
  const { data, reloadCore } = useFactoryData();
  const worldRef = useRef<FactoryWorld | null>(null);

  /* ── 厂长热线：对话引擎（owner 2026-12-11「要有流式对话效果,思考/工具调用都要展示」——
      与管家工作台同款:live 累积思考与工具帧,回答落地后过程收起挂到轮次上）── */
  const [noticeTurns, setNoticeTurns] = useState<NoticeTurn[]>([]);
  const [chatTurns, setChatTurns] = useState<ChatTurn[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const [chatLive, setChatLive] = useState<FctProcess>({ reasoning: '', tools: [] });
  // 流式回调闭包里取「当前 live」用 ref（state 闭包会吃到旧值）。
  const chatLiveRef = useRef<FctProcess>({ reasoning: '', tools: [] });
  useEffect(() => {
    chatLiveRef.current = chatLive;
  }, [chatLive]);
  const chatLoaded = useRef(false);
  const loadChat = useCallback(() => {
    if (chatLoaded.current) return;
    chatLoaded.current = true;
    void inboxApi.butlerHistory().then((answer) => {
      const history = (answer?.history ?? []).slice(-60);
      setNoticeTurns(history);
      setChatTurns(history.map((h) => ({ role: h.role, text: h.text })));
    }).catch(() => {});
  }, []);
  useEffect(() => {
    loadChat();
  }, [loadChat]);
  const chatSend = (text: string, files: { name: string; mime: string; data: string }[] = [], quote?: string) => {
    const message = text.trim();
    if (!message || chatBusy) return;
    loadChat();
    setChatTurns((turns) => [...turns, { role: 'you', text: message }, { role: 'butler', text: '' }]);
    setChatLive({ reasoning: '', tools: [] });
    setChatBusy(true);
    const finish = (reply: string | null, why?: string) =>
      setChatTurns((turns) => {
        const next = [...turns];
        const last = next[next.length - 1];
        const text = why ? (last.text ? `${last.text}\n` : '') + `（这轮没成：${why}）` : reply || last.text;
        next[next.length - 1] = { ...last, text, process: { ...chatLiveRef.current } };
        return next;
      });
    inboxApi.butlerChatStream(message, {
      onDelta: (delta) =>
        setChatTurns((turns) => {
          const next = [...turns];
          const last = next[next.length - 1];
          next[next.length - 1] = { ...last, text: last.text + delta };
          return next;
        }),
      onReasoning: (delta) => setChatLive((cur) => ({ ...cur, reasoning: cur.reasoning + delta })),
      onTool: (tool) =>
        setChatLive((cur) => ({
          ...cur,
          tools: [...cur.tools.filter((each) => each.id !== tool.id), { id: tool.id, name: tool.name, input: tool.input }],
        })),
      onToolResult: (result) =>
        setChatLive((cur) => ({
          ...cur,
          tools: cur.tools.map((each) => (result.id !== null && each.id !== result.id ? each : { ...each, result: result.text })),
        })),
    }, files, quote)
      .then((reply) => finish(reply))
      .catch((cause: unknown) => finish(null, cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setChatBusy(false));
  };
  const chatStop = () => {
    void inboxApi.butlerStop();
  };

  /* ── 留言签：已读 / 清除与管家工作台同一对键（ib-butler-cards-*），两个页面读一本已读账 ── */
  const [noticeRead, setNoticeRead] = useState<string[]>(() => readJson('ib-butler-cards-read', []));
  const [noticeDismissed, setNoticeDismissed] = useState<string[]>(() => readJson('ib-butler-cards-dismissed', []));
  const markNoticeRead = (id: string) =>
    setNoticeRead((cur) => {
      const next = [...cur, id].slice(-200);
      writeJson('ib-butler-cards-read', next);
      return next;
    });
  const dismissNoticeRead = () => {
    const dismissedNext = [...noticeDismissed, ...noticeRead].slice(-400);
    setNoticeDismissed(dismissedNext);
    writeJson('ib-butler-cards-dismissed', dismissedNext);
    setNoticeRead([]);
    writeJson('ib-butler-cards-read', []);
  };
  const noticeUnread = noticeUnreadCount(noticeTurns, noticeRead, noticeDismissed);

  /* ── 视图：原始数据 → 场景画什么；两次视图的差 → 演出 ── */
  const foremanText = useMemo(() => chatTurns.filter((turn) => turn.role === 'butler').at(-1)?.text.trim() ?? '', [chatTurns]);
  const view = useMemo(
    () =>
      buildView({
        ledger: data.ledger,
        queue: data.queue,
        groups: data.groups,
        approvals: data.approvals,
        trace: data.trace,
        tokens: data.tokens,
        requirements,
        rowsByThread,
        foremanText,
        foremanUnread: noticeUnread,
        foremanBusy: chatBusy,
      }),
    [data, requirements, rowsByThread, foremanText, noticeUnread, chatBusy],
  );
  const prevView = useRef<FactoryView | null>(null);
  useEffect(() => {
    if (!view) return;
    const events = diffViews(prevView.current, view);
    prevView.current = view;
    if (events.length > 0) worldRef.current?.fx(events);
  }, [view]);

  /* ── 成长：经验 / 等级 / 成就全部现算；升级与新成就弹横幅、放礼花 ── */
  const today = new Date().toDateString();
  const progress = useMemo(
    () =>
      computeProgress({
        requirements: [...(requirements ?? []), ...(archived ?? [])],
        running: view?.running ?? 0,
        sessions: view?.tokens.sessions ?? 0,
        decidedToday: (data.approvals?.approvals.decided ?? []).filter((entry) => entry.decided_at && new Date(entry.decided_at).toDateString() === today).length,
        now: new Date(),
      }),
    // today 跨天时才要重算。
    [requirements, archived, data.approvals, view?.running, view?.tokens.sessions, today],
  );
  const [banners, setBanners] = useState<Banner[]>([]);
  const prevProgress = useRef<Progress | null>(null);
  useEffect(() => {
    // 需求还没读到时的空进度不算「上一刻」：否则数据一到就误报升级。
    if (requirements === null) return;
    const prev = prevProgress.current;
    prevProgress.current = progress;
    const seen = new Set(readJson<string[]>(SEEN_KEY, []));
    const fresh = progress.achievements.filter((entry) => entry.unlocked && !seen.has(entry.id));
    // 首次加载不补弹：已经到手的成就直接记成见过。
    if (!prev) {
      if (fresh.length > 0) writeJson(SEEN_KEY, [...seen, ...fresh.map((entry) => entry.id)]);
      return;
    }
    const events: FxEvent[] = [];
    const next: Banner[] = [];
    let id = Date.now();
    if (progress.level > prev.level) {
      events.push({ kind: 'levelup', level: progress.level, title: progress.title });
      next.push({ id: id++, kind: 'levelup', text: `升级！Lv.${progress.level} · ${progress.title}` });
    }
    for (const entry of fresh) {
      events.push({ kind: 'trophy', name: entry.name, icon: entry.icon });
      next.push({ id: id++, kind: 'trophy', text: `解锁成就 · ${entry.name}` });
    }
    if (fresh.length > 0) writeJson(SEEN_KEY, [...seen, ...fresh.map((entry) => entry.id)]);
    if (events.length > 0) {
      worldRef.current?.fx(events);
      setBanners((cur) => [...cur, ...next]);
    }
  }, [progress, requirements]);
  useEffect(() => {
    if (banners.length === 0) return;
    const timer = setTimeout(() => setBanners((cur) => cur.slice(1)), 4500);
    return () => clearTimeout(timer);
  }, [banners]);

  /* ── 选中 / 行动区 / 面板 ── */
  const [selectedReq, setSelectedReq] = useState<string | null>(null);
  const selected = view?.crates.find((crate) => crate.req === selectedReq) ?? null;
  const actions = useMemo(() => {
    const map = new Map<string, ActionBucket>();
    const ensure = (req: string): ActionBucket => {
      let bucket = map.get(req);
      if (!bucket) {
        bucket = { req, title: view?.crates.find((crate) => crate.req === req)?.title ?? req, queue: [], groups: [] };
        map.set(req, bucket);
      }
      return bucket;
    };
    for (const item of data.queue) if (item.req) ensure(item.req).queue.push(item);
    for (const group of data.groups) ensure(group.req).groups.push(group);
    return map;
  }, [data.queue, data.groups, view]);
  const selectedAction = selectedReq ? actions.get(selectedReq) ?? null : null;
  const [actionModal, setActionModal] = useState<ActionBucket | null>(null);

  const [panel, setPanel] = useState<PanelKey | null>(null);
  const [panelReq, setPanelReq] = useState<string | null>(null);
  const [sessionThread, setSessionThread] = useState<string | null>(null);
  const [engine, setEngine] = useState<'claude-code' | 'opencode' | null>(null);
  const [approvalBusy, setApprovalBusy] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ lead: string; id: number } | null>(null);
  const toast = (lead: string) => setToastMsg({ lead, id: Date.now() });
  // 工坊件的 portal 宿主（RequirementSessions 的弹层挂这里；pn-inbox 壳供样式作用域）
  const [pnHost, setPnHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!toastMsg) return;
    const timer = setTimeout(() => setToastMsg(null), 4200);
    return () => clearTimeout(timer);
  }, [toastMsg]);

  // 交付物面板的「只看一张单」过滤：带 req（点桌角小箱子 / 选中卡的交付物钮）只看那张单，
  // 不带（HUD 的 📦）看全厂。
  const [dlvReq, setDlvReq] = useState<string | null>(null);
  const openPanel = useCallback((key: PanelKey, req?: string) => {
    if (key === 'config') void inboxApi.butlerEngine().then((answer) => setEngine(answer.engine)).catch(() => {});
    if (key === 'dlv') setDlvReq(req ?? null);
    setPanelReq(req ?? null);
    setPanel(key);
  }, []);
  /** 场景里点到的去处（buildings 的 OpenKey / 'thread'）。 */
  const openFromScene = useCallback((key: string, id?: string) => {
    if (key === 'thread') {
      if (id) setSessionThread(id);
      return;
    }
    openPanel(key as PanelKey, id);
  }, [openPanel]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      if (sessionThread) setSessionThread(null);
      else if (actionModal) setActionModal(null);
      else if (panel) setPanel(null);
      else if (selectedReq) setSelectedReq(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sessionThread, actionModal, panel, selectedReq]);

  /* ── 签字（批阅台原件的完整签法：此后一律 / 项目 / 工人 / 备注）── */
  const decideApproval = async (id: string, decision: 'approve' | 'deny', always: boolean, projectId?: string | null, agent?: string | null, note?: string) => {
    if (approvalBusy) return;
    setApprovalBusy(id);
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
      toast(`签字没成：${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setApprovalBusy(null);
    }
  };

  /* ── 配电箱 ── */
  const setMode = (action: ModeAction, mode: 'ask' | 'auto') => {
    void inboxApi.butlerApprovalSettings(action, mode).then(reloadCore).catch(() => toast('规则没存上，再试一次'));
  };
  const saveEngine = (next: 'claude-code' | 'opencode') => {
    void inboxApi.butlerEngineSave(next).then((answer) => setEngine(answer.engine)).catch(() => toast('机型没切上，再试一次'));
  };
  const clearMemory = (tier: 'conversation' | 'ledger' | 'all') => {
    const names = { conversation: '清对话记忆', ledger: '清需求台账', all: '全部清空' } as const;
    if (!window.confirm(`${names[tier]}不可恢复，确定执行？`)) return;
    void inboxApi.butlerDataClearMemory(tier).then(() => {
      toast(`${names[tier]}完成`);
      if (tier === 'conversation' || tier === 'all') {
        chatLoaded.current = false;
        setChatTurns([]);
        loadChat();
      }
    }).catch(() => toast('检修没执行成功'));
  };

  /* ── 派生 ── */
  const pending = data.approvals?.approvals.pending ?? [];
  const active = useMemo(() => (data.ledger ?? []).filter((row) => !row.archived && row.stage !== 'done'), [data.ledger]);
  const archivedRows = useMemo(() => (data.ledger ?? []).filter((row) => row.archived), [data.ledger]);
  const doneRows = useMemo(() => (data.ledger ?? []).filter((row) => !row.archived && row.stage === 'done'), [data.ledger]);
  const runningCount = useMemo(() => active.reduce((sum, row) => sum + (row.running || 0), 0), [active]);
  const lastReview = useMemo(() => {
    for (let i = data.trace.length - 1; i >= 0; i--) if (data.trace[i].type === 'review') return data.trace[i];
    return null;
  }, [data.trace]);
  // 全厂交付物聚合（出货带面板的数据源）：工坊同源 deliverables，新在前。
  const dlvEntries = useMemo<DlvEntry[]>(
    () =>
      (requirements ?? [])
        .flatMap((r) => (r.deliverables ?? []).map((d) => ({ ...d, reqTitle: r.title, reqId: r.id })))
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
    [requirements],
  );
  // 会话归档过滤：与工坊菜单同一记忆键。
  const [hideArchivedSessions] = useState(() => {
    try {
      return localStorage.getItem('plannotator-workshop-hide-archived-sessions') !== '0';
    } catch {
      return true;
    }
  });
  const stationThreads = (side: 'design' | 'build'): string[] => {
    const rows = side === 'design' ? active.filter((row) => row.stage === 'design' || row.stage === 'design-review') : active.filter((row) => row.stage !== 'design' && row.stage !== 'design-review');
    return rows.flatMap((row) => requirements?.find((r) => r.id === row.req)?.threads ?? []);
  };
  const threadLabel = (threadId: string): string => rowsByThread.get(threadId)?.subject ?? `会话 …${threadId.slice(-6)}`;

  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 10000);
    return () => clearInterval(timer);
  }, []);
  const clockText = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`;

  const [muted, setMuted] = useState(() => readJson<boolean>(MUTE_KEY, false));
  const toggleMute = () =>
    setMuted((cur) => {
      const next = !cur;
      writeJson(MUTE_KEY, next);
      return next;
    });

  return (
    <div className="fct-root">
      <FactoryScene
        view={view}
        selected={selectedReq}
        muted={muted}
        onSelect={setSelectedReq}
        onOpen={openFromScene}
        onReady={(world) => {
          worldRef.current = world;
        }}
      />

      <FactoryHud
        view={view}
        progress={progress}
        selected={selected}
        action={selectedAction}
        clock={clockText}
        muted={muted}
        banners={banners}
        onOpen={openPanel}
        onSelect={setSelectedReq}
        onOpenActions={() => {
          if (selectedAction) setActionModal(selectedAction);
        }}
        onToggleMute={toggleMute}
        onResetCamera={() => worldRef.current?.resetCamera()}
      />

      {/* 功能面板弹层 */}
      {panel && createPortal(
        <div className="fct-pop" onClick={(e) => { if (e.target === e.currentTarget) setPanel(null); }}>
          <div className={`fct-popcard pn-inbox${panel === 'review' ? ' wide' : ''}${panel === 'foreman' ? ' chat fct-skin' : ''}`}>
            <div className="fct-pophead">
              <h2>{PANEL_META[panel].t}</h2>
              <span className="fct-popsub">{PANEL_META[panel].s}</span>
              {panel === 'notices' && <button type="button" className="fct-popclose alt" onClick={() => setPanel('foreman')}>← 回热线</button>}
              <button type="button" className="fct-popclose" onClick={() => setPanel(null)}>收起 ESC</button>
            </div>
            <div className="fct-popbody">
              {panel === 'foreman' && <ChatPanel turns={chatTurns} live={chatLive} busy={chatBusy} onSend={chatSend} onStop={chatStop} />}
              {panel === 'notices' && (
                <NoticesPanel
                  turns={noticeTurns}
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
              {panel === 'intake' && (
                <IntakePanel
                  recent={[...data.trace].reverse()}
                  onSend={(text) => {
                    chatSend(text, []);
                    setPanel('foreman');
                  }}
                />
              )}
              {panel === 'station-design' && <StationPanel station="设计工位" threads={stationThreads('design')} threadLabel={threadLabel} onOpenThread={setSessionThread} />}
              {panel === 'station-build' && <StationPanel station="实现工位" threads={stationThreads('build')} threadLabel={threadLabel} onOpenThread={setSessionThread} />}
              {panel === 'review' && (
                <ReviewPanel
                  model={data.approvals}
                  error={data.approvalsError}
                  busy={approvalBusy}
                  onDecide={(id, decision, always, projectId, agent, note) => void decideApproval(id, decision, always, projectId, agent, note)}
                  onRefresh={reloadCore}
                />
              )}
              {panel === 'dossier' && panelReq && (
                <DossierPanel
                  req={panelReq}
                  requirement={requirements?.find((r) => r.id === panelReq) ?? null}
                  rowsByThread={rowsByThread}
                  pnHost={pnHost}
                  hideArchivedSessions={hideArchivedSessions}
                  onOpenThread={setSessionThread}
                  onArchive={() => {
                    reloadCore();
                    toast('已入仓（归档）');
                  }}
                  onToast={toast}
                />
              )}
              {panel === 'dlv' && (
                <>
                  {dlvReq && (
                    <div className="fct-mrow">
                      <span className="grow">只看一张单的交付物 · {view?.crates.find((crate) => crate.req === dlvReq)?.title ?? dlvReq}</span>
                      <i className="fct-mbtn" role="button" tabIndex={0} onClick={() => setDlvReq(null)} onKeyDown={(e) => { if (e.key === 'Enter') setDlvReq(null); }}>看全厂</i>
                    </div>
                  )}
                  <DlvPanel entries={dlvReq ? dlvEntries.filter((entry) => entry.reqId === dlvReq) : dlvEntries} onToast={toast} />
                </>
              )}
              {panel === 'ship' && (
                <ShipPanel
                  done={doneRows.map((row) => ({ req: row.req, title: row.title, stage: row.stage }))}
                  archived={archivedRows.map((row) => ({ req: row.req, title: row.title, stage: row.stage }))}
                  onDossier={(req) => openPanel('dossier', req)}
                />
              )}
              {panel === 'watchdog' && <WatchdogPanel entries={data.trace} />}
              {panel === 'trace' && <TracePanel entries={data.trace} />}
              {panel === 'board' && (
                <>
                  <span className="fct-fntag">承载：台账 + 审批 + 会话实时（GET /butler/*，每次现查）</span>
                  <div className="fct-mrow"><span className="grow">待厂长批示</span><b className="fct-amber">{pending.length} 件</b></div>
                  <div className="fct-mrow"><span className="grow">在跑工人</span><b className="fct-green">{runningCount} 位</b></div>
                  {lastReview && (
                    <div className="fct-mrow">
                      <span className="grow">最近回顾巡检</span>
                      <small>{timeWord(lastReview.at)} · {lastReview.summary}</small>
                    </div>
                  )}
                  {active.map((row) => (
                    <div key={row.req} className="fct-mrow">
                      <span className="grow">{row.title}</span>
                      <small>{row.live?.working ? '在出活' : row.running > 0 ? `${row.running} 会话活着` : '停着'}</small>
                    </div>
                  ))}
                  {active.length === 0 && <p className="fct-fnnote">线上没有工单。</p>}
                </>
              )}
              {panel === 'config' && (
                <>
                  <PowerPanel tokens={data.tokens} />
                    <ConfigPanel auto={data.approvals?.auto ?? null} engine={engine} onMode={setMode} onEngine={saveEngine} onClearMemory={clearMemory} onDeleteRequirement={reloadCore} onToast={toast} />
                </>
              )}
              {panel === 'orders' && (
                <OrdersPanel
                  view={view}
                  onPick={(req) => {
                    setSelectedReq(req);
                    worldRef.current?.focus(req);
                    setPanel(null);
                  }}
                />
              )}
              {panel === 'progress' && <ProgressPanel progress={progress} />}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* 行动区弹框 */}
      {actionModal && createPortal(
        <ActionModal
          action={actionModal}
          onClose={() => setActionModal(null)}
          onOpenReq={(req) => {
            setActionModal(null);
            openPanel('dossier', req);
          }}
          onOpenApprovals={() => {
            setActionModal(null);
            openPanel('review');
          }}
        />,
        document.body,
      )}

      {/* 会话直播（ThreadPane 需要主窗样式作用域：pn-inbox 壳） */}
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
      {/* 工坊件的弹层宿主（RequirementSessions 的下拉/菜单挂这里；pn-inbox 壳供样式作用域） */}
      <div className="pn-inbox fct-pnhost" ref={setPnHost} />
    </div>
  );
}
