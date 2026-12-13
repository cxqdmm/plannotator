/**
 * 数字化工厂 · 画法基础件：调色、描边、立体方块、名牌、气泡。
 *
 * 画风（owner 2026-12-10 拍板「卡通 Q 版俯视」）：斜俯视——东西都是「正面 + 顶面」
 * 两块方块，深墨色粗描边，柔和地面阴影。全部用 Graphics 现画，不带任何图片资源。
 */
import { Container, Graphics, Text } from 'pixi.js';

/** 描边墨色（全厂统一）。 */
export const INK = 0x2b3440;
export const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';
/** 艺术字（毛笔楷书,木牌/招牌上用）。 */
export const KAITI = '"KaiTi", "STKaiti", "Kaiti SC", "DFKai-SB", "SimKai", serif';

/** 调亮（amount>0，往白走）或调暗（amount<0，往黑走）。 */
export function shade(color: number, amount: number): number {
  const channel = (value: number): number => Math.round(amount >= 0 ? value + (255 - value) * amount : value * (1 + amount));
  return (channel((color >> 16) & 255) << 16) | (channel((color >> 8) & 255) << 8) | channel(color & 255);
}

/** 地面软阴影。 */
export function softShadow(g: Graphics, cx: number, cy: number, rx: number, ry: number, alpha = 0.16): void {
  g.ellipse(cx, cy, rx, ry).fill({ color: 0x1f2933, alpha });
}

/** 立体方块的落点几何（细节往上面摆时用）。 */
export interface BlockGeo {
  x0: number;
  x1: number;
  /** 正面顶边（= 顶面底边）的 y。 */
  yFront: number;
  /** 顶面顶边的 y。 */
  yTop: number;
  bottom: number;
}

/** 斜俯视方块：一圈描边的正面 + 顶面。cx=中心 x，by=正面底边 y，h=正面高，d=顶面进深。 */
export function block(g: Graphics, cx: number, by: number, w: number, h: number, d: number, front: number, top: number = shade(front, 0.2), r = 8): BlockGeo {
  const x0 = cx - w / 2;
  const x1 = cx + w / 2;
  const yFront = by - h;
  const yTop = yFront - d;
  const inset = 1.5;
  g.roundRect(x0, yTop, w, h + d, r).fill(front).stroke({ width: 3, color: INK });
  g.moveTo(x0 + inset, yFront)
    .lineTo(x0 + inset, yTop + r)
    .arcTo(x0 + inset, yTop + inset, x0 + r, yTop + inset, r - inset)
    .lineTo(x1 - r, yTop + inset)
    .arcTo(x1 - inset, yTop + inset, x1 - inset, yTop + r, r - inset)
    .lineTo(x1 - inset, yFront)
    .closePath()
    .fill(top);
  g.moveTo(x0 + inset, yFront).lineTo(x1 - inset, yFront).stroke({ width: 2, color: INK, alpha: 0.22 });
  g.roundRect(x0 + 7, yFront + 5, w - 14, 4, 2).fill({ color: 0xffffff, alpha: 0.22 });
  return { x0, x1, yFront, yTop, bottom: by };
}

/** 一团圆（树冠、云）的并集描边：先各自描边，再整体填色盖掉内部的线。 */
export function blob(g: Graphics, circles: readonly (readonly [number, number, number])[], fill: number, highlight: number = shade(fill, 0.22)): void {
  for (const [x, y, r] of circles) g.circle(x, y, r).fill(fill).stroke({ width: 3, color: INK });
  for (const [x, y, r] of circles) g.circle(x, y, r).fill(fill);
  for (const [x, y, r] of circles) g.circle(x - r * 0.28, y - r * 0.32, r * 0.42).fill({ color: highlight, alpha: 0.7 });
}

export interface LabelOpts {
  color?: number;
  weight?: '400' | '500' | '600' | '700' | '800';
  align?: 'left' | 'center' | 'right';
  /** 描边色（压在彩色底上的白字用）。 */
  stroke?: number;
  strokeWidth?: number;
  /** 换字体（艺术字木牌用 KAITI）。 */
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

/** 铭牌：圆角白底 + 居中字。 */
export function plate(text: string, cx: number, cy: number, opts: { w?: number; size?: number; bg?: number; fg?: number } = {}): Container {
  const size = opts.size ?? 12;
  const view = centered(text, size, { color: opts.fg ?? INK });
  const w = opts.w ?? Math.max(44, view.width + 20);
  const h = size + 11;
  const g = new Graphics();
  g.roundRect(cx - w / 2, cy - h / 2, w, h, h / 2).fill(opts.bg ?? 0xfffdf5).stroke({ width: 2.5, color: INK });
  view.position.set(cx, cy);
  const group = new Container();
  group.addChild(g, view);
  return group;
}

export interface Bubble {
  view: Container;
  /** 换字并按新字重排底框。 */
  setText: (text: string) => void;
}

/** 对话气泡：原点在尾巴尖（摆在哪就指向哪）。 */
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
    g.roundRect(-w / 2, -h - 4, w, h, Math.min(12, h / 2)).fill(bg).stroke({ width: 2.5, color: INK });
    if (opts.tail !== false) {
      g.poly([-7, -5, 7, -5, 0, 6]).fill(bg).stroke({ width: 2.5, color: INK, join: 'round' });
      g.rect(-5.5, -7, 11, 4).fill(bg);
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
