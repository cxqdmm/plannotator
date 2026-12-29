/**
 * 猫头鹰重工 · 指挥舱（owner 2026-12-29 在三个原型方向中选中 C，正式版）：
 * 机器人头像领衔的方砖墙——每张需求单一块砖，先看人（机器人在不在干活），再看单。
 *
 *   顶栏：品牌 / 大数字看板（在跑·待签·归档·运转率）/ 等级 / 昼夜主题 / 时钟 / 菜单；
 *   看台条：猫头鹰 + 厂长最近一句话 + 去审批 + 电报/看门狗/仓库；
 *   花圃砖墙：每砖上半是「船坞」（需求色微光 + 状态光环 + 树与机器人），下半是信息
 *   （标题 / 六格进度 / 等你摘要 / 待签·欠活·交付胶囊 / 图标操作行）。
 *
 * 昼夜主题（owner 2026-12-29「根据时间切换白天和夜间主题」）：默认按本机时间自动
 * 切换（06:00–18:00 白天），顶栏可手动钉住，选择记进 localStorage。
 * 多机器人摆位（owner 同日「考虑 3 个以内的场景」）：1 个树在旁并排；2 个并排留隙；
 * 3 个树退到身后当背景、工人站一排；超过 3 个画前 3 个 + 右上角「+N」。
 *
 * 只读视图（FactoryView / Progress）；所有动作都是回调，由 FactoryApp 接既有面板与 API。
 * 面板（审批 / 档案 / 交付物 / 等待 / 电报 / 看门狗 / 仓库 / 配置…）仍是原有弹框，没改。
 */
import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { CrateView, FactoryView, WorkerView } from './model';
import type { Progress } from './progress';
import type { PanelKey } from './panels';
import { Robot, Tree, type RobotMood } from './FactoryCardsArt';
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
type ThemeMode = 'auto' | 'day' | 'night';

/* ═══ 小工具 ═══ */

const hexOf = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

/** 展示用纯文本：剥掉 markdown 记号、压成一行，超长截断。 */
function plainText(text: string, max = 120): string {
  const clean = text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`>#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

/** 线上花圃（不含仓库里的）。 */
function gardenCrates(view: FactoryView): CrateView[] {
  return view.crates.filter((crate) => crate.station !== 'store');
}

function archivedCountOf(view: FactoryView): number {
  return view.crates.filter((crate) => crate.station === 'store').length;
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

/** 一张单「要不要盯」：有待签 / 等你 / 欠活 / 正在出活。 */
function needsAttention(crate: CrateView): boolean {
  return crate.signingCount > 0 || crate.waiting > 0 || crate.flag > 0 || crate.working;
}

const STATUS_WORD: Record<RobotMood, string> = { working: '在干活', idle: '闲置', dozing: '打盹' };
const THEME_WORD: Record<ThemeMode, string> = { auto: '自动', day: '白天', night: '夜间' };
/** 自动主题的时间窗（本机时间）：6 点到 18 点是白天。 */
const DAY_START = 6;
const DAY_END = 18;
/** 手动钉住的主题记在这里（auto 跟随时间）。 */
const THEME_KEY = 'plannotator-factory-theme';

function readStoredTheme(): ThemeMode {
  try {
    const raw = localStorage.getItem(THEME_KEY);
    return raw === 'day' || raw === 'night' ? raw : 'auto';
  } catch {
    return 'auto';
  }
}

function resolveTheme(mode: ThemeMode, now: Date): 'day' | 'night' {
  if (mode !== 'auto') return mode;
  const hour = now.getHours();
  return hour >= DAY_START && hour < DAY_END ? 'day' : 'night';
}

/** 工人的姿态：在干活 = working；整单没人在干（或已完工）= dozing；其余 = idle。 */
function moodOf(worker: WorkerView, crate: CrateView): RobotMood {
  if (worker.working) return 'working';
  return !crate.working || crate.done ? 'dozing' : 'idle';
}

/* ═══ 细线图标（24 框，描边 1.7） ═══ */

const GLYPH: Record<string, string> = {
  chevR: 'M9 5l7 7-7 7',
  list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  box: 'm21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9',
  trophy: 'M7 4h10v4a5 5 0 0 1-10 0V4Zm0 1H4v1a4 4 0 0 0 3 3.87M17 5h3v1a4 4 0 0 1-3 3.87M12 13v4m-3 3h6m-5-3h4',
  gear: 'M10.5 6h9.75M10.5 6a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 1 0-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 0 0-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 1 1-3 0m3 0a1.5 1.5 0 0 0-3 0',
  bell: 'M14.857 17.082a23.848 23.848 0 0 0 5.454-1.31A8.967 8.967 0 0 1 18 9.75V9A6 6 0 0 0 6 9v.75a8.967 8.967 0 0 1-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 0 1-5.714 0m5.714 0a3 3 0 1 1-5.714 0',
  shield: 'M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z',
  pen: 'm16.862 4.487 1.687-1.688a1.875 1.875 0 1 1 2.652 2.652L10.582 16.07a4.5 4.5 0 0 1-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 0 1 1.13-1.897l8.932-8.931Z',
  doc: 'M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z',
  wait: 'M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z',
  flag: 'M3 3v1.5M3 21v-6m0 0 2.77-.693a9 9 0 0 1 6.208.682l.108.054a9 9 0 0 0 6.086.71l3.114-.732a48.524 48.524 0 0 1-.005-10.499l-3.11.732a9 9 0 0 0-6.085-.711l-.108-.054a9 9 0 0 0-6.208-.682L3 15V4.5',
  search: 'm21 21-5.197-5.197m0 0A7.5 7.5 0 1 0 5.196 5.196a7.5 7.5 0 1 0 10.607 10.607Z',
  archive: 'm20.25 7.5-.625 10.632a2.25 2.25 0 0 1-2.247 2.118H6.622a2.25 2.25 0 0 1-2.247-2.118L3.75 7.5M10 11.25h4M3.375 7.5h17.25c.621 0 1.125-.504 1.125-1.125v-1.5c0-.621-.504-1.125-1.125-1.125H3.375c-.621 0-1.125.504-1.125 1.125v1.5c0 .621.504 1.125 1.125 1.125Z',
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

/** 猫头鹰（看台）头像：暖纸墨线，48 框。 */
function OwlMark({ size = 36 }: { size?: number }) {
  return (
    <svg className="fc-owl" viewBox="0 0 48 48" width={size} height={size} aria-hidden="true">
      <path d="M11 15 7.5 7.5 16 10.5Z" fill="#d9bd92" stroke="#2e2c26" strokeWidth="1.5" strokeLinejoin="round" />
      <path d="M37 15l3.5-7.5L32 10.5Z" fill="#d9bd92" stroke="#2e2c26" strokeWidth="1.5" strokeLinejoin="round" />
      <circle cx="24" cy="26" r="16" fill="#f4eedf" stroke="#2e2c26" strokeWidth="1.7" />
      <circle cx="17.5" cy="24" r="5.6" fill="#fdfcf8" stroke="#2e2c26" strokeWidth="1.4" />
      <circle cx="30.5" cy="24" r="5.6" fill="#fdfcf8" stroke="#2e2c26" strokeWidth="1.4" />
      <circle cx="18.2" cy="24.4" r="2.3" fill="#1e1d19" />
      <circle cx="29.8" cy="24.4" r="2.3" fill="#1e1d19" />
      <circle cx="19" cy="23.5" r="0.8" fill="#fdfcf8" />
      <circle cx="30.6" cy="23.5" r="0.8" fill="#fdfcf8" />
      <path d="M24 28.5 21.6 31h4.8Z" fill="#c68a4a" stroke="#2e2c26" strokeWidth="1.2" strokeLinejoin="round" />
      <path d="M15 40c1.5-3 4.5-4 9-4s7.5 1 9 4" fill="#f4eedf" stroke="#2e2c26" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}

/* ═══ 砖：船坞（机器人 + 树）与信息 ═══ */

function TileRobot({ worker, mood, size, onOpenThread }: { worker: WorkerView; mood: RobotMood; size: number; onOpenThread: (id: string) => void }) {
  return (
    <button
      type="button"
      className={`fc-bot is-${mood}`}
      onClick={() => onOpenThread(worker.id)}
      title={`${worker.label} · ${STATUS_WORD[mood]}（点击打开会话）`}
      data-fc-robot={worker.id}
    >
      <Robot mood={mood} size={size} />
      {worker.waiting > 0 && <i className="fc-bot-badge">{worker.waiting}</i>}
      <span className="fc-bot-name">{worker.label}</span>
    </button>
  );
}

function Tile({
  crate,
  crew,
  onOpen,
  onOpenThread,
  onActions,
  onCodeReview,
  onArchive,
}: {
  crate: CrateView;
  crew: WorkerView[];
  onOpen: FactoryCardsProps['onOpen'];
  onOpenThread: FactoryCardsProps['onOpenThread'];
  onActions: FactoryCardsProps['onActions'];
  onCodeReview: FactoryCardsProps['onCodeReview'];
  onArchive: FactoryCardsProps['onArchive'];
}) {
  // 摆位（owner 2026-12-29「考虑 3 个以内」）：1–2 个树在旁并排；3 个树退到身后当
  // 背景、工人站一排；超过 3 个只画前 3 个，其余折成右上角「+N」。多人时缩小留隙：
  // 干活那只右手提壶会探出机身一点，贴着会压到邻居。
  const shown = crew.slice(0, 3);
  const more = crew.length - shown.length;
  const count = shown.length;
  const robotSize = count >= 3 ? 88 : count === 2 ? 104 : 136;
  const treeSize = count >= 3 ? 132 : count === 2 ? 76 : 100;
  const lead = shown[0] ? moodOf(shown[0], crate) : 'dozing';
  return (
    <article className={`fc-tile${crate.working ? ' is-working' : ''}${crate.done ? ' is-done' : ''}`} data-fc-crate={crate.req}>
      <div className="fc-bay" style={{ '--fc-tint': hexOf(crate.color) } as CSSProperties}>
        <span className="fc-halo" aria-hidden="true" />
        <span className={`fc-state is-${lead}`}>{crate.working ? '运转中' : crate.done ? '已完工' : crew.length === 0 ? '待派工' : '待命'}</span>
        {more > 0 && <span className="fc-more" title={`另有 ${more} 位工人`}>+{more}</span>}
        <div className={`fc-cast n-${count}`}>
          <Tree step={crate.step} done={crate.done} size={treeSize} className="fc-tree" />
          {count === 0 ? (
            <span className="fc-crew-empty">还没有工人</span>
          ) : (
            <div className="fc-crew">
              {shown.map((worker) => <TileRobot key={worker.id} worker={worker} mood={moodOf(worker, crate)} size={robotSize} onOpenThread={onOpenThread} />)}
            </div>
          )}
        </div>
      </div>

      <div className="fc-info">
        <button type="button" className="fc-title" onClick={() => onOpen('dossier', crate.req)} title={`${crate.title}（点击开档案）`}>
          {crate.title}
        </button>
        <div className="fc-progress">
          <span className="fc-steps" aria-label={`阶段进度 ${crate.step}/6`}>
            {Array.from({ length: 6 }, (_, index) => (
              <i key={index} className={index < crate.step ? 'on' : ''} />
            ))}
          </span>
          <span className="fc-dim">{crate.done ? '已完工' : crate.stageLabel} · {crate.step}/6</span>
        </div>

        {crate.waiting > 0 && crate.waitingSummary && (
          <button type="button" className="fc-waitsum" onClick={() => onOpen('waiting', crate.req)} title={crate.waitingSummary}>
            <Icon name="wait" size={12} />
            <span>{plainText(crate.waitingSummary, 44)}</span>
          </button>
        )}

        <div className="fc-pills">
          {crate.signingCount > 0 && (
            <button type="button" className="fc-pill is-amber" onClick={() => onOpen('review', crate.req)} title="有待批件等厂长签字"><Icon name="pen" size={11} /> 待签 {crate.signingCount}</button>
          )}
          {crate.flag > 0 && (
            <button type="button" className="fc-pill is-red" onClick={() => onActions(crate.req)} title="欠着的行动"><Icon name="flag" size={11} /> 欠活 {crate.flag}</button>
          )}
          {crate.waiting > 0 && (
            <button type="button" className="fc-pill is-wait" onClick={() => onOpen('waiting', crate.req)} title={crate.waitingSummary || '等你留言'}><Icon name="wait" size={11} /> 等你 {crate.waiting}</button>
          )}
          {crate.dlvs.length > 0 && (
            <button type="button" className="fc-pill" onClick={() => onOpen('dlv', crate.req)} title="交付物"><Icon name="box" size={11} /> 交付 {crate.dlvs.length}</button>
          )}
          {crate.station === 'intake' && <span className="fc-pill is-gray">待派工</span>}
        </div>

        <div className="fc-actions">
          <button type="button" onClick={() => onOpen('dossier', crate.req)} title="档案" aria-label="档案"><Icon name="doc" size={14} /></button>
          <button type="button" onClick={() => onOpen('dlv', crate.req)} title="交付物" aria-label="交付物"><Icon name="box" size={14} /></button>
          {crate.station !== 'intake' && (
            <button type="button" onClick={() => onCodeReview(crate.req)} title="代码评审" aria-label="代码评审"><Icon name="search" size={14} /></button>
          )}
          <span className="fc-flex" />
          <button type="button" className={crate.done ? 'is-green' : ''} onClick={() => onArchive(crate.req)} title="归档入库（未完成的工单也可以归档）" aria-label="归档入库"><Icon name="archive" size={14} /></button>
        </div>
      </div>
    </article>
  );
}

/* ═══ 主组件 ═══ */

export function FactoryCards({ view, progress, clock, onOpen, onOpenThread, onActions, onCodeReview, onArchive }: FactoryCardsProps) {
  const [filter, setFilter] = useState<FilterKey>('all');
  const crates = useMemo(() => (view ? gardenCrates(view) : []), [view]);
  const workers = useMemo(() => (view ? workersByReq(view) : new Map<string, WorkerView[]>()), [view]);
  // 主题：auto 跟随本机时间（每 30 秒重估一次，页面开着到点也会切）；手动钉住记进 localStorage。
  const [mode, setMode] = useState<ThemeMode>(readStoredTheme);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  const chooseTheme = (next: ThemeMode) => {
    setMode(next);
    try {
      localStorage.setItem(THEME_KEY, next);
    } catch {
      /* 存不上就算了（私模式等） */
    }
  };
  const theme = resolveTheme(mode, now);

  if (!view) {
    return (
      <div className={`fc-root is-${theme} fc-loading`} data-factory-cards="">
        <span>读工厂数据中…</span>
      </div>
    );
  }

  const todo = (crate: CrateView) => needsAttention(crate) && !crate.done;
  const shown = crates.filter((crate) => (filter === 'all' ? true : filter === 'done' ? crate.done : todo(crate)));
  const pct = progress.need > 0 ? Math.min(100, Math.round((progress.into / progress.need) * 100)) : 100;
  const archived = archivedCountOf(view);

  return (
    <div className={`fc-root is-${theme}`} data-factory-cards="" data-theme={theme}>
      <header className="fc-head">
        <div className="fc-brand">
          <span className="fc-brand-owl"><OwlMark size={28} /></span>
          <span className="fc-brand-txt">
            <b>猫头鹰重工</b>
            <small>数字化工厂 · 指挥舱</small>
          </span>
        </div>
        <div className="fc-nums" aria-label="全厂看板">
          <span><small>在跑</small><b>{view.running}</b></span>
          <span><small>待签</small><b className={view.pending > 0 ? 'is-amber' : ''}>{view.pending}</b></span>
          <span><small>归档</small><b>{archived}</b></span>
          <span><small>运转率</small><b>{view.load}<em>%</em></b></span>
        </div>
        <button type="button" className="fc-level" onClick={() => onOpen('progress')} title="成长与成就">
          <b>Lv.{progress.level}</b>
          <span className="fc-level-txt">
            <span>{progress.title}</span>
            <span className="fc-levelbar"><i style={{ width: `${pct}%` }} /></span>
          </span>
          <span className="fc-dim">{progress.into}/{progress.need}</span>
        </button>
        {/* 主题：自动（按时间）/ 白天 / 夜间（owner 2026-12-29） */}
        <div className="fc-theme" role="group" aria-label="主题">
          {(['auto', 'day', 'night'] as ThemeMode[]).map((entry) => (
            <button key={entry} type="button" className={mode === entry ? 'on' : ''} aria-pressed={mode === entry} onClick={() => chooseTheme(entry)}>
              {THEME_WORD[entry]}
              {entry === 'auto' && <i>{theme === 'day' ? '昼' : '夜'}</i>}
            </button>
          ))}
        </div>
        <span className="fc-clock">{clock}</span>
        <div className="fc-menu">
          <button type="button" title="线上工单" aria-label="线上工单" onClick={() => onOpen('orders')}><Icon name="list" size={17} /></button>
          <button type="button" title="交付物" aria-label="交付物" onClick={() => onOpen('dlv')}><Icon name="box" size={17} /></button>
          <button type="button" title="成就" aria-label="成就" onClick={() => onOpen('progress')}><Icon name="trophy" size={17} /></button>
          <button type="button" title="配电箱" aria-label="配电箱" onClick={() => onOpen('config')}><Icon name="gear" size={17} /></button>
        </div>
      </header>

      <main className="fc-body">
        {/* 看台条：猫头鹰 + 厂长最近一句话 + 去审批 + 电报/看门狗/仓库 */}
        <section className="fc-ticker" aria-label="看台">
          <button type="button" className="fc-ticker-owl" onClick={() => onOpen('foreman')} title="厂长热线"><OwlMark size={50} /></button>
          <div className="fc-ticker-body">
            <span className="fc-tlabel">看台 · 厂长热线</span>
            <p>{plainText(view.foremanText, 120) || (view.foremanSleeping ? '猫头鹰在打盹…' : '厂长待命中')}</p>
          </div>
          {view.pending > 0 && (
            <button type="button" className="fc-ticker-cta" onClick={() => onOpen('review')}>
              <b>{view.pending}</b> 件待审批 <Icon name="chevR" size={14} />
            </button>
          )}
          <div className="fc-quick">
            <button type="button" onClick={() => onOpen('trace')} title={view.telegram[0] ? `最新电报：${plainText(view.telegram[0].text, 90)}` : '电报 · 事件轨迹'} aria-label={`电报，共 ${view.telegram.length} 条`}>
              <Icon name="bell" size={18} /><span>电报</span>{view.telegram.length > 0 && <i>{view.telegram.length}</i>}
            </button>
            <button type="button" className={view.watchdog > 0 ? 'is-hot' : ''} onClick={() => onOpen('watchdog')} title={view.watchdog > 0 ? `看门狗狂吠：${view.watchdog} 个会话 5 分钟没接话` : '看门狗 · 投递超时（安静）'} aria-label={view.watchdog > 0 ? `看门狗狂吠 ${view.watchdog}` : '看门狗安静'}>
              <Icon name="shield" size={18} /><span>看门狗</span>{view.watchdog > 0 && <i className="is-red">{view.watchdog}</i>}
            </button>
            <button type="button" onClick={() => onOpen('ship')} title="仓库 · 已归档的工单" aria-label={`仓库，已归档 ${archived}`}>
              <Icon name="archive" size={18} /><span>仓库</span>{archived > 0 && <i>{archived}</i>}
            </button>
          </div>
        </section>

        <section className="fc-section">
          <div className="fc-sectionhead">
            <h2>花圃 <span className="fc-count">{crates.length}</span></h2>
            <div className="fc-tabs">
              {([['all', '全部'], ['todo', '要盯的'], ['done', '已完工']] as [FilterKey, string][]).map(([key, label]) => (
                <button key={key} type="button" className={filter === key ? 'on' : ''} onClick={() => setFilter(key)}>
                  {label}
                  <span>{key === 'all' ? crates.length : key === 'done' ? crates.filter((crate) => crate.done).length : crates.filter(todo).length}</span>
                </button>
              ))}
            </div>
          </div>

          {shown.length === 0 ? (
            <div className="fc-empty">{filter === 'all' ? '线上还没有花圃——去投放口立一张工单吧。' : '这个筛选下没有花圃。'}</div>
          ) : (
            <div className="fc-wall">
              {shown.map((crate) => (
                <Tile
                  key={crate.req}
                  crate={crate}
                  crew={workers.get(crate.req) ?? []}
                  onOpen={onOpen}
                  onOpenThread={onOpenThread}
                  onActions={onActions}
                  onCodeReview={onCodeReview}
                  onArchive={onArchive}
                />
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
