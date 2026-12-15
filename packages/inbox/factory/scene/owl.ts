/**
 * 猫头鹰重工 2D · 青青草原风工头猫头鹰（管家）：立在暖木看台上，形态即状态：
 * 工作（busy）= 轻晃 + 头顶「…」；打盹（sleeping）= 闭眼 zZ；在线 = 睁眼站定；有新话飘气泡。
 * 配色柔和（暖棕毛 + 奶油肚皮 + 嫩绿小帽），柔棕描边，低饱和不刺眼。
 */
import { Container, Graphics } from 'pixi.js';
import { BUTTER_DARK, CREAM, INK, LEAF, LEAF_DARK, SKY_BLUE_DARK, bubble, centered, type Bubble } from './art';
import { TOWER } from './layout';

export interface Owl {
  view: Container;
  tick: (dt: number, t: number) => void;
  setState: (state: { busy: boolean; sleeping: boolean }) => void;
  say: (text: string) => void;
}

const EYE_L = -10;
const EYE_R = 10;
const EYE_Y = -30;
const FUR = 0xd7a56a;
const FUR_DARK = 0xb5804e;

export function createOwl(): Owl {
  const view = new Container();
  const home = { x: TOWER.cx, y: 158 };
  const bird = new Container();
  bird.position.set(home.x, home.y);
  bird.scale.set(0.92);

  const g = new Graphics();
  // 耳羽（圆润小尖角）
  g.poly([-23, -36, -18, -56, -7, -43]).fill(FUR_DARK).stroke({ width: 2.5, color: INK, join: 'round' });
  g.poly([23, -36, 18, -56, 7, -43]).fill(FUR_DARK).stroke({ width: 2.5, color: INK, join: 'round' });
  // 身体（暖棕圆团）
  g.ellipse(0, -23, 29, 26).fill(FUR).stroke({ width: 2.8, color: INK });
  // 肚皮（奶油色）
  g.ellipse(0, -13, 18, 15).fill(CREAM).stroke({ width: 2.2, color: INK });
  // 脸盘（奶油圆 + 柔棕边）
  g.circle(EYE_L, EYE_Y, 12.5).fill(CREAM).stroke({ width: 2.6, color: INK });
  g.circle(EYE_R, EYE_Y, 12.5).fill(CREAM).stroke({ width: 2.6, color: INK });
  // 喙（暖黄）
  g.poly([-5, -22, 5, -22, 0, -12]).fill(BUTTER_DARK).stroke({ width: 2, color: INK, join: 'round' });
  // 爪（暖黄，两只小椭圆）
  for (const cx of [-9, 9]) {
    g.ellipse(cx, -1, 5.5, 3.2).fill(BUTTER_DARK).stroke({ width: 1.9, color: INK });
  }
  // 嫩绿小叶帽（简笔）
  g.moveTo(-19, -44).quadraticCurveTo(-19, -59, 0, -59).quadraticCurveTo(19, -59, 19, -44).closePath()
    .fill(LEAF).stroke({ width: 2.4, color: INK, join: 'round' });
  g.moveTo(-20, -45).quadraticCurveTo(0, -39, 20, -45).stroke({ width: 3.8, color: LEAF_DARK, cap: 'round' });

  // 瞳孔层
  const pupils = new Graphics();
  pupils.circle(EYE_L, 0, 5.2).fill(INK);
  pupils.circle(EYE_R, 0, 5.2).fill(INK);
  pupils.circle(EYE_L + 1.7, -1.8, 1.9).fill(CREAM);
  pupils.circle(EYE_R + 1.7, -1.8, 1.9).fill(CREAM);
  pupils.position.set(0, EYE_Y);

  // 眼皮（打盹/眨眼）
  const lids = new Graphics();
  lids.circle(EYE_L, 0, 11.6).fill(CREAM).stroke({ width: 2.2, color: INK });
  lids.circle(EYE_R, 0, 11.6).fill(CREAM).stroke({ width: 2.2, color: INK });
  lids.moveTo(EYE_L - 6, 1).quadraticCurveTo(EYE_L, 4, EYE_L + 6, 1).stroke({ width: 2, color: INK, cap: 'round' });
  lids.moveTo(EYE_R - 6, 1).quadraticCurveTo(EYE_R, 4, EYE_R + 6, 1).stroke({ width: 2, color: INK, cap: 'round' });
  lids.position.set(0, EYE_Y);
  lids.scale.y = 0;

  // 小翅膀（单色块）
  const wing = new Graphics();
  wing.ellipse(0, 4, 7, 12).fill(FUR_DARK).stroke({ width: 2.2, color: INK });
  wing.position.set(25, -26);

  const zzz = centered('z', 14, { color: SKY_BLUE_DARK, stroke: CREAM, strokeWidth: 3, weight: '800' });
  zzz.visible = false;

  bird.addChild(g, pupils, lids, wing, zzz);

  const speech: Bubble = bubble('', 12);
  speech.view.position.set(home.x, 80);
  speech.view.visible = false;
  const typing: Bubble = bubble('·', 14, { bg: CREAM });
  typing.view.position.set(home.x + 62, 76);
  typing.view.visible = false;

  view.addChild(bird, speech.view, typing.view);

  let speechLeft = 0;
  let sleeping = false;
  let busy = false;

  return {
    view,
    tick: (dt, t) => {
      speechLeft = Math.max(0, speechLeft - dt);
      const dozing = sleeping && !busy;
      bird.x += (home.x - bird.x) * (1 - Math.exp(-2.5 * dt));
      bird.y = home.y + Math.sin(t * (busy ? 3.2 : 2)) * 1;
      bird.rotation = Math.sin(t * (busy ? 2.4 : 1.3)) * 0.04;
      wing.rotation = Math.sin(t * (busy ? 4.5 : 1.6)) * (busy ? 0.16 : 0.06);
      lids.scale.y = dozing ? 1 : (t * 0.23 + 0.4) % 1 < 0.035 ? 1 : 0;
      pupils.position.set(Math.sin(t * 0.7) * 3, EYE_Y + Math.cos(t * 0.9) * 1.5);
      zzz.visible = dozing;
      if (dozing) {
        const cycle = (t * 0.5) % 1;
        zzz.position.set(16 + cycle * 6, -58 - cycle * 16);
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
