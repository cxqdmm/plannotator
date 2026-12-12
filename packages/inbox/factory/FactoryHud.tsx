/**
 * 数字化工厂 · HUD（盖在场景上的 DOM 层）：顶栏（厂名 / 等级经验 / 运转状态 / 菜单钮）、
 * 厂长呼叫、工头气泡、电报跑马灯、选中工单卡、升级与成就横幅；另含三个小面板：
 * 线上工单、成长与成就、行动区弹框。
 *
 * 只读场景算好的视图（model.ts / progress.ts），自己不取数、不存状态——按钮一律往外报。
 */
import type { InboxButlerGroupItem, InboxButlerQueueItem } from '../api';
import { GroupsView, QueueView } from '../components/LiveDuty';
import type { CrateView, FactoryView, StationId } from './model';
import type { PanelKey } from './panels';
import type { Progress } from './progress';

export interface Banner {
  id: number;
  kind: 'levelup' | 'trophy';
  text: string;
}

export interface ActionBucket {
  req: string;
  title: string;
  queue: InboxButlerQueueItem[];
  groups: InboxButlerGroupItem[];
}

export interface FactoryHudProps {
  view: FactoryView | null;
  progress: Progress;
  selected: CrateView | null;
  /** 选中工单欠着的行动（没有欠活为 null）。 */
  action: ActionBucket | null;
  clock: string;
  muted: boolean;
  banners: Banner[];
  onOpen: (key: PanelKey, req?: string) => void;
  onSelect: (req: string | null) => void;
  /** 选中工单的代码评审（工坊手动代码评审同一条路由）。 */
  onCodeReview: (req: string) => void;
  onOpenActions: () => void;
  onToggleMute: () => void;
  onResetCamera: () => void;
}

const STATION_WORD: Record<StationId, string> = { intake: '待投放', design: '设计中', build: '实现中', store: '已入仓' };
const STATION_ORDER: StationId[] = ['intake', 'design', 'build', 'store'];
const STATION_TITLE: Record<StationId, string> = { intake: '投放口', design: '设计中', build: '实现中', store: '已入仓' };

export const hexOf = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;
/** 广场上的桌子（仓库里的不算）。 */
const onLine = (crate: CrateView): boolean => crate.station !== 'store';

export function FactoryHud({ view, progress, selected, action, clock, muted, banners, onOpen, onSelect, onCodeReview, onOpenActions, onToggleMute, onResetCamera }: FactoryHudProps) {
  const active = view ? view.crates.filter(onLine) : [];
  // 全厂看板模块的数（owner 2026-12-11「看板放顶部,一个圆角模块」）:
  // 在跑 = 有工人在出活;待签 = 等厂长批示;出货 = 已完成（出货口+仓库）。
  const archived = view ? view.crates.filter((crate) => crate.station === 'store').length : 0;
  const pct = progress.need > 0 ? Math.min(100, Math.round((progress.into / progress.need) * 100)) : 100;
  const actionCount = (action?.queue.length ?? 0) + (action?.groups.length ?? 0);
  const status = !view ? '读数据…' : view.activeCount === 0 ? '线上没有工单' : view.running > 0 ? `运转中 ${view.load}%` : '待命中';

  return (
    <>
      <div className="fct-top">
        <a className="fct-round" href="#" title="回收件箱" aria-label="回收件箱">←</a>
        <div className="fct-skin fct-title"><b>猫头鹰重工</b><small>数字化工厂</small></div>
        <button type="button" className="fct-skin fct-level" onClick={() => onOpen('progress')} title="成长与成就">
          <span className="lv">Lv.{progress.level}</span>
          <span className="tt">{progress.title}</span>
          <span className="bar"><i style={{ width: `${pct}%` }} /></span>
          <span className="xp">{progress.into}/{progress.need}</span>
        </button>
        <button type="button" className="fct-skin fct-boardchip" onClick={() => onOpen('board')} title="全厂看板 · 实时局面">
          <b>全厂看板</b>
          <span className="b-run">在跑 <em>{view ? view.running : '—'}</em></span>
          <span className="b-wait">待签 <em>{view ? view.pending : '—'}</em></span>
          <span className="b-ship">归档 <em>{view ? archived : '—'}</em></span>
        </button>
        <div className="fct-skin fct-status">
          <i className={view && view.running > 0 ? 'on' : ''} />
          <span>{status}</span>
          <span className="clk">{clock}</span>
        </div>
        <div className="fct-menu">
          <button type="button" className="fct-round" onClick={() => onOpen('orders')} title="线上工单" aria-label="线上工单">📋{active.length > 0 && <em>{active.length}</em>}</button>
          <button type="button" className="fct-round" onClick={() => onOpen('dlv')} title="交付物" aria-label="交付物">📦</button>
          <button type="button" className="fct-round" onClick={() => onOpen('progress')} title="成就" aria-label="成就">🏆<em>{progress.unlocked}/{progress.achievements.length}</em></button>
          <button type="button" className="fct-round" onClick={() => onOpen('config')} title="配电箱" aria-label="配电箱">⚙</button>
          <button type="button" className="fct-round" onClick={onToggleMute} title={muted ? '打开声音' : '静音'} aria-label={muted ? '打开声音' : '静音'}>{muted ? '🔇' : '🔊'}</button>
          <button type="button" className="fct-round" onClick={onResetCamera} title="镜头复位" aria-label="镜头复位">🎯</button>
        </div>
      </div>

      {/* 顶部双呼叫（owner 2026-12-11「留言签要和厂长呼叫一样在页面顶部出现」）:
          留言签常驻,有未读时琥珀跳动;厂长呼叫只在有待批时现形。 */}
      <div className="fct-callrow">
        <button
          type="button"
          className={`fct-call notices${view && view.foremanWaiting > 0 ? ' hot' : ''}`}
          onClick={() => onOpen('notices')}
        >
          {view && view.foremanWaiting > 0
            ? `✉ 等你 ${view.foremanWaiting}`
            : `✉ 工头留言${view && view.foremanInfo > 0 ? ` · ${view.foremanInfo} 知会` : ' · 无未读'}`}
        </button>
        {view && view.pending > 0 && (
          <button type="button" className="fct-call" onClick={() => onOpen('review')}>✍ 厂长呼叫 · {view.pending} 件等签字</button>
        )}
      </div>

      {banners.length > 0 && (
        <div className="fct-banners">
          {banners.map((banner) => (
            <div key={banner.id} className={`fct-banner ${banner.kind}`}>{banner.kind === 'levelup' ? '🎉' : '🏆'} {banner.text}</div>
          ))}
        </div>
      )}

      {selected ? (
        <div className="fct-skin fct-card">
          <div className="hd">
            <i style={{ background: hexOf(selected.color) }} />
            <b>{selected.title}</b>
            <button type="button" className="x" onClick={() => onSelect(null)} aria-label="关闭">×</button>
          </div>
          <div className="st">
            <span className="steps">{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} className={i < selected.step ? 'on' : ''} />)}</span>
            <span>{selected.stageLabel} · {selected.step}/6</span>
            <span className={selected.working ? 'run' : ''}>{selected.working ? '焊接中' : selected.done ? '已完工 · 待入仓' : STATION_WORD[selected.station]}</span>
          </div>
          <div className="btns">
            <button type="button" onClick={() => onOpen('dossier', selected.req)}>📄 档案</button>
            {selected.dlvs.length > 0 && <button type="button" onClick={() => onOpen('dlv', selected.req)}>📦 交付物 {selected.dlvs.length}</button>}
            {selected.station !== 'intake' && <button type="button" className="fct-critique" onClick={() => onCodeReview(selected.req)} title="打开这单的代码评审页（和工坊手动代码评审同一条路）">🔍 代码评审</button>}
            <button type="button" className={actionCount > 0 ? 'warn' : ''} disabled={actionCount === 0} onClick={onOpenActions}>⚑ 行动区{actionCount > 0 ? ` ${actionCount}` : ''}</button>
          </div>
        </div>
      ) : (
        <div className="fct-hint">点箱子看工单 · 点工人看直播 · 点厂房开面板 · 滚轮放大</div>
      )}
    </>
  );
}

/* ═══ 线上工单（列表找箱子）═══ */

export function OrdersPanel({ view, onPick }: { view: FactoryView | null; onPick: (req: string) => void }) {
  if (!view) return <p className="fct-fnnote">读数据…</p>;
  if (view.crates.length === 0) return <p className="fct-fnnote">线上没有工单。和工头说想做什么。</p>;
  return (
    <>
      {STATION_ORDER.map((station) => {
        const rows = view.crates.filter((crate) => crate.station === station);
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
      <div className="fct-popcard pn-inbox">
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
