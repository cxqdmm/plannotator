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
import { inboxApi, type InboxButlerLedgerRow } from '../api';
import { requirementStageLabel, type RequirementStage } from '@plannotator/core/requirements-types';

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
  /** 全局三数（概览列收敛后由实况承担）：需要你 / 在跑 / 待批。 */
  totals: { needYou: number; running: number; pending: number };
  /** 需求 → 待批数（行上待批徽语用）。 */
  pendingByReq: Record<string, number>;
  /** 新交付物「已读」时点（看过台账详情即更新）；晚于它的交付物带常青点。 */
  delivSeen: string | null;
  onOpenReq: (req: string) => void;
  onOpenApprovals: () => void;
}

export function LiveDuty({ rows, totals, pendingByReq, delivSeen, onOpenReq, onOpenApprovals }: Props) {
  // 阈值从配置读（配置抽屉改了这里跟着变）。
  const [thresholds, setThresholds] = useState<Thresholds>({ idleMinutes: 20, cooldownMinutes: 20, maxNags: 2 });
  useEffect(() => {
    void inboxApi.butlerExpectingConfig().then((answer) => setThresholds({ idleMinutes: answer.idleMinutes, cooldownMinutes: answer.cooldownMinutes, maxNags: answer.maxNags })).catch(() => {});
  }, []);
  const [, tick] = useState(0);

  // 倒计时每秒走：纯本地从数据里的闲置时长递推。
  useEffect(() => {
    const t = setInterval(() => tick((v) => v + 1), 1000);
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
      {active.length === 0 ? (
        <div className="ib-butler-ap-empty">没有活跃的需求。</div>
      ) : (
        <div className="ib-butler-live-sheet">
          {active.map((row) => (
            <LiveLine key={row.req} row={row} thresholds={thresholds} pendingByReq={pendingByReq} delivSeen={delivSeen} onOpenApprovals={onOpenApprovals} onOpenReq={onOpenReq} />
          ))}
        </div>
      )}
    </div>
  );
}

/** 值班单的一行：状态灯 + 标题·阶段 + 徽语 + 右侧倒计时 + 悬停动作。 */
function LiveLine({ row, thresholds, pendingByReq, delivSeen, onOpenApprovals, onOpenReq }: { row: InboxButlerLedgerRow; thresholds: Thresholds; pendingByReq: Record<string, number>; delivSeen: string | null; onOpenApprovals: () => void; onOpenReq: (req: string) => void }) {
  const d = deriveRow(row, thresholds, delivSeen, pendingByReq);
  const state = d.stalled || d.due ? 'stall' : d.working ? 'busy' : d.counting ? 'idle' : 'off';
  return (
    <div className="ib-butler-live-line" data-state={state} data-ball={row.question ? '' : undefined}>
      <div className="ib-butler-live-line-row">
        <span className="ib-butler-live-dot" aria-hidden />
        <span className="ib-butler-live-line-main">
          <b className="ib-butler-live-line-title">{row.title}</b>
          <span className="ib-butler-live-line-stage">{stageWord(row.stage)}</span>
          {d.fresh && <span className="ib-butler-live-tag fresh">新交付物</span>}
          {d.stalled && <span className="ib-butler-live-tag warn">已升级</span>}
          {d.pending > 0 && (
            <button type="button" className="ib-butler-live-tag warn as-btn" title="有待批事项，点击去审批" onClick={onOpenApprovals}>待批 {d.pending}</button>
          )}
        </span>
        {/* 卡片细分数字（owner 2026-11-29「区分问题和审阅代办」）：问题=阻塞球，审阅=待裁决交付物。 */}
        <span className="ib-butler-live-line-counts" title="问题=等您答复的 · 审阅=等您裁决的交付物 · 会话=名下活会话">
          {(row.asks ?? 0) > 0 && <b className="ask">问题 {row.asks}</b>}
          {(row.reviews ?? 0) > 0 && <span className="review">审阅 {row.reviews}</span>}
          <span className="sess">会话 {d.live.sessions}</span>
        </span>
      {/* 催办状态明细（owner 2026-11-29「实况上看不到催办的状态处理」）：阶段 + 余几次。 */}
      <span
        className="ib-butler-live-line-cd"
        title={
          d.blocked ? "需求正拿着问题等您答复：阻塞不是卡住，催办暂停"
          : d.working ? "会话在出活：倒计时暂停，不催"
          : d.live.sessions === 0 ? "名下没有活会话：不在催办轨道上"
          : d.stalled ? "两轮催办无果已升级上报，不再重复催"
          : d.due ? "已到点：管家正要来催"
          : d.cooling ? "刚催过，冷却中" : "会话闲置走秒，到点即催"
        }
      >
        {!d.working && d.blocked && <span className="ib-butler-live-line-cd-v hold">等你答复·暂停</span>}
        {d.working && <span className="ib-butler-live-line-cd-v busy">干活中·暂停</span>}
        {!d.working && !d.blocked && d.counting && d.stalled && <span className="ib-butler-live-line-cd-v warn">已升级·不再催</span>}
        {!d.working && !d.blocked && d.counting && !d.stalled && d.due && <span className="ib-butler-live-line-cd-v due">已到点·余{d.remain}次</span>}
        {!d.working && !d.blocked && d.counting && !d.stalled && !d.due && d.cooling && d.coolLeft !== null && <span className="ib-butler-live-line-cd-v cool">冷却 {mmss(d.coolLeft)}·余{d.remain}次</span>}
        {!d.working && !d.blocked && d.counting && !d.stalled && !d.due && !d.cooling && <span className="ib-butler-live-line-cd-v">距催 {mmss(d.idleLeft ?? 0)}·余{d.remain}次</span>}
        {!d.counting && !d.working && !d.blocked && (d.live.sessions > 0 || d.nags > 0) && !d.stalled && <span className="ib-butler-live-line-cd-v off">已催 {d.nags}·余{d.remain}次</span>}
        {!d.counting && !d.working && !d.blocked && d.live.sessions === 0 && d.nags === 0 && <span className="ib-butler-live-line-cd-v off">不催</span>}
        {!d.counting && !d.working && !d.blocked && d.live.sessions === 0 && d.stalled && <span className="ib-butler-live-line-cd-v warn">已升级·不再催</span>}
      </span>
        <span className="ib-butler-live-line-acts">
          <button type="button" className="ib-butler-live-act" onClick={() => onOpenReq(row.req)}>台账</button>
          <button type="button" className="ib-butler-live-act" onClick={() => nudgeNow(row)}>催</button>
        </span>
      </div>
      {/* 问题卡在行下方独立展开（owner 2026-11-29「不破坏之前的布局」）：行还是原来的行。 */}
      {row.question && <BallCard card={row.question} />}
      {/* 贪吃蛇光段（owner 2026-11-29「像贪吃蛇一样沿 border 转动的光」）：轨道与光段
          同一 SVG（几何完全对齐，不与 CSS border 叠成两圈）；pathLength=100 归一化周长。 */}
      {row.question && (
        <svg className="ib-butler-live-snake" aria-hidden="true">
          <rect className="ib-butler-live-snake-track" pathLength={100} x="1.5" y="1.5" rx="10.5" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ width: 'calc(100% - 3px)', height: 'calc(100% - 3px)' }} />
          <rect className="ib-butler-live-snake-run" pathLength={100} x="1.5" y="1.5" rx="10.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeDasharray="13 87" style={{ width: 'calc(100% - 3px)', height: 'calc(100% - 3px)' }} />
        </svg>
      )}
    </div>
  );
}

/** 实况就地作答卡（owner 2026-11-29「问题直接在实况展示，形式与 :::question 一致」）：
 *  题面 + 选项按钮（单选点即答 / 多选勾完提交 / 文本输入提交），Recommended 星标，
 *  走与线程同一个 picks 端点——答完球即交回，需要你和催办暂停自动解除。 */
function BallCard({ card }: { card: NonNullable<InboxButlerLedgerRow['question']> }) {
  const q = card.question;
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [text, setText] = useState('');
  const kind: 'single' | 'multi' | 'text' = q.kind === 'multi' || q.kind === 'text' ? q.kind : 'single';
  const cap = (value: string): string => (value.length > 200 ? `${value.slice(0, 200)}…` : value);

  const save = async (answer: { selected?: string[]; text?: string }) => {
    setBusy(true);
    setError(null);
    try {
      // 两步 = 线程同款投递（owner 2026-11-29 查链路补的缺口）：pick 落答案，
      // reply 空文字携带该问题——答案作为一条线程回复送到 Agent（只落店不发的话，
      // 结束回合的 Agent 看不见）。reply 的 revision 用 pick 返回的新值。
      const saved = await inboxApi.pick(card.message_id, card.key, q.revision, { v: 1, key: card.key, kind, prompt: cap(q.prompt), selected: answer.selected ?? [], ...(answer.text !== undefined ? { text: answer.text } : {}) });
      const savedQuestion = saved.questions.find((entry) => entry.key === card.key);
      await inboxApi.reply(card.message_id, {
        idempotency_key: `ball_${card.message_id}_${card.key}_${savedQuestion?.revision ?? q.revision + 1}`,
        words: '',
        questions: [{ key: card.key, revision: savedQuestion?.revision ?? q.revision + 1 }],
      });
      setDone(true);
    } catch {
      setError('没有答上；请到会话里回答。');
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <div className="ib-butler-live-ball" data-done="">
        <span className="ib-butler-live-ball-q">{q.prompt.length > 60 ? `${q.prompt.slice(0, 60)}…` : q.prompt}</span>
        <span className="ib-butler-live-ball-done">已答复，球交回 Agent 了</span>
      </div>
    );
  }
  const submitFree = () => {
    if (busy) return;
    const words = text.trim();
    // 兜底输入：单选=纯文字意见；多选=勾选+文字（都空不发）。
    if (kind === 'multi' && picked.length > 0) void save({ selected: picked, ...(words ? { text: words } : {}) });
    else if (words) void save({ text: words });
  };
  return (
    <div className="ib-butler-live-ball">
      <div className="ib-butler-live-ball-q">{q.prompt}</div>
      {(kind === 'single' || kind === 'multi') && (
        <div className="ib-butler-live-ball-opts">
          {q.choices.map((choice) => (
            <button
              key={choice.label}
              type="button"
              className="ib-butler-live-ball-opt"
              data-on={picked.includes(choice.label) || undefined}
              disabled={busy}
              onClick={() => {
                if (kind === 'single') void save({ selected: [choice.label] });
                else setPicked((list) => (list.includes(choice.label) ? list.filter((x) => x !== choice.label) : [...list, choice.label]));
              }}
            >
              {choice.recommended && <span className="ib-butler-live-ball-rec">★推荐</span>}
              {choice.label}
            </button>
          ))}
          {kind === 'multi' && picked.length > 0 && (
            <button type="button" className="ib-butler-live-ball-opt as-submit" disabled={busy} onClick={() => void save({ selected: picked, ...(text.trim() ? { text: text.trim() } : {}) })}>
              提交勾选
            </button>
          )}
        </div>
      )}
      {/* 兜底输入（owner 2026-11-29「都有输出框，输入和选项不同的意见再发送」）：所有题型都有。 */}
      <div className="ib-butler-live-ball-text">
        <input
          value={text}
          placeholder={kind === 'text' ? '用一句话答复' : '或有不同意见，直接输入再发送'}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') submitFree();
          }}
        />
        <button type="button" className="ib-butler-live-ball-opt as-submit" disabled={busy || (kind === 'text' ? !text.trim() : !text.trim() && picked.length === 0)} onClick={submitFree}>
          发送
        </button>
      </div>
      {error && <div className="ib-butler-live-ball-err">{error}</div>}
    </div>
  );
}
