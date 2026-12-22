/**
 * 猫头鹰重工 2D · SVG/DOM 画法基础件（owner 2026-12-16「2D 模式改造成 SVG DOM 结构」）：
 * 调色盘与旧 Pixi 版一致（青青草原柔和配色）；这里只产出 SVG 字符串/小工具，不依赖任何渲染引擎。
 */
export const INK = 0x4b3d33;
export const FONT = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif';

export const SKY = 0xa7ddf5;
export const SKY_LOW = 0xcdeef9;
export const CLOUD = 0xffffff;
export const CLOUD_SHADE = 0xd7edf7;
export const SUN = 0xffe896;
export const SUN_LIGHT = 0xfff6cf;

export const HILL_FAR = 0xb8e69c;
export const HILL_MID = 0x9bd980;

// 草地基调（owner 2026-12-22 三轮：「土色不好看」）：嫩草黄绿——比原版饱和草绿
// 降饱和、提亮、偏黄，像春天新草坪；绿还是主角，但柔和耐看，不刺眼也不发土。
export const GRASS = 0xcbe3a4;        // 嫩草黄绿（主地面）
export const GRASS_LIGHT = 0xdcefc0;  // 阳光草坪（高光/上缘）
export const GRASS_DARK = 0xb6d38e;   // 深一档的黄绿（下缘/阴影）

export const PATH = 0xf2e7c2;         // 浅奶路（亮路配绿地，像草坪上的小径）
export const PATH_EDGE = 0xd6c08e;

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

export const ROBOT_BLUE = 0x6fb7e0;
export const ROBOT_BLUE_DARK = 0x4685ac;
export const ROBOT_CREAM = 0xfff6e6;

/** 0xRRGGBB → #rrggbb。 */
export function hex(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

/** XML 文本转义（用户需求标题会进 SVG <text>）。 */
export function esc(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/** 多个圆并成一个剪影（先粗描边再整体填色盖掉内部线，与 Pixi 版像素观感一致）。 */
export function unionCircles(
  circles: readonly (readonly [number, number, number])[],
  fill: number,
  opts: { stroke?: number; width?: number } = {},
): string {
  const stroke = opts.stroke ?? INK;
  const width = (opts.width ?? 2.2) * 2.2;
  const outline = circles.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${hex(fill)}" stroke="${hex(stroke)}" stroke-width="${width}"/>`).join('');
  const body = circles.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${hex(fill)}"/>`).join('');
  return `${outline}${body}`;
}

export interface SvgTextOpts {
  size?: number;
  fill?: number;
  weight?: number;
  anchor?: 'start' | 'middle' | 'end';
  stroke?: number;
  strokeWidth?: number;
  family?: string;
  opacity?: number;
  cls?: string;
  extra?: string;
}

export function svgText(text: string, x: number, y: number, opts: SvgTextOpts = {}): string {
  const anchor = opts.anchor ?? 'middle';
  const baseline = anchor === 'middle' ? 'central' : 'alphabetic';
  const attrs = [
    `x="${x}"`,
    `y="${y}"`,
    `font-size="${opts.size ?? 12}"`,
    `font-weight="${opts.weight ?? 700}"`,
    `fill="${hex(opts.fill ?? INK)}"`,
    `text-anchor="${anchor}"`,
    `dominant-baseline="${baseline}"`,
    opts.stroke !== undefined ? `stroke="${hex(opts.stroke)}" stroke-width="${opts.strokeWidth ?? 3}" stroke-linejoin="round" paint-order="stroke fill"` : '',
    opts.family ? `font-family='${opts.family.replace(/'/g, '')}'` : '',
    opts.opacity !== undefined ? `opacity="${opts.opacity}"` : '',
    opts.cls ? `class="${opts.cls}"` : '',
    opts.extra ?? '',
  ].filter(Boolean).join(' ');
  return `<text ${attrs}>${esc(text)}</text>`;
}

/** 奶油圆角铭牌（与旧 plate 同款）。 */
export function plateSvg(text: string, cx: number, cy: number, opts: { size?: number; w?: number; bg?: number; fg?: number } = {}): string {
  const size = opts.size ?? 12;
  // 粗估宽度（中文约 size，英文约 0.6*size）；实际视觉够用即可，不依赖浏览器测宽。
  let units = 0;
  for (const ch of text) units += ch.charCodeAt(0) > 255 ? 1 : 0.62;
  const w = opts.w ?? Math.max(48, units * size + 24);
  const h = size + 12;
  return `<g><rect x="${cx - w / 2}" y="${cy - h / 2}" width="${w}" height="${h}" rx="${h / 2}" fill="${hex(opts.bg ?? CREAM)}" stroke="${hex(INK)}" stroke-width="2.2"/>${svgText(text, cx, cy, { size, fill: opts.fg ?? WOOD_DARK, weight: 800 })}</g>`;
}

/** 从点列表拼 path d。 */
export function polyPath(points: readonly (readonly [number, number])[], close = false): string {
  return `${points.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')}${close ? ' Z' : ''}`;
}

/** 在 DOM 里建一个 SVG 分组并塞入标记串。 */
export function svgGroup(markup: string, cls?: string): SVGGElement {
  const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  if (cls) g.setAttribute('class', cls);
  g.innerHTML = markup;
  return g;
}

/** 建一个 HTML 气泡（尾尖锚点在世界坐标 x,y）。 */
export interface BubbleEl {
  anchor: HTMLDivElement;
  body: HTMLDivElement;
  setText: (text: string) => void;
  setVisible: (visible: boolean) => void;
  setPos: (x: number, y: number) => void;
  destroy: () => void;
}

export function createBubble(overlay: HTMLElement, cls: string, opts: { tail?: boolean; onClick?: () => void } = {}): BubbleEl {
  const anchor = document.createElement('div');
  anchor.className = `svg-bubble-anchor ${cls}${opts.tail === false ? ' notail' : ''}`;
  const body = document.createElement('div');
  body.className = 'svg-bubble-body';
  anchor.appendChild(body);
  if (opts.onClick) {
    body.style.pointerEvents = 'auto';
    body.style.cursor = 'pointer';
    body.addEventListener('click', (event) => {
      event.stopPropagation();
      opts.onClick?.();
    });
  }
  overlay.appendChild(anchor);
  return {
    anchor,
    body,
    setText: (text: string) => {
      if (body.textContent !== text) body.textContent = text;
    },
    setVisible: (visible: boolean) => {
      anchor.style.display = visible ? '' : 'none';
    },
    setPos: (x: number, y: number) => {
      anchor.style.left = `${x}px`;
      anchor.style.top = `${y}px`;
    },
    destroy: () => {
      anchor.remove();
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
