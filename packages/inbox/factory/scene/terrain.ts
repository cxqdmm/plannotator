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
  hex,
  seeded,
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
  const rand = seeded(20261216);
  const parts: string[] = [];

  /* ── 1. 蓝天 + 太阳 + 云 ── */
  parts.push(`<rect x="-1400" y="-1000" width="4400" height="2200" fill="${hex(SKY)}"/>`);
  parts.push(`<rect x="-1400" y="160" width="4400" height="170" fill="${hex(SKY_LOW)}" fill-opacity="0.75"/>`);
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
  const hill = (base: number, amp: number, len: number, phase: number, fill: number): void => {
    const pts = ridge(base, amp, len, phase);
    const d = `M${pts[0]![0]} ${pts[0]![1].toFixed(1)} ${pts.slice(1).map(([x, y]) => `L${x} ${y.toFixed(1)}`).join(' ')} L${WORLD_W + 400} 340 L-400 340 Z`;
    parts.push(`<path d="${d}" fill="${hex(fill)}"/>`);
  };
  hill(224, 42, 520, 0.6, HILL_FAR);
  hill(252, 24, 430, 2.0, HILL_MID);
  // 远坡小树
  for (const [tx, ty, ts] of [[46, 220, 0.6], [520, 224, 0.55], [1030, 220, 0.55], [1480, 218, 0.62]] as const) {
    parts.push(`<g><rect x="${tx - 2.5 * ts}" y="${ty - 2 * ts}" width="${5 * ts}" height="${9 * ts}" rx="${2 * ts}" fill="${hex(WOOD_DARK)}"/>${unionCircles([[tx - 10 * ts, ty - 12 * ts, 10 * ts], [tx + 10 * ts, ty - 13 * ts, 10 * ts], [tx, ty - 21 * ts, 13 * ts]], LEAF, { width: 1.8 })}</g>`);
  }

  /* ── 3. 草原 ── */
  hill(272, 14, 640, 0.9, HILL_MID);
  parts.push(`<rect x="-1400" y="282" width="4400" height="2400" fill="${hex(GRASS)}"/>`);
  for (let i = 0; i < 9; i++) {
    const x = -100 + rand() * (WORLD_W + 200);
    const y = 350 + rand() * 500;
    const rx = 130 + rand() * 90;
    const ry = 38 + rand() * 20;
    parts.push(`<ellipse cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" rx="${rx.toFixed(1)}" ry="${ry.toFixed(1)}" fill="${hex(i % 2 === 0 ? GRASS_LIGHT : GRASS_DARK)}" fill-opacity="${i % 2 === 0 ? 0.3 : 0.14}"/>`);
  }
  // 小雏菊
  const spots: [number, number, number][] = [
    [-20, 350, 4.5], [70, 430, 4], [150, 380, 4.2], [1440, 352, 4.4], [1530, 420, 4.2], [1560, 560, 4],
    [40, 610, 4.2], [80, 720, 4.6], [1540, 700, 4.4], [1500, 800, 4.2], [120, 860, 4.5], [1460, 866, 4.5],
    [780, 836, 4.8], [940, 858, 4.2], [1080, 836, 4.6], [1340, 790, 4.2], [760, 742, 4.2], [880, 752, 4],
  ];
  spots.forEach(([x, y, r], i) => {
    parts.push(daisyMarkup(x, y, r, i % 3 === 0 ? 0xfff4ee : i % 3 === 1 ? 0xfff6cf : 0xffe2e7, 0.9));
  });

  /* ── 4. 小路 ── */
  parts.push(`<rect x="44" y="558" width="${WORLD_W - 88}" height="30" rx="15" fill="${hex(PATH)}" stroke="${hex(PATH_EDGE)}" stroke-width="2.2"/>`);

  /* ── 5. 荷塘 ── */
  {
    const cx = 620;
    const cy = 845;
    parts.push(`<ellipse cx="${cx + 5}" cy="${cy + 5}" rx="106" ry="34" fill="#35532f" fill-opacity="0.12"/>`);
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

  /* ── 7. 云影（飘过草地；CSS 动画，不占 JS）── */
  for (let i = 0; i < 3; i++) {
    const s = 1.4 + rand() * 0.7;
    const y = 360 + rand() * 260;
    const dur = 64 + i * 18;
    parts.push(`<g transform="translate(0 ${y.toFixed(0)})"><g class="svg-cloud-shadow" style="animation-duration:${dur}s;animation-delay:-${i * 21 + 8}s">${cloudShape(s)}</g></g>`);
  }
  return parts.join('');
}
