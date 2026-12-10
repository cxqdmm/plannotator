/**
 * 数字化工厂 · 工单箱：每张需求一只箱子，停在自己阶段的带段里。
 *
 * 站位变了就沿传送带骑过去；出货的骑到带尾再跳上平台；归档的飞进仓库；
 * 新工单从投放口掉下来。身上带阶段进度点、欠活角标、待签气泡。
 */
import { Container, Graphics, Rectangle, type Text } from 'pixi.js';
import { INK, block, bubble, centered, clamp, lerp, shade, type Bubble } from './art';
import { BELT, CRATE_D, CRATE_H, CRATE_W, DOCK, MAX_PER_SEGMENT, MACHINE_Y, SEGMENTS, beltSlot, beltStationOf, dockSlot, storeSlot } from './layout';
import type { CrateView, StationId } from '../model';

export interface CrateHooks {
  select: (req: string) => void;
  /** 这次点击是否被镜头拖拽吃掉。 */
  swallowed: () => boolean;
  /** 箱子落稳（尘土）。 */
  land: (x: number, y: number) => void;
}

type Phase = 'idle' | 'ride' | 'hop' | 'drop' | 'pop';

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
  /** 骑到带尾后要跳去的地方。 */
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
}

export interface Crates {
  view: Container;
  tick: (dt: number, t: number) => void;
  setCrates: (list: CrateView[]) => void;
  setSelected: (req: string | null) => void;
  /** 箱子当前落点（工人跟着站、镜头聚焦用）。 */
  positionOf: (req: string) => { x: number; y: number } | null;
  /** 某段里正在出活的箱子 x（机械臂去焊它）。 */
  workingX: (station: 'design' | 'build') => number | null;
  cheer: (req: string) => void;
}

const BELT_Y = BELT.y + 14;
const CHUTE = { x: SEGMENTS.intake.cx, y: MACHINE_Y - 26 };
const DOCK_END = DOCK.x0 + 4;
const AMBER = 0xffb020;
const DOCK_CAP = 4;
const STORE_CAP = 6;

function slotOf(station: StationId, index: number, count: number): { x: number; y: number; scale: number } {
  const belt = beltStationOf(station);
  if (belt) return { x: beltSlot(belt, index, count), y: BELT_Y, scale: 1 };
  if (station === 'dock') {
    const slot = dockSlot(index);
    return { x: slot.x, y: slot.y, scale: 1 };
  }
  const slot = storeSlot(index);
  return { x: slot.x, y: slot.y, scale: 0.8 };
}

const capOf = (station: StationId): number => (beltStationOf(station) ? MAX_PER_SEGMENT : station === 'dock' ? DOCK_CAP : STORE_CAP);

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

    node.addChild(ring, body, badge, sign, name.view, marker);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = new Rectangle(-27, -52, 54, 56);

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
    const counts = new Map<StationId, number>();
    for (const data of list) counts.set(data.station, (counts.get(data.station) ?? 0) + 1);
    const used = new Map<StationId, number>();
    const seen = new Set<string>();

    for (const data of list) {
      seen.add(data.req);
      const index = used.get(data.station) ?? 0;
      used.set(data.station, index + 1);
      const shown = index < capOf(data.station);
      const target = slotOf(data.station, Math.min(index, capOf(data.station) - 1), counts.get(data.station) ?? 1);

      let crate = live.get(data.req);
      if (!crate) {
        crate = make(data);
        live.set(data.req, crate);
        view.addChild(crate.view);
        crate.station = data.station;
        if (first || !beltStationOf(data.station)) {
          crate.x = target.x;
          crate.y = target.y;
          crate.scale = target.scale;
          crate.phase = 'idle';
        } else if (data.station === 'intake') {
          crate.x = CHUTE.x;
          crate.y = CHUTE.y;
          crate.scale = 0.55;
          crate.phase = 'drop';
          crate.clock = 0;
        } else {
          crate.x = target.x;
          crate.y = target.y;
          crate.scale = target.scale;
          crate.phase = 'pop';
          crate.clock = 0;
        }
        crate.tx = target.x;
        crate.ty = target.y;
      } else {
        const wasBelt = beltStationOf(crate.station) !== null;
        const nowBelt = beltStationOf(data.station) !== null;
        if (data.station !== crate.station) {
          if (nowBelt && wasBelt) {
            crate.phase = 'ride';
            crate.tx = target.x;
            crate.after = null;
          } else if (data.station === 'dock' && wasBelt) {
            crate.phase = 'ride';
            crate.tx = DOCK_END;
            crate.after = target;
          } else {
            startHop(crate, target.x, target.y, target.scale, nowBelt ? 0.8 : 0.9, nowBelt ? 90 : 120);
          }
          crate.station = data.station;
        } else if (crate.phase === 'idle') {
          if (nowBelt) {
            crate.tx = target.x;
          } else if (Math.abs(target.x - crate.x) > 1 || Math.abs(target.y - crate.y) > 1) {
            startHop(crate, target.x, target.y, target.scale, 0.3, 14);
          }
        }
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

      if (crate.phase === 'ride') {
        const dx = crate.tx - crate.x;
        const step = 190 * dt;
        if (Math.abs(dx) <= step) {
          crate.x = crate.tx;
          if (crate.after) startHop(crate, crate.after.x, crate.after.y, crate.after.scale, 0.45, 46);
          else crate.phase = 'idle';
        } else {
          crate.x += Math.sign(dx) * step;
        }
      } else if (crate.phase === 'hop') {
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
        crate.y = lerp(CHUTE.y, BELT_Y, p * p);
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
      } else if (beltStationOf(crate.station)) {
        const dx = crate.tx - crate.x;
        crate.x += clamp(dx, -170 * dt, 170 * dt);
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
      node.zIndex = crate.phase === 'hop' || crate.phase === 'drop' ? 5000 + crate.y : beltStationOf(crate.station) ? crate.x : 1000 + crate.y;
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
      return { x: crate.tx, y: crate.ty };
    },
    workingX: (station) => {
      for (const crate of live.values()) {
        if (crate.station === station && crate.data.working && crate.phase === 'idle') return crate.x;
      }
      return null;
    },
    cheer: (req) => {
      const crate = live.get(req);
      if (crate) crate.jump = 1;
    },
  };
}
