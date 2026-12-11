/**
 * 数字化工厂 · 工头猫头鹰（管家）：坐在监控室的玻璃房里，戴安全帽。
 * 平时东张西望、眨眼；有未读留言举「!」，正在回话就冒「…」，有新话就飘气泡。
 */
import { Container, Graphics } from 'pixi.js';
import { INK, bubble, centered, type Bubble } from './art';
import { TOWER } from './layout';

export interface Owl {
  view: Container;
  tick: (dt: number, t: number) => void;
  setState: (state: { unread: number; busy: boolean }) => void;
  say: (text: string) => void;
}

export function createOwl(): Owl {
  const view = new Container();
  const home = { x: TOWER.cx, y: 136 };
  const bird = new Container();
  bird.position.set(home.x, home.y);
  bird.scale.set(0.9);

  const g = new Graphics();
  g.poly([-22, -40, -15, -58, -6, -44]).fill(0x8a6a4a).stroke({ width: 2.5, color: INK, join: 'round' });
  g.poly([22, -40, 15, -58, 6, -44]).fill(0x8a6a4a).stroke({ width: 2.5, color: INK, join: 'round' });
  g.ellipse(0, -24, 27, 25).fill(0x8a6a4a).stroke({ width: 3, color: INK });
  g.ellipse(0, -15, 17, 15).fill(0xdcc09a);
  for (const [x, y] of [[-6, -13], [6, -13], [0, -7]] as const) {
    g.moveTo(x - 3, y).lineTo(x, y + 3).lineTo(x + 3, y).stroke({ width: 2, color: 0xb9996f, cap: 'round', join: 'round' });
  }
  g.circle(-10, -30, 10.5).fill(0xffffff).stroke({ width: 2.5, color: INK });
  g.circle(10, -30, 10.5).fill(0xffffff).stroke({ width: 2.5, color: INK });
  g.poly([-4, -22, 4, -22, 0, -14]).fill(0xf2a23a).stroke({ width: 2, color: INK, join: 'round' });
  g.roundRect(-11, -3, 9, 4, 2).fill(0xf2a23a);
  g.roundRect(2, -3, 9, 4, 2).fill(0xf2a23a);
  g.moveTo(-17, -45).arcTo(-17, -60, 0, -60, 17).arcTo(17, -60, 17, -45, 17).closePath().fill(0xffb020).stroke({ width: 2.5, color: INK, join: 'round' });
  g.roundRect(-20, -47, 40, 5, 2.5).fill(0xffb020).stroke({ width: 2.5, color: INK });

  const pupils = new Graphics();
  pupils.circle(-10, 0, 4.6).fill(INK);
  pupils.circle(10, 0, 4.6).fill(INK);
  pupils.circle(-8.5, -1.5, 1.4).fill(0xffffff);
  pupils.circle(11.5, -1.5, 1.4).fill(0xffffff);
  pupils.position.set(0, -30);

  const lids = new Graphics();
  lids.circle(-10, -30, 11.2).fill(0x8a6a4a);
  lids.circle(10, -30, 11.2).fill(0x8a6a4a);
  lids.pivot.set(0, -30);
  lids.position.set(0, -30);
  lids.scale.y = 0;

  const wing = new Graphics();
  wing.ellipse(0, 10, 7, 13).fill(0x7a5c3e).stroke({ width: 2.5, color: INK });
  wing.position.set(25, -26);

  bird.addChild(g, pupils, lids, wing);

  const speech: Bubble = bubble('', 12);
  speech.view.position.set(home.x, 50);
  speech.view.visible = false;
  const typing: Bubble = bubble('·', 14);
  typing.view.position.set(home.x + 84, 62);
  typing.view.visible = false;
  const badge = new Container();
  const badgeBg = new Graphics();
  badgeBg.circle(0, 0, 11).fill(0xe05d75).stroke({ width: 2.5, color: INK });
  const mark = centered('!', 14, { color: 0xffffff, weight: '800' });
  badge.addChild(badgeBg, mark);
  // 未读徽标（红圈!）挂在屋顶正上方,不被屋顶/玻璃遮住（owner 2026-12-11「左侧闪的圆圈被遮住」）。
  badge.position.set(home.x, 30);
  badge.visible = false;

  view.addChild(bird, speech.view, typing.view, badge);

  let speechLeft = 0;
  let unread = 0;
  let busy = false;

  return {
    view,
    tick: (dt, t) => {
      speechLeft = Math.max(0, speechLeft - dt);
      bird.rotation = Math.sin(t * 1.3) * 0.04;
      bird.y = home.y + Math.sin(t * 2) * 1;
      pupils.position.set(Math.sin(t * 0.7) * 3, -30 + Math.cos(t * 0.9) * 1.5);
      lids.scale.y = (t * 0.23 + 0.4) % 1 < 0.035 ? 1 : 0;
      wing.rotation = busy ? -2.2 + Math.sin(t * 9) * 0.4 : 0;

      typing.view.visible = busy;
      if (busy) typing.setText('·'.repeat(1 + (Math.floor(t * 3) % 3)));
      speech.view.visible = !busy && speechLeft > 0;
      speech.view.alpha = Math.min(1, speechLeft / 0.4);
      badge.visible = unread > 0;
      badge.scale.set(1 + Math.abs(Math.sin(t * 5)) * 0.12);
    },
    setState: (state) => {
      unread = state.unread;
      busy = state.busy;
    },
    say: (text) => {
      speech.setText(text.length > 16 ? `${text.slice(0, 16)}…` : text);
      speechLeft = 7;
    },
  };
}
