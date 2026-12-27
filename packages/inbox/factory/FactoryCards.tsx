/**
 * 猫头鹰重工 · 卡片式管理后台（owner 2026-12-26 选中方案 A「卡片墙 · 运营宫格」）：
 * 把原来的草原场景换成管理后台的卡片墙——
 *   顶部一行 4 张总览卡：看台（厂长热线）/ 电报 / 看门狗 / 仓库；
 *   下面每个花圃是一张卡片：卡片里有小园圃插画（按阶段长大的小树 + 工人机器人）、
 *   阶段步条、等你摘要、状态胶囊（待签 / 欠活 / 等你 / 交付）与直达操作
 *   （档案 / 交付物 / 审阅 / 行动区 / 代码评审 / 归档入库）。
 *
 * 只读视图（FactoryView / Progress）；所有动作都是回调，由 FactoryApp 接既有面板与 API。
 * 面板（审批 / 档案 / 交付物 / 等待 / 电报 / 看门狗 / 仓库 / 配置…）仍是原有弹框，没改。
 */
import { useMemo, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent } from 'react';
import type { CrateView, FactoryView, WorkerView } from './model';
import type { Progress } from './progress';
import type { PanelKey } from './panels';
import './FactoryCards.css';

export interface FactoryCardsProps {
  view: FactoryView | null;
  progress: Progress;
  clock: string;
  onOpen: (key: PanelKey, req?: string) => void;
  onOpenThread: (threadId: string) => void;
  onActions: (req: string) => void;
  onCodeReview: (req: string) => void;
  onArchive: (req: string) => void;
}

type FilterKey = 'all' | 'todo' | 'done';

/* ═══ 小工具 ═══ */

const hexOf = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;
const crateHex = (crate: CrateView): string => hexOf(crate.color);

/** 卡片里展示的纯文本：剥掉 markdown 记号、压成一行，超长截断。 */
function plainText(text: string, max = 120): string {
  const clean = text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`>#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/** 花圃卡片的强调色底（把需求颜色调成很淡的一层）。 */
function tintBg(color: number): string {
  return `linear-gradient(180deg, color-mix(in srgb, ${hexOf(color)} 11%, #f7f9fc), color-mix(in srgb, #79c268 10%, #f3f8f4))`;
}

function workersByReq(view: FactoryView): Map<string, WorkerView[]> {
  const map = new Map<string, WorkerView[]>();
  for (const worker of view.workers) {
    const list = map.get(worker.req);
    if (list) list.push(worker);
    else map.set(worker.req, [worker]);
  }
  return map;
}

/** 线上花圃（不含仓库里的）。 */
function gardenCrates(view: FactoryView): CrateView[] {
  return view.crates.filter((crate) => crate.station !== 'store');
}

function archivedCountOf(view: FactoryView): number {
  return view.crates.filter((crate) => crate.station === 'store').length;
}

function doneCountOf(view: FactoryView): number {
  return view.crates.filter((crate) => crate.done && crate.station !== 'store').length;
}

/** 键盘激活（总览卡是 role=button 的 article，里面还嵌着 CTA 按钮）。 */
function activateOnKey(event: KeyboardEvent, fn: () => void): void {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  if (event.target !== event.currentTarget) return;
  event.preventDefault();
  fn();
}

/* ═══ 细线图标（24 框） ═══ */

const GLYPH: Record<string, string> = {
  chevR: 'M9 5l7 7-7 7',
  list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  box: 'm21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9',
  trophy: 'M7 4h10v4a5 5 0 0 1-10 0V4Zm0 1H4v1a4 4 0 0 0 3 3.87M17 5h3v1a4 4 0 0 1-3 3.87M12 13v4m-3 3h6m-5-3h4',
  gear: 'M10.5 6h9.75M10.5 6a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 0 1-3 0m3 0a1.5 1.5 0 0 0-3 0',
  bell: 'M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0',
  shield: 'M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z',
  pen: 'm16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Z',
  doc: 'M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z',
  wait: 'M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  flag: 'M3 3v1.5M3 21v-6m0 0 2.77-.693a9 9 0 0 1 6.208.682l.108.054a9 9 0 0 0 6.086.71l3.114-.732a48.524 48.524 0 0 1-.005-10.499l-3.11.732a9 9 0 0 1-6.085-.711l-.108-.054a9 9 0 0 0-6.208-.682L3 4.5M3 15V4.5',
  search: 'm21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 0 0 10.607 10.607Z',
};

function Icon({ name, size = 16 }: { name: keyof typeof GLYPH | string; size?: number }) {
  const d = GLYPH[name];
  if (!d) return null;
  return (
    <svg className="fc-ico" viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** 猫头鹰（看台）小头像。 */
function OwlMark({ size = 36 }: { size?: number }) {
  return (
    <svg className="fc-owl" viewBox="0 0 48 48" width={size} height={size} aria-hidden="true">
      <path d="M11 15 7.5 7.5 16 10.5Z" fill="#e0b27a" stroke="#3b4a5a" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M37 15l3.5-7.5L32 10.5Z" fill="#e0b27a" stroke="#3b4a5a" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="24" cy="26" r="16" fill="#f7ecda" stroke="#3b4a5a" strokeWidth="1.6" />
      <circle cx="17.5" cy="24" r="5.6" fill="#fff" stroke="#3b4a5a" strokeWidth="1.4" />
      <circle cx="30.5" cy="24" r="5.6" fill="#fff" stroke="#3b4a5a" strokeWidth="1.4" />
      <circle cx="18.2" cy="24.4" r="2.3" fill="#2b3440" />
      <circle cx="29.8" cy="24.4" r="2.3" fill="#2b3440" />
      <circle cx="19" cy="23.5" r="0.8" fill="#fff" />
      <circle cx="30.6" cy="23.5" r="0.8" fill="#fff" />
      <path d="M24 28.5 21.6 31h4.8Z" fill="#f0a04b" stroke="#3b4a5a" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M15 40c1.5-3 4.5-4 9-4s7.5 1 9 4" fill="#f7ecda" stroke="#3b4a5a" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/** 小机器人（花圃卡片上的工人）。round 头 + 小手臂，working 时点头摆臂冒星点。 */
function RobotMini({ working, size = 34 }: { working: boolean; size?: number }) {
  return (
    <svg className={`fc-robot-svg${working ? ' is-working' : ''}`} viewBox="0 0 48 54" width={size} height={(size * 54) / 48} aria-hidden="true">
      <ellipse cx="24" cy="50.2" rx="12" ry="2.5" fill="#3b4a5a" opacity="0.12" />
      <line x1="24" y1="5.5" x2="24" y2="10" stroke="#3b4a5a" strokeWidth="1.6" strokeLinecap="round" />
      <circle className="fc-r-antenna" cx="24" cy="4.2" r="2.5" fill="#ffd67a" stroke="#3b4a5a" strokeWidth="1.2" />
      <rect x="10" y="10" width="28" height="19" rx="9.5" fill="#ffffff" stroke="#3b4a5a" strokeWidth="1.7" />
      <circle className="fc-r-eye" cx="18" cy="19.5" r="2.6" fill="#2b3440" />
      <circle cx="18.8" cy="18.7" r="0.9" fill="#fff" />
      <circle className="fc-r-eye" cx="30" cy="19.5" r="2.6" fill="#2b3440" />
      <circle cx="30.8" cy="18.7" r="0.9" fill="#fff" />
      <ellipse cx="13.6" cy="23.2" rx="2.1" ry="1.2" fill="#ffc9c9" opacity="0.85" />
      <ellipse cx="34.4" cy="23.2" rx="2.1" ry="1.2" fill="#ffc9c9" opacity="0.85" />
      <rect x="13" y="31" width="22" height="14.5" rx="6.5" fill="#eef4ff" stroke="#3b4a5a" strokeWidth="1.7" />
      <circle cx="24" cy="38" r="3.3" fill="#7cc267" stroke="#3b4a5a" strokeWidth="1.1" />
      <path d="M22.5 38.1l1 1.1 2-2.2" stroke="#fff" strokeWidth="1.15" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      <g className="fc-r-arm fc-r-arm-l"><rect x="6.2" y="32.5" width="6.2" height="10.5" rx="3.1" fill="#dbeafe" stroke="#3b4a5a" strokeWidth="1.5" /></g>
      <g className="fc-r-arm fc-r-arm-r"><rect x="35.6" y="32.5" width="6.2" height="10.5" rx="3.1" fill="#dbeafe" stroke="#3b4a5a" strokeWidth="1.5" /></g>
      <rect x="15.5" y="45" width="7" height="5" rx="2.5" fill="#93c5fd" stroke="#3b4a5a" strokeWidth="1.4" />
      <rect x="25.5" y="45" width="7" height="5" rx="2.5" fill="#93c5fd" stroke="#3b4a5a" strokeWidth="1.4" />
      <g className="fc-r-spark">
        <path d="M41 9l1.1 2.6 2.6 1.1-2.6 1.1L41 16.4l-1.1-2.6-2.6-1.1 2.6-1.1Z" fill="#ffd67a" stroke="#c99a2e" strokeWidth="0.7" strokeLinejoin="round" />
        <circle cx="36" cy="5.5" r="1.1" fill="#ffd67a" />
      </g>
    </svg>
  );
}

function RobotButton({ worker, onOpenThread, size = 34 }: { worker: WorkerView; onOpenThread: (id: string) => void; size?: number }) {
  return (
    <button
      type="button"
      className={`fc-robot${worker.working ? ' is-working' : ''}`}
      title={`${worker.label} · ${worker.working ? '在干活' : '闲置'}${worker.waiting > 0 ? ` · 等你 ${worker.waiting}` : ''}（点击打开会话）`}
      onClick={(event) => {
        event.stopPropagation();
        onOpenThread(worker.id);
      }}
      data-fc-robot={worker.id}
    >
      <RobotMini working={worker.working} size={size} />
      {worker.working && (
        <span className="fc-r-bubble" aria-hidden="true">
          <i />
          <i />
          <i />
        </span>
      )}
      {worker.waiting > 0 && <i className="fc-robot-badge">{worker.waiting}</i>}
    </button>
  );
}

/** 花圃小树：按阶段步数长大（1–2 嫩芽 / 3–4 小树 / 5–6 开花结果的树，完工插旗）。 */
function TreeMini({ step, done, size = 62 }: { step: number; done: boolean; size?: number }) {
  const grown = done || step >= 5;
  return (
    <svg className={`fc-tree${grown ? ' is-grown' : ''}`} viewBox="0 0 64 64" width={size} height={size} aria-hidden="true">
      <ellipse cx="32" cy="58" rx="23" ry="5" fill="#b0764a" />
      <ellipse cx="32" cy="56.5" rx="19" ry="3.6" fill="#8f5d3a" />
      {step <= 2 && !done ? (
        <>
          <path d="M32 56c0-8 0-10 0-12" stroke="#4d7c3f" strokeWidth="2.2" strokeLinecap="round" />
          <path d="M32 47c-6-1-9-4-9-7 4 0 8 2 9 5Z" fill="#6db45a" stroke="#3b6b33" strokeWidth="1.2" />
          <path d="M32 45c5-1 8-4 8-7-4 0-7 2-8 5Z" fill="#8ccf74" stroke="#3b6b33" strokeWidth="1.2" />
        </>
      ) : (
        <>
          <rect x="29" y="38" width="6" height="19" rx="3" fill="#9a6a42" stroke="#3b4a5a" strokeWidth="1.3" />
          <circle cx="32" cy="30" r="14" fill="#6db45a" stroke="#3b6b33" strokeWidth="1.5" />
          <circle cx="23" cy="28" r="9" fill="#7cc267" stroke="#3b6b33" strokeWidth="1.4" />
          <circle cx="41" cy="28" r="9" fill="#7cc267" stroke="#3b6b33" strokeWidth="1.4" />
          <circle cx="28" cy="23" r="6" fill="#98d684" />
          {step >= 4 && (
            <>
              <circle cx="24" cy="36" r="2.6" fill="#ffd67a" stroke="#c99a2e" strokeWidth="0.9" />
              <circle cx="38" cy="24" r="2.6" fill="#ffd67a" stroke="#c99a2e" strokeWidth="0.9" />
            </>
          )}
          {grown && (
            <>
              <circle cx="37" cy="35" r="2.9" fill="#ffd67a" stroke="#c99a2e" strokeWidth="0.9" />
              <circle cx="30" cy="29" r="2.4" fill="#ffd67a" stroke="#c99a2e" strokeWidth="0.9" />
              <circle cx="41" cy="30" r="2.2" fill="#ffd67a" stroke="#c99a2e" strokeWidth="0.9" />
            </>
          )}
          {done && (
            <>
              <line x1="44" y1="20" x2="44" y2="38" stroke="#3b4a5a" strokeWidth="1.8" strokeLinecap="round" />
              <path d="M44 21l10 3-10 3Z" fill="#3a9b63" stroke="#2b6e48" strokeWidth="1" strokeLinejoin="round" />
            </>
          )}
        </>
      )}
    </svg>
  );
}

/** 6 格阶段步条。 */
function StageSteps({ step }: { step: number }) {
  return (
    <span className="fc-steps" aria-label={`阶段进度 ${step}/6`}>
      {Array.from({ length: 6 }, (_, i) => (
        <i key={i} className={i < step ? 'on' : ''} />
      ))}
    </span>
  );
}

/** 花圃卡片里的状态胶囊（点击直接开对应面板）。 */
function CrateChips({ crate, onOpen, onActions }: { crate: CrateView; onOpen: FactoryCardsProps['onOpen']; onActions: FactoryCardsProps['onActions'] }) {
  const stopped = (event: ReactMouseEvent) => event.stopPropagation();
  // 等你只展示未读（owner 2026-12-26「不需要展示已经查看过的，只展示没查看的数量」）。
  if (!crate.signingCount && !crate.flag && !crate.waiting && !crate.dlvs.length && crate.station !== 'intake') return null;
  return (
    <div className="fc-chips">
      {crate.signingCount > 0 && (
        <button type="button" className="fc-chip is-amber" title="有待批件等厂长签字" onClick={(e) => { stopped(e); onOpen('review', crate.req); }}>
          <Icon name="pen" size={11} /> 待签 {crate.signingCount}
        </button>
      )}
      {crate.flag > 0 && (
        <button type="button" className="fc-chip is-red" title="欠着的行动" onClick={(e) => { stopped(e); onActions(crate.req); }}>
          <Icon name="flag" size={11} /> 欠活 {crate.flag}
        </button>
      )}
      {crate.waiting > 0 && (
        <button type="button" className="fc-chip is-wait" title={crate.waitingSummary || '等你留言'} onClick={(e) => { stopped(e); onOpen('waiting', crate.req); }}>
          <Icon name="wait" size={11} /> 等你 {crate.waiting}
        </button>
      )}
      {crate.dlvs.length > 0 && (
        <button type="button" className="fc-chip is-blue" title="交付物" onClick={(e) => { stopped(e); onOpen('dlv', crate.req); }}>
          <Icon name="box" size={11} /> 交付 {crate.dlvs.length}
        </button>
      )}
      {crate.station === 'intake' && <span className="fc-chip is-gray">待派工</span>}
    </div>
  );
}

/** 顶部栏：品牌 + 等级 + 全厂看板 + 状态 + 时钟 + 菜单钮。 */
function CardsHeader({ view, progress, clock, onOpen }: { view: FactoryView; progress: Progress; clock: string; onOpen: FactoryCardsProps['onOpen'] }) {
  const pct = progress.need > 0 ? Math.min(100, Math.round((progress.into / progress.need) * 100)) : 100;
  const status = view.activeCount === 0 ? '线上没有工单' : view.running > 0 ? `运转中 ${view.load}%` : '待命中';
  return (
    <header className="fc-head">
      <div className="fc-brand">
        <span className="fc-brand-owl"><OwlMark size={26} /></span>
        <span className="fc-brand-txt">
          <b>猫头鹰重工</b>
          <small>数字化工厂</small>
        </span>
      </div>
      <button type="button" className="fc-pill" onClick={() => onOpen('progress')} title="成长与成就">
        <b>Lv.{progress.level}</b> {progress.title}
        <span className="fc-levelbar"><i style={{ width: `${pct}%` }} /></span>
        <span className="fc-dim">{progress.into}/{progress.need}</span>
      </button>
      <button type="button" className="fc-pill" onClick={() => onOpen('board')} title="全厂看板 · 实时局面">
        <b>全厂看板</b>
        <span className="fc-dim">在跑</span> <b>{view.running}</b>
        <span className="fc-dim">待签</span> <b>{view.pending}</b>
        <span className="fc-dim">归档</span> <b>{archivedCountOf(view)}</b>
      </button>
      <span className="fc-status">
        <i className={view.running > 0 ? 'on' : ''} />
        {status}
        <span className="fc-clock">{clock}</span>
      </span>
      <div className="fc-menu">
        <button type="button" title="线上工单" aria-label="线上工单" onClick={() => onOpen('orders')}><Icon name="list" size={17} /></button>
        <button type="button" title="交付物" aria-label="交付物" onClick={() => onOpen('dlv')}><Icon name="box" size={17} /></button>
        <button type="button" title="成就" aria-label="成就" onClick={() => onOpen('progress')}><Icon name="trophy" size={17} /></button>
        <button type="button" title="配电箱" aria-label="配电箱" onClick={() => onOpen('config')}><Icon name="gear" size={17} /></button>
      </div>
    </header>
  );
}

/* ═══ 主组件 ═══ */

export function FactoryCards({ view, progress, clock, onOpen, onOpenThread, onActions, onCodeReview, onArchive }: FactoryCardsProps) {
  const crates = useMemo(() => (view ? gardenCrates(view) : []), [view]);
  const workers = useMemo(() => (view ? workersByReq(view) : new Map<string, WorkerView[]>()), [view]);
  const [filter, setFilter] = useState<FilterKey>('all');

  if (!view) {
    return (
      <div className="fc-root fc-loading" data-factory-cards="">
        <span>读工厂数据中…</span>
      </div>
    );
  }

  const todo = (crate: CrateView) => crate.signingCount > 0 || crate.waiting > 0 || crate.flag > 0 || crate.working;
  const shown = crates.filter((crate) => (filter === 'all' ? true : filter === 'done' ? crate.done : !crate.done && todo(crate)));
  const latest = view.telegram[0] ?? null;

  return (
    <div className="fc-root" data-factory-cards="">
      <CardsHeader view={view} progress={progress} clock={clock} onOpen={onOpen} />
      <main className="fc-body">
        {/* 顶部一行（owner 2026-12-27）：看台大卡（猫头鹰 + 待审批大字）+ 仓库小卡；
            电报 / 看门狗不占卡片，做成右侧两个大图标按钮（带角标）。 */}
        <section className="fc-toprow" aria-label="工厂总览">
          <article
            className="fc-stand"
            role="button"
            tabIndex={0}
            onClick={() => onOpen('foreman')}
            onKeyDown={(e) => activateOnKey(e, () => onOpen('foreman'))}
            data-fc-top="foreman"
          >
            <span className="fc-stand-owl"><OwlMark size={56} /></span>
            <span className="fc-stand-body">
              <span className="fc-tlabel">看台</span>
              {view.pending > 0 ? (
                <span className="fc-stand-num"><b>{view.pending}</b><small>件待审批</small></span>
              ) : (
                <span className="fc-stand-num is-zero">无待审批</span>
              )}
              <span className="fc-stand-note">{plainText(view.foremanText, 64) || (view.foremanSleeping ? '猫头鹰在打盹…' : '厂长待命中')}</span>
            </span>
            {view.pending > 0 && (
              <button
                type="button"
                className="fc-stand-cta"
                onClick={(e) => { e.stopPropagation(); onOpen('review'); }}
                title="有待批件等厂长签字"
              >
                去审批 <Icon name="chevR" size={15} />
              </button>
            )}
          </article>

          <button type="button" className="fc-ware" onClick={() => onOpen('ship')} data-fc-top="ship" title="仓库 · 已归档的工单">
            <span className="fc-ware-ico"><Icon name="box" size={30} /></span>
            <span className="fc-ware-body">
              <span className="fc-tlabel">仓库</span>
              <span className="fc-ware-num">{archivedCountOf(view)}<small>已归档</small></span>
              {doneCountOf(view) > 0 && <span className="fc-ware-pend">待入仓 {doneCountOf(view)}</span>}
            </span>
          </button>

          <div className="fc-quick">
            <button
              type="button"
              className="fc-qbtn is-bell"
              onClick={() => onOpen('trace')}
              data-fc-top="trace"
              title={latest ? `最新电报：${plainText(latest.text, 90)}` : '电报 · 事件轨迹'}
              aria-label={`电报，共 ${view.telegram.length} 条`}
            >
              <svg viewBox="0 0 24 24" width="23" height="23" aria-hidden="true">
                <path d="M12 3a6 6 0 0 0-6 6v3.2c0 .6-.2 1.2-.6 1.7L4 16h16l-1.4-2.1a3 3 0 0 1-.6-1.7V9a6 6 0 0 0-6-6Z" fill="currentColor" opacity="0.16"/>
                <path d="M12 3a6 6 0 0 0-6 6v3.2c0 .6-.2 1.2-.6 1.7L4 16h16l-1.4-2.1a3 3 0 0 1-.6-1.7V9a6 6 0 0 0-6-6Z" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"/>
                <path d="M9.8 19a2.3 2.3 0 0 0 4.4 0" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"/>
              </svg>
              {view.telegram.length > 0 && <i className="fc-qbadge">{view.telegram.length}</i>}
            </button>
            <button
              type="button"
              className={`fc-qbtn is-dog${view.watchdog > 0 ? ' is-hot' : ''}`}
              onClick={() => onOpen('watchdog')}
              data-fc-top="watchdog"
              title={view.watchdog > 0 ? `看门狗狂吠：${view.watchdog} 个会话 5 分钟没接话` : '看门狗 · 投递超时（安静）'}
              aria-label={view.watchdog > 0 ? `看门狗狂吠 ${view.watchdog}` : '看门狗安静'}
            >
              <svg viewBox="0 0 30 28" width="26" height="24" aria-hidden="true">
                <path d="M7.6 6.2C5 7 4.2 10.4 5.2 13.6c.8 2.4 2.4 4 4 4.2l1.6-5.4Z" fill="#dbe4f0" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
                <path d="M22.4 6.2c2.6.8 3.4 4.2 2.4 7.4-.8 2.4-2.4 4-4 4.2l-1.6-5.4Z" fill="#dbe4f0" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round"/>
                <circle cx="15" cy="14.5" r="9.2" fill="#fff" stroke="currentColor" strokeWidth="1.6"/>
                <circle cx="11.6" cy="13" r="1.35" fill="currentColor"/>
                <circle cx="18.4" cy="13" r="1.35" fill="currentColor"/>
                <ellipse cx="15" cy="17.6" rx="2.6" ry="1.9" fill="#f3f6fa" stroke="currentColor" strokeWidth="1.3"/>
                <circle cx="15" cy="16.7" r="1.05" fill="currentColor"/>
              </svg>
              {view.watchdog > 0 && <i className="fc-qbadge is-red">{view.watchdog}</i>}
            </button>
          </div>
        </section>

        {/* 花圃卡片墙 */}
        <section className="fc-section">
          <div className="fc-sectionhead">
            <h2>花圃 <span className="fc-count">{crates.length}</span></h2>
            <div className="fc-tabs">
              {([
                ['all', '全部'],
                ['todo', '要盯的'],
                ['done', '已完工'],
              ] as [FilterKey, string][]).map(([key, label]) => (
                <button key={key} type="button" className={filter === key ? 'on' : ''} onClick={() => setFilter(key)}>
                  {label}
                  {key === 'all' ? ` ${crates.length}` : key === 'done' ? ` ${crates.filter((c) => c.done).length}` : ` ${crates.filter((c) => !c.done && todo(c)).length}`}
                </button>
              ))}
            </div>
          </div>

          {shown.length === 0 ? (
            <div className="fc-empty">{filter === 'all' ? '线上还没有花圃——去投放口立一张工单吧。' : '这个筛选下没有花圃。'}</div>
          ) : (
            <div className="fc-grid">
              {shown.map((crate) => {
                const crew = workers.get(crate.req) ?? [];
                return (
                  <article key={crate.req} className={`fc-card${crate.working ? ' is-working' : ''}${crate.done ? ' is-done' : ''}`} data-fc-crate={crate.req}>
                    <header className="fc-cardhead">
                      <i className="fc-dot" style={{ background: crateHex(crate) }} />
                      <button type="button" className="fc-title" title={`${crate.title}（点击开档案）`} onClick={() => onOpen('dossier', crate.req)}>
                        {crate.title}
                      </button>
                      {crate.done ? <span className="fc-stagechip is-done">已完工</span> : <span className="fc-stagechip">{crate.stageLabel}</span>}
                    </header>

                    <div className="fc-garden" style={{ background: tintBg(crate.color) }}>
                      <TreeMini step={crate.step} done={crate.done} size={76} />
                      <div className="fc-crew">
                        {crew.length === 0 ? (
                          <span className="fc-crew-empty">还没有工人</span>
                        ) : (
                          crew.map((worker) => <RobotButton key={worker.id} worker={worker} onOpenThread={onOpenThread} size={40} />)
                        )}
                      </div>
                    </div>

                    <div className="fc-cardbody">
                      <div className="fc-progrow">
                        <StageSteps step={crate.step} />
                        <span className="fc-dim">{crate.step}/6</span>
                      </div>
                      {crate.waiting > 0 && crate.waitingSummary && (
                        <button type="button" className="fc-waitsum" title={crate.waitingSummary} onClick={() => onOpen('waiting', crate.req)}>
                          <Icon name="wait" size={12} /> <span className="fc-waitsum-t">{crate.waitingSummary}</span>
                        </button>
                      )}
                      <CrateChips crate={crate} onOpen={onOpen} onActions={onActions} />
                    </div>

                    <footer className="fc-cardfoot">
                      <button type="button" className="fc-linkbtn" onClick={() => onOpen('dossier', crate.req)}><Icon name="doc" size={13} /> 档案</button>
                      <button type="button" className="fc-linkbtn" onClick={() => onOpen('dlv', crate.req)}><Icon name="box" size={13} /> 交付物</button>
                      {crate.station !== 'intake' && (
                        <button type="button" className="fc-linkbtn" onClick={() => onCodeReview(crate.req)} title="打开这单的代码评审页"><Icon name="search" size={13} /> 代码评审</button>
                      )}
                      <span className="fc-flex" />
                      <button type="button" className={`fc-linkbtn${crate.done ? ' is-green' : ''}`} onClick={() => onArchive(crate.req)} title="归档入库（未完成的工单也可以归档）"><Icon name="box" size={13} /> 归档入库</button>
                    </footer>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
