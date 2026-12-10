/**
 * 数字化工厂 · 出货带上的箱子：一件交付物一只，沿出货带往右送，送到头回到起点再走一圈。
 * 章 = 厂长裁决：绿勾已批准 / 橙色回退已退回 / 灰点还没审。点箱子 = 打开交付物面板。
 */
import { Container, Graphics, Rectangle } from 'pixi.js';
import { INK, block, bubble, clamp, shade, type Bubble } from './art';
import { DLV_BELT } from './layout';
import type { BoxView } from '../model';

export interface BoxHooks {
  open: () => void;
  /** 这次点击是否被镜头拖拽吃掉。 */
  swallowed: () => boolean;
}

interface Box {
  id: string;
  view: Container;
  body: Container;
  shell: Graphics;
  mark: Graphics;
  name: Bubble;
  verdict: BoxView['verdict'] | 'unset';
  /** 还没上带（起点被占着，等空位）。 */
  waiting: boolean;
  x: number;
  pop: number;
  dying: number;
  hover: boolean;
}

export interface Boxes {
  view: Container;
  tick: (dt: number, t: number) => void;
  setBoxes: (list: BoxView[]) => void;
}

const COLOR: Record<'approved' | 'annotated' | 'none', number> = { approved: 0x8fd18a, annotated: 0xf2b25c, none: 0xd9b88a };
const SPEED = 14;
const GAP = 46;

export function createBoxes(hooks: BoxHooks): Boxes {
  const view = new Container();
  const live = new Map<string, Box>();
  let first = true;
  const y = DLV_BELT.y + 11;
  const x0 = DLV_BELT.x0 + 36;
  const x1 = DLV_BELT.x1 - 36;

  const paint = (box: Box, verdict: BoxView['verdict']): void => {
    box.verdict = verdict;
    const color = COLOR[verdict ?? 'none'];
    box.shell.clear();
    box.shell.ellipse(2, 1, 19, 5).fill({ color: 0x1f2933, alpha: 0.22 });
    const geo = block(box.shell, 0, 0, 34, 20, 10, color, shade(color, 0.25), 5);
    box.shell.rect(-3, geo.yTop + 1.5, 6, 8.5).fill({ color: 0xfff3d6, alpha: 0.9 });
    box.mark.clear();
    if (verdict === 'approved') {
      box.mark.circle(0, 0, 8.5).fill(0x4caf50).stroke({ width: 2, color: INK });
      box.mark.moveTo(-4, 0).lineTo(-1, 3.5).lineTo(4.5, -3.5).stroke({ width: 2.5, color: 0xffffff, cap: 'round', join: 'round' });
    } else if (verdict === 'annotated') {
      box.mark.circle(0, 0, 8.5).fill(0xe8833a).stroke({ width: 2, color: INK });
      box.mark.moveTo(4, 3.5).lineTo(4, -1.5).lineTo(-4, -1.5).stroke({ width: 2.2, color: 0xffffff, cap: 'round', join: 'round' });
      box.mark.moveTo(-1.5, -4.5).lineTo(-4.5, -1.5).lineTo(-1.5, 1.5).stroke({ width: 2.2, color: 0xffffff, cap: 'round', join: 'round' });
    } else {
      box.mark.circle(0, 0, 8.5).fill(0x9aa7b5).stroke({ width: 2, color: INK });
      box.mark.circle(0, 0, 2.4).fill(0xffffff);
    }
  };

  const make = (data: BoxView): Box => {
    const node = new Container();
    const body = new Container();
    const shell = new Graphics();
    const mark = new Graphics();
    mark.position.set(15, -31);
    body.addChild(shell, mark);
    const name = bubble(data.title, 11);
    name.view.position.set(0, -44);
    name.view.visible = false;
    node.addChild(body, name.view);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = new Rectangle(-20, -34, 40, 38);
    const box: Box = { id: data.id, view: node, body, shell, mark, name, verdict: 'unset', waiting: true, x: x0, pop: 0, dying: -1, hover: false };
    node.on('pointertap', () => {
      if (!hooks.swallowed()) hooks.open();
    });
    node.on('pointerover', () => {
      box.hover = true;
    });
    node.on('pointerout', () => {
      box.hover = false;
    });
    paint(box, data.verdict);
    node.visible = false;
    return box;
  };

  return {
    view,
    tick: (dt) => {
      for (const box of live.values()) {
        const node = box.view;
        if (box.dying >= 0) {
          box.dying -= dt;
          node.alpha = clamp(box.dying / 0.3, 0, 1);
          if (box.dying <= 0) {
            view.removeChild(node);
            node.destroy({ children: true });
            live.delete(box.id);
          }
          continue;
        }
        if (box.waiting) {
          // 起点 46px 内没别的箱子才上带，免得叠在一起。
          let clear = true;
          for (const other of live.values()) {
            if (other !== box && !other.waiting && other.x < x0 + GAP) clear = false;
          }
          if (clear) {
            box.waiting = false;
            box.x = x0;
            box.pop = 1;
            node.visible = true;
          } else {
            continue;
          }
        }
        box.x += SPEED * dt;
        if (box.x > x1) box.x = x0;
        box.pop = Math.max(0, box.pop - dt * 3);
        node.position.set(box.x, y);
        node.alpha = clamp((box.x - x0) / 40, 0, 1) * clamp((x1 - box.x) / 40, 0, 1);
        node.scale.set(1 + Math.sin(box.pop * Math.PI) * 0.25 + (box.hover ? 0.1 : 0));
        box.name.view.visible = box.hover;
      }
    },
    setBoxes: (list) => {
      const seen = new Set<string>();
      list.forEach((data, index) => {
        seen.add(data.id);
        let box = live.get(data.id);
        if (!box) {
          box = make(data);
          live.set(data.id, box);
          view.addChild(box.view);
          // 首次加载：直接沿带铺开，不排队进场。
          if (first) {
            box.waiting = false;
            box.x = x0 + ((index + 0.5) * (x1 - x0)) / Math.max(1, list.length);
            box.view.visible = true;
          }
        } else if (box.verdict !== data.verdict) {
          paint(box, data.verdict);
          box.pop = 1;
        }
        box.name.setText(data.title);
      });
      for (const box of live.values()) {
        if (!seen.has(box.id) && box.dying < 0) box.dying = box.waiting ? 0.01 : 0.3;
      }
      first = false;
    },
  };
}
