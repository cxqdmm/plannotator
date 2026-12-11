/**
 * 数字化工厂 · 需求桌广场（owner 2026-12-11「一个需求一张桌子 → 桌阵坑位化」）:
 * 一张桌子 = 一张在線工单，坑位固定（layout.pitAt），桌子按读书序落坑、离场补洞。
 * 空坑画淡色地贴（标准 2×4=8 常驻，第三排按需现形）；桌上摆工单箱（crates 画）
 * 与阶段立牌，完工的单桌上亮绿灯 + 立牌染绿，等厂长入仓；桌边围着工人（workers 画）。
 * 点桌子 = 打开这张单的档案。
 */
import { Container, Graphics, Rectangle, type Text } from 'pixi.js';
import { INK, block, centered, plate, shade, softShadow } from './art';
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
  working: boolean;
  done: boolean;
  /** 自己占的坑位（读书序）；补洞时换坑。 */
  slot: number;
  dying: number;
}

export interface DesksHooks {
  openDossier: (req: string) => void;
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
  // 坑位地贴压在最底下（桌 zIndex = 基线 y ≈ 486+）。坑位编号文字要挂 Container
  // （Pixi 纪律：Graphics 不带孩子），几何和文字分两个物件。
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
      const num = centered(String(i + 1), 12, { color: 0x2b3440 });
      num.alpha = 0.3;
      num.position.set(at.x, at.by + 12);
      pits.addChild(num);
    }
  };

  const make = (data: CrateView, slot: number): Desk => {
    const node = new Container();
    const at = pitAt(slot);
    const g = new Graphics();
    // 桌腿先画（压在桌面下面）。
    for (const x of [-DESK_W / 2 + 12, DESK_W / 2 - 12]) {
      g.roundRect(x - 5, -10, 10, 12, 3).fill(shade(WOOD, -0.2)).stroke({ width: 2, color: INK });
    }
    softShadow(g, 4, 4, DESK_W / 2, 10, 0.2);
    // 桌身：柜面 + 抽屉把手。
    block(g, 0, 0, DESK_W, DESK_FRONT_H, 24, WOOD, WOOD_TOP, 8);
    for (const x of [-DESK_W / 2 + 24, DESK_W / 2 - 66]) {
      g.roundRect(x, -30, 42, 9, 4).fill(shade(WOOD, -0.15)).stroke({ width: 2, color: INK });
      g.circle(x + 21, -25.5, 2.2).fill(INK);
    }
    // 桌上配件：左边台灯（工作时光亮）,右边阶段立牌。
    g.roundRect(-84, -DESK_FRONT_H - 20, 5, 20, 2).fill(0x59636f).stroke({ width: 2, color: INK });
    const glow = new Graphics();
    glow.circle(-81.5, -DESK_FRONT_H - 24, 10).fill({ color: 0xffd166, alpha: 0.35 });
    const lamp = new Graphics();
    lamp.circle(-81.5, -DESK_FRONT_H - 24, 6.5).fill(0xfff3b0).stroke({ width: 2.5, color: INK });
    // 阶段立牌（完工时染绿）。
    const sign = new Graphics();
    sign.roundRect(52, -DESK_FRONT_H - 36, 68, 22, 6).fill(0xfffdf5).stroke({ width: 2.5, color: INK });
    sign.roundRect(82, -DESK_FRONT_H - 16, 4, 14, 2).fill(0x59636f).stroke({ width: 2, color: INK });
    const stage = centered(requirementStageLabel(data.stage as never), 10.5, { color: 0x2b3440, weight: '800' });
    stage.position.set(86, -DESK_FRONT_H - 25);

    node.addChild(g, glow, lamp, sign, stage);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = new Rectangle(-DESK_W / 2 - 10, -DESK_FRONT_H - 46, DESK_W + 20, DESK_FRONT_H + 58);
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
      working: data.working,
      done: data.done,
      slot,
      dying: -1,
    };

    node.position.set(at.x, at.by);
    node.zIndex = at.by;
    const name = plate(data.title.slice(0, 7), 0, 14, { size: 11 });
    node.addChild(name);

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
      // 完工：立牌染绿，台灯常亮。
      desk.done = data.done;
      desk.sign.tint = data.done ? 0xbfe8b0 : 0xffffff;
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
      }
    },
    setDesks,
  };
}
