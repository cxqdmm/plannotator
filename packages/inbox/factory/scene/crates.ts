/**
 * 园圃 · 需求宽木牌（owner 2026-12-12「牌子放园圃下方,长度和圃差不多宽」）：每张需求
 * 一块横木牌，躺在自己那棵树的圃前——左段需求名、右段阶段进度点，顶沿需求色条。
 * （旗子/阶段牌/状态灯笼在 desks 层的独立旗杆上，圃右后方。）
 *
 * 新工单（一包种子）从天上撒下来落到自己圃前；圃阵补洞时跳去新坑位；完工留在原地
 * 蹦一下庆祝；归档原地淡出（谷仓只挂计数招牌,不堆需求卡,owner 2026-12-13）。
 * 牌上带阶段进度点、欠活角标、待签气泡与交付物数量字（点字开交付物面板）。
 */
import { Container, Graphics, Rectangle, type Text } from 'pixi.js';
import { INK, KAITI, bubble, centered, clamp, lerp, type Bubble } from './art';
import { atDesk, deskCrateAt, pitAt } from './layout';
import type { CrateView, StationId } from '../model';

export interface CrateHooks {
  select: (req: string) => void;
  /** 点牌上的交付物数量字：开这张单的交付物。 */
  openDlv: (req: string) => void;
  /** 点「待签」气泡：开签字台（owner 2026-12-11「出现待签后,点待签打开签字台」）。 */
  openSign: (req: string) => void;
  /** 点木牌上的「等你」条：开这个需求的等你留言面板（owner 2026-12-15）。 */
  openWaiting: (req: string) => void;
  /** 悬浮层（world 最顶）：hover 名牌与待签气泡挂这里,不被工人/树冠挡（owner 2026-12-13）。 */
  overlay: Container;
  /** 这次点击是否被镜头拖拽吃掉。 */
  swallowed: () => boolean;
  /** 箱子落稳（尘土）。 */
  land: (x: number, y: number) => void;
}

type Phase = 'idle' | 'hop' | 'drop' | 'pop';

interface Crate {
  req: string;
  view: Container;
  body: Container;
  dots: Graphics;
  title: Text;
  badge: Container;
  badgeText: Text;
  sign: Container;
  name: Bubble;
  ring: Graphics;
  marker: Graphics;
  data: CrateView;
  station: StationId;
  phase: Phase;
  x: number;
  y: number;
  tx: number;
  ty: number;
  scale: number;
  /** 桌位重排时要跳去的地方。 */
  after: { x: number; y: number; scale: number } | null;
  fx: number;
  fy: number;
  fs: number;
  ts: number;
  clock: number;
  dur: number;
  height: number;
  squash: number;
  jump: number;
  hover: boolean;
  dying: number;
  seed: number;
  step: number;
  flag: number;
  /** 第二行右段的交付物数量字（paint 随数据更新）。 */
  dlvText: Text;
  /** 木牌下方的「等你 N · 摘要」红条（挂在 overlay 顶层;点它开等你面板）。 */
  wait: Bubble;
  /** 上一次写进 wait 的文字（没变就不重排）。 */
  waitText: string;
  /** 自己那张桌的桌前锚点（工人围桌站位用）。 */
  seat: { x: number; y: number };
}

export interface Crates {
  view: Container;
  tick: (dt: number, t: number) => void;
  setCrates: (list: CrateView[]) => void;
  setSelected: (req: string | null) => void;
  /** 桌前锚点（工人围着站、镜头聚焦用）。 */
  positionOf: (req: string) => { x: number; y: number } | null;
  cheer: (req: string) => void;
}

const AMBER = 0xffb020;
/** 命中区：整块宽木牌（两行版高 48）;待签/hover 名牌挂在 world 悬浮层,不占这区。 */
const CRATE_HIT = new Rectangle(-97, -50, 194, 52);


export function createCrates(hooks: CrateHooks): Crates {
  const view = new Container();
  view.sortableChildren = true;
  const live = new Map<string, Crate>();
  let selected: string | null = null;
  let first = true;

  const make = (data: CrateView): Crate => {
    const node = new Container();
    const body = new Container();
    const g = new Graphics();
    g.ellipse(2, 1, 92, 7).fill({ color: 0x1f2933, alpha: 0.2 });
    // 圃前木牌两行版（owner 2026-12-13「改成木牌;左边的红色去掉;文字改艺术字;
    // 左右边距 20px,名字尽量展示长」）:暖木色拼板 + 板缝木纹 + 四角钉子,
    // 第一行楷体艺术字全名,第二行左进度点右「果 ×N」。
    g.roundRect(-95, -48, 190, 48, 6).fill(0xc9a27a).stroke({ width: 2.6, color: INK });
    // 拼板缝 + 木纹
    for (const sy of [-32, -16]) g.moveTo(-93, sy).lineTo(93, sy).stroke({ width: 1.8, color: 0xa0784e, alpha: 0.85 });
    for (const [gy, gx0, gx1] of [[-40, -70, -20], [-24, 20, 60], [-9, -60, 30]] as const) {
      g.moveTo(gx0, gy).lineTo(gx1, gy).stroke({ width: 1.2, color: 0xd9b98a, alpha: 0.8 });
    }
    // 四角钉子
    for (const [nx, ny] of [[-80, -42], [80, -42], [-80, -6], [80, -6]] as const) {
      g.circle(nx, ny, 1.8).fill(0x5b3f24);
    }
    const dots = new Graphics();
    // 字用奶油白 + 深棕描边（画招牌的彩绘感,在木板上最清楚）
    const title = centered(data.title.slice(0, 12), 13, { color: 0xfff8ec, stroke: 0x5b3f24, strokeWidth: 3.5, weight: '800', font: KAITI });
    title.position.set(0, -33);
    // 交付物数量（文字;点击开交付物面板,接替退役的果子图标）
    const dlvTag = new Container();
    const dlvText = centered('果 ×0', 11, { color: 0xfff8ec, stroke: 0x5b3f24, strokeWidth: 3, weight: '800', font: KAITI });
    dlvTag.addChild(dlvText);
    dlvTag.position.set(56, -13);
    dlvTag.eventMode = 'static';
    dlvTag.cursor = 'pointer';
    dlvTag.hitArea = new Rectangle(-30, -11, 60, 20);
    body.addChild(g, dots, title, dlvTag);

    const badge = new Container();
    const badgeBg = new Graphics();
    badgeBg.circle(0, 0, 9.5).fill(0xe05d75).stroke({ width: 2.5, color: INK });
    const badgeText = centered('', 10.5, { color: 0xffffff, weight: '800' });
    badge.addChild(badgeBg, badgeText);
    badge.position.set(86, -32);

    const sign = bubble('待签', 10, { bg: AMBER }).view;
    // 待签气泡自己可点:开签字台（static + stopPropagation,同箱堆小箱的作法;
    // 不然点击会落到箱子本体上只做选中）。
    sign.eventMode = 'static';
    sign.cursor = 'pointer';
    // 气泡带自己的命中区（含尾巴;不设的话 Container 无默认 hitArea,上半悬在箱子 hitArea 外收不到点）。
    sign.hitArea = new Rectangle(-24, -30, 48, 38);
    // hover 分家（owner 2026-12-11「hover待签就是待签,和商品分开」）:
    // 进出都拦住冒泡——箱子不吃这套 hover(不放大不出名签),气泡自己放大回应。
    sign.on('pointerover', (e) => {
      e.stopPropagation();
      sign.scale.set(1.15);
    });
    sign.on('pointerout', () => {
      sign.scale.set(1);
    });
    sign.on('pointertap', (e) => {
      e.stopPropagation();
      if (!hooks.swallowed()) hooks.openSign(crate.req);
    });
    const name = bubble(data.title, 11);
    name.view.visible = false;

    // 等你留言红条（owner 2026-12-15「等你留言放在需求园圃上」）:木牌下方直接展示条数+摘要,
    // 点它开这个需求的等你面板（展开读全文/回复）。
    const wait = bubble('', 9, { bg: 0xe05d75, fg: 0xffffff, tail: false });
    wait.view.eventMode = 'static';
    wait.view.cursor = 'pointer';
    wait.view.visible = false;
    wait.view.hitArea = new Rectangle(-96, -34, 192, 34);
    wait.view.on('pointertap', (e) => {
      e.stopPropagation();
      if (!hooks.swallowed()) hooks.openWaiting(data.req);
    });

    const ring = new Graphics();
    ring.ellipse(0, 0, 35, 11).stroke({ width: 5, color: 0xffffff });
    ring.ellipse(0, 0, 38, 13).stroke({ width: 2, color: INK, alpha: 0.5 });
    ring.visible = false;
    const marker = new Graphics();
    marker.poly([-9, -13, 9, -13, 0, 0]).fill(AMBER).stroke({ width: 2.5, color: INK, join: 'round' });
    marker.visible = false;

    node.addChild(ring, body, badge, marker);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = CRATE_HIT;

    const crate: Crate = {
      req: data.req,
      view: node,
      body,
      dots,
      title,
      badge,
      badgeText,
      sign,
      name,
      ring,
      marker,
      data,
      station: data.station,
      phase: 'idle',
      x: 0,
      y: 0,
      tx: 0,
      ty: 0,
      scale: 1,
      after: null,
      fx: 0,
      fy: 0,
      fs: 1,
      ts: 1,
      clock: 0,
      dur: 0.4,
      height: 40,
      squash: 0,
      jump: 0,
      hover: false,
      dying: -1,
      seed: (data.req.charCodeAt(data.req.length - 1) % 17) * 0.37,
      step: -1,
      flag: -1,
      dlvText,
      wait,
      waitText: '',
      seat: { x: 0, y: 0 },
    };
    node.on('pointertap', () => {
      if (!hooks.swallowed()) hooks.select(crate.req);
    });
    node.on('pointerover', () => {
      crate.hover = true;
    });
    node.on('pointerout', () => {
      crate.hover = false;
    });
    // 点交付物数量字开交付物面板（果子图标退役后接棒,owner 2026-12-13）。
    dlvTag.on('pointertap', (e) => {
      e.stopPropagation();
      if (!hooks.swallowed()) hooks.openDlv(crate.req);
    });
    return crate;
  };

  const paint = (crate: Crate): void => {
    const { data } = crate;
    const short = data.title.slice(0, 4);
    if (crate.title.text !== short) crate.title.text = short;
    crate.name.setText(data.title);
    if (crate.step !== data.step) {
      crate.step = data.step;
      crate.dots.clear();
      for (let i = 0; i < 6; i++) {
        crate.dots.circle(-80 + i * 9, -14, 2.6).fill(i < data.step ? data.color : { color: 0x5b3f24, alpha: 0.35 });
      }
    }
    if (crate.flag !== data.flag) {
      crate.flag = data.flag;
      crate.badge.visible = data.flag > 0;
      const next = data.flag > 99 ? '99' : String(data.flag);
      if (crate.badgeText.text !== next) crate.badgeText.text = next;
    }
    crate.sign.visible = data.signing;
    // 第一行:需求名——字号保持可读（13/11 两档）,超过 12 字才截断;
    // 第二行右段:交付物数量（文字）。
    const shown = data.title.length > 12 ? `${data.title.slice(0, 12)}…` : data.title;
    if (crate.title.text !== shown) crate.title.text = shown;
    const size = data.title.length > 12 ? 11 : 13;
    if (crate.title.style.fontSize !== size) crate.title.style.fontSize = size;
    const dlvLabel = `果 ×${data.dlvs.length}`;
    if (crate.dlvText.text !== dlvLabel) crate.dlvText.text = dlvLabel;
    // 等你红条（未读条数 + 最新摘要;只剩已读时给灰条「已读 N」）。
    const waiting = data.waiting ?? 0;
    const waitingRead = data.waitingRead ?? 0;
    if (waiting > 0 || waitingRead > 0) {
      const raw = waiting > 0
        ? `等你 ${waiting}${data.waitingSummary ? ` · ${data.waitingSummary}` : ''}`
        : `已读 ${waitingRead}${data.waitingSummary ? ` · ${data.waitingSummary}` : ''}`;
      const waitText = raw.length > 16 ? `${raw.slice(0, 16)}…` : raw;
      if (crate.waitText !== waitText) {
        crate.waitText = waitText;
        crate.wait.setText(waitText);
      }
    }
  };

  const startHop = (crate: Crate, x: number, y: number, scale: number, dur: number, height: number): void => {
    crate.phase = 'hop';
    crate.fx = crate.x;
    crate.fy = crate.y;
    crate.fs = crate.scale;
    crate.tx = x;
    crate.ty = y;
    crate.ts = scale;
    crate.clock = 0;
    crate.dur = dur;
    crate.height = height;
    crate.after = null;
  };

  const setCrates = (list: CrateView[]): void => {
    let deskIndex = -1;
    const seen = new Set<string>();

    for (const data of list) {
      seen.add(data.req);
      // 归档（owner 2026-12-13「仓库不需要展示需求卡」）:谷仓只挂计数招牌,
      // 木牌原地淡出收场,不再飞进仓库堆着。
      if (!atDesk(data.station)) {
        const gone = live.get(data.req);
        if (gone && gone.dying < 0) gone.dying = 0.35;
        continue;
      }
      deskIndex += 1;
      // 坑位固定：第 deskIndex 块牌落第 deskIndex 个坑（读书序，离场自动补洞）。
      const desk = pitAt(deskIndex);
      const onDesk = deskCrateAt(desk);
      const target = { x: onDesk.x, y: onDesk.y, scale: 1, seat: { x: desk.x, y: desk.by + 12 } };

      let crate = live.get(data.req);
      if (!crate) {
        crate = make(data);
        live.set(data.req, crate);
        view.addChild(crate.view);
        crate.station = data.station;
        if (first || data.station !== 'intake') {
          crate.x = target.x;
          crate.y = target.y;
          crate.scale = target.scale;
          crate.phase = 'idle';
        } else {
          // 新工单：从天上撒下来，落到自己圃前（投放口已退役,owner 2026-12-12）。
          crate.x = target.x;
          crate.y = target.y - 320;
          crate.fx = target.x;
          crate.fy = target.y - 320;
          crate.scale = 0.55;
          crate.phase = 'drop';
          crate.clock = 0;
        }
        crate.tx = target.x;
        crate.ty = target.y;
        crate.seat = target.seat;
      } else {
        if (data.station !== crate.station) {
          // 换站位（进/出货、归档恢复）：跳过去。阶段推进不换圃——圃只按单走。
          startHop(crate, target.x, target.y, target.scale, 0.8, 90);
          crate.station = data.station;
        } else if (crate.phase === 'idle' && (Math.abs(target.x - crate.x) > 1 || Math.abs(target.y - crate.y) > 1)) {
          // 圃位重排（有新单进来把网格挤了）：跳去新圃位。
          startHop(crate, target.x, target.y, target.scale, 0.3, 14);
        }
        crate.seat = target.seat;
      }
      crate.data = data;
      paint(crate);
    }

    for (const [req, crate] of live) {
      if (!seen.has(req) && crate.dying < 0) crate.dying = 0.35;
    }
    first = false;
  };

  const tick = (dt: number, t: number): void => {
    for (const [req, crate] of live) {
      const node = crate.view;
      if (crate.dying >= 0) {
        crate.dying -= dt;
        const p = clamp(crate.dying / 0.35, 0, 1);
        node.alpha = p;
        node.scale.set(0.6 + 0.4 * p);
        if (crate.dying <= 0) {
          // 挂在悬浮层的名牌/待签气泡/等你条一起收走（destroy 会自动脱离 parent）。
          crate.name.view.destroy({ children: true });
          crate.sign.destroy({ children: true });
          crate.wait.view.destroy({ children: true });
          view.removeChild(node);
          node.destroy({ children: true });
          live.delete(req);
        }
        continue;
      }

      if (crate.phase === 'hop') {
        crate.clock += dt / crate.dur;
        const p = Math.min(1, crate.clock);
        const e = p * p * (3 - 2 * p);
        crate.x = lerp(crate.fx, crate.tx, e);
        crate.y = lerp(crate.fy, crate.ty, e) - Math.sin(p * Math.PI) * crate.height;
        crate.scale = lerp(crate.fs, crate.ts, e);
        if (p >= 1) {
          crate.phase = 'idle';
          crate.squash = 1;
          hooks.land(crate.x, crate.y);
        }
      } else if (crate.phase === 'drop') {
        crate.clock += dt / 0.45;
        const p = Math.min(1, crate.clock);
        crate.x = lerp(crate.fx, crate.tx, p);
        crate.y = lerp(crate.fy, crate.ty, p * p);
        crate.scale = lerp(0.55, 1, p);
        if (p >= 1) {
          crate.phase = 'idle';
          crate.squash = 1;
          hooks.land(crate.x, crate.y);
        }
      } else if (crate.phase === 'pop') {
        crate.clock += dt / 0.32;
        const p = Math.min(1, crate.clock);
        const back = 1 + 2.2 * Math.pow(p - 1, 3) + 1.2 * Math.pow(p - 1, 2);
        crate.scale = Math.max(0.2, back);
        if (p >= 1) {
          crate.phase = 'idle';
          crate.scale = 1;
        }
      }

      // 落稳压一下、出货时蹦一下、出活时随敲打轻跳。
      let sx = 1;
      let sy = 1;
      let lift = 0;
      if (crate.squash > 0) {
        crate.squash = Math.max(0, crate.squash - dt * 4);
        const k = Math.sin(crate.squash * Math.PI) * 0.16;
        sx += k;
        sy -= k;
      }
      if (crate.jump > 0) {
        crate.jump = Math.max(0, crate.jump - dt);
        lift += Math.abs(Math.sin(crate.jump * Math.PI * 2.5)) * 12;
      }
      if (crate.data.working && crate.phase === 'idle') lift += Math.abs(Math.sin(t * 7 + crate.seed)) * 2;
      const hover = crate.hover ? 1.07 : 1;
      crate.body.scale.set(sx * hover, sy * hover);
      crate.body.y = -lift;

      const isSelected = selected === crate.req;
      crate.ring.visible = isSelected;
      crate.ring.alpha = 0.65 + Math.sin(t * 5) * 0.3;
      crate.marker.visible = isSelected;
      crate.marker.y = -52 - Math.abs(Math.sin(t * 4)) * 5;
      // hover 名牌与待签气泡挂到 world 最顶的悬浮层（owner 2026-12-13「顶部弹框层级放最上」）:
      // workers 层画在 crates 之后,不挪层就会被路过的园丁挡住。
      crate.name.view.visible = isSelected || crate.hover;
      if (crate.name.view.visible) {
        if (crate.name.view.parent !== hooks.overlay) hooks.overlay.addChild(crate.name.view);
        crate.name.view.position.set(crate.x, crate.y - 64);
      }
      if (crate.sign.visible) {
        if (crate.sign.parent !== hooks.overlay) hooks.overlay.addChild(crate.sign);
        crate.sign.position.set(crate.x, crate.y - 62 - Math.abs(Math.sin(t * 3 + crate.seed)) * 3);
      }
      // 等你红条：贴在木牌下方（点它开该需求的等你面板;未读优先,只剩已读也保留入口）。
      const hasWait = (crate.data.waiting ?? 0) + (crate.data.waitingRead ?? 0) > 0;
      crate.wait.view.visible = hasWait;
      if (hasWait) {
        if (crate.wait.view.parent !== hooks.overlay) hooks.overlay.addChild(crate.wait.view);
        crate.wait.view.position.set(crate.x, crate.y + 44);
      }

      node.position.set(crate.x, crate.y);
      node.scale.set(crate.scale);
      node.zIndex = crate.phase === 'hop' || crate.phase === 'drop' ? 5000 + crate.y : 1000 + crate.y;
    }
  };

  return {
    view,
    tick,
    setCrates,
    setSelected: (req) => {
      selected = req;
    },
    positionOf: (req) => {
      const crate = live.get(req);
      if (!crate || crate.dying >= 0) return null;
      // 桌前锚点：工人围着这张桌站。
      return { x: crate.seat.x, y: crate.seat.y };
    },
    cheer: (req) => {
      const crate = live.get(req);
      if (crate) crate.jump = 1;
    },
  };
}
