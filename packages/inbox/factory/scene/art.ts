/**
 * 猫头鹰重工 2D 园圃 · 青青草原画法基础件（owner 2026-12-16「喜羊羊灰太狼那种青青草原风格，
 * 不容易眼睛疲劳」）：天空蓝、草绿、云白、暖木色、柔和的番茄红与奶油黄；描边用柔棕墨色，
 * 圆角、软阴影、扁平清爽；全部用 Graphics 现画，不带任何图片资源。
 */
import { Container, Graphics, Text } from 'pixi.js';

/* ── 青青草原调色盘（低饱和、柔和、不刺眼）── */
export const INK = 0x4b3d33; // 柔棕墨色（全厂描边）
export const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';

export const SKY = 0xa7ddf5;
export const SKY_LOW = 0xcdeef9;
export const CLOUD = 0xffffff;
export const CLOUD_SHADE = 0xd7edf7;
export const SUN = 0xffe896;
export const SUN_LIGHT = 0xfff6cf;

export const HILL_FAR = 0xb8e69c;
export const HILL_MID = 0x9bd980;
export const HILL_NEAR = 0x86cf6f;

export const GRASS = 0x7bc964;
export const GRASS_LIGHT = 0x94d97c;
export const GRASS_DARK = 0x69ba55;

export const PATH = 0xf3e4bd;
export const PATH_EDGE = 0xd6bb8d;

export const WOOD = 0xd2a06d;
export const WOOD_DARK = 0xa87546;
export const WOOD_LIGHT = 0xedd3a8;
export const CREAM = 0xfff3dc;

export const TOMATO = 0xe8896f;
export const TOMATO_DARK = 0xc9674f;
export const BUTTER = 0xffd67a;
export const BUTTER_DARK = 0xdaa74c;

export const LEAF = 0x5bb45c;
export const LEAF_DARK = 0x42954b;
export const LEAF_LIGHT = 0x8ad97c;

export const WATER = 0x7fcbe8;
export const WATER_LIGHT = 0xb3e4f4;
export const SKY_BLUE = 0x6fb7e0;
export const SKY_BLUE_DARK = 0x4a8fba;

export const ROBOT_BLUE = 0x6fb7e0;
export const ROBOT_BLUE_DARK = 0x4685ac;
export const ROBOT_CREAM = 0xfff6e6;

/** 调亮（amount>0，往白走）或调暗（amount<0，往黑走）。 */
export function shade(color: number, amount: number): number {
  const channel = (value: number): number => Math.round(amount >= 0 ? value + (255 - value) * amount : value * (1 + amount));
  return (channel((color >> 16) & 255) << 16) | (channel((color >> 8) & 255) << 8) | channel(color & 255);
}

/** 地面软阴影（青草上的淡棕绿影）。 */
export function softShadow(g: Graphics, cx: number, cy: number, rx: number, ry: number, alpha = 0.16): void {
  g.ellipse(cx, cy, rx, ry).fill({ color: 0x35532f, alpha });
}

/** 多个圆并成一个圆润剪影：先粗描边再整体填色盖掉内部线。 */
export function unionCircles(
  g: Graphics,
  circles: readonly (readonly [number, number, number])[],
  fill: number,
  opts: { stroke?: number; width?: number } = {},
): void {
  const stroke = opts.stroke ?? INK;
  const width = (opts.width ?? 2.2) * 2.2;
  if (opts.width !== 0) {
    for (const [x, y, r] of circles) g.circle(x, y, r).fill(fill).stroke({ width, color: stroke });
  } else {
    for (const [x, y, r] of circles) g.circle(x, y, r).fill(fill);
  }
  for (const [x, y, r] of circles) g.circle(x, y, r).fill(fill);
}

/** 青青草原的蓬松白云：几团圆弧 + 平底，底沿带一点浅蓝阴影（无粗描边）。 */
export function puffyCloud(g: Graphics, cx: number, cy: number, s: number, fill: number = CLOUD, shadeColor: number = CLOUD_SHADE): void {
  const circles: [number, number, number][] = [
    [cx - 30 * s, cy + 2 * s, 14 * s],
    [cx - 10 * s, cy - 8 * s, 20 * s],
    [cx + 14 * s, cy - 3 * s, 16 * s],
    [cx + 32 * s, cy + 4 * s, 11 * s],
  ];
  // 先画浅蓝底影（下沿偏下一点点，露出软边）
  for (const [x, y, r] of circles) g.circle(x, y + 2.2 * s, r).fill(shadeColor);
  g.roundRect(cx - 42 * s, cy + 4 * s, 84 * s, 14 * s, 7 * s).fill(shadeColor);
  for (const [x, y, r] of circles) g.circle(x, y, r).fill(fill);
  g.roundRect(cx - 42 * s, cy + 2 * s, 84 * s, 14 * s, 7 * s).fill(fill);
}

/** 圆角面板（带柔棕描边/可选底影）。 */
export function roundPanel(
  g: Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  opts: { fill: number; stroke?: number; width?: number; inner?: number } = { fill: CREAM },
): void {
  const radius = Math.min(r, w / 2, h / 2);
  if (opts.width !== 0) g.roundRect(x, y, w, h, radius).fill(opts.fill).stroke({ width: opts.width ?? 2.4, color: opts.stroke ?? INK });
  else g.roundRect(x, y, w, h, radius).fill(opts.fill);
  if (opts.inner !== undefined) {
    const inset = 3;
    g.roundRect(x + inset, y + inset, w - inset * 2, h - inset * 2, Math.max(2, radius - inset)).stroke({ width: 1.2, color: opts.inner, alpha: 0.8 });
  }
}

/** 机器人关节：奶油黄圆环 + 柔棕墨心（肩/肘/腕/胯/膝通用）。 */
export function joint(g: Graphics, x: number, y: number, r: number, fill: number = BUTTER): void {
  g.circle(x, y, r).fill(fill).stroke({ width: 2, color: INK });
  g.circle(x, y, Math.max(1, r * 0.34)).fill(INK);
}

export interface LabelOpts {
  color?: number;
  weight?: '400' | '500' | '600' | '700' | '800';
  align?: 'left' | 'center' | 'right';
  stroke?: number;
  strokeWidth?: number;
  font?: string;
}

/** 文字（中文用系统字体；resolution 固定 2 倍，缩放后不糊）。 */
export function label(text: string, size: number, opts: LabelOpts = {}): Text {
  const view = new Text({
    text,
    style: {
      fontFamily: opts.font ?? FONT,
      fontSize: size,
      fontWeight: opts.weight ?? '700',
      fill: opts.color ?? INK,
      align: opts.align ?? 'left',
      ...(opts.stroke === undefined ? {} : { stroke: { color: opts.stroke, width: opts.strokeWidth ?? 3, join: 'round' } }),
    },
  });
  view.resolution = 2;
  return view;
}

/** 居中文字。 */
export function centered(text: string, size: number, opts: LabelOpts = {}): Text {
  const view = label(text, size, opts);
  view.anchor.set(0.5, 0.5);
  return view;
}

/** 铭牌：奶油底圆角木牌 + 暖棕字（青青草原风）。 */
export function plate(text: string, cx: number, cy: number, opts: { w?: number; size?: number; bg?: number; fg?: number } = {}): Container {
  const size = opts.size ?? 12;
  const view = centered(text, size, { color: opts.fg ?? WOOD_DARK, weight: '800' });
  const w = opts.w ?? Math.max(48, view.width + 24);
  const h = size + 12;
  const g = new Graphics();
  g.roundRect(cx - w / 2, cy - h / 2, w, h, h / 2).fill(opts.bg ?? CREAM).stroke({ width: 2.2, color: INK });
  view.position.set(cx, cy);
  const group = new Container();
  group.addChild(g, view);
  return group;
}

export interface Bubble {
  view: Container;
  setText: (text: string) => void;
}

/** 对话气泡：原点在尾巴尖（摆在哪就指向哪）；白羊风白底柔棕描边。 */
export function bubble(text: string, size = 12, opts: { bg?: number; fg?: number; tail?: boolean } = {}): Bubble {
  const bg = opts.bg ?? 0xffffff;
  const g = new Graphics();
  const view = new Container();
  const words = label(text, size, { color: opts.fg ?? INK });
  const padX = 10;
  const padY = 6;
  const draw = (): void => {
    const w = words.width + padX * 2;
    const h = words.height + padY * 2;
    g.clear();
    g.roundRect(-w / 2, -h - 4, w, h, Math.min(12, h / 2)).fill(bg).stroke({ width: 2.2, color: INK });
    if (opts.tail !== false) {
      g.poly([-7, -5, 7, -5, 0, 6]).fill(bg).stroke({ width: 2.3, color: INK, join: 'round' });
      g.rect(-5.5, -7.5, 11, 4.5).fill(bg);
    }
    words.position.set(-words.width / 2, -h - 4 + padY);
  };
  draw();
  view.addChild(g, words);
  return {
    view,
    setText: (next: string) => {
      if (words.text === next) return;
      words.text = next;
      draw();
    },
  };
}

/** 固定种子的伪随机（装饰摆放每次一样，不随刷新乱跳）。 */
export function seeded(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** 帧率无关的指数趋近。 */
export const approach = (current: number, target: number, rate: number, dt: number): number => target + (current - target) * Math.exp(-rate * dt);
