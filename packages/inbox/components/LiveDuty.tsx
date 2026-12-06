/**
 * 抽屉「实况」（owner 2026-11-29「概览列收敛：功能并入实况」）：管家的一站式值班面板。
 * 样式选型（owner 2026-11-29，三方案原型实拍后拍板）：**A 值班单**——一块单据、
 * 一需求一行：状态灯（出活中呼吸 / 闲置空心 / 到点·升级琥珀）+ 标题·阶段 + 徽语 +
 * 右侧等宽倒计时；台账/现在就催悬停浮现；顶部三数（需要你/在跑/待批）压成细条。
 * 催办 v2 会话驱动：名下有活会话才计时，任一会话 busy（干活中）倒计时暂停，
 * 全部闲置走秒，到点即管家来催。数据 5 秒轮询（rows 由父层对齐）；倒计时纯前端每秒走。
 * （原型三方案 B 球权分组 / C 聚焦面板已按「被否即删」移除；截图存 scratch-live-proto/。）
 */
import { useEffect, useState } from 'react';
import { inboxApi, type InboxButlerGroupItem, type InboxButlerLedgerRow, type InboxButlerQueueItem } from '../api';
import { requirementStageLabel, type RequirementStage } from '@plannotator/core/requirements-types';
import { Icon, type IconName } from '../icons';
import { ButlerGlyph } from './butlerIcons';
import { ButlerTrace } from './ButlerTrace';

function stageWord(stage: string): string {
  try {
    return requirementStageLabel(stage as RequirementStage);
  } catch {
    return stage;
  }
}

/** mm:ss 倒计时格式。 */
function mmss(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

type Thresholds = { idleMinutes: number; cooldownMinutes: number; maxNags: number };

/** 一条需求在值班单里的派生状态（行渲染的唯一输入）。 */
function deriveRow(row: InboxButlerLedgerRow, th: Thresholds, delivSeen: string | null, pendingByReq: Record<string, number>) {
  const live = row.live ?? { sessions: 0, working: false, idleMs: null as number | null };
  const expecting = row.expecting ?? null;
  const nags = expecting?.count ?? 0;
  const working = live.working;
  const stalled = expecting?.stalled ?? false;
  // v2.1：需求正拿着问题等主人答复（球在主人手里）→ 催办暂停——阻塞不是卡住。
  const blocked = expecting?.blocked ?? false;
  // v2 会话驱动倒计时：有活会话才计时；任一会话 busy → 暂停；全闲置 → 走秒。
  const counting = live.sessions > 0 && !working;
  const idleMs = counting ? (live.idleMs ?? 0) : null;
  const idleLimit = th.idleMinutes * 60_000;
  const sinceLastNag = expecting?.lastNagAtMs != null ? Math.max(0, Date.now() - expecting.lastNagAtMs) : null;
  const cooling = nags > 0 && sinceLastNag !== null && sinceLastNag < th.cooldownMinutes * 60_000;
  const coolLeft = cooling ? th.cooldownMinutes * 60_000 - sinceLastNag : null;
  const idleLeft = idleMs !== null ? Math.max(0, idleLimit - idleMs) : null;
  const due = idleLeft !== null && idleLeft <= 0;
  const fresh = (row.deliverables ?? 0) > 0 && row.deliverable_at != null && (!delivSeen || row.deliverable_at > delivSeen);
  const pending = pendingByReq[row.req] ?? 0;
  // 剩余催办次数：本回合还能催几回（回合内累计 1→2→stalled；恢复干活或交付到达清零开新一轮）。
  const remain = Math.max(0, th.maxNags - nags);
  return { live, expecting, nags, working, stalled, blocked, counting, idleMs, idleLeft, due, cooling, coolLeft, fresh, pending, remain };
}

/** 「现在就催」直通。 */
function nudgeNow(row: InboxButlerLedgerRow) {
  void inboxApi
    .butlerAct({ action: 'tell-session', requirement: row.req, words: '（主人让我催一下）请汇报当前进展。', idempotency_key: `nudge_${row.req}_${Date.now()}` })
    .catch(() => {});
}

interface Props {
  rows: InboxButlerLedgerRow[];
  /** 在办栈（owner 2026-11-30 spec）：等管家处理的事，账本路由派生，处理完出栈。 */
  queue: InboxButlerQueueItem[];
  /** 事件组（owner 2026-12-05 spec 管家事件管理）：一需求一组的事件收件箱——「管家还
   *  不知道什么」，批处理消费后整组消失；与在办栈（还欠什么）互不替代。 */
  groups: InboxButlerGroupItem[];
  /** 全局三数（概览列收敛后由实况承担）：需要你 / 在跑 / 待批。 */
  totals: { needYou: number; running: number; pending: number };
  /** 需求 → 待批数（行上待批徽语用）。 */
  pendingByReq: Record<string, number>;
  /** 新交付物「已读」时点（看过台账详情即更新）；晚于它的交付物带常青点。 */
  delivSeen: string | null;
  onOpenReq: (req: string) => void;
  onOpenApprovals: () => void;
}

export function LiveDuty({ rows, queue, groups, totals, pendingByReq, delivSeen, onOpenReq, onOpenApprovals }: Props) {
  // 阈值从配置读（配置抽屉改了这里跟着变）。
  const [thresholds, setThresholds] = useState<Thresholds>({ idleMinutes: 20, cooldownMinutes: 20, maxNags: 2 });
  useEffect(() => {
    void inboxApi.butlerExpectingConfig().then((answer) => setThresholds({ idleMinutes: answer.idleMinutes, cooldownMinutes: answer.cooldownMinutes, maxNags: answer.maxNags })).catch(() => {});
  }, []);
  const [tick, setTick] = useState(0);

  // 倒计时每秒走：纯本地从数据里的闲置时长递推。
  useEffect(() => {
    const t = setInterval(() => setTick((v) => v + 1), 1000);
    return () => clearInterval(t);
  }, []);

  const active = rows.filter((row) => !row.archived);

  return (
    <div className="ib-butler-live">
      <div className="ib-butler-live-sum">
        <span className="ib-butler-live-sum-num">需要你 <b>{totals.needYou}</b></span>
        <span className="ib-butler-live-sum-num">在跑 <b>{totals.running}</b></span>
        <button type="button" className="ib-butler-live-sum-num as-btn" title="管家的动作等您批准" onClick={onOpenApprovals}>
          待批 <b>{totals.pending}</b>
        </button>
      </div>
      {/* 信息架构（owner 2026-12-05）：需求（人）→ 事件组（管家还不知道什么）→
          未闭环（世界还欠什么）→ 行为轨迹（管家干过什么），自上而下从「事」到「账」。 */}
      {active.length === 0 ? (
        <div className="ib-butler-ap-empty">没有活跃的需求。</div>
      ) : (
        <div className="ib-butler-live-sheet">
          {active.map((row) => (
            <LiveLine key={row.req} row={row} thresholds={thresholds} pendingByReq={pendingByReq} delivSeen={delivSeen} onOpenApprovals={onOpenApprovals} onOpenReq={onOpenReq} />
          ))}
        </div>
      )}
      <GroupsView groups={groups} onOpenReq={onOpenReq} />
      <QueueView items={queue} tick={tick} onOpenReq={onOpenReq} onOpenApprovals={onOpenApprovals} />
      <ButlerTrace open rows={rows} limit={50} />
    </div>
  );
}

/** 事件组模块（owner 2026-12-05 spec 管家事件管理）：一组 = 一个需求的事件收件箱——
 *  动态展示「管家还不知道什么」。批处理消费（ack 清箱）后整组消失；认领中（管家正在
 *  处理这一组）标「处理中」。与在办栈互补：在办 = 还欠什么（状态），事件组 = 还没听到
 *  什么（信息增量）。 */
const GROUP_LEVEL_LABEL: Record<string, string> = { act: '紧急', notify: '通知', record: '记录' };
/** 事件来源徽（owner 2026-12-05「每个事件的来源要可追溯」）：这行事实是谁产生的。
 *  事件组与台账进展时间线共用。 */
export const GROUP_ACTOR_LABEL: Record<string, string> = { person: '主人', agent: '会话', butler: '管家', system: '系统' };

export function GroupsView({ groups, onOpenReq }: { groups: InboxButlerGroupItem[]; onOpenReq: (req: string) => void }) {
  const clock = (iso: string | null): string => (iso ? iso.slice(11, 16) : '');
  // 组态标签：认领中＝管家正在处理；有 notify/act＝待处理（调度候选）；只有 record＝攒着
  // （选组策略：背景事实不成候选，等下一个行动级事件带着一起消费——不是卡住）。
  const stateWord = (group: InboxButlerGroupItem): string =>
    group.state === 'claimed' ? '处理中' : group.level === 'record' ? '攒着' : '待处理';
  return (
    <div className="ib-qproto ib-butler-grps">
      <div className="ib-qproto-hd">
        <b>事件组</b>
        <span>{groups.length > 0 ? `${groups.length} 组未消费 · 管家空闲时逐组批处理 · 处理完清组` : '没有未消费的事件组'}</span>
      </div>
      {groups.length === 0 ? (
        <div className="ib-qproto-empty">管家听到的需求事件都已消费。</div>
      ) : (
        groups.map((group) => (
          <div key={group.req} className="ib-butler-grp" data-state={group.state} data-level={group.level}>
            <button type="button" className="ib-butler-grp-hd" onClick={() => onOpenReq(group.req)} title={group.level === 'record' ? '只有背景事实（record 级）：攒着，等下一个需要行动的事件带着一起批处理' : '打开这个需求的台账'}>
              <span className="ib-butler-grp-state" data-kind={group.level === 'record' ? 'banked' : undefined}>{stateWord(group)}</span>
              {group.level === 'act' && (
                <span className="ib-butler-grp-level" data-level="act" role="img" aria-label={GROUP_LEVEL_LABEL.act} title={GROUP_LEVEL_LABEL.act}>
                  <Icon name="bell" size={12} />
                </span>
              )}
              <b className="ib-butler-grp-title">{group.title || group.req}</b>
              <span className="ib-butler-grp-meta">
                {group.count} 条 · {clock(group.firstAt)}–{clock(group.lastAt)}
              </span>
            </button>
            <div className="ib-butler-grp-events">
              {group.events.slice(-8).map((event) => (
                <span key={event.id} className="ib-butler-grp-ev" data-level={event.level} title={`${clock(event.at)} · ${event.kind}${event.actor ? ` · 来源:${GROUP_ACTOR_LABEL[event.actor] ?? event.actor}` : ''}`}>
                  <i>{clock(event.at)}</i>
                  <span className="ib-butler-grp-ev-text">{event.summary}</span>
                  {event.actor && <span className="ib-butler-grp-src" data-actor={event.actor}>{GROUP_ACTOR_LABEL[event.actor] ?? event.actor}</span>}
                </span>
              ))}
              {group.events.length > 8 && <span className="ib-butler-grp-ev more">…前 {group.events.length - 8} 条省略</span>}
            </div>
          </div>
        ))
      )}
    </div>
  );
}

/** 干活小工（owner 2026-12-05「干活中还是文字,很不明显——要一个小人不断搬砖」；
 *  定稿「弯下腰搬砖的动画」）：二维 SVG + CSS 动效（形象纪律：精灵类一律 2D）。
 *  循环剧本：弯腰→从左边的砖堆抱起一块→直腰→码到右边的垛上,周而复始——
 *  左堆一块块少、右垛一层层高（循环回卷时复位,17px 下不可见）。 */
export function Workie() {
  return (
    <span className="ib-butler-live-workie" role="img" aria-label="会话在出活">
      <svg viewBox="0 0 38 22" aria-hidden="true">
        {/* 地上的砖堆（左,被抓走的是上面那块）与码起的砖垛（右,顶上那块是被码上去的） */}
        <g className="wk-scene">
          <rect className="wk-brick-dim" x="2" y="18.6" width="6.2" height="2.6" rx="0.5" />
          <rect className="wk-brick" x="2.8" y="15.8" width="5.4" height="2.6" rx="0.5" />
          <rect className="wk-brick-dim" x="28.6" y="18.6" width="6.6" height="2.6" rx="0.5" />
          <rect className="wk-brick wk-stack-top" x="29.2" y="15.8" width="5.4" height="2.6" rx="0.5" />
        </g>
        {/* 小工:腿站马步,上身（头/帽/躯干/手臂）绕胯弯转 */}
        <g className="wk-worker">
          <path className="wk-leg" d="M17 15 L13.6 20.6" />
          <path className="wk-leg" d="M17 15 L20.4 20.6" />
          <g className="wk-body">
            <path className="wk-torso" d="M17 9 L17 15" />
            <path className="wk-arm" d="M17 10.6 L13.6 14.8" />
            <rect className="wk-brick wk-hand-brick" x="11.6" y="14.4" width="5" height="2.4" rx="0.5" />
            <circle className="wk-head" cx="17" cy="6.6" r="2.9" />
            <rect className="wk-hat" x="13.9" y="2.9" width="6.4" height="1.6" rx="0.8" />
          </g>
        </g>
      </svg>
      <span className="wk-label">干活中</span>
    </span>
  );
}

/** 值班单的一行：状态灯 + 标题·阶段 + 徽语 + 右侧会话状态与上次回顾 + 悬停动作。
 *  （owner 2026-12-05 spec 管家回顾机制：催办倒计时退役——「到点即催」的机械时代结束，
 *  右侧改显会话事实（干活/闲置时长）与管家的上次回顾决定；「催」保留为主人手动直通。） */
const REVIEW_DECISION_WORD: Record<string, string> = { nagged_session: '已催会话', escalated_owner: '已上报', awaiting_owner: '等主人', holding: '按约定待命', advanced: '管家推进', noop: '看过无事' };

function LiveLine({ row, thresholds, pendingByReq, delivSeen, onOpenApprovals, onOpenReq }: { row: InboxButlerLedgerRow; thresholds: Thresholds; pendingByReq: Record<string, number>; delivSeen: string | null; onOpenApprovals: () => void; onOpenReq: (req: string) => void }) {
  const d = deriveRow(row, thresholds, delivSeen, pendingByReq);
  const review = (row as InboxButlerLedgerRow & { review?: { decision: string; why?: string; checkpoint?: string; at: string } }).review ?? null;
  const escalated = review?.decision === 'escalated_owner';
  const state = escalated ? 'stall' : d.working ? 'busy' : d.counting ? 'idle' : 'off';
  return (
    <div className="ib-butler-live-line" data-state={state} data-ball={(row.questions ?? []).length > 0 ? '' : undefined}>
      <div className="ib-butler-live-line-row">
        <span className="ib-butler-live-dot" aria-hidden />
        <span className="ib-butler-live-line-main">
          <b className="ib-butler-live-line-title">{row.title}</b>
          <span className="ib-butler-live-line-stage">{stageWord(row.stage)}</span>
          {d.fresh && <span className="ib-butler-live-tag fresh">新交付物</span>}
          {(row.changes?.open ?? 0) > 0 && <span className="ib-butler-live-tag warn" title={`变更 R${row.changes!.total} 未决——会话按本轮 delta 返工中`}>R{row.changes!.total}·变更中</span>}
          {escalated && <span className="ib-butler-live-tag warn">已上报</span>}
        </span>
        {/* 卡片细分数字（owner 2026-11-30「需要你=审批和问题」）：问题=阻塞球，待批=审批面板里的送审/动作。 */}
        <span className="ib-butler-live-line-counts" title="问题=等您答复的 · 待批=等您批准的（含交付物送审） · 会话=名下活会话">
          {(row.asks ?? 0) > 0 && <b className="ask">问题 {row.asks}</b>}
          {d.pending > 0 && (
            <button type="button" className="review as-btn" title="有待批事项，点击去审批" onClick={onOpenApprovals}>待批 {d.pending}</button>
          )}
          <span className="sess">会话 {d.live.sessions}</span>
        </span>
      {/* 会话状态与上次回顾（owner 2026-12-05）：事实 + 管家的判断，不再有机械倒计时。 */}
      <span
        className="ib-butler-live-line-cd"
        title={
          review ? `上次回顾（${review.at.slice(11, 16)}）：${REVIEW_DECISION_WORD[review.decision] ?? review.decision}${review.why ? `——${review.why}` : ''}${review.checkpoint ? `（复核点：${review.checkpoint}）` : ''}`
          : d.working ? '会话在出活' : d.counting ? '会话闲置中（回顾时管家判断要不要催）' : '名下没有活会话'
        }
      >
        {d.working && <Workie />}
        {!d.working && d.counting && <span className="ib-butler-live-line-cd-v">闲置 {mmss(d.idleMs ?? 0)}</span>}
        {!d.counting && !d.working && <span className="ib-butler-live-line-cd-v off">无会话</span>}
        {review && <span className={`ib-butler-live-line-cd-v${escalated ? ' warn' : ''}`}>{REVIEW_DECISION_WORD[review.decision] ?? review.decision}</span>}
      </span>
        <span className="ib-butler-live-line-acts">
          <button type="button" className="ib-butler-live-act" onClick={() => onOpenReq(row.req)}>台账</button>
          <button type="button" className="ib-butler-live-act" onClick={() => nudgeNow(row)}>催</button>
        </span>
      </div>
      {/* 问题卡在行下方逐题展开 + 行级一次发送（owner 2026-11-30「发送永远只有一个」）。 */}
      {(row.questions ?? []).length > 0 && <LiveAnswer cards={row.questions!} />}
      {/* 贪吃蛇光段（owner 2026-11-29「像贪吃蛇一样沿 border 转动的光」）：轨道与光段
          同一 SVG（几何完全对齐，不与 CSS border 叠成两圈）；pathLength=100 归一化周长。 */}
      {(row.questions ?? []).length > 0 && (
        <svg className="ib-butler-live-snake" aria-hidden="true">
          <rect className="ib-butler-live-snake-track" pathLength={100} x="1.5" y="1.5" rx="10.5" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ width: 'calc(100% - 3px)', height: 'calc(100% - 3px)' }} />
          <rect className="ib-butler-live-snake-run" pathLength={100} x="1.5" y="1.5" rx="10.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="13 87" style={{ width: 'calc(100% - 3px)', height: 'calc(100% - 3px)' }} />
        </svg>
      )}
    </div>
  );
}

/** 实况就地作答区（owner 2026-11-29「问题直接在实况展示」；2026-11-30「发送永远只有
 *  一个」）：同一份稿的问题逐题展示、共享一次发送——点选暂存，底部一个发送框，
 *  一次 /picks 携带全部答案 + 一条 reply 投递（线程同款两步）。答完球交回，
 *  需要你和催办暂停自动解除。 */
type BallCardEntry = NonNullable<InboxButlerLedgerRow['questions']>[number];
interface BallDraft {
  selected: string[];
  text: string;
}
const ballKind = (kind: string): 'single' | 'multi' | 'text' | 'action' => (kind === 'multi' || kind === 'text' || kind === 'action' ? (kind as 'multi' | 'text' | 'action') : 'single');
const ballCap = (value: string): string => (value.length > 200 ? `${value.slice(0, 200)}…` : value);

function LiveAnswer({ cards }: { cards: BallCardEntry[] }) {
  const [drafts, setDrafts] = useState<Record<string, BallDraft>>({});
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [doneKeys, setDoneKeys] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const stage = (key: string, patch: Partial<BallDraft>) =>
    setDrafts((current) => ({ ...current, [key]: { selected: current[key]?.selected ?? [], text: current[key]?.text ?? '', ...patch } }));
  const hasContent = (card: BallCardEntry): boolean => {
    // action 项不走 picks（自己的 完成/做不到 按钮），不进批量发送。
    if (ballKind(card.question.kind) === 'action') return false;
    const d = drafts[card.key];
    if (!d) return false;
    return ballKind(card.question.kind) === 'text' ? d.text.trim().length > 0 : d.selected.length > 0;
  };
  const staged = cards.filter(hasContent);
  // 可批量作答的题（action 项自带 ✅/✕ 按钮，不进共享发送框）。
  const answerable = cards.filter((card) => ballKind(card.question.kind) !== 'action');
  const doneCount = cards.filter((card) => doneKeys.includes(card.key)).length;
  const allDone = doneCount >= cards.length;

  const send = async () => {
    if (busy || staged.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      // 线程同款两步：一次 /picks 落全部答案，reply 空文字（可带补充话术）一次性携带
      // 全部问题投递——Agent 收到一条完整回复，而不是逐题连发。
      const entries = staged.map((card) => {
        const d = drafts[card.key]!;
        const kind: 'multi' | 'text' | 'single' = card.question.kind === 'text' ? 'text' : card.question.kind === 'multi' ? 'multi' : 'single';
        return {
          key: card.key,
          revision: card.question.revision,
          answer: { v: 1 as const, key: card.key, kind, prompt: ballCap(card.question.prompt), selected: d.selected, ...(d.text.trim() ? { text: d.text.trim() } : {}) },
        };
      });
      const saved = await inboxApi.picksBatch(cards[0]!.message_id, entries);
      await inboxApi.reply(cards[0]!.message_id, {
        idempotency_key: `ball_${cards[0]!.message_id}_${Date.now()}`,
        words: note.trim(),
        questions: saved.questions.map((q) => ({ key: q.key, revision: q.revision })),
      });
      setDoneKeys((keys) => [...keys, ...saved.questions.map((q) => q.key)]);
      setDrafts({});
      setNote('');
    } catch {
      setError('没有答上；请到会话里回答。');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ib-butler-live-ball" data-answer="">
      {cards.map((card) => {
        const done = doneKeys.includes(card.key);
        const kind = ballKind(card.question.kind);
        const d = drafts[card.key];
        const markThis = (outcome: 'done' | 'cant') => {
          setBusy(true);
          setError(null);
          inboxApi.markAction(card.message_id, card.key, { outcome, ...(note.trim() ? { note: note.trim() } : {}) }).then(() => {
            setDoneKeys((keys) => [...keys, card.key]);
            setNote('');
          }).catch(() => setError('没有标上；请到会话里操作。')).finally(() => setBusy(false));
        };
        return (
          <div key={card.key} className="ib-butler-live-ball-item" data-done={done || undefined}>
            <div className="ib-butler-live-ball-q">{card.question.prompt}</div>
            {done ? (
              <span className="ib-butler-live-ball-done">已答复，球交回 Agent 了</span>
            ) : kind === 'action' ? (
              <div className="ib-butler-live-ball-text">
                <input
                  value={note}
                  placeholder="做完点「完成」；做不到就填一句原因"
                  disabled={busy}
                  onChange={(event) => setNote(event.target.value)}
                />
                <button type="button" className="ib-butler-live-ball-opt as-submit" disabled={busy} onClick={() => markThis('done')}>
                  ✅ 完成
                </button>
                <button type="button" className="ib-butler-live-ball-opt" disabled={busy} onClick={() => markThis('cant')}>
                  ✕ 做不到
                </button>
              </div>
            ) : (
              <>
                {(kind === 'single' || kind === 'multi') && (
                  <div className="ib-butler-live-ball-opts">
                    {card.question.choices.map((choice) => (
                      <button
                        key={choice.label}
                        type="button"
                        className="ib-butler-live-ball-opt"
                        data-on={(d?.selected ?? []).includes(choice.label) || undefined}
                        disabled={busy}
                        onClick={() => {
                          const current = d?.selected ?? [];
                          stage(card.key, { selected: kind === 'single' ? [choice.label] : current.includes(choice.label) ? current.filter((x) => x !== choice.label) : [...current, choice.label] });
                        }}
                      >
                        {choice.recommended && <span className="ib-butler-live-ball-rec">★推荐</span>}
                        {choice.label}
                      </button>
                    ))}
                  </div>
                )}
                {kind === 'text' && (
                  <div className="ib-butler-live-ball-text">
                    <input value={d?.text ?? ''} placeholder="用一句话答复" disabled={busy} onChange={(event) => stage(card.key, { text: event.target.value })} />
                  </div>
                )}
              </>
            )}
          </div>
        );
      })}
      {answerable.length > 0 && !allDone && (
        <div className="ib-butler-live-ball-text">
          <input
            value={note}
            placeholder={staged.length > 0 ? '补充说明（可选），随答复一起发送' : '点选答案，或直接输入您的意见'}
            disabled={busy}
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void send();
            }}
          />
          <button type="button" className="ib-butler-live-ball-opt as-submit" disabled={busy || staged.length === 0} onClick={() => void send()}>
            发送{staged.length > 0 && answerable.length > 1 ? `（${staged.length}/${answerable.length}）` : ''}
          </button>
        </div>
      )}
      {allDone && <div className="ib-butler-live-ball-done">已全部答复，球交回 Agent 了</div>}
      {error && <div className="ib-butler-live-ball-err">{error}</div>}
    </div>
  );
}

/** ── 原型 · 在办栈（owner 2026-11-30 spec「等管家处理的事一屏动态展示，处理完出栈」）：
 *  条目 = 类型徽 + 需求 + 编排指令（下一步）+ 停留时长（走秒）；合成演示条目与实况
 *  真活球混排——真活球点「去答复」滚到下方作答区。真实接入走 spec 的 queueOf 派生。 ── */
const Q_KIND_LABEL: Record<InboxButlerQueueItem['kind'], string> = { approve: '待批', nag: '催办', review: '待送审', fail: '启动失败' };
const Q_KIND_TONE: Record<InboxButlerQueueItem['kind'], string> = { approve: 'blue', nag: 'amber', review: 'blue', fail: 'red' };
/** kind 徽图标化（spec §3 #14，纯 A）：词在 title/aria；色由 data-tone 既有规则给。 */
const Q_KIND_GLYPH: Record<InboxButlerQueueItem['kind'], { draw?: 'stamp'; icon?: IconName }> = { approve: { draw: 'stamp' }, nag: { icon: 'forward' }, review: { icon: 'external' }, fail: { icon: 'excl' } };

/** 在办栈（owner 2026-11-30 spec「等管家处理的事一屏动态展示，处理完自动出栈」）：
 *  账本路由派生的真实条目——类型徽 + 需求 + 编排指令 + 停留时长走秒，最久的最上；
 *  点条目跳对应台账（审批单跳审批面板）。空栈：管家没有在办的事。 */
export function QueueView({ items, tick, onOpenReq, onOpenApprovals }: { items: InboxButlerQueueItem[]; tick: number; onOpenReq: (req: string) => void; onOpenApprovals: () => void }) {
  const sinceSecOf = (item: InboxButlerQueueItem): number => {
    const base = Math.floor((Date.now() - Date.parse(item.since)) / 1000);
    return Math.max(0, base) + (tick % 60) * 0;
  };
  const mmss = (sec: number): string => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  const sorted = [...items].sort((a, b) => sinceSecOf(b) - sinceSecOf(a));
  const unread = sorted.filter((item) => !item.seen).length;
  return (
    <div className="ib-qproto">
      <div className="ib-qproto-hd">
        <b>未闭环</b>
        <span>{sorted.length > 0 ? `${sorted.length} 件 · 各归其主（您的批 / 管家的催 / 裁决落地）${unread > 0 ? ` · ${unread} 件管家未读` : ''} · 闭环自动出栈` : '没有未闭环的事'}</span>
      </div>
      {sorted.length === 0 ? (
        <div className="ib-qproto-empty">没有未闭环的事。</div>
      ) : (
        sorted.map((item, index) => (
          <button
            key={`${item.kind}-${item.title}-${item.since}-${index}`}
            type="button"
            className="ib-qproto-item"
            data-tone={Q_KIND_TONE[item.kind]}
            onClick={() => (item.req ? onOpenReq(item.req) : onOpenApprovals())}
          >
            <span className={`ib-qproto-read${item.seen ? '' : ' unread'}`}>{item.seen ? '已读' : '未读'}</span>
            <span className="ib-qproto-kind" data-tone={Q_KIND_TONE[item.kind]} role="img" aria-label={Q_KIND_LABEL[item.kind]} title={Q_KIND_LABEL[item.kind]}>
              {Q_KIND_GLYPH[item.kind].draw ? <ButlerGlyph draw={Q_KIND_GLYPH[item.kind].draw!} size={12} /> : <Icon name={Q_KIND_GLYPH[item.kind].icon!} size={12} />}
            </span>
            <span className="ib-qproto-main">
              <b>{item.title}</b>
              <span className="d">→ {item.directive}</span>
            </span>
            <span className="ib-qproto-since" title="停留时长">{mmss(sinceSecOf(item))}</span>
          </button>
        ))
      )}
    </div>
  );
}
