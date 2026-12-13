/**
 * 园圃 · 工头猫头鹰（管家）：立在看台上,形态即状态（与管家工作台同款口径,
 * owner 2026-11-28「用猫头鹰的形态来描述,别用绿点」→ 2026-12-12 园圃看台版）:
 * 工作（busy）= 在台上来回踱步,头顶冒「…」;打盹（闲满 10 分钟,工作台同一数据口径）=
 * 溜达回台中闭眼打盹 zZ;在线（其余）= 睁眼站定;有新话就飘气泡。
 */
import { Container, Graphics } from 'pixi.js';
import { INK, bubble, centered, type Bubble } from './art';
import { TOWER } from './layout';

export interface Owl {
  view: Container;
  tick: (dt: number, t: number) => void;
  setState: (state: { busy: boolean; sleeping: boolean }) => void;
  say: (text: string) => void;
}

/** 踱步范围（右界让位给台角的信箱）与步速。 */
const WALK_MIN = -52;
const WALK_MAX = 16;
const WALK_SPEED = 44;

export function createOwl(): Owl {
  const view = new Container();
  const home = { x: TOWER.cx, y: 158 };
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

  // 休息打盹时从头顶飘的 z（bird 子级,跟着走台位置）
  const zzz = centered('z', 13, { color: 0x5d6a7a, weight: '800' });
  zzz.visible = false;

  bird.addChild(g, pupils, lids, wing, zzz);

  const speech: Bubble = bubble('', 12);
  speech.view.position.set(home.x, 80);
  speech.view.visible = false;
  const typing: Bubble = bubble('·', 14);
  typing.view.position.set(home.x + 62, 76);
  typing.view.visible = false;

  view.addChild(bird, speech.view, typing.view);

  let speechLeft = 0;
  let sleeping = false;
  let busy = false;
  let walkX = 0;
  let walkDir = 1;

  return {
    view,
    tick: (dt, t) => {
      speechLeft = Math.max(0, speechLeft - dt);
      const dozing = sleeping && !busy;
      if (busy) {
        // 工作:在台上来回踱步（工作台同款「走来走去」）,步子带一点颠
        walkX += walkDir * WALK_SPEED * dt;
        if (walkX > WALK_MAX) {
          walkX = WALK_MAX;
          walkDir = -1;
        }
        if (walkX < WALK_MIN) {
          walkX = WALK_MIN;
          walkDir = 1;
        }
        bird.x = home.x + walkX;
        bird.y = home.y - Math.abs(Math.sin(t * 9)) * 1.6;
        bird.rotation = Math.sin(t * 9) * 0.05;
        wing.rotation = Math.sin(t * 9) * 0.08;
      } else {
        // 休息/等主人:溜达回台中站定,呼吸起伏
        bird.x += (home.x - bird.x) * (1 - Math.exp(-2.5 * dt));
        bird.y = home.y + Math.sin(t * 2) * 1;
        bird.rotation = Math.sin(t * 1.3) * 0.04;
        wing.rotation = 0;
      }
      // 休息闭眼打盹;其余睁眼偶尔眨
      lids.scale.y = dozing ? 1 : (t * 0.23 + 0.4) % 1 < 0.035 ? 1 : 0;
      pupils.position.set(Math.sin(t * 0.7) * 3, -30 + Math.cos(t * 0.9) * 1.5);
      // zZ:只在休息时从头顶飘
      zzz.visible = dozing;
      if (dozing) {
        const cycle = (t * 0.5) % 1;
        zzz.position.set(16 + cycle * 6, -56 - cycle * 16);
        zzz.alpha = Math.sin(cycle * Math.PI) * 0.9;
      }

      typing.view.visible = busy;
      typing.view.position.set(bird.x, 76);
      if (busy) typing.setText('·'.repeat(1 + (Math.floor(t * 3) % 3)));
      speech.view.visible = !busy && speechLeft > 0;
      speech.view.alpha = Math.min(1, speechLeft / 0.4);
      speech.view.position.set(bird.x, 80);
    },
    setState: (state) => {
      sleeping = state.sleeping;
      busy = state.busy;
    },
    say: (text) => {
      speech.setText(text.length > 16 ? `${text.slice(0, 16)}…` : text);
      speechLeft = 7;
    },
  };
}
