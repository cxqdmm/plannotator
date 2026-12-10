/**
 * 管家台（owner 2026-12-05 拍板「左侧菜单消失,左=主人管家对话,右=实况+审批+台账融合;
 * 变体 B 需求为中心」）：右侧融合面板——需求列表 | 选中需求的聚焦视图。
 *
 * 审批归位（owner 同日稍晚「审批不该塞进需求卡;全局待批可点,点开右侧就是审批页,
 * 风格和改造前的批阅台一样」）：右侧两态切换——需求聚焦（四区块）/ 审批页（原样
 * 复用改造前的 ButlerApprovals 批阅台组件）。入口是需求列表顶部的全局待批条。
 *
 * 模块化纪律（owner 同日「组件开发按模块划分,方便维护和管理」）：本文件只是布局壳,
 * 零件全部复用既有模块组件——ButlerApprovals、GroupsView/QueueView/Workie（LiveDuty）、
 * ButlerLedger、ButlerTrace。能力一个不删（owner「不要把现有能力删掉」）：
 * 审批/台账/事件组/未闭环/轨迹/配置全在;工坊入口按拍板暂撤;配置收进 ⚙。
 */
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import type { InboxButlerApproval, InboxButlerApprovalsModel, InboxButlerGroupItem, InboxButlerLedgerRow, InboxButlerQueueItem } from '../api';
import { inboxApi } from '../api';
import { archiveRequirement, reviewDeliverable } from '../requirements/api';
import type { Requirement } from '@plannotator/core/requirements-types';
import { Tip } from '@plannotator/ui/components/inbox-thread/Tip';
import { Icon, type IconName } from '../icons';
import { ButlerStageIcon, ButlerGlyph, type ButlerDraw } from './butlerIcons';
import { ButlerApprovals, ACTION_LABEL } from './ButlerApprovals';
import { RequirementSessions, useArchivedRows } from '../requirements/components/RequirementsPanel';
import { useRequirements } from '../requirements/useRequirements';
import { subscribeRequirementFrames } from '../requirements/frames';
import { EmbeddedThread } from '../requirements/EmbeddedThread';
import { useListModel } from '../data/queries/list';
import { putThread } from '../data/queries/thread';
import { GroupsView, QueueView, Workie } from './LiveDuty';
import { ButlerLedger } from './ButlerLedger';
import { ButlerTrace } from './ButlerTrace';
import { ButlerNoticeRail, type NoticeTurn } from './ButlerNoticeRail';

/** 回顾决定词（与 LiveDuty 同一张词表）。 */
const REVIEW_DECISION_WORD: Record<string, string> = { nagged_session: '已催会话', escalated_owner: '已上报', awaiting_owner: '等主人', holding: '按约定待命', advanced: '管家推进', noop: '看过无事' };

export function ButlerDesk({
  noticeTurns,
  noticeRead,
  onMarkNoticeRead,
  onNoticeQuickSend,
  noticeDismissed,
  onDismissNoticeRead,
  noticeUnread,
  rows,
  queue,
  groups,
  totals,
  approvalsModel,
  approvalsError,
  approvalBusy,
  onDecide,
  onRefreshApprovals,
  onReloadLedger,
  ledgerReload,
  onMarkDelivSeen,
  delivSeen,
  onOpenConfig,
  sessionCopy,
  onCopySession,
  onToast = () => {},
}: {
  /** 管家消息（owner 2026-12-09「整个管家消息的功能迁移过来,包括分组,回复」）：数据与
   *  已读/清除状态由 Butler.tsx 持有（对话列同一份记忆），本组件只渲染与转发。 */
  noticeTurns: NoticeTurn[];
  noticeRead: string[];
  onMarkNoticeRead: (id: string) => void;
  onNoticeQuickSend: (quote: string, words: string) => void;
  noticeDismissed: string[];
  onDismissNoticeRead: (ids: string[]) => void;
  noticeUnread: number;
  rows: InboxButlerLedgerRow[];
  queue: InboxButlerQueueItem[];
  groups: InboxButlerGroupItem[];
  totals: { needYou: number; running: number; pending: number };
  approvalsModel: InboxButlerApprovalsModel | null;
  approvalsError: string | null;
  approvalBusy: string | null;
  onDecide: (id: string, decision: 'approve' | 'deny', always: boolean, projectId?: string | null, agent?: string | null, note?: string) => void;
  onRefreshApprovals: () => void;
  onReloadLedger: () => void;
  ledgerReload: number;
  onMarkDelivSeen: (req: string) => void;
  delivSeen: string | null;
  onOpenConfig: () => void;
  sessionCopy: 'idle' | 'copied';
  onCopySession: () => void;
  onToast?: (toast: unknown, ms?: number) => void;
}) {
  // 会话区数据（owner 2026-12-05 工坊会话迁入「功能样式全部复用」）：需求对象走
  // useRequirements（帧实时）,会话行走 useListModel + useArchivedRows——与工坊
  // RequirementsPanel 完全同源,行列表渲染同一个 RequirementSessions 组件。
  const queryClient = useQueryClient();
  const { requirements } = useRequirements(true, subscribeRequirementFrames);
  const list = useListModel(queryClient);
  const rowsByThread = new Map(
    [...(list?.sections ?? []).flatMap((s) => s.threads), ...(list?.snoozed ?? []), ...(list?.pins ?? [])].map((row) => [row.thread_id, row]),
  );
  const knownThreadIds = [...new Set((requirements ?? []).flatMap((r) => r.threads))].filter((tid) => !rowsByThread.has(tid));
  const archivedByThread = useArchivedRows(true, knownThreadIds);
  const rowsForCards = new Map([...archivedByThread, ...rowsByThread]);
  // 归档会话显示与工坊同一份记忆键（工坊菜单里改,这里跟着变?不——读同键同默认,本页不设菜单）。
  const [hideArchivedSessions] = useState(() => {
    try {
      return localStorage.getItem('plannotator-workshop-hide-archived-sessions') !== '0';
    } catch {
      return true;
    }
  });
  // 弹层挂载点（工坊同款:svg 描边样式依赖 .pn-inbox）。
  const deskRef = useRef<HTMLDivElement | null>(null);
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const root = deskRef.current?.closest<HTMLElement>('.pn-inbox');
    if (root) setPortal(root);
  });

  const pending = approvalsModel?.approvals.pending ?? [];
  // 待批按需求归属：聚焦视图给对应需求;没有需求归属的（登记项目等）走「全局待批」条。
  const pendingByReq = new Map<string, InboxButlerApproval[]>();
  const globalPending: InboxButlerApproval[] = [];
  for (const approval of pending) {
    const req = approval.detail.requirement;
    if (req) pendingByReq.set(req, [...(pendingByReq.get(req) ?? []), approval]);
    else globalPending.push(approval);
  }
  const pendingCountByReq = new Map<string, number>();
  for (const [req, list] of pendingByReq) pendingCountByReq.set(req, list.length);
  const groupsByReq = new Map<string, number>();
  for (const group of groups) groupsByReq.set(group.req, (groupsByReq.get(group.req) ?? 0) + group.count);

  // 管家消息（owner 2026-12-09）：未读徽直接用主人侧同一份口径（事件开口-清除-已读）。
  const openMessages = (): void => {
    setSessionThread(null);
    setView('messages');
  };

  // 需求列表三块（owner 2026-12-05「分成 进行中 已完成 已归档」）——与工坊的三视图同一套分类。
  const inProgress = rows.filter((row) => !row.archived && row.stage !== 'done');
  const doneRows = rows.filter((row) => !row.archived && row.stage === 'done');
  const archivedRows = rows.filter((row) => row.archived);
  // 聚焦游标：默认第一条进行中;数据刷新后夹回合法区间（三块都能点进去看）。
  const [pick, setPick] = useState<string | null>(null);
  // 右侧两态（owner 2026-12-05「全局待批可点,点开右侧就是审批页」）：需求聚焦 / 审批。
  // 管家消息是第三态（owner 2026-12-09「管家消息放管家台里作菜单,全局待批下面,点开
  // 右侧是消息,菜单显示未读数」）。
  // 会话不走两态——工坊同款语义（owner 纠偏「点击会话后出现在会话模块旁,不是替换整个右侧」）：
  // 点会话行,面板在本区右侧补位。
  const [view, setView] = useState<'focus' | 'approvals' | 'messages'>('focus');
  const [sessionThread, setSessionThread] = useState<string | null>(null);
  /** 归档进行中（owner 2026-12-06「管家台每个需求支持点击归档,按钮放详情面板顶部右侧」）:
   *  走工坊同一条归档实现（POST /archive）——主人亲手点,合规路径。 */
  const [archiving, setArchiving] = useState(false);
  const candidates = [...inProgress, ...doneRows, ...archivedRows];
  const pickRow = pick ? candidates.find((row) => row.req === pick) ?? null : null;
  const current = pickRow ?? inProgress[0] ?? null;
  const currentRequirement: Requirement | null = current ? (requirements ?? []).find((r) => r.id === current.req) ?? null : null;
  const sessionRequirement = sessionThread ? (requirements ?? []).find((r) => r.threads.includes(sessionThread)) ?? null : null;

  // 会话放大层（owner 2026-12-08「点击后从原有的位置变大,除会话区域其余地方玻璃磨砂,
  // 点击磨砂区域又缩回去」）：点会话行,面板从行的矩形 FLIP 放大成居中大卡,其余区域
  // 磨砂;点磨砂处/Esc 缩回原位后卸载。popOrigin 是起点矩形,popClosing 让缩回动画播完
  // 再卸载。右列 capture 点击拿到行矩形（RequirementSessions 的 onSession 不带事件）。
  const [popOrigin, setPopOrigin] = useState<DOMRect | null>(null);
  const [popClosing, setPopClosing] = useState(false);
  const popPaneRef = useRef<HTMLDivElement | null>(null);
  const sessionRowRect = useRef<DOMRect | null>(null);

  const popTransformTo = (pane: HTMLElement, origin: DOMRect): void => {
    const final = pane.getBoundingClientRect();
    const sx = Math.max(0.06, Math.min(1, origin.width / Math.max(1, final.width)));
    const sy = Math.max(0.06, Math.min(1, origin.height / Math.max(1, final.height)));
    const dx = origin.left + origin.width / 2 - (final.left + final.width / 2);
    const dy = origin.top + origin.height / 2 - (final.top + final.height / 2);
    pane.style.transform = `translate(${dx}px, ${dy}px) scale(${sx}, ${sy})`;
    pane.style.opacity = '0.35';
  };
  const openSession = (tid: string): void => {
    setPopClosing(false);
    setPopOrigin(sessionRowRect.current);
    setSessionThread(tid);
  };
  const collapseSession = (): void => {
    const pane = popPaneRef.current;
    if (pane && popOrigin) popTransformTo(pane, popOrigin);
    setPopClosing(true);
    window.setTimeout(() => {
      setSessionThread(null);
      setPopClosing(false);
      setPopOrigin(null);
    }, 240);
  };
  // 展开：先无过渡落帧到行的位置,下一拍再过渡回原位（FLIP）。
  useLayoutEffect(() => {
    const pane = popPaneRef.current;
    if (!sessionThread || popClosing || !pane || !popOrigin) return;
    pane.style.transition = 'none';
    popTransformTo(pane, popOrigin);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        pane.style.transition = '';
        pane.style.transform = '';
        pane.style.opacity = '';
      }),
    );
  }, [sessionThread, popClosing, popOrigin]);
  useEffect(() => {
    if (!sessionThread || popClosing) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') collapseSession();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sessionThread, popClosing]);

  /** 归档当前需求（工坊同一条实现:POST /archive,释放会话;台账刷新后卡片落已归档组）。 */
  const archiveCurrent = async (): Promise<void> => {
    if (!current || archiving) return;
    setArchiving(true);
    try {
      await archiveRequirement(current.req);
      onReloadLedger();
    } finally {
      setArchiving(false);
    }
  };

  // 未闭环走秒（QueueView 的停留时长每秒递增）。
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const live = current?.live ?? { sessions: 0, working: false, idleMs: null as number | null };
  const review = (current as (InboxButlerLedgerRow & { review?: { decision: string; why?: string; checkpoint?: string; at: string } }) | undefined)?.review ?? null;
  const currentQueue = queue.filter((item) => item.req === current?.req);
  const currentGroups = groups.filter((group) => group.req === current?.req);

  return (
    <div className="ib-butler-desk" ref={deskRef}>
      <header className="ib-desk-head">
        <h2>管家台</h2>
        <div className="ib-desk-tri" aria-label="全局三数">
          {/* 图标化（spec §2，owner 2026-12-06 纯 A）：图标为主，全词在 title/aria。 */}
          <span className="chip deep" role="img" aria-label={`需要你 ${totals.needYou}`} title="需要你——球在你手里">
            <Icon name="user" size={13} />
            <b>{totals.needYou}</b>
          </span>
          <span className="chip" role="img" aria-label={`在跑 ${totals.running}`} title="在跑——活着的会话">
            <ButlerGlyph draw="running" size={13} />
            <b>{totals.running}</b>
          </span>
          <span className="chip" role="img" aria-label={`待批 ${totals.pending}`} title="待批——等你盖章">
            <ButlerGlyph draw="stamp" size={13} />
            <b>{totals.pending}</b>
          </span>
        </div>
        <div className="ib-desk-tools">
          <Tip content="数字化工厂">
            <a className="ib-desk-tool" href="#factory" aria-label="数字化工厂">
              <Icon name="layers" size={14} />
            </a>
          </Tip>
          <Tip content="刷新台账与审批">
            <button type="button" className="ib-desk-tool" onClick={() => { onRefreshApprovals(); onReloadLedger(); }} aria-label="刷新">
              <Icon name="restart" size={14} />
            </button>
          </Tip>
          <Tip content="复制在终端打开管家会话的命令">
            <button type="button" className="ib-desk-tool" onClick={onCopySession} aria-label="复制管家会话的终端命令">
              <Icon name={sessionCopy === 'copied' ? 'check' : 'terminal'} size={14} />
            </button>
          </Tip>
          <Tip content="配置">
            <button type="button" className="ib-desk-tool" onClick={onOpenConfig} aria-label="配置">
              <Icon name="settings" size={14} />
            </button>
          </Tip>
        </div>
      </header>

      <div className="ib-desk-body">
        {/* 需求列表：进行中在上（带徽）,已完成/已归档沉底。 */}
        <aside className="ib-desk-list" aria-label="需求列表">
          {/* 全局待批 = 审批页入口（owner 2026-12-05「顶部的全局待批可点击,点开右侧
              就是审批页面,风格和改造前一样」）。 */}
          {pending.length > 0 && (
            <button
              type="button"
              className={`ib-desk-gpending${view === 'approvals' ? ' on' : ''}`}
              onClick={() => setView('approvals')}
              title="打开审批页（批阅台）"
            >
              <b><ButlerGlyph draw="stamp" size={13} />全局待批 · {pending.length}</b>
              {pending.slice(0, 3).map((approval) => (
                <span key={approval.id} className="ib-desk-gpending-row">
                  <i>{ACTION_LABEL[approval.action]}</i> {approval.title}
                </span>
              ))}
            </button>
          )}
          {/* 管家消息（owner 2026-12-09「整个管家消息的功能迁移过来,包括分组,回复」）：
              未读徽 = 同一份口径；预览最新两张卡的摘要。 */}
          <button
            type="button"
            className={`ib-desk-gmsg${view === 'messages' ? ' on' : ''}`}
            onClick={openMessages}
            title="管家主动发来的消息（唤醒/组处理/回顾）"
          >
            <b>
              <Icon name="inbox" size={13} /> 管家消息
              {noticeUnread > 0 && (
                <span className="ib-bmsg-badge" role="img" aria-label={`${noticeUnread} 条未读消息`}>
                  <Icon name="bell" size={11} />
                  <b>{noticeUnread}</b>
                </span>
              )}
            </b>
            {noticeTurns.filter((turn) => turn.role === 'butler' && turn.origin === 'event' && !noticeDismissed.includes(`${turn.at}|${turn.text.slice(0, 40)}`)).slice(-2).reverse().map((turn) => (
              <span key={`${turn.at}-${turn.text.slice(0, 12)}`} className="ib-desk-gpending-row">
                <i>{turn.reqTitle || '消息'}</i> {turn.text}
              </span>
            ))}
            {noticeUnread === 0 && noticeTurns.filter((turn) => turn.role === 'butler' && turn.origin === 'event').length === 0 && (
              <span className="ib-desk-gpending-row">还没有——管家开口时会出现在这里</span>
            )}
          </button>
          {/* 三块（owner 2026-12-05「分成 进行中 已完成 已归档」）——与工坊三视图同一套分类。
              进行中带活徽（待批/事件/R号/新交付物/干活小工）;已完成标「待您归档」;已归档沉底。 */}
          {([
            { key: 'run', label: '进行中', list: inProgress },
            { key: 'done', label: '已完成', list: doneRows },
            { key: 'arch', label: '已归档', list: archivedRows },
          ] as const).map(({ key, label, list }) =>
            list.length > 0 ? (
              <Fragment key={key}>
                <div className="ib-desk-list-h">{label} · {list.length}</div>
                {list.map((row) => {
                  // 行徽标图标化（spec §2/§3 #4，纯 A）：图标为主，词与数字语义全在 title/aria；
                  // 自带数字的高频徽（待批/事件）数字留显，词进 hover。
                  const badges: { draw?: ButlerDraw; icon?: IconName; n?: number; title: string; hot?: boolean; tone?: 'ok' | 'warn' }[] = [];
                  if (key === 'arch') badges.push({ icon: 'archive', title: '已归档' });
                  else {
                    const pc = pendingCountByReq.get(row.req) ?? 0;
                    if (pc > 0) badges.push({ draw: 'stamp', n: pc, title: `待批 ${pc} 件——等你盖章`, hot: true });
                    const gc = groupsByReq.get(row.req) ?? 0;
                    if (gc > 0) badges.push({ icon: 'bell', n: gc, title: `事件 ${gc} 条——管家还不知道`, hot: true });
                    if ((row.changes?.open ?? 0) > 0) badges.push({ icon: 'replay', title: `变更 R${row.changes!.total} 未决——会话按本轮 delta 返工中` });
                    if ((row.deliverables ?? 0) > 0 && row.deliverable_at && (!delivSeen || row.deliverable_at > delivSeen)) badges.push({ icon: 'artifacts', title: '新交付物，未读', tone: 'ok' });
                    if (key === 'done') badges.push({ icon: 'archive', title: '待您归档——确认后收进档案盒', tone: 'warn' });
                  }
                  return (
                    <button
                      type="button"
                      key={row.req}
                      className={`ib-desk-item${key !== 'run' ? ' done' : ''}${view === 'focus' && current?.req === row.req ? ' on' : ''}`}
                      onClick={() => { setSessionThread(null); setPick(row.req); setView('focus'); }}
                    >
                      <span className="t">
                        <b>{row.title}</b>
                        <span className="stage"><ButlerStageIcon stage={row.stage} size={14} /></span>
                      </span>
                      <span className="badges">
                        {key !== 'arch' && (row.live?.working ? (
                          <span className="vb-badge work"><Workie /></span>
                        ) : (row.live?.sessions ?? 0) > 0 ? (
                          <span className="vb-badge" role="img" aria-label={`会话 ${row.live!.sessions}`} title={`名下 ${row.live!.sessions} 个执行会话`}>
                            <Icon name="terminal" size={12} />
                            <b>{row.live!.sessions}</b>
                          </span>
                        ) : null)}
                        {badges.map((badge) => (
                          <span
                            key={badge.title}
                            role="img"
                            aria-label={badge.title}
                            title={badge.title}
                            className={`vb-badge${badge.hot ? ' hot' : ''}${badge.tone ? ` tone-${badge.tone}` : ''}`}
                          >
                            {badge.draw ? <ButlerGlyph draw={badge.draw} size={12} /> : <Icon name={badge.icon!} size={12} />}
                            {badge.n !== undefined && <b>{badge.n}</b>}
                          </span>
                        ))}
                      </span>
                    </button>
                  );
                })}
              </Fragment>
            ) : null,
          )}
        </aside>

        {/* 右侧两态（owner 2026-12-05）：审批页 = 改造前的批阅台原样;需求聚焦 = 四区块
            （行动区不塞审批）。会话面板不在这里——它是第三列（工坊同款「列表收窄,
            面板补位」）。双类名继承两个 Soft 岛的令牌与样式。 */}
        <section className="ib-desk-focus ib-butler-live ib-butler-approvals" aria-label={view === 'approvals' ? '审批' : view === 'messages' ? '管家消息' : '需求聚焦'}>
          {view === 'messages' ? (
            <ButlerNoticeRail
              turns={noticeTurns}
              readIds={noticeRead}
              onMarkRead={onMarkNoticeRead}
              onQuickSend={onNoticeQuickSend}
              dismissedIds={noticeDismissed}
              onDismissRead={onDismissNoticeRead}
            />
          ) : view === 'approvals' ? (
            <ButlerApprovals
              model={approvalsModel}
              error={approvalsError}
              busy={approvalBusy}
              onDecide={onDecide}
              onRefresh={onRefreshApprovals}
            />
          ) : current ? (
            <>
              <div className="ib-desk-fhead">
                <h3>{current.title}</h3>
                <span className="stage"><ButlerStageIcon stage={current.stage} size={16} /></span>
                <span className="facts">
                  {/* 图标化（spec §3 #8，纯 A）：会话=终端+N，无会话=终端加横线；回顾决定词
                      是管家的判断，保留文字（spec §2「文字保留」）。 */}
                  {live.working ? (
                    <span className="fact-live"><Workie /></span>
                  ) : (live.sessions ?? 0) > 0 ? (
                    <span className="fact" role="img" aria-label={`会话 ${live.sessions}`} title={`${live.sessions} 个执行会话`}>
                      <Icon name="terminal" size={13} />
                      <b>{live.sessions}</b>
                    </span>
                  ) : (
                    <span className="fact" role="img" aria-label="无会话" title="名下没有活会话">
                      <ButlerGlyph draw="terminalOff" size={13} />
                    </span>
                  )}
                  {review && <span className="fact">{REVIEW_DECISION_WORD[review.decision] ?? review.decision}</span>}
                </span>
                {/* 归档 = 主人的私权,但私权也该在管家台一步可点（owner 2026-12-06「每个需求
                    支持点击归档,按钮放详情面板顶部右侧」）:走工坊同一条 /archive 实现,
                    释放会话;已完成/进行中皆可归,已归档的不重复出按钮。 */}
                {!current.archived && (
                  <Tip content="归档：释放全部会话，卡片入档（可随时恢复）">
                    <button type="button" className="ib-desk-archive" disabled={archiving} onClick={() => void archiveCurrent()}>
                      <Icon name="archive" size={14} /> 归档
                    </button>
                  </Tip>
                )}
              </div>

              {/* 双列（owner 2026-12-08「左=行动区 台账 行为轨迹,右=会话;会话区只有
                  左侧的模块」）：左列三区纵排,右列只放会话行列表;会话面板改弹出层。 */}
              <div className="ib-desk-cols">
                <div className="ib-desk-col-l">
                  {/* 区一 · 行动区:未闭环 + 事件组（owner 同日「审批不该塞进需求卡」——审批
                      只在审批页批）。QueueView/GroupsView 自带区头（标题+动态说明）,这里不再
                      包一层重复小标（owner「行动区展示冗余」：标题和说明原来各出现两遍）。 */}
                  <div className="ib-desk-zone">
                    <div className="ib-desk-zone-h"><b>行动区</b><span>这一单还欠什么、管家还不知道什么</span></div>
                    {currentQueue.length > 0 && <QueueView items={currentQueue} tick={tick} onOpenReq={() => {}} onOpenApprovals={() => {}} />}
                    {currentGroups.length > 0 && <GroupsView groups={currentGroups} onOpenReq={() => {}} />}
                    {currentQueue.length === 0 && currentGroups.length === 0 && (
                      <p className="ib-desk-zone-empty">这一单现在没有要行动的事。</p>
                    )}
                  </div>

                  {/* 区二 · 台账（owner 2026-12-08 纠偏「行动区台账行为轨迹在一列中」：三区
                      纵排,各占左列整行,不再与轨迹并排）。 */}
                  <div className="ib-desk-zone">
                    <div className="ib-desk-zone-h"><b>台账</b><span>这一单的完整历史</span></div>
                    <div className="ib-desk-zone-scroll">
                      <ButlerLedger open pick={current.req} onPick={() => {}} reload={ledgerReload} onOpenDetail={() => onMarkDelivSeen('')} />
                    </div>
                  </div>

                  {/* 区三 · 行为轨迹。 */}
                  <div className="ib-desk-zone">
                    <div className="ib-desk-zone-h"><b>行为轨迹</b><span>管家 + 本需求 · 最近 50 条</span></div>
                    <div className="ib-desk-zone-scroll">
                      <ButlerTrace open rows={rows} limit={50} only={current.req} />
                    </div>
                  </div>
                </div>

                {/* 右列 · 会话（工坊同一份 RequirementSessions）：只有行列表。capture 点击
                    先记下行的矩形——放大层从它 FLIP。 */}
                <div className="ib-desk-zone ib-desk-col-r">
                  <div className="ib-desk-zone-h"><b>会话</b><span>{currentRequirement ? `${currentRequirement.threads.length} 个 · 点行放大阅读` : '这一单的会话'}</span></div>
                  {currentRequirement ? (
                    <div
                      className="ib-desk-zone-scroll"
                      onClickCapture={(e) => {
                        const row = (e.target as HTMLElement | null)?.closest?.('button');
                        sessionRowRect.current = row ? row.getBoundingClientRect() : e.currentTarget.getBoundingClientRect();
                      }}
                    >
                      <RequirementSessions
                        requirement={currentRequirement}
                        rowsByThread={rowsForCards}
                        hideArchivedSessions={hideArchivedSessions}
                        selectedThreadId={sessionThread}
                        onSession={(tid) => openSession(tid)}
                        onReview={(reqId, dlvId) => {
                          // 与工坊同一条评审路径：守护进程自起门控会话,登记簿拿地址,窗口打开。
                          onToast({ icon: 'clock', lead: '正在打开评审页…' });
                          void reviewDeliverable(reqId, dlvId).then((o) => {
                            if (!o.ok) { onToast({ icon: 'excl', lead: `审阅没能打开：${o.error}`, wrap: true }); return; }
                            if (o.answer.url) window.open(o.answer.url, '_blank', 'noreferrer');
                          });
                        }}
                        onToast={onToast}
                        portal={portal}
                      />
                    </div>
                  ) : (
                    <p className="ib-desk-zone-empty">需求读取中…</p>
                  )}
                </div>
              </div>

              {/* 会话放大层（owner 2026-12-08）：工坊 EmbeddedThread 原样,弹到 .pn-inbox。
                  铺满窗口的磨砂底,点磨砂/Esc 缩回;面板 FLIP 由上面的 effect 写内联 transform。 */}
              {sessionThread && sessionRequirement && createPortal(
                <div className={`ib-desk-sesspop${popClosing ? ' is-closing' : ''}`} onClick={() => collapseSession()}>
                  <div className="ib-desk-sesspop-pane" ref={popPaneRef} onClick={(e) => e.stopPropagation()}>
                    <EmbeddedThread
                      threadId={sessionThread}
                      requirement={sessionRequirement}
                      onToast={onToast}
                      onClose={() => collapseSession()}
                      onChanged={() => { void inboxApi.thread(sessionThread).then((read) => putThread(queryClient, sessionThread, read)); }}
                    />
                  </div>
                </div>,
                portal ?? document.body,
              )}
            </>
          ) : (
            <div className="ib-butler-ap-empty" style={{ padding: '40px 18px' }}>还没有需求。和管家说想做什么,卡立起来这里就是您的工作台。</div>
          )}
        </section>
      </div>
    </div>
  );
}
