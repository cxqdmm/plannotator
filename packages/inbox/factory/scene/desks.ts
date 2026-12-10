/**
 * 数字化工厂 · 办公桌（owner 2026-12-11「传送带改成办公桌,一个需求一张桌子,工人围着桌子」）:
 * 一张桌子 = 一张在線工单。桌上摆工单箱（crates 画）与阶段立牌,桌边围着工人（workers 画）。
 * 桌子按需扩展:来一张新工单就多一张桌子,固定的设计/实现工位退役。
 * 进度标记在桌上:阶段立牌实时换字,工单箱自带六格进度点;点桌子 = 打开这张单的档案。
 */
import { Container, Graphics, Rectangle, type Text } from 'pixi.js';
import { INK, block, centered, plate, shade, softShadow } from './art';
import { DESK_FRONT_H, DESK_W, deskSlot, atDesk } from './layout';
import { type CrateView } from '../model';
import { requirementStageLabel } from '@plannotator/core/requirements-types';

interface Desk {
  req: string;
  view: Container;
  stage: Text;
  lamp: Graphics;
  glow: Graphics;
  working: boolean;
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
  const live = new Map<string, Desk>();

  const make = (data: CrateView, index: number, count: number): Desk => {
    const node = new Container();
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
    // 阶段立牌。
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
      lamp,
      glow,
      working: data.working,
      dying: -1,
    };

    // 桌位与铭牌。
    const at = deskSlot(index, count);
    node.position.set(at.x, at.by);
    const name = plate(data.title.slice(0, 7), 0, 14, { size: 11 });
    node.addChild(name);

    return desk;
  };

  const setDesks = (list: CrateView[]): void => {
    const onLine = list.filter((data) => atDesk(data.station));
    const seen = new Set<string>();
    onLine.forEach((data, index) => {
      seen.add(data.req);
      let desk = live.get(data.req);
      if (!desk) {
        desk = make(data, index, onLine.length);
        live.set(data.req, desk);
        view.addChild(desk.view);
      }
      const at = deskSlot(index, onLine.length);
      desk.view.position.set(at.x, at.by);
      desk.view.zIndex = at.by;
      desk.working = data.working;
      const label = requirementStageLabel(data.stage as never);
      if (desk.stage.text !== label) desk.stage.text = label;
      // 状态灯：在出活就亮。
      desk.lamp.alpha = data.working ? 1 : 0.4;
      desk.glow.alpha = data.working ? 0.4 + Math.abs(Math.sin(Date.now() / 240)) * 0.2 : 0.1;
    });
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
        // 工作灯呼吸。
        desk.lamp.alpha = desk.working ? 0.85 + Math.abs(Math.sin(t * 2.4)) * 0.15 : 0.4;
        desk.glow.alpha = desk.working ? 0.3 + Math.abs(Math.sin(t * 2.4)) * 0.2 : 0.08;
      }
    },
    setDesks,
  };
}
