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
import { Robot, type RobotMood } from './FactoryCardsArt';
import './FactoryCards.css';

export interface FactoryCardsProps {
  view: FactoryView | null;
  progress: Progress;
  clock: string;
  /** 当前生效主题上报（弹框跟着昼夜换肤，owner 2026-12-30「弹框风格要符合页面」）。 */
  onTheme?: (theme: FactoryTheme) => void;
  /** 需求个性化面板引用（pluginize M0）：有面板的砖亮「面板」胶囊。 */
  panels?: Record<string, { version: number; summary: string }>;
  onOpen: (key: PanelKey, req?: string) => void;
  onOpenThread: (threadId: string) => void;
  onActions: (req: string) => void;
  onCodeReview: (req: string) => void;
  onArchive: (req: string) => void;
}

type FilterKey = 'all' | 'todo' | 'done';
export type FactoryTheme = 'day' | 'night';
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

/** 弹框等工厂外部挂件取「当前生效主题」（与页面同一本账：localStorage + 按时间自动）。 */
export function initialFactoryTheme(): FactoryTheme {
  return resolveTheme(readStoredTheme(), new Date());
}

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
  spark: 'M12 3.5 13.8 9l5.5 1.8-5.5 1.8L12 18.1l-1.8-5.5-5.5-1.8L10.2 9 12 3.5Z',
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

/** 猫头鹰机器人（看台入口，owner 2026-12-30「参考花圃机器人风格」+ 12-31 光影同族化：
 *  「工人机器人好看在立体感——眼睛左上角那条弯弯的白色亮条」）。与小芽同一套光影语言：
 *  暖纸胶囊机身 + 同心圆高光弧 + 深色面罩 + 大号暖金眼 + 每只眼左上角的白色月牙亮条
 *  + 肚兜指示灯——保留猫头鹰身份：两撮耳羽、面罩下的小喙、侧翼、小短脚。
 *  几何全部按「与所在圆角同心」计算（面罩在脸内、月牙与眼边等距），不再手拍坐标；
 *  idle 眨眼（与小芽共用 fcBotBlink），干活时跳舞拍翅、眼睛兴奋缩放（月牙随眼一起动）。 */
function OwlBotMark({ size = 46 }: { size?: number }) {
  return (
    <svg className="fc-owl" viewBox="0 0 64 60" width={size} height={(size * 60) / 64} aria-hidden="true">
      {/* 耳羽：两撮角（猫头鹰身份，替掉小芽头顶的小芽） */}
      <path d="M17 15C12.5 11 11.5 6.5 13.5 3.5c3.4 1.4 5.6 4.2 6.3 8Z" fill="#d9bd92" stroke="#2e2c26" strokeWidth="1.6" strokeLinejoin="round" />
      <path d="M39 15c4.5-4 5.5-8.5 3.5-11.5-3.4 1.4-5.6 4.2-6.3 8Z" fill="#d9bd92" stroke="#2e2c26" strokeWidth="1.6" strokeLinejoin="round" />
      {/* 大头即身：圆润胶囊 x=8..48，圆角 19（左上圆心 27,31）。面罩/高光都按它收进。 */}
      <rect x="8" y="12" width="40" height="44" rx="19" fill="#fbf8f1" stroke="#2e2c26" strokeWidth="1.8" />
      {/* 机身高光：与机身左上圆角同心的白弧（圆心 27,31，半径 15，离壁约 2.7） */}
      <path d="M12.2 28.4A15 15 0 0 1 19.5 18" fill="none" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round" opacity="0.9" />
      {/* 深色面罩：x=14..42（脸内，两侧各留 6），y=21..36.5 */}
      <rect x="14" y="21" width="28" height="15.5" rx="7" fill="#23241f" />
      {/* 面罩左上的淡反光：与面罩圆角（圆心 21,28，半径 7）同心，半径 5.4（贴框，
          不与金色眼球重叠：眼球左缘 18.5，弧最右点 21-… 半径 5.4 时最右点 x=26.4 仍在
          眼球上方区域之外由 y 隔开——按几何：弧在 y≤28 段、眼球顶 y=23.5，取半径 5.4
          时弧起点 (15.6,28)、终点 (21,22.6)，与眼球左上角最近距离 >1.5） */}
      <path d="M15.6 28A5.4 5.4 0 0 1 21 22.6" fill="none" stroke="#ffffff" strokeWidth="1.4" strokeLinecap="round" opacity="0.28" />
      {/* 大号暖金眼（owner 2026-12-31「有点空洞无神，要炯炯有神」）：纯色平涂的大眼球
          会显空——给眼睛加「瞳」这个焦点：暖金眼底改成上亮下深的竖渐变（深度，不是
          硬形状），中央一枚深色竖胶囊瞳孔（看向镜头的感觉），瞳孔左上一粒极小的暖白
          亮点（眼里的光，炯炯有神的来源；不是贴在金眼球上的白点）。整组一起眨眼。 */}
      <defs>
        <linearGradient id="fcOwlEyeGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffd27a" />
          <stop offset="1" stopColor="#e39c33" />
        </linearGradient>
      </defs>
      <g className="fc-owl-eyes">
        <g className="fc-owl-eye">
          <rect x="18.5" y="23.5" width="8" height="10.5" rx="3.75" fill="url(#fcOwlEyeGrad)" />
          <rect x="20.8" y="25.9" width="3.4" height="5.6" rx="1.7" fill="#23241f" />
          <circle cx="21.95" cy="27.05" r="0.85" fill="#ffe9c2" />
        </g>
        <g className="fc-owl-eye">
          <rect x="29.5" y="23.5" width="8" height="10.5" rx="3.75" fill="url(#fcOwlEyeGrad)" />
          <rect x="31.8" y="25.9" width="3.4" height="5.6" rx="1.7" fill="#23241f" />
          <circle cx="32.95" cy="27.05" r="0.85" fill="#ffe9c2" />
        </g>
      </g>
      {/* 小喙（面罩下方，猫头鹰身份） */}
      <path d="M26 39h4l-2 3.4Z" fill="#c68a4a" stroke="#2e2c26" strokeWidth="1.2" strokeLinejoin="round" />
      {/* 肚兜 + 指示灯（小芽的 fc-r-belly / fc-r-led 同款） */}
      <rect x="20" y="44" width="16" height="8" rx="4" fill="#efe9dc" stroke="#2e2c26" strokeWidth="1.3" />
      <circle cx="28" cy="48" r="1.7" fill="#6f9b7e" />
      {/* 一对小翅膀（贴在身侧） */}
      <path className="fc-owl-wing fc-owl-wing-l" d="M9 32c-4.5 1-6.5 4-6.5 8.5 4.5-.5 7.5-2.5 9-6Z" fill="#f4eedf" stroke="#2e2c26" strokeWidth="1.5" strokeLinejoin="round" />
      <path className="fc-owl-wing fc-owl-wing-r" d="M47 32c4.5 1 6.5 4 6.5 8.5-4.5-.5-7.5-2.5-9-6Z" fill="#f4eedf" stroke="#2e2c26" strokeWidth="1.5" strokeLinejoin="round" />
      {/* 小短脚 */}
      <rect x="17.5" y="54" width="7" height="5" rx="2.5" fill="#e6dfd0" stroke="#2e2c26" strokeWidth="1.5" />
      <rect x="31.5" y="54" width="7" height="5" rx="2.5" fill="#e6dfd0" stroke="#2e2c26" strokeWidth="1.5" />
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
    </button>
  );
}

function Tile({
  crate,
  crew,
  hasPanel,
  onOpen,
  onOpenThread,
  onActions,
  onCodeReview,
  onArchive,
}: {
  crate: CrateView;
  crew: WorkerView[];
  /** 这张卡有没有个性化面板（亮「面板」胶囊）。 */
  hasPanel: boolean;
  onOpen: FactoryCardsProps['onOpen'];
  onOpenThread: FactoryCardsProps['onOpenThread'];
  onActions: FactoryCardsProps['onActions'];
  onCodeReview: FactoryCardsProps['onCodeReview'];
  onArchive: FactoryCardsProps['onArchive'];
}) {
  // 摆位（owner 2026-12-29「考虑 3 个以内」）：1–2 个树在旁并排；3 个树退到身后当
  // 背景、工人站一排；超过 3 个只画前 3 个，其余折成右上角「+N」。多人时缩小留隙：
  // 干活那只右手提壶会探出机身一点，贴着会压到邻居。
  // 船坞精简（owner 2026-12-30「去掉机器人名字、光环圆圈和树」）：只剩机器人一排，
  // 挨紧站；名字挪进悬停提示，等你数字徽章保留。
  const shown = crew.slice(0, 3);
  const more = crew.length - shown.length;
  const count = shown.length;
  const robotSize = count >= 3 ? 96 : count === 2 ? 118 : 136;
  const lead = shown[0] ? moodOf(shown[0], crate) : 'dozing';
  return (
    <article className={`fc-tile${crate.working ? ' is-working' : ''}${crate.done ? ' is-done' : ''}`} data-fc-crate={crate.req}>
      <div className="fc-bay" style={{ '--fc-tint': hexOf(crate.color) } as CSSProperties}>
        <span className={`fc-state is-${lead}`}>{crate.working ? '运转中' : crate.done ? '已完工' : crew.length === 0 ? '待派工' : '待命'}</span>
        {crate.auto && <span className="fc-autobadge" title="自动档：计划/交付由厂长对照验收标准自审，连续 3 次不通过熔断等主人">自动档</span>}
        {more > 0 && <span className="fc-more" title={`另有 ${more} 位工人`}>+{more}</span>}
        <div className={`fc-cast n-${count}`}>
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
          {hasPanel && (
            <button type="button" className="fc-pill is-panel" onClick={() => onOpen('panel', crate.req)} title="管家为这张卡生成的个性化面板（HTML）"><Icon name="spark" size={11} /> 面板</button>
          )}
          {crate.auto && (() => {
            // 自动档检查点（owner 2026-12-31）：三件套的进度角标；点开档案看原文与详情。
            const okCount = crate.checkpoints.filter((entry) => entry.state === 'ok').length;
            const detail = crate.checkpoints.map((entry) => `${entry.label}${entry.state === 'ok' ? ' ✓' : entry.state === 'stale' ? ' ↻ 上一轮（需重交）' : ' ✗ 缺'}`).join(' · ');
            return (
              <button
                type="button"
                className={`fc-pill is-cp${okCount === crate.checkpoints.length ? ' is-done' : ''}`}
                onClick={() => onOpen('dossier', crate.req)}
                title={`自动档检查点：${detail}（点开档案看原文）`}
              >
                <Icon name="doc" size={11} /> 检查点 {okCount}/{crate.checkpoints.length}
              </button>
            );
          })()}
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

export function FactoryCards({ view, clock, panels = {}, onTheme, onOpen, onOpenThread, onActions, onCodeReview, onArchive }: FactoryCardsProps) {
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
  useEffect(() => {
    onTheme?.(theme);
  }, [theme, onTheme]);

  if (!view) {
    return (
      <div className={`fc-root is-${theme} fc-loading`} data-factory-cards="">
        <span>读工厂数据中…</span>
      </div>
    );
  }

  const todo = (crate: CrateView) => needsAttention(crate) && !crate.done;
  const shown = crates.filter((crate) => (filter === 'all' ? true : filter === 'done' ? crate.done : todo(crate)));
  const archived = archivedCountOf(view);

  return (
    <div className={`fc-root is-${theme}`} data-factory-cards="" data-theme={theme}>
      <header className="fc-head">
        <div className="fc-quick">
          <button type="button" onClick={() => onOpen('trace')} title={view.telegram[0] ? `最新电报：${plainText(view.telegram[0].text, 90)}` : '电报 · 事件轨迹'} aria-label={`电报，共 ${view.telegram.length} 条`}>
            <Icon name="bell" size={16} /><span>电报</span>{view.telegram.length > 0 && <i>{view.telegram.length}</i>}
          </button>
          <button type="button" className={view.watchdog > 0 ? 'is-hot' : ''} onClick={() => onOpen('watchdog')} title={view.watchdog > 0 ? `看门狗狂吠：${view.watchdog} 个会话 5 分钟没接话` : '看门狗 · 投递超时（安静）'} aria-label={view.watchdog > 0 ? `看门狗狂吠 ${view.watchdog}` : '看门狗安静'}>
            <Icon name="shield" size={16} /><span>看门狗</span>{view.watchdog > 0 && <i className="is-red">{view.watchdog}</i>}
          </button>
          <button type="button" onClick={() => onOpen('ship')} title="仓库 · 已归档的工单" aria-label={`仓库，已归档 ${archived}`}>
            <Icon name="archive" size={16} /><span>仓库</span>{archived > 0 && <i>{archived}</i>}
          </button>
        </div>
        <span className="fc-clock">{clock}</span>
        <div className="fc-menu">
          <button type="button" title="线上工单" aria-label="线上工单" onClick={() => onOpen('orders')}><Icon name="list" size={17} /></button>
          <button type="button" title="交付物" aria-label="交付物" onClick={() => onOpen('dlv')}><Icon name="box" size={17} /></button>
          <button type="button" title="成就" aria-label="成就" onClick={() => onOpen('progress')}><Icon name="trophy" size={17} /></button>
          <button type="button" title="配电箱" aria-label="配电箱" onClick={() => onOpen('config')}><Icon name="gear" size={17} /></button>
        </div>
        {/* 主题：自动（按时间）/ 白天 / 夜间（owner 2026-12-30 挪到最右） */}
        <div className="fc-theme" role="group" aria-label="主题">
          {(['auto', 'day', 'night'] as ThemeMode[]).map((entry) => (
            <button key={entry} type="button" className={mode === entry ? 'on' : ''} aria-pressed={mode === entry} onClick={() => chooseTheme(entry)}>
              {THEME_WORD[entry]}
              {entry === 'auto' && <i>{theme === 'day' ? '昼' : '夜'}</i>}
            </button>
          ))}
        </div>
      </header>

      <main className="fc-body">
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

          {/* 山门（owner 2026-12-30「猫头鹰放页面正上方，一览众山小」）：
              header 之下、花圃墙之上，大猫头鹰居高临下居中而立，审批直达在手边；
              花圃从它脚下开始，天然不重叠。 */}
          <section className="fc-gate" aria-label="看台">
            <button
              type="button"
              className={`fc-owlbot${view.foremanBusy ? ' is-busy' : ''}`}
              onClick={() => onOpen('foreman')}
              title={`厂长热线 · ${plainText(view.foremanText, 80) || (view.foremanSleeping ? '猫头鹰在打盹…' : '厂长待命中')}`}
              aria-label="看台 · 厂长热线"
              data-fc-top="foreman"
            >
              <OwlBotMark size={136} />
            </button>
            {view.pending > 0 ? (
              <button type="button" className="fc-ticker-cta" onClick={() => onOpen('review')}>
                <b>{view.pending}</b> 件待审批 <Icon name="chevR" size={14} />
              </button>
            ) : (
              <span className="fc-owlcell-calm">无待审批</span>
            )}
          </section>

          {/* 花圃墙 */}
          <div className="fc-wall">
            {shown.length === 0 ? (
              <div className="fc-empty">{filter === 'all' ? '线上还没有花圃——去投放口立一张工单吧。' : '这个筛选下没有花圃。'}</div>
            ) : (
              shown.map((crate) => (
                <Tile
                  key={crate.req}
                  crate={crate}
                  crew={workers.get(crate.req) ?? []}
                  hasPanel={Boolean(panels[crate.req])}
                  onOpen={onOpen}
                  onOpenThread={onOpenThread}
                  onActions={onActions}
                  onCodeReview={onCodeReview}
                  onArchive={onArchive}
                />
              ))
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
