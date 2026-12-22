/**
 * 猫头鹰重工 2D · 青青草原 SVG 底景（静态图层：只生成一次，浏览器自行缓存）：
 * 蓝天、白云、柔黄太阳、圆润草坡、草坪色块、浅沙小路、荷叶池塘、四周圆团果树与小花。
 */
import {
  BUTTER,
  CLOUD,
  CLOUD_SHADE,
  CREAM,
  GRASS,
  GRASS_DARK,
  GRASS_LIGHT,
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
  hex,
  unionCircles,
} from './gfx';
import { WORLD_W } from './layout';

function cloudShape(s: number): string {
  const circles: [number, number, number][] = [
    [-30 * s, 2 * s, 14 * s],
    [-10 * s, -8 * s, 20 * s],
    [14 * s, -3 * s, 16 * s],
    [32 * s, 4 * s, 11 * s],
  ];
  const shade = circles.map(([x, y, r]) => `<circle cx="${x}" cy="${y + 2.2 * s}" r="${r}" fill="${hex(CLOUD_SHADE)}"/>`).join('')
    + `<rect x="${-42 * s}" y="${4 * s}" width="${84 * s}" height="${14 * s}" rx="${7 * s}" fill="${hex(CLOUD_SHADE)}"/>`;
  const white = circles.map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${hex(CLOUD)}"/>`).join('')
    + `<rect x="${-42 * s}" y="${2 * s}" width="${84 * s}" height="${14 * s}" rx="${7 * s}" fill="${hex(CLOUD)}"/>`;
  return shade + white;
}

function treeMarkup(x: number, y: number, s: number): string {
  const trunk = `<rect x="${x - 4 * s}" y="${y - 20 * s}" width="${8 * s}" height="${22 * s}" rx="${4 * s}" fill="${hex(WOOD_DARK)}" stroke="${hex(INK)}" stroke-width="2.2"/>`;
  const canopy = unionCircles(
    [
      [x - 14 * s, y - 32 * s, 16 * s],
      [x + 13 * s, y - 33 * s, 16 * s],
      [x, y - 46 * s, 20 * s],
    ],
    LEAF,
    { width: 2.2 },
  );
  const highlight = `<circle cx="${x - 8 * s}" cy="${y - 50 * s}" r="${9 * s}" fill="${hex(LEAF_LIGHT)}"/>`;
  const fruit = ([[-9, -36], [8, -41]] as const).map(([fx, fy]) => `<circle cx="${x + fx * s}" cy="${y + fy * s}" r="${3.2 * s}" fill="${hex(TOMATO)}" stroke="${hex(INK)}" stroke-width="1.3"/>`).join('');
  return `<g class="svg-tree-obj"><ellipse cx="${x + 3 * s}" cy="${y + 2 * s}" rx="${22 * s}" ry="${6 * s}" fill="#35532f" fill-opacity="0.14"/>${trunk}${canopy}${highlight}${fruit}</g>`;
}

function bushMarkup(x: number, y: number, s: number): string {
  const blobs = unionCircles(
    [
      [x - 10 * s, y - 6 * s, 9 * s],
      [x + 9 * s, y - 7 * s, 10 * s],
      [x, y - 13 * s, 11 * s],
    ],
    LEAF,
    { width: 2 },
  );
  return `<g class="svg-bush"><ellipse cx="${x + 2}" cy="${y + 3}" rx="${18 * s}" ry="${5 * s}" fill="#35532f" fill-opacity="0.12"/>${blobs}<circle cx="${x - 3 * s}" cy="${y - 15 * s}" r="${4.5 * s}" fill="${hex(LEAF_LIGHT)}"/><circle cx="${x + 6 * s}" cy="${y - 10 * s}" r="${2.8 * s}" fill="${hex(CREAM)}"/><circle cx="${x + 6 * s}" cy="${y - 10 * s}" r="${1.1 * s}" fill="${hex(BUTTER)}"/></g>`;
}

/** 草簇（owner 2026-12-22「简单的草点缀边缘」）：三五根弧线小草，无描边、低对比，近景才看得清。 */
function tuftMarkup(x: number, y: number, s: number, dark = false): string {
  const stroke = hex(dark ? 0x7fae5c : 0x9cc478);
  const blades: string[] = [];
  const shapes: [number, number, number][] = [[-6, 13, -5], [0, 17, 0], [6, 14, 5]];
  for (const [bx, h, lean] of shapes) {
    blades.push(`<path d="M${(x + bx * s).toFixed(1)} ${y} Q${(x + (bx + lean * 0.6) * s).toFixed(1)} ${(y - h * s * 0.6).toFixed(1)} ${(x + (bx + lean) * s).toFixed(1)} ${(y - h * s).toFixed(1)}" fill="none" stroke="${stroke}" stroke-width="${(1.8 * s).toFixed(2)}" stroke-linecap="round"/>`);
  }
  return `<g class="svg-tuft">${blades.join('')}</g>`;
}

function daisyMarkup(x: number, y: number, r: number, petal: number, alpha = 0.85): string {
  let out = '';
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
    out += `<circle cx="${(x + Math.cos(a) * r).toFixed(1)}" cy="${(y + Math.sin(a) * r).toFixed(1)}" r="${(r * 0.72).toFixed(1)}" fill="${hex(petal)}" fill-opacity="${alpha}"/>`;
  }
  out += `<circle cx="${x}" cy="${y}" r="${(r * 0.5).toFixed(1)}" fill="${hex(BUTTER)}" fill-opacity="${alpha}"/>`;
  return out;
}

/** 静态整幅底景（<g> 内容）。 */
export function terrainSvg(): string {
  const parts: string[] = [];

  /* ── 1. 蓝天 + 太阳 + 云 ── */
  // 天空（owner 2026-12-22「天地山还是有分割」）：整面纵向渐变 SKY→SKY_LOW——
  // 不再用色带矩形叠（每条矩形的边都是一条线），地平线附近自然过渡成雾白。
  parts.push(`<defs><linearGradient id="pn-sky" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${hex(SKY)}"/>
    <stop offset="0.62" stop-color="${hex(SKY)}"/>
    <stop offset="1" stop-color="${hex(SKY_LOW)}"/>
  </linearGradient></defs>`);
  parts.push(`<rect x="-1400" y="-1000" width="4400" height="1400" fill="url(#pn-sky)"/>`);
  parts.push(`<defs><linearGradient id="pn-dawn" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${hex(SUN_LIGHT)}" stop-opacity="0"/>
    <stop offset="0.5" stop-color="${hex(SUN_LIGHT)}" stop-opacity="0.4"/>
    <stop offset="1" stop-color="${hex(SUN_LIGHT)}" stop-opacity="0"/>
  </linearGradient></defs>`);
  // 地平线晨霞：一道渐隐暖光，把视线温柔地交接到地面。
  parts.push(`<rect x="-1400" y="160" width="4400" height="150" fill="url(#pn-dawn)"/>`);
  const sx = 800;
  const sy = 140;
  parts.push(`<circle cx="${sx}" cy="${sy}" r="58" fill="${hex(SUN_LIGHT)}" fill-opacity="0.5"/>`);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    parts.push(`<line x1="${(sx + Math.cos(a) * 46).toFixed(1)}" y1="${(sy + Math.sin(a) * 46).toFixed(1)}" x2="${(sx + Math.cos(a) * 62).toFixed(1)}" y2="${(sy + Math.sin(a) * 62).toFixed(1)}" stroke="${hex(SUN)}" stroke-width="5" stroke-linecap="round" opacity="0.8"/>`);
  }
  parts.push(`<circle cx="${sx}" cy="${sy}" r="40" fill="${hex(SUN)}"/>`);
  parts.push(`<circle cx="${sx - 11}" cy="${sy - 11}" r="18" fill="${hex(SUN_LIGHT)}" fill-opacity="0.65"/>`);
  const clouds: [number, number, number, number][] = [
    [130, 118, 1.05, 24],
    [400, 86, 0.75, 30],
    [600, 168, 0.55, 34],
    [1050, 98, 0.85, 27],
    [1420, 140, 1.0, 22],
  ];
  for (const [cx, cy, s, dur] of clouds) {
    parts.push(`<g transform="translate(${cx} ${cy})"><g class="svg-cloud" style="animation-duration:${dur}s;animation-delay:-${(cx % 9).toFixed(1)}s">${cloudShape(s)}</g></g>`);
  }

  /* ── 2. 两层圆润草坡 ── */
  const ridge = (base: number, amp: number, len: number, phase: number): [number, number][] => {
    const pts: [number, number][] = [];
    for (let x = -400; x <= WORLD_W + 400; x += 20) {
      const wave = Math.sin((x / len) * Math.PI * 2 + phase);
      pts.push([x, base - (0.5 + 0.5 * wave) * amp]);
    }
    return pts;
  };
  // 坡（owner 2026-12-22「横向色块生硬」）：填色用纵向渐变——坡顶实色、坡脚渐隐透明，
  // 与后面的地面交融，消灭「坡贴在地面上的基线」。渐变按每层坡自己的 bbox 走（objectBoundingBox）。
  const hill = (base: number, amp: number, len: number, phase: number, fill: number, id: string, fadeTo = 340): void => {
    const pts = ridge(base, amp, len, phase);
    const top = base - amp;
    const d = `M${pts[0]![0]} ${pts[0]![1].toFixed(1)} ${pts.slice(1).map(([x, y]) => `L${x} ${y.toFixed(1)}`).join(' ')} L${WORLD_W + 400} ${fadeTo} L-400 ${fadeTo} Z`;
    // 坡顶 0.9 透明度（owner 2026-12-22「天和山有分割」）：山体带大气感，
    // 轮廓不实贴天空；坡脚照旧渐隐进地面。
    parts.push(`<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${hex(fill)}" stop-opacity="0.9"/><stop offset="0.55" stop-color="${hex(fill)}" stop-opacity="0.75"/><stop offset="1" stop-color="${hex(fill)}" stop-opacity="0"/></linearGradient></defs>`);
    parts.push(`<path d="${d}" fill="url(#${id})"/>`);
    void top;
  };
  // 色带（owner 2026-12-22 三轮）：远坡雾绿 → 中坡草绿 → 地面嫩草黄绿，
  // 由深到浅向观者展开，天空到地面自然衔接。
  hill(224, 42, 520, 0.6, 0xc7e5bb, "pn-hill-far");
  hill(252, 24, 430, 2.0, 0xb2d89e, "pn-hill-mid", 330);
  // 远坡小树
  for (const [tx, ty, ts] of [[46, 220, 0.6], [520, 224, 0.55], [1030, 220, 0.55], [1480, 218, 0.62]] as const) {
    parts.push(`<g><rect x="${tx - 2.5 * ts}" y="${ty - 2 * ts}" width="${5 * ts}" height="${9 * ts}" rx="${2 * ts}" fill="${hex(WOOD_DARK)}"/>${unionCircles([[tx - 10 * ts, ty - 12 * ts, 10 * ts], [tx + 10 * ts, ty - 13 * ts, 10 * ts], [tx, ty - 21 * ts, 13 * ts]], LEAF, { width: 1.8 })}</g>`);
  }

  /* ── 3. 草原（owner 2026-12-22「直线划分生硬」→ 全渐变 + 模糊光斑）── */
  hill(272, 14, 640, 0.9, 0xa8d190, "pn-hill-near", 360);
  // 主地面：一张纵向渐变（坡脚阳光高光 → 嫩草黄绿 → 底部深绿渐沉），零硬边；
  // 场区中间保持素净。近处最近的一层坡自身也渐隐进这个渐变。
  parts.push(`<defs><linearGradient id="pn-ground" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${hex(GRASS_LIGHT)}" stop-opacity="0"/>
    <stop offset="0.05" stop-color="${hex(GRASS_LIGHT)}" stop-opacity="0.4"/>
    <stop offset="0.13" stop-color="${hex(GRASS_LIGHT)}" stop-opacity="0.85"/>
    <stop offset="0.26" stop-color="${hex(GRASS)}"/>
    <stop offset="0.72" stop-color="${hex(GRASS)}"/>
    <stop offset="1" stop-color="${hex(0x9cc283)}"/>
  </linearGradient></defs>`);
  parts.push(`<rect x="-1400" y="282" width="4400" height="2400" fill="url(#pn-ground)"/>`);
  // 草坪光影（owner 2026-12-22）：光斑整体过一遍高斯模糊（静态 SVG 只栅格化一次），
  // 边缘化开，像云影落在草坪上——彻底没有「贴上去的椭圆」感。
  const lawnPatches: [number, number, number, number, number][] = [
    [180, 420, 210, 56, 0], [760, 500, 260, 64, 1], [1240, 470, 220, 58, 0],
    [420, 660, 240, 62, 1], [1060, 690, 260, 66, 0], [60, 640, 170, 48, 1],
    [1440, 560, 200, 54, 1],
  ];
  parts.push(`<defs><filter id="pn-soft" x="-30%" y="-120%" width="160%" height="340%"><feGaussianBlur stdDeviation="26"/></filter></defs>`);
  parts.push(`<g filter="url(#pn-soft)">${lawnPatches.map(([px, py, prx, pry, isLight]) =>
    `<ellipse cx="${px}" cy="${py}" rx="${prx}" ry="${pry}" fill="${hex(isLight ? GRASS_LIGHT : GRASS_DARK)}" fill-opacity="${isLight ? 0.5 : 0.38}"/>`).join("")}</g>`);
  // 小雏菊
  const spots: [number, number, number][] = [
    [-20, 350, 4.5], [70, 430, 4], [150, 380, 4.2], [1440, 352, 4.4], [1530, 420, 4.2], [1560, 560, 4],
    [40, 610, 4.2], [80, 720, 4.6], [1540, 700, 4.4], [1500, 800, 4.2], [120, 860, 4.5], [1460, 866, 4.5],
    [780, 836, 4.8], [940, 858, 4.2], [1080, 836, 4.6], [1340, 790, 4.2], [760, 742, 4.2], [880, 752, 4],
  ];
  spots.forEach(([x, y, r], i) => {
    parts.push(daisyMarkup(x, y, r, i % 3 === 0 ? 0xfff4ee : i % 3 === 1 ? 0xfff6cf : 0xffe2e7, 0.9));
  });

  // 边缘草簇（owner 2026-12-22）：上缘（基础设施区前沿）与下缘（出货带上方）各一排，
  // 中间场区刻意留空——工单/机器人/木牌在那儿活动，不再抢眼。
  const tuftsTop: [number, number, number][] = [
    [90, 346, 1], [240, 336, 0.85], [420, 348, 0.9], [610, 338, 1.05], [820, 344, 0.9],
    [1020, 336, 0.95], [1210, 348, 0.85], [1400, 340, 1], [1540, 350, 0.9],
  ];
  const tuftsBottom: [number, number, number][] = [
    [110, 892, 1.05], [300, 902, 0.9], [520, 896, 1], [900, 904, 0.9],
    [1100, 894, 1.02], [1320, 900, 0.88], [1500, 890, 1],
    [-60, 500, 1.1], [-70, 640, 1], [1668, 520, 1.1], [1670, 660, 1],
  ];
  for (const [tx, ty, ts] of tuftsTop) parts.push(tuftMarkup(tx, ty, ts));
  for (const [tx, ty, ts] of tuftsBottom) parts.push(tuftMarkup(tx, ty, ts, true));
  // 下缘再补两丛灌木（左右角）
  parts.push(bushMarkup(-30, 900, 0.8));
  parts.push(bushMarkup(1636, 896, 0.82));

  /* ── 4. 小路（owner 2026-12-22 审美）：压色融地 + 两侧虚线小石子 ── */
  parts.push(`<rect x="44" y="558" width="${WORLD_W - 88}" height="30" rx="15" fill="${hex(PATH)}" stroke="${hex(PATH_EDGE)}" stroke-width="2"/>`);
  for (let px = 90; px < WORLD_W - 70; px += 64) {
    parts.push(`<ellipse cx="${px}" cy="573" rx="4.5" ry="2.6" fill="${hex(PATH_EDGE)}" fill-opacity="0.55"/>`);
  }

  /* ── 5. 荷塘（owner 2026-12-22 审美：挪到左下弯位，避开场区中轴） ── */
  {
    const cx = 240;
    const cy = 858;
    parts.push(`<ellipse cx="${cx + 5}" cy="${cy + 5}" rx="106" ry="34" fill="#35532f" fill-opacity="0.12"/>`);
    parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="122" ry="42" fill="${hex(GRASS_LIGHT)}" fill-opacity="0.75"/>`);
    parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="112" ry="37" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2.4"/>`);
    parts.push(`<ellipse cx="${cx}" cy="${cy}" rx="104" ry="32" fill="${hex(WATER)}"/>`);
    parts.push(`<ellipse cx="${cx - 8}" cy="${cy - 4}" rx="78" ry="21" fill="${hex(WATER_LIGHT)}"/>`);
    for (const [lx, ly, lr, col] of [[570, 851, 13, LEAF], [676, 838, 11, LEAF_LIGHT]] as const) {
      parts.push(`<ellipse cx="${lx}" cy="${ly}" rx="${lr}" ry="${(lr * 0.62).toFixed(1)}" fill="${hex(col)}" stroke="${hex(INK)}" stroke-width="1.6"/>`);
    }
    for (let k = 0; k < 5; k++) {
      const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
      parts.push(`<ellipse cx="${(cx + 2 + Math.cos(a) * 7).toFixed(1)}" cy="${(cy - 12 + Math.sin(a) * 5).toFixed(1)}" rx="4.6" ry="3" fill="#fff6ee" stroke="${hex(INK)}" stroke-width="1.2"/>`);
    }
    parts.push(`<circle cx="${cx + 2}" cy="${cy - 12}" r="2.4" fill="${hex(BUTTER)}"/>`);
    parts.push(`<ellipse cx="650" cy="852" rx="9" ry="4.2" fill="${hex(TOMATO)}" stroke="${hex(INK)}" stroke-width="1.5"/>`);
    parts.push(`<polygon points="658,852 667,847 667,857" fill="${hex(TOMATO)}" stroke="${hex(INK)}" stroke-width="1.5" stroke-linejoin="round"/>`);
  }

  /* ── 6. 四周果树与花丛 ── */
  for (const [x, y, s] of [[40, 808, 1.0], [230, 846, 0.88], [986, 834, 0.96], [1384, 846, 0.96], [1592, 808, 1.04]] as const) {
    parts.push(treeMarkup(x, y, s));
  }
  for (const [x, y, s] of [[164, 782, 0.9], [900, 794, 0.92], [1260, 788, 0.88], [-44, 460, 0.85], [-48, 660, 0.78], [1644, 470, 0.85], [1646, 670, 0.78]] as const) {
    parts.push(bushMarkup(x, y, s));
  }

  return parts.join('');
}
