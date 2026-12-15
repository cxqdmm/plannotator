/**
 * 猫头鹰重工 2D · 青青草原底景（简化版，owner 2026-12-16「线条太多→简单干爽」）：
 * 蓝天、蓬松白云、柔黄太阳、两层圆弧草坡、大片草绿草原；浅沙色小路；左下荷叶池塘；
 * 四周少量圆团果树与小花。只用大色块+单一线稿，去掉多余纹理、碎草和装饰线。
 */
import { Container, Graphics } from 'pixi.js';
import {
  BUTTER,
  CREAM,
  GRASS,
  GRASS_DARK,
  GRASS_LIGHT,
  HILL_FAR,
  HILL_MID,
  INK,
  LEAF,
  LEAF_LIGHT,
  PATH,
  PATH_EDGE,
  SKY,
  SKY_LOW,
  SUN,
  SUN_LIGHT,
  TOMATO,
  WATER,
  WATER_LIGHT,
  WOOD_DARK,
  puffyCloud,
  seeded,
  softShadow,
  unionCircles,
} from './art';
import { WORLD_H, WORLD_W } from './layout';

/** 简化圆团果树：树冠两三个圆 + 简笔树干 + 两颗红果。 */
function fluffyTree(g: Graphics, x: number, y: number, s: number): void {
  softShadow(g, x + 3 * s, y + 2 * s, 22 * s, 6 * s, 0.14);
  g.roundRect(x - 4 * s, y - 20 * s, 8 * s, 22 * s, 4 * s).fill(WOOD_DARK).stroke({ width: 2.2, color: INK });
  unionCircles(
    g,
    [
      [x - 14 * s, y - 32 * s, 16 * s],
      [x + 13 * s, y - 33 * s, 16 * s],
      [x, y - 46 * s, 20 * s],
    ],
    LEAF,
    { width: 2.2 },
  );
  g.circle(x - 8 * s, y - 50 * s, 9 * s).fill(LEAF_LIGHT);
  for (const [fx, fy] of [[-9, -36], [8, -41]] as const) {
    g.circle(x + fx * s, y + fy * s, 3.2 * s).fill(TOMATO).stroke({ width: 1.3, color: INK });
  }
}

function bush(g: Graphics, x: number, y: number, s: number): void {
  softShadow(g, x + 2, y + 3, 18 * s, 5 * s, 0.12);
  unionCircles(
    g,
    [
      [x - 10 * s, y - 6 * s, 9 * s],
      [x + 9 * s, y - 7 * s, 10 * s],
      [x, y - 13 * s, 11 * s],
    ],
    LEAF,
    { width: 2 },
  );
  g.circle(x - 3 * s, y - 15 * s, 4.5 * s).fill(LEAF_LIGHT);
  g.circle(x + 6 * s, y - 10 * s, 2.8 * s).fill(CREAM);
  g.circle(x + 6 * s, y - 10 * s, 1.1 * s).fill(BUTTER);
}

function softRidge(base: number, amp: number, len: number, phase: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let x = -180; x <= WORLD_W + 180; x += 18) {
    const wave = Math.sin((x / len) * Math.PI * 2 + phase);
    pts.push([x, base - (0.5 + 0.5 * wave) * amp]);
  }
  return pts;
}

function drawHill(g: Graphics, pts: readonly [number, number][], fill: number, bottom: number): void {
  g.moveTo(pts[0]![0], bottom);
  for (const [x, y] of pts) g.lineTo(x, y);
  g.lineTo(pts[pts.length - 1]![0], bottom).closePath().fill(fill);
}

/** 无描边小雏菊（直接色点，不增加线条）。 */
function daisy(g: Graphics, x: number, y: number, r: number, petal: number, alpha = 0.85): void {
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
    g.circle(x + Math.cos(a) * r, y + Math.sin(a) * r, r * 0.72).fill({ color: petal, alpha });
  }
  g.circle(x, y, r * 0.5).fill({ color: BUTTER, alpha });
}

/** 荷叶池塘（简化：水面 + 两片荷叶 + 一朵荷花 + 一条小鱼）。 */
function drawPond(g: Graphics): void {
  const cx = 620;
  const cy = 845;
  softShadow(g, cx + 5, cy + 5, 106, 34, 0.12);
  g.ellipse(cx, cy, 112, 37).fill(CREAM).stroke({ width: 2.4, color: INK });
  g.ellipse(cx, cy, 104, 32).fill(WATER);
  g.ellipse(cx - 8, cy - 4, 78, 21).fill(WATER_LIGHT);
  // 荷叶两片
  for (const [lx, ly, lr, col] of [[570, 851, 13, LEAF], [676, 838, 11, LEAF_LIGHT]] as const) {
    g.ellipse(lx, ly, lr, lr * 0.62).fill(col).stroke({ width: 1.6, color: INK });
  }
  // 荷花一朵（简笔五瓣）
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
    g.ellipse(cx + Math.cos(a) * 7 + 2, cy - 12 + Math.sin(a) * 5, 4.6, 3).fill(0xfff6ee).stroke({ width: 1.2, color: INK });
  }
  g.circle(cx + 2, cy - 12, 2.4).fill(BUTTER);
  // 一条小橙鱼
  g.ellipse(650, 852, 9, 4.2).fill(TOMATO).stroke({ width: 1.5, color: INK });
  g.poly([658, 852, 667, 847, 667, 857]).fill(TOMATO).stroke({ width: 1.5, color: INK, join: 'round' });
}

/** 静态地面。 */
export function drawTerrain(): Graphics {
  const g = new Graphics();
  const rand = seeded(20261216);

  /* ── 1. 蓝天 + 太阳 + 白云 ── */
  g.rect(-900, -700, WORLD_W + 1800, 1100).fill(SKY);
  g.rect(-900, 160, WORLD_W + 1800, 170).fill({ color: SKY_LOW, alpha: 0.75 });
  // 太阳：柔黄圆 + 8 道短圆芒
  const sx = 800;
  const sy = 140;
  g.circle(sx, sy, 58).fill({ color: SUN_LIGHT, alpha: 0.5 });
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    g.moveTo(sx + Math.cos(a) * 46, sy + Math.sin(a) * 46).lineTo(sx + Math.cos(a) * 62, sy + Math.sin(a) * 62)
      .stroke({ width: 5, color: SUN, alpha: 0.8, cap: 'round' });
  }
  g.circle(sx, sy, 40).fill(SUN);
  g.circle(sx - 11, sy - 11, 18).fill({ color: SUN_LIGHT, alpha: 0.65 });
  // 云端（简化到 5 朵）
  puffyCloud(g, 130, 118, 1.05);
  puffyCloud(g, 400, 86, 0.75);
  puffyCloud(g, 600, 168, 0.55);
  puffyCloud(g, 1050, 98, 0.85);
  puffyCloud(g, 1420, 140, 1.0);

  /* ── 2. 两层圆润草坡（没有浮空栅栏/远山）── */
  drawHill(g, softRidge(224, 42, 520, 0.6), HILL_FAR, 320);
  drawHill(g, softRidge(252, 24, 430, 2.0), HILL_MID, 320);
  // 草坡上几棵小圆树
  for (const [tx, ty, ts] of [[46, 220, 0.6], [520, 224, 0.55], [1030, 220, 0.55], [1480, 218, 0.62]] as const) {
    g.roundRect(tx - 2.5 * ts, ty - 2 * ts, 5 * ts, 9 * ts, 2 * ts).fill(WOOD_DARK);
    unionCircles(g, [[tx - 10 * ts, ty - 12 * ts, 10 * ts], [tx + 10 * ts, ty - 13 * ts, 10 * ts], [tx, ty - 21 * ts, 13 * ts]], LEAF, { width: 1.8 });
  }

  /* ── 3. 大片草原（大色块为主，稀疏小花，不堆纹理）── */
  drawHill(g, softRidge(272, 14, 640, 0.9), HILL_MID, 290);
  g.rect(-900, 282, WORLD_W + 1800, WORLD_H + 1300).fill(GRASS);
  // 少量大块柔和明暗斑
  for (let i = 0; i < 9; i++) {
    const x = -100 + rand() * (WORLD_W + 200);
    const y = 350 + rand() * 500;
    g.ellipse(x, y, 130 + rand() * 90, 38 + rand() * 20).fill({ color: i % 2 === 0 ? GRASS_LIGHT : GRASS_DARK, alpha: i % 2 === 0 ? 0.3 : 0.14 });
  }
  // 稀疏小雏菊（放在四周留白处）
  const spots: [number, number, number][] = [
    [-20, 350, 4.5], [70, 430, 4], [150, 380, 4.2], [1440, 352, 4.4], [1530, 420, 4.2], [1560, 560, 4],
    [40, 610, 4.2], [80, 720, 4.6], [1540, 700, 4.4], [1500, 800, 4.2], [120, 860, 4.5], [1460, 866, 4.5],
    [780, 836, 4.8], [940, 858, 4.2], [1080, 836, 4.6], [1340, 790, 4.2], [760, 742, 4.2], [880, 752, 4],
  ];
  spots.forEach(([x, y, r], i) => daisy(g, x, y, r, i % 3 === 0 ? 0xfff4ee : i % 3 === 1 ? 0xfff6cf : 0xffe2e7, 0.9));

  /* ── 4. 两排树圃间的浅沙色小路（单一色带，无碎石线稿）── */
  g.roundRect(44, 558, WORLD_W - 88, 30, 15).fill(PATH).stroke({ width: 2.2, color: PATH_EDGE });

  /* ── 5. 荷塘 ── */
  drawPond(g);

  /* ── 6. 四周少量圆团果树与花丛 ── */
  for (const [x, y, s] of [
    [40, 808, 1.0],
    [230, 846, 0.88],
    [986, 834, 0.96],
    [1384, 846, 0.96],
    [1592, 808, 1.04],
  ] as [number, number, number][]) {
    fluffyTree(g, x, y, s);
  }
  for (const [x, y, s] of [[164, 782, 0.9], [900, 794, 0.92], [1260, 788, 0.88], [-44, 460, 0.85], [-48, 660, 0.78], [1644, 470, 0.85], [1646, 670, 0.78]] as [number, number, number][]) {
    bush(g, x, y, s);
  }
  return g;
}

export interface CloudShadows {
  view: Container;
  tick: (dt: number) => void;
}

/** 云影：三团很淡的云影飘过草地（不压蓝天，低存在感）。 */
export function createCloudShadows(): CloudShadows {
  const view = new Container();
  const clouds: { g: Graphics; speed: number }[] = [];
  const rand = seeded(99);
  for (let i = 0; i < 3; i++) {
    const g = new Graphics();
    const s = 1.4 + rand() * 0.7;
    puffyCloud(g, 0, 0, s, 0x3f7d45, 0x3f7d45);
    g.alpha = 0.07;
    g.position.set(rand() * (WORLD_W + 600) - 300, 360 + rand() * 260);
    view.addChild(g);
    clouds.push({ g, speed: 5 + rand() * 4 });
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
