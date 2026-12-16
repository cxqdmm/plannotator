/**
 * 猫头鹰重工 2D · 需求木牌 SVG/DOM 版：
 * 每张需求一块浅木牌（标题/阶段进度点/果数/角标），悬在圃前；待签/等你/名牌气泡是原生 DOM。
 * 新单从天上落下（JS 轻量补间，仅动画期间跑）；其余摆动/选中/呼吸走 CSS。
 */
import {
  BUTTER,
  INK,
  LEAF,
  PATH_EDGE,
  TOMATO,
  WOOD_DARK,
  WOOD_LIGHT,
  createBubble,
  hex,
  type BubbleEl,
} from './gfx';
import { atDesk, deskCrateAt, pitAt } from './layout';
import type { CrateView, StationId } from '../model';

export interface CrateHooks {
  select: (req: string) => void;
  openDlv: (req: string) => void;
  openSign: (req: string) => void;
  openWaiting: (req: string) => void;
  land: (x: number, y: number) => void;
  swallowed: () => boolean;
}

type Phase = 'idle' | 'hop' | 'drop' | 'pop';

interface CrateNode {
  req: string;
  el: SVGGElement;
  body: SVGGElement;
  title: SVGTextElement;
  dots: SVGGElement;
  dlvText: SVGTextElement;
  badge: SVGGElement;
  badgeText: SVGTextElement;
  data: CrateView;
  station: StationId;
  phase: Phase;
  x: number;
  y: number;
  tx: number;
  ty: number;
  scale: number;
  fx: number;
  fy: number;
  fs: number;
  ts: number;
  clock: number;
  dur: number;
  height: number;
  squash: number;
  jump: number;
  hover: boolean;
  dying: boolean;
  seed: number;
  step: number;
  flag: number;
  waitText: string;
  seat: { x: number; y: number };
  name: BubbleEl;
  sign: BubbleEl;
  wait: BubbleEl;
}

export interface CratesController {
  setCrates: (list: CrateView[]) => void;
  tick: (dt: number, t: number) => boolean;
  setSelected: (req: string | null) => void;
  positionOf: (req: string) => { x: number; y: number } | null;
  cheer: (req: string) => void;
  destroy: () => void;
}

export function createCrates(layer: SVGGElement, overlay: HTMLElement, hooks: CrateHooks): CratesController {
  const root = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  root.setAttribute('class', 'svg-crates-layer');
  layer.appendChild(root);
  const live = new Map<string, CrateNode>();
  let selected: string | null = null;
  let first = true;

  const make = (data: CrateView): CrateNode => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    el.setAttribute('class', 'svg-crate');
    el.innerHTML = [
      `<g class="svg-crate-body"><g class="svg-crate-inner">`,
      `<ellipse cx="2" cy="3" rx="94" ry="8" fill="#35532f" fill-opacity="0.14"/>`,
      `<rect x="-95" y="-48" width="190" height="48" rx="10" fill="${hex(WOOD_LIGHT)}" stroke="${hex(INK)}" stroke-width="2.4"/>`,
      `<text class="svg-crate-title" x="0" y="-33" dy="0.35em" font-size="13" font-weight="800" text-anchor="middle" fill="${hex(INK)}"></text>`,
      `<g class="svg-crate-dots"></g>`,
      `<text class="svg-crate-dlv" x="56" y="-13" dy="0.35em" font-size="11" font-weight="800" text-anchor="middle" fill="${hex(WOOD_DARK)}">果 ×0</text>`,
      `<g class="svg-crate-badge" transform="translate(86 -32)"><circle r="9.5" fill="${hex(TOMATO)}" stroke="${hex(INK)}" stroke-width="2.1"/><text class="svg-crate-badge-t" x="0" y="0" dy="0.35em" font-size="10.5" font-weight="800" text-anchor="middle" fill="#fff8f2"></text></g>`,
      `</g></g>`,
      `<g class="svg-sel-ring"><ellipse cx="0" cy="0" rx="102" ry="27" fill="none" stroke="${hex(BUTTER)}" stroke-width="5"/></g>`,
      `<g transform="translate(0 -52)"><g class="svg-sel-marker"><polygon points="-10,-13 10,-13 0,0" fill="${hex(BUTTER)}" stroke="${hex(INK)}" stroke-width="2.2" stroke-linejoin="round"/></g></g>`,
    ].join('');
    const body = el.querySelector('.svg-crate-body') as SVGGElement;
    const title = el.querySelector('.svg-crate-title') as SVGTextElement;
    const dots = el.querySelector('.svg-crate-dots') as SVGGElement;
    const dlvText = el.querySelector('.svg-crate-dlv') as SVGTextElement;
    const badge = el.querySelector('.svg-crate-badge') as SVGGElement;
    const badgeText = el.querySelector('.svg-crate-badge-t') as SVGTextElement;
    const name = createBubble(overlay, 'svg-name');
    const sign = createBubble(overlay, 'svg-sign', {
      onClick: () => {
        if (hooks.swallowed()) return;
        hooks.openSign(data.req);
      },
    });
    sign.setText('待签');
    const wait = createBubble(overlay, 'svg-wait', {
      tail: false,
      onClick: () => {
        if (hooks.swallowed()) return;
        hooks.openWaiting(data.req);
      },
    });
    name.setVisible(false);
    sign.setVisible(false);
    wait.setVisible(false);

    const crate: CrateNode = {
      req: data.req,
      el,
      body,
      title,
      dots,
      dlvText,
      badge,
      badgeText,
      data,
      station: data.station,
      phase: 'idle',
      x: 0,
      y: 0,
      tx: 0,
      ty: 0,
      scale: 1,
      fx: 0,
      fy: 0,
      fs: 1,
      ts: 1,
      clock: 0,
      dur: 0.4,
      height: 40,
      squash: 0,
      jump: 0,
      hover: false,
      dying: false,
      seed: (data.req.charCodeAt(data.req.length - 1) % 17) * 0.37,
      step: -1,
      flag: -1,
      waitText: '',
      seat: { x: 0, y: 0 },
      name,
      sign,
      wait,
    };
    el.addEventListener('click', (event) => {
      event.stopPropagation();
      if (hooks.swallowed()) return;
      hooks.select(crate.req);
    });
    el.addEventListener('pointerenter', () => {
      crate.hover = true;
      syncName(crate);
    });
    el.addEventListener('pointerleave', () => {
      crate.hover = false;
      syncName(crate);
    });
    const dlv = el.querySelector('.svg-crate-dlv');
    dlv?.addEventListener('click', (event) => {
      event.stopPropagation();
      if (hooks.swallowed()) return;
      hooks.openDlv(crate.req);
    });
    // 交付物文字单独可点：加大命中区
    const dlvHit = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    dlvHit.setAttribute('x', '28');
    dlvHit.setAttribute('y', '-24');
    dlvHit.setAttribute('width', '56');
    dlvHit.setAttribute('height', '22');
    dlvHit.setAttribute('fill', 'transparent');
    dlvHit.setAttribute('pointer-events', 'all');
    dlvHit.setAttribute('class', 'svg-crate-dlv-hit');
    dlvHit.addEventListener('click', (event) => {
      event.stopPropagation();
      if (hooks.swallowed()) return;
      hooks.openDlv(crate.req);
    });
    body.appendChild(dlvHit);
    return crate;
  };

  const syncName = (crate: CrateNode): void => {
    const visible = selected === crate.req || crate.hover;
    crate.name.setVisible(visible);
    if (visible) crate.name.setPos(crate.x, crate.y - 64);
  };

  const syncBubbles = (crate: CrateNode): void => {
    crate.name.setPos(crate.x, crate.y - 64);
    crate.sign.setPos(crate.x, crate.y - 62);
    crate.wait.setPos(crate.x, crate.y + 44);
    syncName(crate);
    crate.sign.setVisible(Boolean(crate.data.signing));
    const hasWait = (crate.data.waiting ?? 0) + (crate.data.waitingRead ?? 0) > 0;
    crate.wait.setVisible(hasWait);
    crate.wait.anchor.classList.toggle('is-read', (crate.data.waiting ?? 0) === 0 && (crate.data.waitingRead ?? 0) > 0);
  };

  const paint = (crate: CrateNode): void => {
    const { data } = crate;
    const short = data.title.slice(0, 4);
    if (crate.title.textContent !== short) crate.title.textContent = short;
    crate.name.setText(data.title);
    if (crate.step !== data.step) {
      crate.step = data.step;
      let dots = '';
      for (let i = 0; i < 6; i++) {
        dots += `<circle cx="${-80 + i * 9}" cy="-14" r="2.7" fill="${i < data.step ? hex(LEAF) : hex(PATH_EDGE)}"${i < data.step ? '' : ' fill-opacity="0.8"'}/>`;
      }
      crate.dots.innerHTML = dots;
    }
    if (crate.flag !== data.flag) {
      crate.flag = data.flag;
      crate.badge.style.display = data.flag > 0 ? '' : 'none';
      const next = data.flag > 99 ? '99' : String(data.flag);
      if (crate.badgeText.textContent !== next) crate.badgeText.textContent = next;
    }
    const shown = data.title.length > 12 ? `${data.title.slice(0, 12)}…` : data.title;
    if (crate.title.textContent !== shown) crate.title.textContent = shown;
    const size = data.title.length > 12 ? 11 : 13;
    const sizeText = String(size);
    if (crate.title.getAttribute('font-size') !== sizeText) crate.title.setAttribute('font-size', sizeText);
    const dlvLabel = `果 ×${data.dlvs.length}`;
    if (crate.dlvText.textContent !== dlvLabel) crate.dlvText.textContent = dlvLabel;
    const waiting = data.waiting ?? 0;
    const waitingRead = data.waitingRead ?? 0;
    if (waiting > 0 || waitingRead > 0) {
      const raw = waiting > 0
        ? `等你 ${waiting}${data.waitingSummary ? ` · ${data.waitingSummary}` : ''}`
        : `已读 ${waitingRead}${data.waitingSummary ? ` · ${data.waitingSummary}` : ''}`;
      const waitText = raw.length > 16 ? `${raw.slice(0, 16)}…` : raw;
      if (crate.waitText !== waitText) {
        crate.waitText = waitText;
        crate.wait.setText(waitText);
      }
    }
    crate.el.classList.toggle('is-working', data.working && crate.phase === 'idle');
  };

  const applyTransform = (crate: CrateNode): void => {
    crate.el.setAttribute('transform', `translate(${crate.x.toFixed(2)} ${crate.y.toFixed(2)}) scale(${crate.scale.toFixed(3)})`);
    crate.el.classList.toggle('is-selected', selected === crate.req);
  };

  const startHop = (crate: CrateNode, x: number, y: number, scale: number, dur: number, height: number): void => {
    crate.phase = 'hop';
    crate.fx = crate.x;
    crate.fy = crate.y;
    crate.fs = crate.scale;
    crate.tx = x;
    crate.ty = y;
    crate.ts = scale;
    crate.clock = 0;
    crate.dur = dur;
    crate.height = height;
    crate.el.classList.remove('is-working');
  };

  const startDying = (crate: CrateNode): void => {
    if (crate.dying) return;
    crate.dying = true;
    crate.el.classList.add('is-dying');
    crate.name.setVisible(false);
    crate.sign.setVisible(false);
    crate.wait.setVisible(false);
    setTimeout(() => {
      crate.name.destroy();
      crate.sign.destroy();
      crate.wait.destroy();
      crate.el.remove();
      live.delete(crate.req);
    }, 380);
  };

  return {
    setCrates: (list) => {
      let deskIndex = -1;
      const seen = new Set<string>();
      for (const data of list) {
        seen.add(data.req);
        if (!atDesk(data.station)) {
          const gone = live.get(data.req);
          if (gone) startDying(gone);
          continue;
        }
        deskIndex += 1;
        const desk = pitAt(deskIndex);
        const onDesk = deskCrateAt(desk);
        const target = { x: onDesk.x, y: onDesk.y, scale: 1, seat: { x: desk.x, y: desk.by + 12 } };
        let crate = live.get(data.req);
        if (!crate) {
          crate = make(data);
          live.set(data.req, crate);
          root.appendChild(crate.el);
          crate.station = data.station;
          if (first || data.station !== 'intake') {
            crate.x = target.x;
            crate.y = target.y;
            crate.scale = target.scale;
            crate.phase = 'idle';
          } else {
            crate.x = target.x;
            crate.y = target.y - 320;
            crate.fx = target.x;
            crate.fy = target.y - 320;
            crate.scale = 0.55;
            crate.phase = 'drop';
            crate.clock = 0;
          }
          crate.tx = target.x;
          crate.ty = target.y;
          crate.seat = target.seat;
        } else {
          if (data.station !== crate.station) {
            startHop(crate, target.x, target.y, target.scale, 0.8, 90);
            crate.station = data.station;
          } else if (crate.phase === 'idle' && (Math.abs(target.x - crate.x) > 1 || Math.abs(target.y - crate.y) > 1)) {
            startHop(crate, target.x, target.y, target.scale, 0.3, 14);
          }
          crate.seat = target.seat;
        }
        crate.data = data;
        paint(crate);
        applyTransform(crate);
        syncBubbles(crate);
      }
      for (const crate of live.values()) {
        if (!seen.has(crate.req)) startDying(crate);
      }
      first = false;
    },
    tick: (dt, t) => {
      let active = false;
      for (const crate of live.values()) {
        if (crate.dying) continue;
        if (crate.phase === 'hop') {
          active = true;
          crate.clock += dt / crate.dur;
          const p = Math.min(1, crate.clock);
          const e = p * p * (3 - 2 * p);
          crate.x = crate.fx + (crate.tx - crate.fx) * e;
          crate.y = crate.fy + (crate.ty - crate.fy) * e - Math.sin(p * Math.PI) * crate.height;
          crate.scale = crate.fs + (crate.ts - crate.fs) * e;
          if (p >= 1) {
            crate.phase = 'idle';
            crate.squash = 1;
            crate.y = crate.ty;
            hooks.land(crate.x, crate.y);
            paint(crate);
          }
          applyTransform(crate);
          syncBubbles(crate);
        } else if (crate.phase === 'drop') {
          active = true;
          crate.clock += dt / 0.45;
          const p = Math.min(1, crate.clock);
          crate.x = crate.fx + (crate.tx - crate.fx) * p;
          crate.y = crate.fy + (crate.ty - crate.fy) * p * p;
          crate.scale = 0.55 + 0.45 * p;
          if (p >= 1) {
            crate.phase = 'idle';
            crate.squash = 1;
            crate.y = crate.ty;
            hooks.land(crate.x, crate.y);
            paint(crate);
          }
          applyTransform(crate);
          syncBubbles(crate);
        } else if (crate.phase === 'pop') {
          active = true;
          crate.clock += dt / 0.32;
          const p = Math.min(1, crate.clock);
          const back = 1 + 2.2 * Math.pow(p - 1, 3) + 1.2 * Math.pow(p - 1, 2);
          crate.scale = Math.max(0.2, back);
          if (p >= 1) {
            crate.phase = 'idle';
            crate.scale = 1;
            applyTransform(crate);
          }
        }
        let sx = 1;
        let sy = 1;
        let lift = 0;
        if (crate.squash > 0) {
          active = true;
          crate.squash = Math.max(0, crate.squash - dt * 4);
          const k = Math.sin(crate.squash * Math.PI) * 0.16;
          sx += k;
          sy -= k;
        }
        if (crate.jump > 0) {
          active = true;
          crate.jump = Math.max(0, crate.jump - dt);
          lift += Math.abs(Math.sin(crate.jump * Math.PI * 2.5)) * 12;
          if (crate.jump <= 0) {
            crate.jump = 0;
          }
        }
        if (sx !== 1 || sy !== 1 || lift !== 0 || crate.squash > 0 || crate.jump > 0) {
          crate.body.setAttribute('transform', `translate(0 ${(-lift).toFixed(2)}) scale(${sx.toFixed(3)} ${sy.toFixed(3)})`);
          if (crate.squash === 0 && crate.jump === 0) crate.body.removeAttribute('transform');
        } else if (crate.body.hasAttribute('transform')) {
          // 已回稳：清掉补间 transform，避免残留
          if (crate.phase === 'idle' && crate.squash === 0 && crate.jump === 0) crate.body.removeAttribute('transform');
        }
      }
      void t;
      return active;
    },
    setSelected: (req) => {
      selected = req;
      for (const crate of live.values()) {
        applyTransform(crate);
        syncName(crate);
      }
    },
    positionOf: (req) => {
      const crate = live.get(req);
      if (!crate || crate.dying) return null;
      return { x: crate.seat.x, y: crate.seat.y };
    },
    cheer: (req) => {
      const crate = live.get(req);
      if (crate) crate.jump = 1;
    },
    destroy: () => {
      for (const crate of live.values()) {
        crate.name.destroy();
        crate.sign.destroy();
        crate.wait.destroy();
      }
      live.clear();
      root.remove();
    },
  };
}
