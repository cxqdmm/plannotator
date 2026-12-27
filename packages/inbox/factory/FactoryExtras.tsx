/**
 * 数字化工厂 · 三个小面板（从旧 HUD 里挪出来的，卡片版继续用）：
 * 线上工单（列表找花圃）、成长与成就、行动区弹框。和 FactoryPanels 一样只读视图、动作往外报。
 */
import type { InboxButlerGroupItem, InboxButlerQueueItem } from '../api';
import { GroupsView, QueueView } from '../components/LiveDuty';
import type { CrateView, FactoryView, StationId } from './model';
import type { Progress } from './progress';

export interface ActionBucket {
  req: string;
  title: string;
  queue: InboxButlerQueueItem[];
  groups: InboxButlerGroupItem[];
}

const STATION_ORDER: StationId[] = ['intake', 'design', 'build', 'store'];
const STATION_TITLE: Record<StationId, string> = { intake: '投放口', design: '设计中', build: '实现中', store: '已入仓' };

const hexOf = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/* ═══ 线上工单（列表找花圃）═══ */

export function OrdersPanel({ view, onPick }: { view: FactoryView | null; onPick: (req: string) => void }) {
  if (!view) return <p className="fct-fnnote">读数据…</p>;
  if (view.crates.length === 0) return <p className="fct-fnnote">线上没有工单。和工头说想做什么。</p>;
  return (
    <>
      {STATION_ORDER.map((station) => {
        const rows: CrateView[] = view.crates.filter((crate) => crate.station === station);
        if (rows.length === 0) return null;
        return (
          <div key={station}>
            <div className="fct-msec">{STATION_TITLE[station]} · {rows.length}</div>
            {rows.map((crate) => (
              <button type="button" key={crate.req} className="fct-order" onClick={() => onPick(crate.req)}>
                <i style={{ background: hexOf(crate.color) }} />
                <span className="nm">
                  <b>{crate.title}</b>
                  <span className="bar"><i style={{ width: `${(crate.step / 6) * 100}%`, background: hexOf(crate.color) }} /></span>
                </span>
                <span className="n">{crate.stageLabel}{crate.flag > 0 ? ` · ⚑${crate.flag}` : ''}</span>
              </button>
            ))}
          </div>
        );
      })}
    </>
  );
}

/* ═══ 成长与成就 ═══ */

export function ProgressPanel({ progress }: { progress: Progress }) {
  const pct = progress.need > 0 ? Math.min(100, Math.round((progress.into / progress.need) * 100)) : 100;
  return (
    <>
      <div className="fct-hero">
        <span className="lv">Lv.{progress.level}</span>
        <div className="who">
          <b>{progress.title}</b>
          <span className="bar"><i style={{ width: `${pct}%` }} /></span>
          <small>本级 {progress.into} / {progress.need} 经验 · 累计 {progress.xp}</small>
        </div>
      </div>
      <div className="fct-msec">今日目标{progress.dailyDone ? ' · 全部达成 🎉' : ''}</div>
      {progress.daily.map((goal) => (
        <div key={goal.id} className={`fct-goal${goal.done ? ' done' : ''}`}>
          <span>{goal.done ? '✅' : '⬜'} {goal.name}</span>
          <b>{goal.have}/{goal.need}</b>
        </div>
      ))}
      <div className="fct-msec">成就 · {progress.unlocked}/{progress.achievements.length}</div>
      <div className="fct-achs">
        {progress.achievements.map((entry) => (
          <div key={entry.id} className={`fct-ach${entry.unlocked ? ' on' : ''}`}>
            <span className="ic" aria-hidden="true">{entry.icon}</span>
            <div>
              <b>{entry.name}</b>
              <small>{entry.desc}</small>
              <span className="bar"><i style={{ width: `${(entry.have / entry.need) * 100}%` }} /></span>
            </div>
          </div>
        ))}
      </div>
      <p className="fct-fnnote" style={{ marginTop: 12 }}>经验全部来自真实交付：阶段每进一格 +20、出货 +200、交付 +30、批准 +70、退回 +10。不记账、不落库——每台设备看到的是同一座工厂，数据清了等级也跟着回去。</p>
    </>
  );
}

/* ═══ 行动区弹框（owner 2026-12-10「行动区应该是个弹框才对」）：未闭环 + 事件组原件 ═══ */

export function ActionModal({ action, onClose, onOpenReq, onOpenApprovals }: { action: ActionBucket | null; onClose: () => void; onOpenReq: (req: string) => void; onOpenApprovals: () => void }) {
  if (!action) return null;
  return (
    <div className="fct-pop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="fct-popcard pn-inbox grass">
        <div className="fct-pophead">
          <h2>⚑ 行动区 · {action.title}</h2>
          <span className="fct-popsub">{action.queue.length} 件未闭环 · {action.groups.length} 组事件</span>
          <button type="button" className="fct-popclose" onClick={onClose}>收起 ESC</button>
        </div>
        <div className="fct-popbody">
          <QueueView items={action.queue} tick={0} onOpenReq={onOpenReq} onOpenApprovals={onOpenApprovals} />
          <div style={{ height: 12 }} />
          <GroupsView groups={action.groups} onOpenReq={onOpenReq} />
        </div>
      </div>
    </div>
  );
}
