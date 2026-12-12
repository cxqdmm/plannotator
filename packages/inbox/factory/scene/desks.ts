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
  /** 需求色小旗（完工染绿）。 */
  flag: Graphics;
  /** 完工金印章。 */
  stamp: Graphics;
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
    const accent = data.color;
    // ── 地垫（owner 2026-12-12 美术升级「每桌一个颜色身份」）:需求色低饱和毡垫 ──
    g.roundRect(-DESK_W / 2 - 16, -4, DESK_W + 32, 22, 11)
      .fill({ color: accent, alpha: 0.2 })
      .stroke({ width: 2, color: INK, alpha: 0.28 });
    // ── 桌腿（前后四条）+ 横撑 ──
    for (const x of [-DESK_W / 2 + 16, DESK_W / 2 - 16]) {
      g.roundRect(x - 5, -26, 10, 30, 4).fill(shade(WOOD, -0.28)).stroke({ width: 2.2, color: INK });
    }
    g.roundRect(-DESK_W / 2 + 14, -12, DESK_W - 28, 5, 2.5).fill(shade(WOOD, -0.34)).stroke({ width: 1.6, color: INK });
    softShadow(g, 4, 6, DESK_W / 2 + 8, 10, 0.2);
    // ── 桌身：圆角柜体 + 出檐台面（厚实感） ──
    block(g, 0, 0, DESK_W - 18, DESK_FRONT_H + 6, 26, WOOD, WOOD_TOP, 10);
    // 台面出檐（比柜体宽一圈,影子压在柜体上）。
    g.roundRect(-DESK_W / 2 - 5, TOP - 7, DESK_W + 10, 11, 5).fill(WOOD_TOP).stroke({ width: 2.6, color: INK });
    g.roundRect(-DESK_W / 2 - 5, TOP + 1, DESK_W + 10, 3, 1.5).fill(shade(WOOD, -0.22));
    // 台面木纹。
    for (const dy of [TOP - 12, TOP - 17]) {
      g.moveTo(-DESK_W / 2 + 12, dy).lineTo(DESK_W / 2 - 12, dy).stroke({ width: 1.4, color: shade(WOOD_TOP, 0.18), alpha: 0.8 });
    }
    // 正面两只抽屉 + 金属拉手。
    for (const x of [-DESK_W / 2 + 26, DESK_W / 2 - 86]) {
      g.roundRect(x, -32, 60, 14, 5).fill(shade(WOOD, -0.12)).stroke({ width: 2, color: INK });
      g.roundRect(x + 22, -27, 16, 4, 2).fill(0x7c8794).stroke({ width: 1.4, color: INK });
    }
    // 抽屉下的圆铆钉。
    for (const x of [-DESK_W / 2 + 18, DESK_W / 2 - 18]) g.circle(x, -8, 2.2).fill({ color: 0x2b3440, alpha: 0.5 });

    // ── 桌面道具四件套（固定):盆栽 · 纸堆 · 马克杯 · 工具箱 ──
    // 盆栽（左端）。
    g.poly([-104, TOP - 2, -88, TOP - 2, -92, TOP - 17, -100, TOP - 17]).fill(0xd98a5a).stroke({ width: 2.2, color: INK, join: 'round' });
    g.roundRect(-106, TOP - 6, 20, 5, 2).fill(0xc97747).stroke({ width: 2, color: INK });
    g.circle(-97, TOP - 22, 6).fill(0x5ea24e).stroke({ width: 2, color: INK });
    g.circle(-101, TOP - 18, 4.5).fill(0x6fbf5a).stroke({ width: 2, color: INK });
    g.circle(-93, TOP - 18, 4.5).fill(0x5ea24e).stroke({ width: 2, color: INK });
    // 纸堆。
    g.roundRect(-72, TOP - 6, 30, 6, 1.5).fill(0xfffdf5).stroke({ width: 1.8, color: INK });
    g.roundRect(-69, TOP - 11, 28, 6, 1.5).fill(0xf1ead8).stroke({ width: 1.8, color: INK });
    g.moveTo(-64, TOP - 8).lineTo(-48, TOP - 8).stroke({ width: 1.2, color: 0x9cc9f0 });
    // 马克杯（出活时冒热气）。
    g.roundRect(-32, TOP - 14, 14, 14, 3).fill(0xfffdf5).stroke({ width: 2, color: INK });
    g.circle(-17, TOP - 7, 4).stroke({ width: 2, color: INK });
    g.moveTo(-29, TOP - 11).lineTo(-21, TOP - 11).stroke({ width: 1.6, color: 0x9cc9f0 });
    // 工具箱（右端,红顶）。
    g.roundRect(40, TOP - 18, 56, 18, 4).fill(0xc9705c).stroke({ width: 2.4, color: INK });
    g.roundRect(40, TOP - 18, 56, 6, 3).fill(0xe08a76).stroke({ width: 2, color: INK });
    g.roundRect(60, TOP - 26, 16, 9, 3).stroke({ width: 2.2, color: INK });
    g.roundRect(63, TOP - 12, 10, 4, 1.5).fill(0x7c8794).stroke({ width: 1.4, color: INK });
    // 地上的小刨花（减少,留两片）。
    for (const [sx, sy, ss] of [[-72, 10, 1], [58, 11, 0.85]] as const) {
      g.ellipse(sx, sy, 5 * ss, 1.8 * ss).fill(0xdcb98a).stroke({ width: 1.4, color: INK });
      g.ellipse(sx + 8 * ss, sy + 2, 3.5 * ss, 1.4 * ss).fill(0xe8cfa5).stroke({ width: 1.4, color: INK });
    }
    // ── 台灯（左后,工作时光亮）──
    const glow = new Graphics();
    glow.circle(-84, TOP - 40, 15).fill({ color: 0xffd166, alpha: 0.32 });
    const lamp = new Graphics();
    lamp.roundRect(-112, TOP - 4, 12, 5, 2).fill(0x59636f).stroke({ width: 2, color: INK });
    lamp.moveTo(-106, TOP - 4).lineTo(-98, TOP - 30).stroke({ width: 2.6, color: 0x59636f, cap: 'round' });
    lamp.moveTo(-98, TOP - 30).lineTo(-86, TOP - 34).stroke({ width: 2.6, color: 0x59636f, cap: 'round' });
    lamp.poly([-94, TOP - 36, -78, TOP - 36, -82, TOP - 46, -90, TOP - 46]).fill(0x59636f).stroke({ width: 2, color: INK, join: 'round' });
    lamp.circle(-86, TOP - 34, 4.5).fill(0xfff3b0);
    // ── 阶段小牌（完工染绿）──
    const sign = new Graphics();
    sign.roundRect(96, TOP - 46, 52, 20, 4).fill(0xfffdf5).stroke({ width: 2.4, color: INK });
    sign.circle(122, TOP - 46, 2).fill(0x59636f);
    const stage = centered(requirementStageLabel(data.stage as never), 10, { color: 0x2b3440, weight: '800' });
    stage.position.set(122, TOP - 36);
    // ── 小三角旗（需求色;完工变绿飘）──
    const flag = new Graphics();
    flag.moveTo(0, 0).lineTo(22, 5).lineTo(0, 12).closePath().fill(0xffffff).stroke({ width: 2, color: INK, join: 'round' });
    flag.tint = accent;
    flag.position.set(DESK_W / 2 + 2, TOP - 64);
    const flagPole = new Graphics();
    flagPole.roundRect(DESK_W / 2, TOP - 70, 3.5, 70, 1.5).fill(0x59636f).stroke({ width: 1.8, color: INK });
    // ── 完工金印章（完工才现形）──
    const stamp = new Graphics();
    stamp.circle(0, 0, 13).fill(0xffd166).stroke({ width: 2.6, color: INK });
    stamp.moveTo(-5, 0).lineTo(-1, 5).lineTo(6, -5).stroke({ width: 3, color: 0x2b3440, cap: 'round', join: 'round' });
    stamp.position.set(-4, TOP - 54);
    stamp.visible = false;
    // 热气（出活时从杯口升起）。
    const steam = new Graphics();
    // 入仓按钮（完工才现形）。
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
    storeBtn.position.set(DESK_W / 2 - 6, TOP - 88);
    storeBtn.eventMode = 'static';
    storeBtn.cursor = 'pointer';
    storeBtn.hitArea = new Rectangle(-36, -16, 72, 30);
    storeBtn.on('pointertap', (event) => {
      event.stopPropagation();
      if (!hooks.swallowed()) hooks.archive(data.req);
    });

    node.addChild(g, glow, lamp, flagPole, flag, sign, stage, stamp, steam, storeBtn);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    // 命中区盖住旗杆与入仓钮（TOP-88）：Pixi hitArea 外的子树收不到点击。
    node.hitArea = new Rectangle(-DESK_W / 2 - 18, -DESK_FRONT_H - 24 - 124, DESK_W + 36, DESK_FRONT_H + 24 + 148);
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
      flag,
      stamp,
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
      desk.flag.tint = data.done ? 0x2fd576 : data.color;
      desk.stamp.visible = data.done;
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
        // 小旗迎风轻摆。
        desk.flag.rotation = Math.sin(t * 2.6 + (desk.slot % 4)) * 0.09;
        // 入仓按钮:完工桌专属,轻轻呼吸引人点。
        if (desk.storeBtn.visible) {
          desk.storeBtn.scale.set(1 + Math.sin(t * 2.2) * 0.05);
        }
      }
    },
    setDesks,
  };
}
