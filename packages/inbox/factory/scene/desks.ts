/**
 * 猫头鹰重工 2D · 青青草原风需求树圃（owner 2026-12-16「喜羊羊灰太狼那种青青草原风格」）:
 * 一个土堆 = 一张在线工单的需求之树，坑位固定（layout.pitAt），树圃按读书序落坑。
 * 树按阶段长个：design=破土芽 → design-review=展叶苗 → dev=小树 → qa=孕蕾 →
 * code-review=开花 → done=金果满枝。木牌/旗杆/阶段牌/小花灯/入仓钮全部圆润柔色化。
 */
import { Container, Graphics, Rectangle, type Text } from 'pixi.js';
import {
  BUTTER,
  CREAM,
  GRASS_LIGHT,
  INK,
  LEAF,
  LEAF_DARK,
  LEAF_LIGHT,
  PATH,
  TOMATO,
  WOOD,
  WOOD_DARK,
  centered,
  softShadow,
  unionCircles,
} from './art';
import { DESKS, MAX_DESKS, pitAt } from './layout';
import { type CrateView } from '../model';
import { requirementStageLabel } from '@plannotator/core/requirements-types';

interface Desk {
  req: string;
  view: Container;
  plant: Graphics;
  storeBtn: Container;
  stamp: Graphics;
  flag: Graphics;
  sign: Graphics;
  stage: Text;
  lantern: Graphics;
  glow: Graphics;
  working: boolean;
  done: boolean;
  step: number;
  grow: number;
  slot: number;
  dying: number;
}

export interface DesksHooks {
  openDossier: (req: string) => void;
  archive: (req: string) => void;
  puff: (x: number, y: number, count?: number) => void;
  swallowed: () => boolean;
}

export interface Desks {
  view: Container;
  tick: (dt: number, t: number) => void;
  setDesks: (list: CrateView[]) => void;
}

/** 土堆顶（树根的 y）。 */
const MTOP = -26;

/** 圆润小叶子。 */
function leaf(g: Graphics, x: number, y: number, len: number, ang: number, fill: number): void {
  const cos = Math.cos(ang);
  const sin = Math.sin(ang);
  const nx = -sin;
  const ny = cos;
  const w = len * 0.38;
  g.moveTo(x, y)
    .quadraticCurveTo(x + cos * len * 0.45 + nx * w, y + sin * len * 0.45 + ny * w, x + cos * len, y + sin * len)
    .quadraticCurveTo(x + cos * len * 0.45 - nx * w, y + sin * len * 0.45 - ny * w, x, y)
    .closePath()
    .fill(fill)
    .stroke({ width: 2, color: INK, join: 'round' });
}

/** 小雏菊/樱花。 */
function blossom(g: Graphics, x: number, y: number, r: number, petal: number, center: number): void {
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
    g.circle(x + Math.cos(a) * r, y + Math.sin(a) * r, r * 0.78).fill(petal);
  }
  g.circle(x, y, r * 0.56).fill(center);
}

/** 圆团树冠（青青草原风）。 */
function fluffyCanopy(g: Graphics, cx: number, cy: number, r: number): void {
  unionCircles(
    g,
    [
      [cx - r * 0.5, cy + r * 0.08, r * 0.64],
      [cx + r * 0.5, cy + r * 0.06, r * 0.66],
      [cx, cy - r * 0.32, r * 0.8],
    ],
    LEAF,
    { width: 2.2 },
  );
  g.circle(cx - r * 0.3, cy - r * 0.38, r * 0.3).fill(LEAF_LIGHT);
}

/** 在 (0,0)=土堆顶处画树：阶段 1-6。 */
function drawTree(g: Graphics, step: number): void {
  g.clear();
  const s = Math.max(1, Math.min(6, step));
  if (s <= 2) {
    const h = s === 1 ? 16 : 27;
    g.moveTo(0, 4).quadraticCurveTo(0, -h * 0.4, 0, -h).stroke({ width: 3.2, color: LEAF_DARK, cap: 'round' });
    if (s === 1) {
      leaf(g, 0, -h + 2, 11, Math.PI * 0.92 + 0.25, LEAF);
      leaf(g, 0, -h + 2, 11, -0.25, LEAF_LIGHT);
    } else {
      leaf(g, 0, -h + 6, 15, Math.PI * 0.62, LEAF);
      leaf(g, 0, -h + 6, 15, Math.PI * 0.38, LEAF_LIGHT);
      leaf(g, 0, -h - 2, 13, -0.55, LEAF_LIGHT);
      leaf(g, 0, -h - 2, 13, Math.PI + 0.55, LEAF);
      g.circle(0, -h - 12, 3.2).fill(BUTTER).stroke({ width: 1.5, color: INK });
    }
    return;
  }
  const grow = (s - 3) / 3;
  const trunkH = 40 + grow * 44;
  const trunkW = 8 + grow * 2;
  const r = 27 + grow * 11;
  g.moveTo(-trunkW * 0.8, 4)
    .quadraticCurveTo(-trunkW * 0.55, -trunkH * 0.4, -trunkW * 0.42, -trunkH)
    .lineTo(trunkW * 0.42, -trunkH)
    .quadraticCurveTo(trunkW * 0.55, -trunkH * 0.4, trunkW * 0.8, 4)
    .closePath()
    .fill(WOOD_DARK)
    .stroke({ width: 2.5, color: INK, join: 'round' });
  const cy = -trunkH - r * 0.36;
  fluffyCanopy(g, 0, cy, r);
  if (s >= 4) {
    for (const [bx, by] of [
      [-r * 0.66, cy - r * 0.06],
      [r * 0.66, cy + r * 0.1],
    ] as const) {
      g.circle(bx, by, 3.6).fill(TOMATO);
    }
  }
  if (s >= 5) {
    for (const [fx, fy, fr] of [
      [-r * 0.26, cy - r * 0.42, 4.4],
      [r * 0.58, cy - r * 0.26, 4.2],
      [-r * 0.56, cy + r * 0.28, 4.2],
    ] as const) {
      blossom(g, fx, fy, fr, 0xfff8f0, BUTTER);
    }
  }
  if (s >= 6) {
    for (const [fx, fy] of [
      [-r * 0.5, cy + r * 0.36],
      [r * 0.42, cy + r * 0.3],
      [r * 0.05, cy - r * 0.52],
      [-r * 0.66, cy - r * 0.06],
    ] as const) {
      g.circle(fx, fy, 6).fill(BUTTER).stroke({ width: 2, color: INK });
    }
  }
}

export function createDesks(hooks: DesksHooks): Desks {
  const view = new Container();
  view.sortableChildren = true;
  const pits = new Container();
  const pitsG = new Graphics();
  pits.zIndex = 1;
  pits.addChild(pitsG);
  view.addChild(pits);
  const live = new Map<string, Desk>();

  /** 空坑：淡色草地虚位 + 小雏菊点缀（常驻 2×4，第三排按需）。 */
  const drawPits = (occupied: Set<number>, count: number): void => {
    pitsG.clear();
    const shownRows = Math.min(3, Math.max(DESKS.pitRows, Math.ceil(Math.min(count, MAX_DESKS) / DESKS.cols)));
    const total = Math.min(MAX_DESKS, shownRows * DESKS.cols);
    for (let i = 0; i < total; i++) {
      if (occupied.has(i)) continue;
      const at = pitAt(i);
      pitsG.ellipse(at.x, at.by - 4, 96, 19).fill({ color: GRASS_LIGHT, alpha: 0.4 }).stroke({ width: 2, color: CREAM, alpha: 0.5 });
    }
  };

  const make = (data: CrateView, slot: number): Desk => {
    const node = new Container();
    const at = pitAt(slot);
    const g = new Graphics();

    // ── 花圃边：沙色外圈 + 暖棕土堆（大色块，无碎点/碎草）──
    softShadow(g, 0, 5, 92, 16, 0.16);
    g.ellipse(0, 1, 108, 21).fill(PATH).stroke({ width: 2.3, color: INK });
    g.ellipse(0, -4, 84, 20).fill(0xb07a50).stroke({ width: 2.4, color: INK });
    g.ellipse(-18, -10, 38, 8).fill(0xc99a6c);

    // ── 需求之树 ──
    const plant = new Graphics();
    plant.position.set(0, MTOP);
    drawTree(plant, data.step);

    // ── 暖木旗杆 + 小彩旗 + 奶油阶段牌 + 小花灯 ──
    const flagPole = new Graphics();
    flagPole.roundRect(124, -146, 5, 148, 2.5).fill(WOOD).stroke({ width: 2, color: INK });
    const flag = new Graphics();
    flag.poly([0, 0, 28, 4, 21, 9, 28, 15, 0, 13]).fill(0xffffff).stroke({ width: 2, color: INK, join: 'round' });
    flag.position.set(128, -142);
    const sign = new Graphics();
    sign.roundRect(96, -118, 62, 22, 9).fill(CREAM).stroke({ width: 2, color: INK });
    const stage = centered(requirementStageLabel(data.stage as never), 10, { color: WOOD_DARK, weight: '800' });
    stage.position.set(127, -107);
    const glow = new Graphics();
    glow.circle(112, -66, 16).fill({ color: BUTTER, alpha: 0.3 });
    const lantern = new Graphics();
    lantern.moveTo(124, -82).lineTo(112, -76).stroke({ width: 2, color: WOOD_DARK });
    lantern.circle(112, -66, 8.5).fill(CREAM).stroke({ width: 2, color: INK });
    lantern.circle(112, -66, 4).fill(BUTTER);

    const stamp = new Graphics();
    stamp.circle(58, -26, 13.5).fill(LEAF).stroke({ width: 2.2, color: INK });
    stamp.moveTo(53, -26).lineTo(57, -21).lineTo(64, -31).stroke({ width: 2.8, color: CREAM, cap: 'round', join: 'round' });
    stamp.visible = false;

    const storeBtn = new Container();
    const btnBg = new Graphics();
    btnBg.roundRect(-36, -15, 72, 28, 14).fill(CREAM).stroke({ width: 2.2, color: INK });
    const btnLabel = centered('入仓', 11.5, { color: WOOD_DARK, weight: '800' });
    btnLabel.position.set(0, -1);
    storeBtn.addChild(btnBg, btnLabel);
    storeBtn.position.set(0, -196);
    storeBtn.eventMode = 'static';
    storeBtn.cursor = 'pointer';
    storeBtn.hitArea = new Rectangle(-40, -17, 80, 32);
    storeBtn.on('pointertap', (event) => {
      event.stopPropagation();
      if (!hooks.swallowed()) hooks.archive(data.req);
    });

    node.addChild(g, plant, flagPole, flag, sign, stage, glow, lantern, stamp, storeBtn);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = new Rectangle(-120, -240, 280, 268);
    node.on('pointertap', () => {
      if (!hooks.swallowed()) hooks.openDossier(data.req);
    });

    const desk: Desk = {
      req: data.req,
      view: node,
      plant,
      storeBtn,
      stamp,
      flag,
      sign,
      stage,
      lantern,
      glow,
      working: data.working,
      done: data.done,
      step: data.step,
      grow: 0.4,
      slot,
      dying: -1,
    };

    node.position.set(at.x, at.by);
    node.zIndex = at.by;
    return desk;
  };

  const setDesks = (list: CrateView[]): void => {
    const onLine = list.filter((data) => data.station !== 'store');
    const seen = new Set<string>();
    const occupied = new Set<number>();
    onLine.forEach((data, index) => {
      seen.add(data.req);
      occupied.add(index);
      let desk = live.get(data.req);
      if (!desk) {
        desk = make(data, index);
        live.set(data.req, desk);
        view.addChild(desk.view);
      }
      desk.slot = index;
      const at = pitAt(index);
      desk.view.position.set(at.x, at.by);
      desk.view.zIndex = at.by;
      desk.working = data.working;
      const label = requirementStageLabel(data.stage as never);
      if (desk.stage.text !== label) desk.stage.text = label;
      if (desk.step !== data.step) {
        desk.step = data.step;
        drawTree(desk.plant, desk.step);
        desk.grow = 0.5;
        hooks.puff(desk.view.position.x + 18, desk.view.position.y - 96, 5);
      }
      desk.done = data.done;
      desk.sign.tint = data.done ? 0xf0f7dc : 0xffffff;
      desk.flag.tint = data.done ? 0x8ad97c : data.color;
      desk.stamp.visible = data.done;
      desk.storeBtn.visible = data.done;
    });
    drawPits(occupied, onLine.length);
    for (const [req, desk] of live) {
      if (!seen.has(req) && desk.dying < 0) desk.dying = 0.35;
    }
  };

  return {
    view,
    tick: (dt, t) => {
      for (const desk of live.values()) {
        if (desk.dying >= 0) {
          desk.dying -= dt;
          desk.view.alpha = Math.max(0, desk.dying / 0.35);
          if (desk.dying <= 0) {
            view.removeChild(desk.view);
            desk.view.destroy({ children: true });
            live.delete(desk.req);
          }
          continue;
        }
        desk.plant.rotation = Math.sin(t * (desk.working ? 3.1 : 1.7) + desk.slot * 1.7) * (desk.working ? 0.045 : 0.022);
        if (desk.grow > 0) {
          desk.grow = Math.max(0, desk.grow - dt);
          const p = 1 - desk.grow / 0.5;
          desk.plant.scale.set(1 + Math.sin(Math.min(1, p) * Math.PI) * 0.13);
        } else {
          desk.plant.scale.set(1);
        }
        if (desk.storeBtn.visible) {
          desk.storeBtn.scale.set(1 + Math.sin(t * 2.2) * 0.05);
        }
        desk.lantern.alpha = desk.done ? 1 : desk.working ? 0.86 + Math.abs(Math.sin(t * 2.4)) * 0.14 : 0.55;
        desk.glow.alpha = desk.done ? 0.3 : desk.working ? 0.26 + Math.abs(Math.sin(t * 2.4)) * 0.18 : 0.1;
        desk.flag.rotation = Math.sin(t * 2.6 + (desk.slot % 4)) * 0.09;
      }
    },
    setDesks,
  };
}
