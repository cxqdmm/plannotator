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

type Thresholds = { idleMinutes: number; cooldownMinutes: number };

/** 一条需求在值班单里的派生状态（行渲染的唯一输入）。 */
function deriveRow(row: InboxButlerLedgerRow, th: Thresholds, delivSeen: string | null, pendingByReq: Record<string, number>) {
  const live = row.live ?? { sessions: 0, working: false, idleMs: null as number | null };
  const expecting = row.expecting ?? null;
  const nags = expecting?.count ?? 0;
  const working = live.working;
  const stalled = expecting?.stalled ?? false;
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
  return { live, expecting, nags, working, stalled, counting, idleMs, idleLeft, due, cooling, coolLeft, fresh, pending };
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
  const [thresholds, setThresholds] = useState<Thresholds>({ idleMinutes: 20, cooldownMinutes: 20 });
  useEffect(() => {
    void inboxApi.butlerExpectingConfig().then((answer) => setThresholds({ idleMinutes: answer.idleMinutes, cooldownMinutes: answer.cooldownMinutes })).catch(() => {});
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
    <div className="ib-butler-live-line" data-state={state}>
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
      <span className="ib-butler-live-line-cd">
        {d.working && <span className="ib-butler-live-line-cd-v busy">干活中</span>}
        {!d.working && d.counting && d.due && <span className="ib-butler-live-line-cd-v due">已到点</span>}
        {!d.working && d.counting && !d.due && d.cooling && d.coolLeft !== null && <span className="ib-butler-live-line-cd-v cool">冷却 {mmss(d.coolLeft)}</span>}
        {!d.working && d.counting && !d.due && !d.cooling && <span className="ib-butler-live-line-cd-v">{mmss(d.idleLeft ?? 0)}</span>}
        {!d.counting && !d.working && <span className="ib-butler-live-line-cd-v off">已催 {d.nags}</span>}
      </span>
      <span className="ib-butler-live-line-acts">
        <button type="button" className="ib-butler-live-act" onClick={() => onOpenReq(row.req)}>台账</button>
        <button type="button" className="ib-butler-live-act" onClick={() => nudgeNow(row)}>催</button>
      </span>
    </div>
  );
}
