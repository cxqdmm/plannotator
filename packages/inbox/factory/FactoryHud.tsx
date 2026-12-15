/**
 * 数字化工厂 · HUD（盖在场景上的 DOM 层）：顶栏（厂名 / 等级经验 / 运转状态 / 菜单钮）、
 * 厂长呼叫、工头气泡、电报跑马灯、选中工单卡、升级与成就横幅；另含三个小面板：
 * 线上工单、成长与成就、行动区弹框。
 *
 * 只读场景算好的视图（model.ts / progress.ts），自己不取数、不存状态——按钮一律往外报。
 */
import { useEffect, useState } from 'react';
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
  /** 镜头方位角（度）。 */
  yaw: number;
  onYaw: (deg: number) => void;
  banners: Banner[];
  onOpen: (key: PanelKey, req?: string) => void;
  onSelect: (req: string | null) => void;
  /** 选中工单的代码评审（工坊手动代码评审同一条路由）。 */
  onCodeReview: (req: string) => void;
  /** 归档入库（owner 2026-12-13「未完成的需求也要能手动归档,放在行动区后面」）。 */
  onArchive: (req: string) => void;
  onOpenActions: () => void;
  onToggleMute: () => void;
  onResetCamera: () => void;
}

/** 细线图标（24 框，描边 1.6）——与低多边形场景一套的扁平几何风，不混 emoji。 */
const GLYPH = {
  back: 'M10.5 19.5 3 12m0 0 7.5-7.5M3 12h18',
  list: 'M9 12h3.75M9 15h3.75M9 18h3.75m3 .75H18a2.25 2.25 0 0 0 2.25-2.25V6.108c0-1.135-.845-2.098-1.976-2.192a48.424 48.424 0 0 0-1.123-.08m-5.801 0c-.065.21-.1.433-.1.664 0 .414.336.75.75.75h4.5a.75.75 0 0 0 .75-.75 2.25 2.25 0 0 0-.1-.664m-5.8 0A2.251 2.251 0 0 1 13.5 2.25H15c1.012 0 1.867.668 2.15 1.586m-5.8 0c-.376.023-.75.05-1.124.08C9.095 4.01 8.25 4.973 8.25 6.108V8.25m0 0H4.875c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h9.75c.621 0 1.125-.504 1.125-1.125V9.375c0-.621-.504-1.125-1.125-1.125H8.25Z',
  box: 'm21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9',
  trophy: 'M7 4h10v4a5 5 0 0 1-10 0V4Zm0 1H4v1a4 4 0 0 0 3 3.87M17 5h3v1a4 4 0 0 1-3 3.87M12 13v4m-3 3h6m-5-3h4',
  star: 'M11.48 3.499a.562.562 0 0 1 1.04 0l2.125 5.111a.563.563 0 0 0 .475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 0 0-.182.557l1.285 5.385a.562.562 0 0 1-.84.61l-4.725-2.885a.562.562 0 0 0-.586 0L6.982 20.54a.562.562 0 0 1-.84-.61l1.285-5.386a.562.562 0 0 0-.182-.557l-4.204-3.602a.562.562 0 0 1 .321-.988l5.518-.442a.563.563 0 0 0 .475-.345L11.48 3.5Z',
  chart: 'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z',
  gear: 'M10.5 6h9.75M10.5 6a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0',
  sound: 'M19.114 5.636a9 9 0 0 1 0 12.728M16.463 8.288a5.25 5.25 0 0 1 0 7.424M6.75 8.25l4.72-4.72a.75.75 0 0 1 1.28.53v15.88a.75.75 0 0 1-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.009 9.009 0 0 1 2.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75Z',
  mute: 'M17.25 9.75 19.5 12m0 0 2.25 2.25M19.5 12l2.25-2.25M19.5 12l-2.25 2.25m-10.5-6 4.72-4.72a.75.75 0 0 1 1.28.53v15.88a.75.75 0 0 1-1.28.53l-4.72-4.72H4.51c-.88 0-1.704-.507-1.938-1.354A9.009 9.009 0 0 1 2.25 12c0-.83.112-1.633.322-2.396C2.806 8.756 3.63 8.25 4.51 8.25H6.75Z',
  target: 'M12 3v3m0 12v3M3 12h3m12 0h3m-3 0a6 6 0 1 1-12 0 6 6 0 0 1 12 0Zm-3 0a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  rotate: 'M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0 3.181 3.183a8.25 8.25 0 0 0 13.803-3.7M4.031 9.865a8.25 8.25 0 0 1 13.803-3.7l3.181 3.182m0-4.991v4.99',
  mail: 'M21.75 6.75v10.5a2.25 2.25 0 0 1-2.25 2.25h-15a2.25 2.25 0 0 1-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0 0 19.5 4.5h-15a2.25 2.25 0 0 0-2.25 2.25m19.5 0v.243a2.25 2.25 0 0 1-1.07 1.916l-7.5 4.615a2.25 2.25 0 0 1-2.36 0L3.32 8.91a2.25 2.25 0 0 1-1.07-1.916V6.75',
  pen: 'm16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Z',
  doc: 'M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z',
  search: 'm21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z',
  flag: 'M3 3v1.5M3 21v-6m0 0 2.77-.693a9 9 0 0 1 6.208.682l.108.054a9 9 0 0 0 6.086.71l3.114-.732a48.524 48.524 0 0 1-.005-10.499l-3.11.732a9 9 0 0 1-6.085-.711l-.108-.054a9 9 0 0 0-6.208-.682L3 4.5M3 15V4.5',
} as const;

function Glyph({ name, size = 18 }: { name: keyof typeof GLYPH; size?: number }) {
  return (
    <svg className="fct-glyph" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={GLYPH[name]} />
    </svg>
  );
}

/** 镜头方位预设（度）：0 水平、30 斜角（原本的等距视角）、90/180/270 转四分之一圈。 */
const YAW_OPTIONS: { deg: number; label: string }[] = [
  { deg: 0, label: '水平 0°' },
  { deg: 30, label: '斜角 30°' },
  { deg: 90, label: '90°' },
  { deg: 180, label: '180°' },
  { deg: 270, label: '270°' },
];

const STATION_WORD: Record<StationId, string> = { intake: '待投放', design: '设计中', build: '实现中', store: '已入仓' };
const STATION_ORDER: StationId[] = ['intake', 'design', 'build', 'store'];
const STATION_TITLE: Record<StationId, string> = { intake: '投放口', design: '设计中', build: '实现中', store: '已入仓' };

export const hexOf = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;
/** 广场上的桌子（仓库里的不算）。 */
const onLine = (crate: CrateView): boolean => crate.station !== 'store';

export function FactoryHud({ view, progress, selected, action, clock, muted, yaw, onYaw, banners, onOpen, onSelect, onCodeReview, onArchive, onOpenActions, onToggleMute, onResetCamera }: FactoryHudProps) {
  const [yawOpen, setYawOpen] = useState(false);
  // 点菜单外面或按 Esc 收起来。
  useEffect(() => {
    if (!yawOpen) return;
    const close = (event: Event): void => {
      if (event instanceof KeyboardEvent) {
        if (event.key === 'Escape') setYawOpen(false);
        return;
      }
      if (!(event.target as HTMLElement).closest('.fct-cam')) setYawOpen(false);
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', close);
    };
  }, [yawOpen]);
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
        <a className="fct-round" href="#" title="回收件箱" aria-label="回收件箱"><Glyph name="back" /></a>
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
          <button type="button" className="fct-round" onClick={() => onOpen('orders')} title="线上工单" aria-label="线上工单"><Glyph name="list" />{active.length > 0 && <em>{active.length}</em>}</button>
          <button type="button" className="fct-round" onClick={() => onOpen('dlv')} title="交付物" aria-label="交付物"><Glyph name="box" /></button>
          <button type="button" className="fct-round" onClick={() => onOpen('progress')} title="成就" aria-label="成就"><Glyph name="trophy" /><em>{progress.unlocked}/{progress.achievements.length}</em></button>
          <button type="button" className="fct-round" onClick={() => onOpen('config')} title="配电箱" aria-label="配电箱"><Glyph name="gear" /></button>
          <button type="button" className="fct-round" onClick={onToggleMute} title={muted ? '打开声音' : '静音'} aria-label={muted ? '打开声音' : '静音'}><Glyph name={muted ? 'mute' : 'sound'} /></button>
          <button type="button" className="fct-round" onClick={() => {
            const url = new URL(window.location.href);
            const is2D = /[?&#]fct2d\b/.test(url.href);
            if (is2D) { url.searchParams.delete('fct2d'); } else { url.searchParams.set('fct2d', '1'); }
            window.location.href = url.href;
          }} title={/fct2d/.test(window.location.href) ? '切回 3D 工厂' : '切到 2D 园圃'} aria-label="切换 2D/3D"><Glyph name="rotate" /></button>
          <div className="fct-cam">
            <button type="button" className="fct-round" onClick={() => setYawOpen((open) => !open)} title="视角角度" aria-label="视角角度" aria-expanded={yawOpen}><Glyph name="rotate" /></button>
            {yawOpen && (
              <div className="fct-cam-menu" role="menu">
                <b>视角角度</b>
                {YAW_OPTIONS.map((option) => (
                  <button
                    key={option.deg}
                    type="button"
                    role="menuitemradio"
                    aria-checked={yaw === option.deg}
                    className={yaw === option.deg ? 'on' : ''}
                    onClick={() => {
                      onYaw(option.deg);
                      setYawOpen(false);
                    }}
                  >
                    <i />
                    {option.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className="fct-round" onClick={onResetCamera} title="镜头复位" aria-label="镜头复位"><Glyph name="target" /></button>
        </div>
      </div>

      {/* 顶部呼叫（owner 2026-12-15「知会没意义,只留必须主人抉择的事」）:
          留言签退役——等你留言挂需求木牌上;顶部只剩有待批时的「厂长呼叫」。 */}
      <div className="fct-callrow">
        {view && view.pending > 0 && (
          <button type="button" className="fct-call" onClick={() => onOpen('review')}><Glyph name="pen" size={16} />厂长呼叫 · {view.pending} 件等签字</button>
        )}
      </div>

      {banners.length > 0 && (
        <div className="fct-banners">
          {banners.map((banner) => (
            <div key={banner.id} className={`fct-banner ${banner.kind}`}><Glyph name={banner.kind === 'levelup' ? 'star' : 'trophy'} />{banner.text}</div>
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
            <button type="button" onClick={() => onOpen('dossier', selected.req)}><Glyph name="doc" size={15} />档案</button>
            {(selected.waiting > 0 || selected.waitingRead > 0) && (
              <button type="button" className={`fct-waitbtn${selected.waiting === 0 ? ' read' : ''}`} onClick={() => onOpen('waiting', selected.req)} title="这个需求在等你答复/拍板（未读优先,已读折叠在面板里）">
                <Glyph name="mail" size={15} />{selected.waiting > 0 ? `等你 ${selected.waiting}` : `已读 ${selected.waitingRead}`}
              </button>
            )}
            {selected.dlvs.length > 0 && <button type="button" onClick={() => onOpen('dlv', selected.req)}><Glyph name="box" size={15} />交付物 {selected.dlvs.length}</button>}
            {selected.station !== 'intake' && <button type="button" className="fct-critique" onClick={() => onCodeReview(selected.req)} title="打开这单的代码评审页（和工坊手动代码评审同一条路）"><Glyph name="search" size={15} />代码评审</button>}
            <button type="button" className={actionCount > 0 ? 'warn' : ''} disabled={actionCount === 0} onClick={onOpenActions}><Glyph name="flag" size={15} />行动区{actionCount > 0 ? ` ${actionCount}` : ''}</button>
            <button type="button" onClick={() => onArchive(selected.req)} title="归档入库（未完成的工单也可以归档）"><Glyph name="box" size={15} />归档入库</button>
          </div>
        </div>
      ) : (
        <div className="fct-hint">点树看档案 · 点园丁看直播 · 点建筑开面板 · 滚轮放大 · 拖动平移</div>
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
