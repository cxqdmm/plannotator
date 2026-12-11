/**
 * 数字化工厂 · 需求桌广场（owner 2026-12-11「一个需求一张桌子 → 桌阵坑位化」）:
 * 一张桌子 = 一张在線工单，坑位固定（layout.pitAt），桌子按读书序落坑、离场补洞。
 * 空坑画淡色地贴（标准 2×4=8 常驻，第三排按需现形）；桌上摆工单箱（crates 画）
 * 与阶段立牌，完工的单桌上亮绿灯 + 立牌染绿，等厂长入仓；桌边围着工人（workers 画）。
 * 点桌子 = 打开这张单的档案。
 */
import { Container, Graphics, Rectangle, type Text } from 'pixi.js';
import { INK, block, centered, shade, softShadow } from './art';
import { DESKS, DESK_FRONT_H, DESK_W, MAX_DESKS, pitAt } from './layout';
import { type CrateView } from '../model';
import { requirementStageLabel } from '@plannotator/core/requirements-types';

interface Desk {
  req: string;
  view: Container;
  stage: Text;
  sign: Graphics;
  lamp: Graphics;
  glow: Graphics;
  steam: Graphics;
  /** 完工才现形的「入仓」贴纸按钮。 */
  storeBtn: Container;
  working: boolean;
  done: boolean;
  /** 自己占的坑位（读书序）；补洞时换坑。 */
  slot: number;
  dying: number;
}

export interface DesksHooks {
  openDossier: (req: string) => void;
  /** 点完工桌旁的「入仓」按钮（owner 2026-12-11「桌旁加入仓按钮,已完成的才能入仓」）。 */
  archive: (req: string) => void;
  swallowed: () => boolean;
}

export interface Desks {
  view: Container;
  tick: (dt: number, t: number) => void;
  setDesks: (list: CrateView[]) => void;
}

const WOOD = 0xc9a27a;
const WOOD_TOP = 0xd9b98a;

export function createDesks(hooks: DesksHooks): Desks {
  const view = new Container();
  view.sortableChildren = true;
  // 坑位地贴压在最底下（桌 zIndex = 基线 y）。只画几何，不标序号（owner 2026-12-11）。
  const pits = new Container();
  const pitsG = new Graphics();
  pits.zIndex = 1;
  pits.addChild(pitsG);
  view.addChild(pits);
  const live = new Map<string, Desk>();

  /** 空坑地贴：常驻 2×4=8，第三排按需（有单占到就现形下一整排）。 */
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
      pitsG.roundRect(at.x - DESK_W / 2 - 6, at.by - DESK_FRONT_H - 26, DESK_W + 12, DESK_FRONT_H + 40, 14)
        .fill({ color: 0x2b3440, alpha: 0.045 })
        .stroke({ width: 2.5, color: 0x2b3440, alpha: 0.22 });
      pitsG.roundRect(at.x - DESK_W / 2 + 2, at.by - DESK_FRONT_H - 18, DESK_W - 4, 5, 2.5).fill({ color: 0x2b3440, alpha: 0.07 });
    }
  };

  const make = (data: CrateView, slot: number): Desk => {
    const node = new Container();
    const at = pitAt(slot);
    const g = new Graphics();
    // 坐标：桌面 TOP（顶面）、柜身正面高 DESK_FRONT_H。
    const TOP = -DESK_FRONT_H - 24;
    // 桌腿先画（压在桌面下面）。
    for (const x of [-DESK_W / 2 + 12, DESK_W / 2 - 12]) {
      g.roundRect(x - 5, -10, 10, 12, 3).fill(shade(WOOD, -0.2)).stroke({ width: 2, color: INK });
    }
    softShadow(g, 4, 4, DESK_W / 2, 10, 0.2);
    // 工作台柜体：厚实木台面 + 两只工具箱抽屉。
    block(g, 0, 0, DESK_W, DESK_FRONT_H, 24, WOOD, WOOD_TOP, 8);
    for (const dy of [TOP + 7, TOP + 15]) {
      g.moveTo(-DESK_W / 2 + 10, dy).lineTo(DESK_W / 2 - 10, dy).stroke({ width: 1.5, color: shade(WOOD, 0.2), alpha: 0.9 });
    }
    for (const x of [-DESK_W / 2 + 20, DESK_W / 2 - 76]) {
      g.roundRect(x, -31, 56, 12, 4).fill(shade(WOOD, -0.15)).stroke({ width: 2, color: INK });
      g.roundRect(x + 20, -27, 16, 3.5, 1.75).fill(INK);
    }
    // 工具挂板：立在工作台右后方,挂着锤子和扳手。
    g.roundRect(24, TOP - 64, 92, 64, 6).fill(0xf2e2c4).stroke({ width: 2.5, color: INK });
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 5; c++) g.circle(34 + c * 17, TOP - 57 + r * 10, 1.4).fill({ color: 0x2b3440, alpha: 0.16 });
    }
    // 挂板上的锤子（左）。
    g.roundRect(35, TOP - 58, 4, 20, 2).fill(0x8a6a4a).stroke({ width: 1.5, color: INK });
    g.roundRect(30, TOP - 62, 14, 7, 2).fill(0x7c8794).stroke({ width: 1.5, color: INK });
    // 挂板上的扳手（右）。
    g.circle(104, TOP - 52, 5.5).fill(0x7c8794).stroke({ width: 1.5, color: INK });
    g.circle(104, TOP - 52, 2.2).fill(0xf2e2c4);
    g.roundRect(102.5, TOP - 47, 3, 17, 1.5).fill(0x7c8794).stroke({ width: 1.5, color: INK });
    // 台钳：夹在左前桌沿。
    g.roundRect(-114, TOP - 5, 24, 13, 3).fill(0x59636f).stroke({ width: 2.5, color: INK });
    g.roundRect(-106, TOP - 16, 11, 12, 2).fill(0x7c8794).stroke({ width: 2, color: INK });
    g.moveTo(-118, TOP - 1).lineTo(-127, TOP + 6).stroke({ width: 2.5, color: INK, cap: 'round' });
    // 马克杯（出活时冒热气）,杯把朝右。
    g.roundRect(-66, TOP - 14, 14, 13, 3).fill(0xfffdf5).stroke({ width: 2, color: INK });
    g.circle(-51, TOP - 7.5, 4).stroke({ width: 2, color: INK });
    // 地上的木屑（可爱的小刨花）。
    for (const [sx, sy, ss] of [[-70, 3, 1], [-26, 5, 0.8], [64, 4, 0.9]] as const) {
      g.ellipse(sx, sy, 5 * ss, 1.8 * ss).fill(0xdcb98a).stroke({ width: 1.5, color: INK });
      g.ellipse(sx + 8 * ss, sy + 2, 3.5 * ss, 1.4 * ss).fill(0xe8cfa5).stroke({ width: 1.5, color: INK });
    }
    // 挂板上的夹灯（工作时光亮）。
    const glow = new Graphics();
    glow.circle(40, TOP - 50, 13).fill({ color: 0xffd166, alpha: 0.35 });
    const lamp = new Graphics();
    lamp.roundRect(20, TOP - 72, 10, 8, 2).fill(0x59636f).stroke({ width: 2, color: INK });
    lamp.moveTo(25, TOP - 68).lineTo(38, TOP - 60).stroke({ width: 2.5, color: INK, cap: 'round' });
    lamp.poly([31, TOP - 62, 47, TOP - 62, 41, TOP - 53, 37, TOP - 53]).fill(0x59636f).stroke({ width: 2, color: INK, join: 'round' });
    lamp.circle(39, TOP - 54, 4.5).fill(0xfff3b0);
    // 阶段小牌：钉在挂板中间（完工时整块染绿）。
    const sign = new Graphics();
    sign.roundRect(48, TOP - 58, 46, 19, 4).fill(0xfffdf5).stroke({ width: 2.5, color: INK });
    sign.circle(71, TOP - 58, 2).fill(0x59636f);
    const stage = centered(requirementStageLabel(data.stage as never), 10, { color: 0x2b3440, weight: '800' });
    stage.position.set(71, TOP - 48.5);
    // 热气（出活时从杯口升起）。
    const steam = new Graphics();
    // 入仓按钮（owner 2026-12-11「桌旁加入仓」）:完工才现形的墨边贴纸,挂在挂板右上。
    const storeBtn = new Container();
    const btnBg = new Graphics();
    btnBg.roundRect(-34, -14, 68, 26, 13).fill(0xffb020).stroke({ width: 2.5, color: INK });
    // 小箱子图形 + 「入仓」两个字（owner 2026-12-11「箭头里要加入仓两个字」）。
    const btnIcon = new Graphics();
    btnIcon.roundRect(-26, -7, 13, 11, 2.5).fill(0xfffdf5).stroke({ width: 2, color: INK });
    btnIcon.moveTo(-26, -2.5).lineTo(-13, -2.5).stroke({ width: 1.5, color: INK });
    btnIcon.moveTo(-22.5, -7).lineTo(-16.5, -7).lineTo(-19.5, -11).closePath().fill(0xfffdf5).stroke({ width: 1.5, color: INK, join: 'round' });
    const btnLabel = centered('入仓', 11.5, { color: 0x2b3440, weight: '800' });
    btnLabel.position.set(7, 0);
    storeBtn.addChild(btnBg, btnIcon, btnLabel);
    storeBtn.position.set(DESK_W / 2 - 6, TOP - 74);
    storeBtn.eventMode = 'static';
    storeBtn.cursor = 'pointer';
    storeBtn.hitArea = new Rectangle(-36, -16, 72, 30);
    storeBtn.on('pointertap', (event) => {
      event.stopPropagation();
      if (!hooks.swallowed()) hooks.archive(data.req);
    });

    node.addChild(g, glow, lamp, sign, stage, steam, storeBtn);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    // hitArea 必须把挂板上的入仓按钮（TOP-74）整个包进来:Pixi 的 hitArea 不含子节点坐标会被剪掉点击。
    node.hitArea = new Rectangle(-DESK_W / 2 - 10, -DESK_FRONT_H - 24 - 92, DESK_W + 20, DESK_FRONT_H + 24 + 106);
    node.on('pointertap', () => {
      if (!hooks.swallowed()) hooks.openDossier(data.req);
    });

    const desk: Desk = {
      req: data.req,
      view: node,
      stage,
      sign,
      lamp,
      glow,
      steam,
      storeBtn,
      working: data.working,
      done: data.done,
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
      // 补洞：离场把它后面的单往前挪，桌子平滑跳去新坑。
      desk.slot = index;
      const at = pitAt(index);
      desk.view.position.set(at.x, at.by);
      desk.view.zIndex = at.by;
      desk.working = data.working;
      const label = requirementStageLabel(data.stage as never);
      if (desk.stage.text !== label) desk.stage.text = label;
      // 完工：立牌染绿，台灯常亮，入仓按钮现形。
      desk.done = data.done;
      desk.sign.tint = data.done ? 0xbfe8b0 : 0xffffff;
      desk.storeBtn.visible = data.done;
      // 状态灯：在出活就亮。
      desk.lamp.alpha = data.working ? 1 : 0.4;
      desk.glow.alpha = data.working ? 0.4 + Math.abs(Math.sin(Date.now() / 240)) * 0.2 : 0.1;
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
        // 完工：绿灯常亮；干活：工作灯呼吸； idle：灯暗。
        desk.lamp.alpha = desk.done ? 1 : desk.working ? 0.85 + Math.abs(Math.sin(t * 2.4)) * 0.15 : 0.4;
        desk.glow.alpha = desk.done ? 0.26 : desk.working ? 0.3 + Math.abs(Math.sin(t * 2.4)) * 0.2 : 0.08;
        // 热气：出活或完工时从马克杯口缓缓升起。
        desk.steam.clear();
        if (desk.working || desk.done) {
          for (let k = 0; k < 3; k++) {
            const p = (t * 0.6 + k / 3) % 1;
            desk.steam.circle(-59 + Math.sin((t + k) * 2.2) * 2.5, -DESK_FRONT_H - 24 - 16 - p * 18, 2 + p * 2.2)
              .fill({ color: 0xffffff, alpha: (1 - p) * 0.55 });
          }
        }
        // 入仓按钮:完工桌专属,轻轻呼吸引人点。
        if (desk.storeBtn.visible) {
          desk.storeBtn.scale.set(1 + Math.sin(t * 2.2) * 0.05);
        }
      }
    },
    setDesks,
  };
}
