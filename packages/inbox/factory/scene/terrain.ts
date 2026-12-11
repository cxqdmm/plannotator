/**
 * 数字化工厂 · 地面：草地、厂区地坪、工人走道、池塘、树，以及飘过的云影。
 * 出货带与卡车装车位随「完工留桌」退役（owner 2026-12-11）：地面只剩广场布景。
 * 地面是静态的（画一次缓存成贴图），只有云影在动。
 */
import { Container, Graphics } from 'pixi.js';
import { INK, blob, seeded, softShadow } from './art';
import { WORLD_H, WORLD_W } from './layout';

function tree(g: Graphics, x: number, y: number, s: number): void {
  softShadow(g, x + 5 * s, y + 2 * s, 27 * s, 9 * s, 0.2);
  g.roundRect(x - 5 * s, y - 22 * s, 10 * s, 24 * s, 3).fill(0x8a6a4a).stroke({ width: 2.5, color: INK });
  blob(g, [[x - 14 * s, y - 34 * s, 17 * s], [x + 13 * s, y - 36 * s, 18 * s], [x, y - 53 * s, 20 * s]], 0x5ea24e);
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

  // 厂区地坪：路沿 + 地坪 + 地砖缝。
  g.roundRect(38, 84, 1524, 676, 42).fill(0xd3c49c);
  g.roundRect(48, 94, 1504, 656, 34).fill(0xf2e8d0);
  for (let x = 112; x < 1520; x += 64) g.moveTo(x, 108).lineTo(x, 736).stroke({ width: 2, color: 0xe7dbbf, alpha: 0.85 });
  for (let y = 158; y < 730; y += 64) g.moveTo(62, y).lineTo(1538, y).stroke({ width: 2, color: 0xe7dbbf, alpha: 0.85 });

  // 工人走道：一条浅色带 + 黄色安全虚线（广场前排桌前）。
  g.roundRect(72, 506, 1200, 82, 22).fill({ color: 0xe8dbbb, alpha: 0.95 });
  for (let x = 92; x < 1250; x += 46) {
    g.roundRect(x, 500, 24, 5, 2.5).fill(0xf2c14e);
    g.roundRect(x, 590, 24, 5, 2.5).fill(0xf2c14e);
  }

  // 池塘（广场左下，给第三排坑让开位置）。
  softShadow(g, 628, 851, 108, 36, 0.12);
  g.ellipse(620, 845, 104, 32).fill(0x69aac9).stroke({ width: 3, color: INK });
  g.ellipse(612, 840, 82, 22).fill({ color: 0x8cc6e0, alpha: 0.9 });
  g.ellipse(578, 834, 18, 5).fill({ color: 0xffffff, alpha: 0.5 });
  for (const [x, y] of [[676, 852], [648, 832], [562, 854]] as const) {
    g.ellipse(x, y, 9, 4.5).fill(0x6fbf5a).stroke({ width: 2, color: INK });
  }

  // 树与灌木（围在厂区外圈）。
  const trees: [number, number, number][] = [
    [-24, 66, 1.2], [66, 34, 1], [330, 38, 0.9], [700, 30, 1.1], [1090, 36, 0.9], [1420, 42, 1.1], [1586, 74, 1.2],
    [36, 806, 1.2], [236, 842, 1], [430, 816, 0.9], [986, 830, 1.1], [1184, 810, 0.9], [1384, 846, 1.1], [1596, 806, 1.2],
  ];
  for (const [x, y, s] of trees) tree(g, x, y, s);
  for (const [x, y, s] of [[164, 776, 1], [860, 780, 1.1], [904, 776, 0.9], [1262, 780, 1], [-60, 420, 1.1], [-70, 620, 0.9]] as [number, number, number][]) bush(g, x, y, s);
  // 小花。
  const petals = [0xffffff, 0xffd166, 0xff9fb2, 0xfff3b0];
  for (let i = 0; i < 46; i++) {
    const x = -200 + rand() * (WORLD_W + 400);
    const y = rand() > 0.5 ? 762 + rand() * 110 : -40 + rand() * 100;
    g.circle(x, y, 3.2).fill(petals[i % petals.length]);
    g.circle(x, y, 1.2).fill(0xf2a23a);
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
