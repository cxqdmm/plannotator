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
import { inboxApi, type InboxButlerLedgerRow, type InboxButlerQueueItem } from '../api';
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
  /** 在办栈（owner 2026-11-30 spec）：等管家处理的事，账本路由派生，处理完出栈。 */
  queue: InboxButlerQueueItem[];
  /** 全局三数（概览列收敛后由实况承担）：需要你 / 在跑 / 待批。 */
  totals: { needYou: number; running: number; pending: number };
  /** 需求 → 待批数（行上待批徽语用）。 */
  pendingByReq: Record<string, number>;
  /** 新交付物「已读」时点（看过台账详情即更新）；晚于它的交付物带常青点。 */
  delivSeen: string | null;
  onOpenReq: (req: string) => void;
  onOpenApprovals: () => void;
}

export function LiveDuty({ rows, queue, totals, pendingByReq, delivSeen, onOpenReq, onOpenApprovals }: Props) {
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
      <QueueView items={queue} tick={tick} onOpenReq={onOpenReq} onOpenApprovals={onOpenApprovals} />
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
    <div className="ib-butler-live-line" data-state={state} data-ball={(row.questions ?? []).length > 0 ? '' : undefined}>
      <div className="ib-butler-live-line-row">
        <span className="ib-butler-live-dot" aria-hidden />
        <span className="ib-butler-live-line-main">
          <b className="ib-butler-live-line-title">{row.title}</b>
          <span className="ib-butler-live-line-stage">{stageWord(row.stage)}</span>
          {d.fresh && <span className="ib-butler-live-tag fresh">新交付物</span>}
          {d.stalled && <span className="ib-butler-live-tag warn">已升级</span>}
        </span>
        {/* 卡片细分数字（owner 2026-11-30「需要你=审批和问题」）：问题=阻塞球，待批=审批面板里的送审/动作。 */}
        <span className="ib-butler-live-line-counts" title="问题=等您答复的 · 待批=等您批准的（含交付物送审） · 会话=名下活会话">
          {(row.asks ?? 0) > 0 && <b className="ask">问题 {row.asks}</b>}
          {d.pending > 0 && (
            <button type="button" className="review as-btn" title="有待批事项，点击去审批" onClick={onOpenApprovals}>待批 {d.pending}</button>
          )}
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
        return (
          <div key={card.key} className="ib-butler-live-ball-item" data-done={done || undefined}>
            <div className="ib-butler-live-ball-q">{card.question.prompt}</div>
            {done ? (
              <span className="ib-butler-live-ball-done">已答复</span>
            ) : (
              <>
                {kind === 'action' && (
                  <div className="ib-butler-live-ball-opts">
                    <button
                      type="button"
                      className="ib-butler-live-ball-opt"
                      disabled={busy}
                      onClick={() => {
                        setBusy(true);
                        inboxApi.markAction(card.message_id, card.key, { outcome: 'done', ...(note.trim() ? { note: note.trim() } : {}) }).then(() => {
                          setDoneKeys((keys) => [...keys, card.key]);
                          setNote('');
                        }).catch(() => setError('没有标上；请到会话里操作。')).finally(() => setBusy(false));
                      }}
                    >
                      ✅ 完成
                    </button>
                    <button
                      type="button"
                      className="ib-butler-live-ball-opt"
                      data-on={note.trim() ? '' : undefined}
                      disabled={busy || !note.trim()}
                      title="填一句原因（左侧输入框），点「做不到」随决定送到管家"
                      onClick={() => {
                        setBusy(true);
                        inboxApi.markAction(card.message_id, card.key, { outcome: 'cant', note: note.trim() }).then(() => {
                          setDoneKeys((keys) => [...keys, card.key]);
                          setNote('');
                        }).catch(() => setError('没有标上；请到会话里操作。')).finally(() => setBusy(false));
                      }}
                    >
                      ✕ 做不到
                    </button>
                  </div>
                )}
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
      {!allDone && (
        <div className="ib-butler-live-ball-text">
          <input
            value={note}
            placeholder={staged.length > 0 ? '补充说明（可选），随答复一起发送' : '选择答案或直接输入您的意见'}
            disabled={busy}
            onChange={(event) => setNote(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void send();
            }}
          />
          <button type="button" className="ib-butler-live-ball-opt as-submit" disabled={busy || staged.length === 0} onClick={() => void send()}>
            发送{staged.length > 0 && cards.length > 1 ? `（${staged.length}/${cards.length}）` : ''}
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
const Q_KIND_LABEL: Record<InboxButlerQueueItem['kind'], string> = { approve: '待批', nag: '催办', review: '待送审', relay: '待转达', reply: '汇报', fail: '启动失败' };
const Q_KIND_TONE: Record<InboxButlerQueueItem['kind'], string> = { approve: 'blue', nag: 'amber', review: 'blue', relay: 'green', reply: 'green', fail: 'red' };

/** 在办栈（owner 2026-11-30 spec「等管家处理的事一屏动态展示，处理完自动出栈」）：
 *  账本路由派生的真实条目——类型徽 + 需求 + 编排指令 + 停留时长走秒，最久的最上；
 *  点条目跳对应台账（审批单跳审批面板）。空栈：管家没有在办的事。 */
function QueueView({ items, tick, onOpenReq, onOpenApprovals }: { items: InboxButlerQueueItem[]; tick: number; onOpenReq: (req: string) => void; onOpenApprovals: () => void }) {
  const sinceSecOf = (item: InboxButlerQueueItem): number => {
    const base = Math.floor((Date.now() - Date.parse(item.since)) / 1000);
    return Math.max(0, base) + (tick % 60) * 0;
  };
  const mmss = (sec: number): string => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  const sorted = [...items].sort((a, b) => sinceSecOf(b) - sinceSecOf(a));
  return (
    <div className="ib-qproto">
      <div className="ib-qproto-hd">
        <b>在办</b>
        <span>{sorted.length > 0 ? `${sorted.length} 件等管家处理 · 处理完自动出栈` : '管家没有在办的事'}</span>
      </div>
      {sorted.length === 0 ? (
        <div className="ib-qproto-empty">管家没有在办的事。</div>
      ) : (
        sorted.map((item, index) => (
          <button
            key={`${item.kind}-${item.title}-${item.since}-${index}`}
            type="button"
            className="ib-qproto-item"
            data-tone={Q_KIND_TONE[item.kind]}
            onClick={() => (item.req ? onOpenReq(item.req) : onOpenApprovals())}
          >
            <span className="ib-qproto-kind" data-tone={Q_KIND_TONE[item.kind]}>{Q_KIND_LABEL[item.kind]}</span>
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
