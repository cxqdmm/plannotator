/**
 * 园圃 · 地面（owner 2026-12-12「整个背景换成园圃风格」）：草地、木围栏、田間步道、
 * 池塘、树，以及飘过的云影。原厂区地坪（水泥砖）随园圃化退役：整片就是一座园子。
 * 地面是静态的（画一次缓存成贴图），只有云影在动。
 */
import { Container, Graphics } from 'pixi.js';
import { INK, blob, seeded, softShadow } from './art';
import { WORLD_H, WORLD_W } from './layout';

function tree(g: Graphics, x: number, y: number, s: number): void {
  softShadow(g, x + 5 * s, y + 2 * s, 27 * s, 9 * s, 0.2);
  g.roundRect(x - 5 * s, y - 22 * s, 10 * s, 24 * s, 3).fill(0x8a6a4a).stroke({ width: 2.5, color: INK });
  blob(g, [[x - 14 * s, y - 34 * s, 17 * s], [x + 13 * s, y - 36 * s, 18 * s], [x, y - 53 * s, 20 * s]], 0x5ea24e);
  // 果树：红苹果点缀在树冠上（农场信号,owner 2026-12-14）
  for (const [fx, fy] of [[-8, -40], [5, -44], [12, -36], [-3, -36], [8, -48]] as const) {
    g.circle(x + fx * s, y + fy * s, 3.2 * s).fill(0xd4553a);
    g.circle(x + fx * s - 0.8, y + fy * s - 0.8, 0.8 * s).fill(0xf0a080);
  }
}

function bush(g: Graphics, x: number, y: number, s: number): void {
  softShadow(g, x + 2, y + 3, 22 * s, 6 * s, 0.18);
  blob(g, [[x - 12 * s, y - 6 * s, 11 * s], [x + 11 * s, y - 7 * s, 12 * s], [x, y - 14 * s, 13 * s]], 0x6fbf5a);
}

/** 静态地面。 */
export function drawTerrain(): Graphics {
  const g = new Graphics();
  const rand = seeded(20261210);

  // 草地（画得比世界大一圈，镜头平移时不露底）。
  g.rect(-900, -700, WORLD_W + 1800, WORLD_H + 1400).fill(0x9ccb70);
  for (let i = 0; i < 300; i++) {
    const x = -400 + rand() * (WORLD_W + 800);
    const y = -200 + rand() * (WORLD_H + 400);
    g.ellipse(x, y, 5 + rand() * 10, 2.5 + rand() * 3).fill({ color: rand() > 0.5 ? 0x8cc063 : 0xabd681, alpha: 0.55 });
  }

  // 园圃木围栏（顶上一排，压在基础设施区身后）。
  g.roundRect(24, 74, 1552, 5, 2.5).fill(0xd9b98a).stroke({ width: 1.8, color: 0x8a6a4a, alpha: 0.9 });
  g.roundRect(24, 88, 1552, 5, 2.5).fill(0xd9b98a).stroke({ width: 1.8, color: 0x8a6a4a, alpha: 0.9 });
  for (let x = 40; x < 1576; x += 88) {
    g.roundRect(x, 64, 8, 36, 3).fill(0xc9a27a).stroke({ width: 2, color: INK });
    g.circle(x + 4, 62, 3).fill(0xe8cfa5).stroke({ width: 1.6, color: INK });
  }

  // 圃间小径：两排错缝的青石板（owner 2026-12-13「两排之间改小石板」）。
  // 上方的土路随「小狗改在草地巡检」退役（owner 2026-12-13）——基础设施区前就是草地。
  for (let i = 0; i < 26; i++) {
    const sx = 96 + i * 56 + (i % 2 === 0 ? 0 : 14);
    const sy = 566 + (i % 2 === 0 ? 0 : 8);
    g.roundRect(sx, sy, 40, 16, 7).fill(i % 2 === 0 ? 0xc4cad1 : 0xb2bac2).stroke({ width: 2, color: 0x8f98a3, alpha: 0.9 });
  }

  // 池塘（广场左下，给第三排坑让开位置）。
  softShadow(g, 628, 851, 108, 36, 0.12);
  g.ellipse(620, 845, 104, 32).fill(0x69aac9).stroke({ width: 3, color: INK });
  g.ellipse(612, 840, 82, 22).fill({ color: 0x8cc6e0, alpha: 0.9 });
  g.ellipse(578, 834, 18, 5).fill({ color: 0xffffff, alpha: 0.5 });
  for (const [x, y] of [[676, 852], [648, 832], [562, 854]] as const) {
    g.ellipse(x, y, 9, 4.5).fill(0x6fbf5a).stroke({ width: 2, color: INK });
  }

  // 树与灌木（围在厂区外圈,果树带红苹果点）。
  const trees: [number, number, number][] = [
    [-24, 66, 1.2], [66, 34, 1], [330, 38, 0.9], [700, 30, 1.1], [1090, 36, 0.9], [1420, 42, 1.1], [1586, 74, 1.2],
    [36, 806, 1.2], [236, 842, 1], [430, 816, 0.9], [986, 830, 1.1], [1184, 810, 0.9], [1384, 846, 1.1], [1596, 806, 1.2],
  ];
  for (const [x, y, s] of trees) tree(g, x, y, s);
  for (const [x, y, s] of [[164, 776, 1], [860, 780, 1.1], [904, 776, 0.9], [1262, 780, 1], [-60, 420, 1.1], [-70, 620, 0.9]] as [number, number, number][]) bush(g, x, y, s);

  // 小花（园子里到处撒一点,压在步道与树圃下层;农场风淡雅色系）。
  const petals = [0xfff8ec, 0xe8d5b0, 0xd4a87a, 0xe0c4a0];
  for (let i = 0; i < 90; i++) {
    const x = -200 + rand() * (WORLD_W + 400);
    const y = -60 + rand() * (WORLD_H + 140);
    g.circle(x, y, 3.2).fill(petals[i % petals.length]);
    g.circle(x, y, 1.2).fill(0xd4a87a);
  }
  return g;
}

export interface CloudShadows {
  view: Container;
  tick: (dt: number) => void;
}

/** 云影：几团半透明暗斑慢慢飘过厂区。 */
export function createCloudShadows(): CloudShadows {
  const view = new Container();
  const clouds: { g: Graphics; speed: number }[] = [];
  const rand = seeded(99);
  for (let i = 0; i < 6; i++) {
    const g = new Graphics();
    const s = 1.1 + rand() * 0.8;
    g.ellipse(0, 0, 90 * s, 34 * s).fill({ color: 0x1f2933, alpha: 0.035 });
    g.ellipse(60 * s, 10 * s, 60 * s, 24 * s).fill({ color: 0x1f2933, alpha: 0.035 });
    g.ellipse(-56 * s, -8 * s, 54 * s, 22 * s).fill({ color: 0x1f2933, alpha: 0.035 });
    g.position.set(rand() * (WORLD_W + 600) - 300, 120 + rand() * 620);
    view.addChild(g);
    clouds.push({ g, speed: 7 + rand() * 7 });
  }
  view.eventMode = 'none';
  return {
    view,
    tick: (dt) => {
      for (const cloud of clouds) {
        cloud.g.x -= cloud.speed * dt;
        if (cloud.g.x < -320) cloud.g.x = WORLD_W + 320;
      }
    },
  };
}
