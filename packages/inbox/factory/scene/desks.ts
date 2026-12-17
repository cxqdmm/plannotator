/**
 * 猫头鹰重工 2D · 青青草原需求树圃 SVG 版：
 * 每个需求 = 一块花圃 + 阶段树 + 暖木旗杆/阶段牌/小花灯 + 完工入仓钮；静态形状用 SVG 画一次，
 * 生长/摆动/灯光全走 CSS 动画；只有数据变化时才改 DOM。
 */
import {
  BUTTER,
  CREAM,
  GRASS_LIGHT,
  INK,
  LEAF,
  LEAF_DARK,
  LEAF_LIGHT,
  PATH,
  TOMATO,
  WOOD,
  WOOD_DARK,
  hex,
  unionCircles,
} from './gfx';
import { DESKS, MAX_DESKS, pitAt } from './layout';
import { type CrateView } from '../model';
import { requirementStageLabel } from '@plannotator/core/requirements-types';

export interface DesksHooks {
  openDossier: (req: string) => void;
  archive: (req: string) => void;
  puff: (x: number, y: number, count?: number) => void;
  swallowed: () => boolean;
}

export interface DesksController {
  setDesks: (list: CrateView[]) => void;
  destroy: () => void;
}

interface DeskNode {
  req: string;
  el: SVGGElement;
  grow: SVGGElement;
  tree: SVGGElement;
  flag: SVGGElement;
  signBg: SVGGElement;
  stage: SVGTextElement;
  storeBtn: SVGGElement;
  step: number;
  done: boolean;
  working: boolean;
}

function leafPath(x: number, y: number, len: number, ang: number, fill: number): string {
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const nx = -s;
  const ny = c;
  const w = len * 0.38;
  const p1x = x + c * len * 0.45 + nx * w;
  const p1y = y + s * len * 0.45 + ny * w;
  const tx = x + c * len;
  const ty = y + s * len;
  const p2x = x + c * len * 0.45 - nx * w;
  const p2y = y + s * len * 0.45 - ny * w;
  return `<path d="M${x.toFixed(1)} ${y.toFixed(1)} Q${p1x.toFixed(1)} ${p1y.toFixed(1)} ${tx.toFixed(1)} ${ty.toFixed(1)} Q${p2x.toFixed(1)} ${p2y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)} Z" fill="${hex(fill)}" stroke="${hex(INK)}" stroke-width="2" stroke-linejoin="round"/>`;
}

function blossom(x: number, y: number, r: number, petal: number, center: number): string {
  let out = '';
  for (let k = 0; k < 5; k++) {
    const a = (k / 5) * Math.PI * 2 - Math.PI / 2;
    out += `<circle cx="${(x + Math.cos(a) * r).toFixed(1)}" cy="${(y + Math.sin(a) * r).toFixed(1)}" r="${(r * 0.78).toFixed(1)}" fill="${hex(petal)}"/>`;
  }
  out += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(r * 0.56).toFixed(1)}" fill="${hex(center)}"/>`;
  return out;
}

/** 树（本地坐标：原点=树根，向上长）。 */
function treeMarkup(step: number): string {
  const s = Math.max(1, Math.min(6, step));
  let out = '';
  if (s <= 2) {
    const h = s === 1 ? 16 : 27;
    out += `<path d="M0,4 Q0,${(-h * 0.4).toFixed(1)} 0,${-h}" fill="none" stroke="${hex(LEAF_DARK)}" stroke-width="3.2" stroke-linecap="round"/>`;
    if (s === 1) {
      out += leafPath(0, -h + 2, 11, Math.PI * 0.92 + 0.25, LEAF);
      out += leafPath(0, -h + 2, 11, -0.25, LEAF_LIGHT);
    } else {
      out += leafPath(0, -h + 6, 15, Math.PI * 0.62, LEAF);
      out += leafPath(0, -h + 6, 15, Math.PI * 0.38, LEAF_LIGHT);
      out += leafPath(0, -h - 2, 13, -0.55, LEAF_LIGHT);
      out += leafPath(0, -h - 2, 13, Math.PI + 0.55, LEAF);
      out += `<circle cx="0" cy="${-h - 12}" r="3.2" fill="${hex(BUTTER)}" stroke="${hex(INK)}" stroke-width="1.5"/>`;
    }
    return out;
  }
  const grow = (s - 3) / 3;
  const trunkH = 40 + grow * 44;
  const trunkW = 8 + grow * 2;
  const r = 27 + grow * 11;
  // 树干（根脚外撇）
  out += `<path d="M${(-trunkW * 0.8).toFixed(1)},4 Q${(-trunkW * 0.55).toFixed(1)},${(-trunkH * 0.4).toFixed(1)} ${(-trunkW * 0.42).toFixed(1)},${-trunkH} L${(trunkW * 0.42).toFixed(1)},${-trunkH} Q${(trunkW * 0.55).toFixed(1)},${(-trunkH * 0.4).toFixed(1)} ${(trunkW * 0.8).toFixed(1)},4 Z" fill="${hex(WOOD_DARK)}" stroke="${hex(INK)}" stroke-width="2.5" stroke-linejoin="round"/>`;
  const cy = -trunkH - r * 0.36;
  out += unionCircles([
    [-r * 0.5, cy + r * 0.08, r * 0.64],
    [r * 0.5, cy + r * 0.06, r * 0.66],
    [0, cy - r * 0.32, r * 0.8],
  ], LEAF, { width: 2.2 });
  out += `<circle cx="${(-r * 0.3).toFixed(1)}" cy="${(cy - r * 0.38).toFixed(1)}" r="${(r * 0.3).toFixed(1)}" fill="${hex(LEAF_LIGHT)}"/>`;
  if (s >= 4) {
    for (const [bx, by] of [[-r * 0.66, cy - r * 0.06], [r * 0.66, cy + r * 0.1]] as const) {
      out += `<circle cx="${bx.toFixed(1)}" cy="${by.toFixed(1)}" r="3.6" fill="${hex(TOMATO)}"/>`;
    }
  }
  if (s >= 5) {
    for (const [fx, fy, fr] of [[-r * 0.26, cy - r * 0.42, 4.4], [r * 0.58, cy - r * 0.26, 4.2], [-r * 0.56, cy + r * 0.28, 4.2]] as const) {
      out += blossom(fx, fy, fr, 0xfff8f0, BUTTER);
    }
  }
  if (s >= 6) {
    for (const [fx, fy] of [[-r * 0.5, cy + r * 0.36], [r * 0.42, cy + r * 0.3], [r * 0.05, cy - r * 0.52], [-r * 0.66, cy - r * 0.06]] as const) {
      out += `<circle cx="${fx.toFixed(1)}" cy="${fy.toFixed(1)}" r="6" fill="${hex(BUTTER)}" stroke="${hex(INK)}" stroke-width="2"/>`;
    }
  }
  return out;
}

function deskBaseMarkup(): string {
  let s = '';
  s += `<ellipse cx="0" cy="5" rx="92" ry="16" fill="#35532f" fill-opacity="0.16"/>`;
  s += `<ellipse cx="0" cy="1" rx="108" ry="21" fill="${hex(PATH)}" stroke="${hex(INK)}" stroke-width="2.3"/>`;
  s += `<ellipse cx="0" cy="-4" rx="84" ry="20" fill="#b07a50" stroke="${hex(INK)}" stroke-width="2.4"/>`;
  s += `<ellipse cx="-18" cy="-10" rx="38" ry="8" fill="#c99a6c"/>`;
  return s;
}

function deskMarkup(req: string): string {
  let s = '';
  s += `<rect x="-120" y="-240" width="280" height="268" fill="transparent" pointer-events="all"/>`;
  s += deskBaseMarkup();
  s += `<g class="svg-tree-grow"><g class="svg-tree"></g></g>`;
  // 旗杆 + 小旗 + 阶段牌 + 花灯
  s += `<rect x="124" y="-146" width="5" height="148" rx="2.5" fill="${hex(WOOD)}" stroke="${hex(INK)}" stroke-width="2"/>`;
  s += `<g class="svg-flag"><polygon points="128,-142 156,-138 149,-133 156,-127 128,-129" fill="#ffffff" stroke="${hex(INK)}" stroke-width="2" stroke-linejoin="round"/></g>`;
  s += `<g class="svg-desk-sign"><rect class="svg-desk-sign-bg" x="96" y="-118" width="62" height="22" rx="9" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2"/><text class="svg-desk-stage" x="127" y="-107" dy="0.35em" font-size="10" font-weight="800" text-anchor="middle" fill="${hex(WOOD_DARK)}"></text></g>`;
  s += `<g class="svg-glow"><circle cx="112" cy="-66" r="16" fill="${hex(BUTTER)}"/></g>`;
  s += `<g class="svg-lantern"><line x1="124" y1="-82" x2="112" y2="-76" stroke="${hex(WOOD_DARK)}" stroke-width="2"/><circle cx="112" cy="-66" r="8.5" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2"/><circle cx="112" cy="-66" r="4" fill="${hex(BUTTER)}"/></g>`;
  s += `<g class="svg-stamp"><circle cx="58" cy="-26" r="13.5" fill="${hex(LEAF)}" stroke="${hex(INK)}" stroke-width="2.2"/><path d="M53,-26 L57,-21 L64,-31" fill="none" stroke="${hex(CREAM)}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></g>`;
  // 入仓按钮挂在旗杆顶上（owner 2026-12-17「把入仓气泡放在旗子顶部」）：不再压在圃前与待签气泡重叠。
  s += `<g class="svg-storebtn"><rect x="95" y="-179" width="64" height="26" rx="13" fill="${hex(CREAM)}" stroke="${hex(INK)}" stroke-width="2.2"/><text x="127" y="-166" dy="0.35em" font-size="11.5" font-weight="800" text-anchor="middle" fill="${hex(WOOD_DARK)}">入仓</text></g>`;
  s += `<g class="svg-desk-req" data-req="${req}"></g>`;
  return s;
}

function pitsMarkup(occupied: Set<number>, count: number): string {
  const shownRows = Math.min(3, Math.max(DESKS.pitRows, Math.ceil(Math.min(count, MAX_DESKS) / DESKS.cols)));
  const total = Math.min(MAX_DESKS, shownRows * DESKS.cols);
  let out = '';
  for (let i = 0; i < total; i++) {
    if (occupied.has(i)) continue;
    const at = pitAt(i);
    out += `<ellipse cx="${at.x}" cy="${at.by - 4}" rx="96" ry="19" fill="${hex(GRASS_LIGHT)}" fill-opacity="0.4" stroke="${hex(CREAM)}" stroke-opacity="0.5" stroke-width="2"/>`;
  }
  return out;
}

export function createDesks(layer: SVGGElement, hooks: DesksHooks): DesksController {
  const root = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  root.setAttribute('class', 'svg-desks-layer');
  const pitsG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  pitsG.setAttribute('class', 'svg-pits');
  root.appendChild(pitsG);
  layer.appendChild(root);
  const live = new Map<string, DeskNode>();
  const growTimers = new Map<string, ReturnType<typeof setTimeout>>();

  const make = (data: CrateView, index: number): DeskNode => {
    const at = pitAt(index);
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    el.setAttribute('class', 'svg-desk');
    el.setAttribute('transform', `translate(${at.x} ${at.by})`);
    el.setAttribute('data-req', data.req);
    el.innerHTML = deskMarkup(data.req);
    const tree = el.querySelector('.svg-tree') as SVGGElement;
    const grow = el.querySelector('.svg-tree-grow') as SVGGElement;
    tree.innerHTML = treeMarkup(data.step);
    const stage = el.querySelector('.svg-desk-stage') as SVGTextElement;
    stage.textContent = requirementStageLabel(data.stage as never);
    const flag = el.querySelector('.svg-flag') as SVGGElement;
    const flagPoly = flag.querySelector('polygon') as SVGPolygonElement;
    flagPoly.setAttribute('fill', hex(data.done ? LEAF_LIGHT : data.color));
    const signBg = el.querySelector('.svg-desk-sign-bg') as SVGGElement;
    signBg.setAttribute('fill', hex(data.done ? 0xf0f7dc : CREAM));
    const storeBtn = el.querySelector('.svg-storebtn') as SVGGElement;
    el.addEventListener('click', () => {
      if (!hooks.swallowed()) hooks.openDossier(data.req);
    });
    storeBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      if (!hooks.swallowed()) hooks.archive(data.req);
    });
    root.appendChild(el);
    return { req: data.req, el, grow, tree, flag, signBg, stage, storeBtn, step: data.step, done: data.done, working: data.working };
  };

  return {
    setDesks: (list) => {
      const onLine = list.filter((data) => data.station !== 'store');
      const seen = new Set<string>();
      const occupied = new Set<number>();
      onLine.forEach((data, index) => {
        seen.add(data.req);
        occupied.add(index);
        let desk = live.get(data.req);
        if (!desk) {
          desk = make(data, index);
          live.set(data.req, desk);
        }
        const at = pitAt(index);
        desk.el.setAttribute('transform', `translate(${at.x} ${at.by})`);
        desk.working = data.working;
        desk.done = data.done;
        const label = requirementStageLabel(data.stage as never);
        if (desk.stage.textContent !== label) desk.stage.textContent = label;
        const cls = `svg-desk${data.working ? ' is-working' : ''}${data.done ? ' is-done' : ''}`;
        if (desk.el.getAttribute('class') !== cls) desk.el.setAttribute('class', cls);
        if (desk.step !== data.step) {
          desk.step = data.step;
          desk.tree.innerHTML = treeMarkup(data.step);
          hooks.puff(at.x + 18, at.by - 96, 5);
          desk.grow.classList.remove('is-growing');
          void desk.grow.getBoundingClientRect();
          desk.grow.classList.add('is-growing');
          const prev = growTimers.get(data.req);
          if (prev) clearTimeout(prev);
          growTimers.set(data.req, setTimeout(() => {
            desk?.grow.classList.remove('is-growing');
            growTimers.delete(data.req);
          }, 520));
        }
        const flagPoly = desk.flag.querySelector('polygon') as SVGPolygonElement;
        flagPoly.setAttribute('fill', hex(data.done ? LEAF_LIGHT : data.color));
        desk.signBg.setAttribute('fill', hex(data.done ? 0xf0f7dc : CREAM));
      });
      pitsG.innerHTML = pitsMarkup(occupied, onLine.length);
      for (const [req, desk] of live) {
        if (seen.has(req)) continue;
        live.delete(req);
        const timer = growTimers.get(req);
        if (timer) {
          clearTimeout(timer);
          growTimers.delete(req);
        }
        desk.el.classList.add('is-dying');
        setTimeout(() => desk.el.remove(), 380);
      }
    },
    destroy: () => {
      for (const timer of growTimers.values()) clearTimeout(timer);
      growTimers.clear();
      live.clear();
      root.remove();
    },
  };
}
