/**
 * 数字化工厂 · 工单箱：每张需求一只箱子，摆在自己那张办公桌的桌面上。
 *
 * 新工单从投放口掉下来落到自己坑位的桌上；桌阵补洞时跳去新桌位；完工留在桌上
 * 蹦一下庆祝；归档的飞进仓库。身上带阶段进度点、欠活角标、待签气泡，桌角还堆着
 * 这张单的交付物小箱子（裁决上色，点箱子开这张单的交付物）。
 */
import { Container, Graphics, Rectangle, type Text } from 'pixi.js';
import { INK, block, bubble, centered, clamp, lerp, shade, type Bubble } from './art';
import { CRATE_D, CRATE_H, CRATE_W, INTAKE, atDesk, deskCrateAt, pitAt, storeSlot } from './layout';
import type { CrateView, StationId } from '../model';

export interface CrateHooks {
  select: (req: string) => void;
  /** 点桌角的交付物小箱子：开这张单的交付物。 */
  openDlv: (req: string) => void;
  /** 点箱子上的「待签」气泡：开签字台（owner 2026-12-11「出现待签后,点待签打开签字台」）。 */
  openSign: (req: string) => void;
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
  /** 桌角交付物小箱堆（画过的 dlvs 指纹，变了才重画）。 */
  stack: Container;
  dlvsKey: string;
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

const CHUTE = { x: INTAKE.cx, y: INTAKE.by - 66 };
const AMBER = 0xffb020;
const STORE_CAP = 6;
/** 命中区：普通箱；带交付物的箱加宽到桌角箱堆（Pixi 的 hitArea 不含点会剪掉整棵子树，箱堆必须包进来）。 */
const CRATE_HIT = new Rectangle(-27, -80, 54, 84);
const CRATE_HIT_WIDE = new Rectangle(-27, -80, 116, 90);

/** 仓库里的摞位（广场之外唯一的别处）。 */
function storeAt(index: number): { x: number; y: number; scale: number } {
  const slot = storeSlot(index);
  return { x: slot.x, y: slot.y, scale: 0.8 };
}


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
    g.ellipse(2, 1, 28, 7).fill({ color: 0x1f2933, alpha: 0.22 });
    const geo = block(g, 0, 0, CRATE_W, CRATE_H, CRATE_D, data.color, shade(data.color, 0.28), 6);
    g.rect(-4, geo.yTop + 1.5, 8, CRATE_D - 1.5).fill({ color: 0xfff3d6, alpha: 0.9 });
    const dots = new Graphics();
    const title = centered(data.title.slice(0, 4), 11.5, { color: 0xffffff, stroke: INK, strokeWidth: 2.5 });
    title.position.set(0, -19);
    body.addChild(g, dots, title);

    const badge = new Container();
    const badgeBg = new Graphics();
    badgeBg.circle(0, 0, 9.5).fill(0xe05d75).stroke({ width: 2.5, color: INK });
    const badgeText = centered('', 10.5, { color: 0xffffff, weight: '800' });
    badge.addChild(badgeBg, badgeText);
    badge.position.set(22, -45);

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
    name.view.position.set(0, -64);
    name.view.visible = false;

    const ring = new Graphics();
    ring.ellipse(0, 0, 35, 11).stroke({ width: 5, color: 0xffffff });
    ring.ellipse(0, 0, 38, 13).stroke({ width: 2, color: INK, alpha: 0.5 });
    ring.visible = false;
    const marker = new Graphics();
    marker.poly([-9, -13, 9, -13, 0, 0]).fill(AMBER).stroke({ width: 2.5, color: INK, join: 'round' });
    marker.visible = false;

    const stack = new Container();
    stack.position.set(46, -6);
    // 箱堆自己可交互（子箱子各自带命中区）；否则点箱子会落到桌子的命中区上。
    stack.eventMode = 'static';

    node.addChild(ring, body, badge, sign, name.view, marker, stack);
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
      stack,
      dlvsKey: '',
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
        crate.dots.circle(-20 + i * 8, -6, 2.4).fill(i < data.step ? 0xffffff : { color: 0x1f2933, alpha: 0.35 });
      }
    }
    if (crate.flag !== data.flag) {
      crate.flag = data.flag;
      crate.badge.visible = data.flag > 0;
      const next = data.flag > 99 ? '99' : String(data.flag);
      if (crate.badgeText.text !== next) crate.badgeText.text = next;
    }
    crate.sign.visible = data.signing;
    const key = data.dlvs.map((d) => `${d.id}:${d.verdict ?? ''}`).join('|');
    if (crate.dlvsKey !== key) {
      crate.dlvsKey = key;
      crate.view.hitArea = data.dlvs.length > 0 ? CRATE_HIT_WIDE : CRATE_HIT;
      for (const child of crate.stack.removeChildren()) child.destroy({ children: true });
      // 桌角堆小箱子（owner 2026-12-11「交付物都应该关联到需求上,在需求桌上体现」）:
      // 最多四只 + 数字角标;裁决上色——绿=已批准,橙=已退回,灰=还没审。点箱子开这张单的交付物。
      const shown = data.dlvs.slice(0, 4);
      shown.forEach((dlv, i) => {
        const box = new Graphics();
        const color = dlv.verdict === 'approved' ? 0x8fd18a : dlv.verdict === 'annotated' ? 0xf2b25c : 0xd9b88a;
        box.roundRect(0, 0, 17, 13, 3).fill(color).stroke({ width: 2, color: INK });
        if (dlv.verdict === 'approved') {
          box.moveTo(4, 6.5).lineTo(7.5, 10).lineTo(13, 3.5).stroke({ width: 2, color: 0xffffff, cap: 'round', join: 'round' });
        } else if (dlv.verdict === 'annotated') {
          box.moveTo(12.5, 9.5).lineTo(12.5, 5.5).lineTo(5, 5.5).stroke({ width: 1.8, color: 0xffffff, cap: 'round', join: 'round' });
          box.moveTo(7.5, 3).lineTo(5, 5.5).lineTo(7.5, 8).stroke({ width: 1.8, color: 0xffffff, cap: 'round', join: 'round' });
        } else {
          box.circle(8.5, 6.5, 2).fill(0xffffff);
        }
        box.position.set((i % 2) * 20, -Math.floor(i / 2) * 16);
        box.eventMode = 'static';
        box.cursor = 'pointer';
        box.hitArea = new Rectangle(-3, -3, 23, 19);
        box.on('pointertap', (e) => {
          e.stopPropagation();
          if (!hooks.swallowed()) hooks.openDlv(crate.req);
        });
        crate.stack.addChild(box);
      });
      if (data.dlvs.length > 4) {
        const more = centered(`×${data.dlvs.length}`, 10, { color: 0xffffff, stroke: INK, strokeWidth: 2.5, weight: '800' });
        more.position.set(38, -24);
        crate.stack.addChild(more);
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
    const storeUsed = { n: 0 };
    let deskIndex = -1;
    const seen = new Set<string>();

    for (const data of list) {
      seen.add(data.req);
      const isDesk = atDesk(data.station);
      let index = 0;
      let shown = true;
      if (isDesk) {
        deskIndex += 1;
        index = deskIndex;
      } else {
        index = storeUsed.n;
        storeUsed.n += 1;
        shown = index < STORE_CAP;
      }
      // 坑位固定：第 deskIndex 张桌落第 deskIndex 个坑（读书序，离场自动补洞）。
      const desk = pitAt(Math.max(0, deskIndex));
      const onDesk = deskCrateAt(desk);
      const target = isDesk
        ? { x: onDesk.x, y: onDesk.y, scale: 1, seat: { x: desk.x, y: desk.by + 12 } }
        : { ...storeAt(index), seat: { x: 0, y: 0 } };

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
          // 新工单：从投放口掉下来，落到自己桌上。
          crate.x = CHUTE.x;
          crate.y = CHUTE.y;
          crate.scale = 0.55;
          crate.phase = 'drop';
          crate.clock = 0;
        }
        crate.tx = target.x;
        crate.ty = target.y;
        crate.seat = target.seat;
      } else {
        if (data.station !== crate.station) {
          // 换站位（进/出货、归档恢复）：跳过去。阶段推进不换桌——桌子只按单走。
          startHop(crate, target.x, target.y, target.scale, 0.8, 90);
          crate.station = data.station;
        } else if (crate.phase === 'idle' && (Math.abs(target.x - crate.x) > 1 || Math.abs(target.y - crate.y) > 1)) {
          // 桌位重排（有新单进来把网格挤了）：跳去新桌位。
          startHop(crate, target.x, target.y, target.scale, 0.3, 14);
        }
        crate.seat = target.seat;
      }
      crate.data = data;
      crate.view.visible = shown;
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
        crate.x = lerp(CHUTE.x, crate.tx, p);
        crate.y = lerp(CHUTE.y, crate.ty, p * p);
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
      crate.marker.y = -82 - Math.abs(Math.sin(t * 4)) * 5;
      crate.name.view.visible = isSelected || crate.hover;
      if (crate.sign.visible) crate.sign.y = -51 - Math.abs(Math.sin(t * 3 + crate.seed)) * 3;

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
