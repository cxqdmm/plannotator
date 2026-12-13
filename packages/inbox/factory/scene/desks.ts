/**
 * 园圃 · 需求树圃（owner 2026-12-12「办公桌改园圃种树：需求=树，干活=浇水施肥」）:
 * 一个土堆 = 一张在線工单的需求之树，坑位固定（layout.pitAt），树圃按读书序落坑、离场补洞。
 * 空坑画淡色土圃地贴（标准 2×4=8 常驻，第三排按需现形）；需求木牌立在圃边（crates 画），
 * 树按阶段长个：design=破土芽 → dev=小树 → qa=孕蕾 → code-review=开花 → done=金果满枝；
 * 完工盖金印章 + 亮「入仓」；园丁围着树浇水施肥（workers 画）。点树圃 = 打开这张单的档案。
 */
import { Container, Graphics, Rectangle, type Text } from 'pixi.js';
import { INK, blob, centered, softShadow } from './art';
import { DESKS, MAX_DESKS, pitAt } from './layout';
import { type CrateView } from '../model';
import { requirementStageLabel } from '@plannotator/core/requirements-types';

interface Desk {
  req: string;
  view: Container;
  /** 需求之树（相对土堆顶画，阶段变了整株重绘）。 */
  plant: Graphics;
  /** 完工才现形的「入仓」贴纸按钮。 */
  storeBtn: Container;
  /** 完工金印章。 */
  stamp: Graphics;
  /** 旗杆组：小旗（需求色/完工染绿）+ 阶段小牌 + 状态灯笼（独立一根,圃右后方）。 */
  flag: Graphics;
  sign: Graphics;
  stage: Text;
  lantern: Graphics;
  glow: Graphics;
  working: boolean;
  done: boolean;
  /** 当前阶段（1..6）；变了就重绘树 + 成长弹跳。 */
  step: number;
  /** 成长弹跳的剩余时长（<=0 不弹）。 */
  grow: number;
  /** 自己占的坑位（读书序）；补洞时换坑。 */
  slot: number;
  dying: number;
}

export interface DesksHooks {
  openDossier: (req: string) => void;
  /** 点完工树旁的「入仓」按钮（owner 2026-12-11「桌旁加入仓按钮,已完成的才能入仓」）。 */
  archive: (req: string) => void;
  /** 阶段推进时在树冠扬一把土屑（world 接 fx.puff）。 */
  puff: (x: number, y: number, count?: number) => void;
  swallowed: () => boolean;
}

export interface Desks {
  view: Container;
  tick: (dt: number, t: number) => void;
  setDesks: (list: CrateView[]) => void;
}

const SOIL = 0xa8845c;
const SOIL_DARK = 0x8a6a4a;
const SOIL_TOP = 0xb8966c;
/** 土堆顶（树根的 y）。 */
const MTOP = -26;

/** 在 (0,0)=土堆顶处画树：阶段 1-2 是芽/苗，3 起是木干+树冠，越往后越高越大。 */
function drawTree(g: Graphics, step: number): void {
  g.clear();
  const s = Math.max(1, Math.min(6, step));
  if (s <= 2) {
    // 破土的芽（design）/ 展叶的苗（design-review）
    const h = s === 1 ? 16 : 28;
    g.moveTo(0, 2).lineTo(0, -h).stroke({ width: 2.6, color: 0x4d8a3f, cap: 'round' });
    if (s === 1) {
      g.ellipse(-6, -h - 1, 6, 3.6).fill(0x6fbf5a).stroke({ width: 1.8, color: INK });
      g.ellipse(6, -h - 1, 6, 3.6).fill(0x6fbf5a).stroke({ width: 1.8, color: INK });
    } else {
      g.ellipse(-9, -h + 3, 7, 4.2).fill(0x6fbf5a).stroke({ width: 1.8, color: INK });
      g.ellipse(9, -h + 3, 7, 4.2).fill(0x6fbf5a).stroke({ width: 1.8, color: INK });
      g.ellipse(-6, -h - 5, 6, 3.8).fill(0x5ea24e).stroke({ width: 1.8, color: INK });
      g.ellipse(6, -h - 5, 6, 3.8).fill(0x5ea24e).stroke({ width: 1.8, color: INK });
    }
    return;
  }
  const grow = (s - 3) / 3; // dev→done 0..1
  const trunkH = 40 + grow * 48;
  const trunkW = 6 + grow * 3;
  const r = 20 + grow * 16;
  // 树干 + 一根小枝
  g.roundRect(-trunkW / 2, -trunkH, trunkW, trunkH + 4, 2).fill(0x8a6a4a).stroke({ width: 2.4, color: INK });
  g.moveTo(0, -trunkH + 8).lineTo(trunkW * 1.7, -trunkH - 10).stroke({ width: 2, color: 0x8a6a4a, cap: 'round' });
  // 树冠
  blob(
    g,
    [
      [-r * 0.55, -trunkH - r * 0.35, r * 0.62],
      [r * 0.55, -trunkH - r * 0.42, r * 0.66],
      [0, -trunkH - r * 0.92, r * 0.72],
    ],
    0x5ea24e,
  );
  const cy = -trunkH - r * 0.5;
  // 孕蕾（qa 起）
  if (s >= 4) {
    for (const [bx, by] of [
      [-r * 0.7, cy - r * 0.2],
      [r * 0.75, cy + r * 0.05],
      [r * 0.1, cy - r * 0.78],
    ] as const) {
      g.circle(bx, by, 3.4).fill(0xff9fb2).stroke({ width: 1.6, color: INK });
    }
  }
  // 开花（code-review 起）：五瓣小白花
  if (s >= 5) {
    for (const [fx, fy] of [
      [-r * 0.25, cy - r * 0.45],
      [r * 0.55, cy - r * 0.35],
      [-r * 0.6, cy + r * 0.3],
      [r * 0.15, cy + r * 0.42],
    ] as const) {
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        g.circle(fx + Math.cos(a) * 4, fy + Math.sin(a) * 4, 2.6).fill(0xfffdf5).stroke({ width: 1.2, color: INK });
      }
      g.circle(fx, fy, 2.2).fill(0xffd166);
    }
  }
  // 结金果（done）：金果满枝
  if (s >= 6) {
    for (const [fx, fy] of [
      [-r * 0.5, cy + r * 0.38],
      [r * 0.42, cy + r * 0.32],
      [r * 0.05, cy - r * 0.55],
      [-r * 0.72, cy - r * 0.08],
      [r * 0.72, cy - r * 0.14],
    ] as const) {
      g.circle(fx, fy + 2, 5).fill(0xffd166).stroke({ width: 1.8, color: INK });
      g.circle(fx - 1.4, fy + 0.6, 1.3).fill({ color: 0xfff3b0, alpha: 0.9 });
    }
  }
}

export function createDesks(hooks: DesksHooks): Desks {
  const view = new Container();
  view.sortableChildren = true;
  // 坑位地贴压在最底下（树圃 zIndex = 基线 y）。只画几何，不标序号（owner 2026-12-11）。
  const pits = new Container();
  const pitsG = new Graphics();
  pits.zIndex = 1;
  pits.addChild(pitsG);
  view.addChild(pits);
  const live = new Map<string, Desk>();

  /** 空坑土圃地贴：常驻 2×4=8，第三排按需（有单占到就现形下一整排）。 */
  const drawPits = (occupied: Set<number>, count: number): void => {
    // 重画几何；编号文字摘旧换新（pitsG 常驻，绝不能销毁）。
    pitsG.clear();
    for (const child of [...pits.children]) {
      if (child !== pitsG) {
        pits.removeChild(child);
        child.destroy({ children: true });
      }
    }
    const shownRows = Math.min(3, Math.max(DESKS.pitRows, Math.ceil(Math.min(count, MAX_DESKS) / DESKS.cols)));
    const total = Math.min(MAX_DESKS, shownRows * DESKS.cols);
    for (let i = 0; i < total; i++) {
      if (occupied.has(i)) continue;
      const at = pitAt(i);
      pitsG.ellipse(at.x, at.by - 6, 88, 17).fill({ color: SOIL_DARK, alpha: 0.1 }).stroke({ width: 2, color: SOIL_DARK, alpha: 0.28 });
      pitsG.moveTo(at.x - 52, at.by - 8).lineTo(at.x - 20, at.by - 12).stroke({ width: 1.6, color: SOIL_DARK, alpha: 0.3 });
      pitsG.moveTo(at.x + 16, at.by - 4).lineTo(at.x + 52, at.by - 8).stroke({ width: 1.6, color: SOIL_DARK, alpha: 0.3 });
    }
  };

  const make = (data: CrateView, slot: number): Desk => {
    const node = new Container();
    const at = pitAt(slot);
    const g = new Graphics();
    const accent = data.color;
    // ── 花圃色圈（原需求色地垫的园圃版）:需求色低饱和圈出这块圃的身份 ──
    g.ellipse(0, 2, 100, 18).fill({ color: accent, alpha: 0.15 }).stroke({ width: 2, color: INK, alpha: 0.22 });
    // ── 土堆本体 ──
    softShadow(g, 0, 5, 86, 14, 0.2);
    g.ellipse(0, -6, 84, 22).fill(SOIL).stroke({ width: 3, color: INK });
    g.ellipse(-18, -12, 42, 11).fill(SOIL_TOP);
    g.ellipse(30, -2, 34, 8).fill({ color: SOIL_DARK, alpha: 0.35 });
    for (const [sx, sy] of [
      [-52, 2],
      [-8, 6],
      [44, 4],
      [12, -14],
      [-32, -8],
    ] as const) {
      g.circle(sx, sy, 1.8).fill({ color: SOIL_DARK, alpha: 0.5 });
    }
    // 基部草丛
    for (const [gx, s] of [
      [-78, 1],
      [72, 0.85],
      [-58, 0.7],
      [88, 0.7],
    ] as const) {
      for (const [dx, h] of [
        [-3, 7],
        [0, 9],
        [3, 6],
      ] as const) {
        g.moveTo(gx + dx * s, 2).lineTo(gx + dx * s + 1, 2 - h * s).stroke({ width: 1.8, color: 0x6fbf5a, cap: 'round' });
      }
    }

    // ── 需求之树（树根在土堆顶，风吹轻摆，阶段推进整株重绘）──
    const plant = new Graphics();
    plant.position.set(0, MTOP);
    drawTree(plant, data.step);

    // ── 旗杆（独立一根,圃右后方,owner 2026-12-12「旗子与需求牌分离」）:
    // 顶端小旗（需求色/完工染绿）+ 旗下阶段小牌 + 杆侧状态灯笼 ──
    const flagPole = new Graphics();
    flagPole.roundRect(126, -144, 3.5, 144, 1.5).fill(0x9c7a4e).stroke({ width: 1.8, color: INK });
    const flag = new Graphics();
    flag.moveTo(0, 0).lineTo(22, 5).lineTo(0, 12).closePath().fill(0xffffff).stroke({ width: 2, color: INK, join: 'round' });
    flag.tint = accent;
    flag.position.set(127, -136);
    // 阶段小牌（完工染绿）
    const sign = new Graphics();
    sign.roundRect(102, -112, 52, 20, 4).fill(0xfffdf5).stroke({ width: 2.4, color: INK });
    sign.circle(128, -112, 2).fill(0x9c7a4e);
    const stage = centered(requirementStageLabel(data.stage as never), 10, { color: 0x2b3440, weight: '800' });
    stage.position.set(128, -102);
    // 状态灯笼：干活呼吸亮 / 完工常亮 / 空闲暗（原台灯的园圃版）
    const glow = new Graphics();
    glow.circle(116, -66, 15).fill({ color: 0xffd166, alpha: 0.32 });
    const lantern = new Graphics();
    lantern.moveTo(126, -80).lineTo(116, -74).stroke({ width: 2, color: INK, cap: 'round' });
    lantern.roundRect(111, -74, 10, 12, 3).fill(0xfff3b0).stroke({ width: 2, color: INK });
    lantern.roundRect(113, -76, 6, 3, 1.5).fill(0x9c7a4e);

    // ── 完工金印章（完工才现形，盖在土堆前坡）──
    const stamp = new Graphics();
    stamp.circle(0, 0, 13).fill(0xffd166).stroke({ width: 2.6, color: INK });
    stamp.moveTo(-5, 0).lineTo(-1, 5).lineTo(6, -5).stroke({ width: 3, color: 0x2b3440, cap: 'round', join: 'round' });
    stamp.position.set(58, -26);
    stamp.visible = false;

    // 入仓按钮（完工才现形，悬在树顶上方）。
    const storeBtn = new Container();
    const btnBg = new Graphics();
    btnBg.roundRect(-34, -14, 68, 26, 13).fill(0xffb020).stroke({ width: 2.5, color: INK });
    const btnIcon = new Graphics();
    btnIcon.roundRect(-26, -7, 13, 11, 2.5).fill(0xfffdf5).stroke({ width: 2, color: INK });
    btnIcon.moveTo(-26, -2.5).lineTo(-13, -2.5).stroke({ width: 1.5, color: INK });
    btnIcon.moveTo(-22.5, -7).lineTo(-16.5, -7).lineTo(-19.5, -11).closePath().fill(0xfffdf5).stroke({ width: 1.5, color: INK, join: 'round' });
    const btnLabel = centered('入仓', 11.5, { color: 0x2b3440, weight: '800' });
    btnLabel.position.set(7, 0);
    storeBtn.addChild(btnBg, btnIcon, btnLabel);
    storeBtn.position.set(0, -192);
    storeBtn.eventMode = 'static';
    storeBtn.cursor = 'pointer';
    storeBtn.hitArea = new Rectangle(-36, -16, 72, 30);
    storeBtn.on('pointertap', (event) => {
      event.stopPropagation();
      if (!hooks.swallowed()) hooks.archive(data.req);
    });

    node.addChild(g, plant, flagPole, flag, sign, stage, glow, lantern, stamp, storeBtn);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    // 命中区盖住树冠顶、右后旗杆顶与入仓钮（-218）；需求木牌在 crates 层有自己的命中区。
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
      // 补洞：离场把它后面的单往前挪，树圃平滑跳去新坑。
      desk.slot = index;
      const at = pitAt(index);
      desk.view.position.set(at.x, at.by);
      desk.view.zIndex = at.by;
      desk.working = data.working;
      const label = requirementStageLabel(data.stage as never);
      if (desk.stage.text !== label) desk.stage.text = label;
      // 阶段推进：整株重绘 + 成长弹跳 + 扬一把土屑。
      if (desk.step !== data.step) {
        desk.step = data.step;
        drawTree(desk.plant, desk.step);
        desk.grow = 0.5;
        hooks.puff(desk.view.position.x + 18, desk.view.position.y - 96, 5);
      }
      // 完工：入仓按钮现形、金印章盖上，树上金果满枝（drawTree 里 step=6 画）；
      // 旗染绿、阶段牌染绿。
      desk.done = data.done;
      desk.sign.tint = data.done ? 0xbfe8b0 : 0xffffff;
      desk.flag.tint = data.done ? 0x2fd576 : data.color;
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
        // 树摆：干活时风更欢（园丁围着浇水，树也精神）。
        desk.plant.rotation = Math.sin(t * (desk.working ? 3.1 : 1.7) + desk.slot * 1.7) * (desk.working ? 0.045 : 0.022);
        if (desk.grow > 0) {
          desk.grow = Math.max(0, desk.grow - dt);
          const p = 1 - desk.grow / 0.5;
          desk.plant.scale.set(1 + Math.sin(Math.min(1, p) * Math.PI) * 0.13);
        } else {
          desk.plant.scale.set(1);
        }
        // 入仓按钮:完工树专属,轻轻呼吸引人点。
        if (desk.storeBtn.visible) {
          desk.storeBtn.scale.set(1 + Math.sin(t * 2.2) * 0.05);
        }
        // 状态灯笼：完工常亮；干活呼吸；空闲暗。小旗迎风轻摆。
        desk.lantern.alpha = desk.done ? 1 : desk.working ? 0.85 + Math.abs(Math.sin(t * 2.4)) * 0.15 : 0.45;
        desk.glow.alpha = desk.done ? 0.26 : desk.working ? 0.3 + Math.abs(Math.sin(t * 2.4)) * 0.2 : 0.08;
        desk.flag.rotation = Math.sin(t * 2.6 + (desk.slot % 4)) * 0.09;
      }
    },
    setDesks,
  };
}
