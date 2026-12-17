/**
 * 猫头鹰重工 2D · 青青草原机器人（SVG/DOM 版）：
 * 脚本机器人 = 一个执行会话。保留肩/肘/腕/胯/膝金环关节与伺服步进感；
 * 关节角度只改 SVG transform；水滴/肥料粒用 CSS 动画；停机/待机后 JS 动画循环自动停表。
 */
import {
  BUTTER,
  BUTTER_DARK,
  CREAM,
  INK,
  LEAF_DARK,
  ROBOT_BLUE,
  ROBOT_BLUE_DARK,
  ROBOT_CREAM,
  SKY_BLUE,
  createBubble,
  hex,
  type BubbleEl,
} from './gfx';
import { DESK_SEATS, TOWER } from './layout';
import { colorOf, type WorkerView } from '../model';

export interface WorkerHooks {
  open: (threadId: string) => void;
  /** 头上「等你」徽章点击：直达该需求的等你留言面板（owner 2026-12-17）。 */
  openWaiting: (req: string) => void;
  swallowed: () => boolean;
}

interface WorkerNode {
  id: string;
  req: string;
  slot: number;
  working: boolean;
  el: SVGGElement;
  body: SVGGElement;
  legNearHip: SVGGElement;
  legNearKnee: SVGGElement;
  legFarHip: SVGGElement;
  legFarKnee: SVGGElement;
  armNearSh: SVGGElement;
  armNearEl: SVGGElement;
  armNearWr: SVGGElement;
  armFarSh: SVGGElement;
  armFarEl: SVGGElement;
  armFarWr: SVGGElement;
  head: SVGGElement;
  can: SVGGElement;
  trowel: SVGGElement;
  drops: SVGGElement;
  /** 头上「等你」数字徽章（has-waiting 时显示，点击开面板）。 */
  badge: SVGGElement;
  badgeText: SVGTextElement;
  badgeCount: number;
  name: BubbleEl;
  x: number;
  y: number;
  tx: number;
  dir: number;
  face: number;
  cheer: number;
  hover: boolean;
  seed: number;
  lean: number;
  hipNear: number;
  hipFar: number;
  kneeNear: number;
  kneeFar: number;
  shNear: number;
  shFar: number;
  elNear: number;
  elFar: number;
  wrNear: number;
  headTilt: number;
  dying: boolean;
}

export interface WorkersController {
  setWorkers: (list: WorkerView[], positionOf: (req: string) => { x: number; y: number } | null) => void;
  tick: (dt: number, t: number) => boolean;
  cheer: (req: string) => void;
  destroy: () => void;
}

const SCALE = 1.24;

const servo = (current: number, target: number, dt: number, rate = 28): number =>
  target + (current - target) * Math.exp(-rate * dt);
const stepped = (t: number, speed: number, phase: number, levels = 4): number =>
  Math.round(Math.sin(t * speed + phase) * levels) / levels;
const deg = (rad: number): string => (rad * 180 / Math.PI).toFixed(2);

function jointSvg(x: number, y: number, r: number): string {
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="${hex(BUTTER)}" stroke="${hex(INK)}" stroke-width="2"/><circle cx="${x}" cy="${y}" r="${Math.max(1, r * 0.34).toFixed(2)}" fill="${hex(INK)}"/>`;
}

function armMarkup(prefix: string, tools: boolean): string {
  // 手臂按人的结构分两段（owner 2026-12-17「应该是有上下臂的，一堆圆圈很奇怪」）：
  // 肩关节 → 上臂长胶囊（机身蓝）→ 肘关节 → 前臂胶囊（奶油）→ 圆手掌；工具挂在手掌下。
  let s = `<g class="svg-w-${prefix}Sh" transform="translate(${prefix === 'armNear' ? 9.5 : -9.5} -32.5) rotate(0)">`;
  s += jointSvg(0, 0, 3.7);
  s += `<rect x="-3.4" y="3" width="6.8" height="11.5" rx="3.4" fill="${hex(ROBOT_BLUE_DARK)}" stroke="${hex(INK)}" stroke-width="2.1"/>`;
  s += `<g class="svg-w-${prefix}El" transform="translate(0 12) rotate(0)">`;
  s += jointSvg(0, 0, 3.1);
  s += `<rect x="-3" y="2.8" width="6" height="10" rx="3" fill="${hex(ROBOT_CREAM)}" stroke="${hex(INK)}" stroke-width="2.1"/>`;
  s += `<g class="svg-w-${prefix}Wr" transform="translate(0 10.5) rotate(0)">`;
  s += `<circle cx="0" cy="2.6" r="3.2" fill="${hex(ROBOT_CREAM)}" stroke="${hex(INK)}" stroke-width="1.9"/>`;
  if (tools) {
    s += `<g class="svg-tool svg-tool-can" transform="translate(0 1.5) scale(0.82)"><circle cx="0" cy="9" r="5" fill="${hex(SKY_BLUE)}" stroke="${hex(INK)}" stroke-width="2"/><circle cx="0" cy="15" r="6.5" fill="${hex(SKY_BLUE)}" stroke="${hex(INK)}" stroke-width="2.2"/><path d="M-4,6 Q0,2.5 4,6" fill="none" stroke="${hex(ROBOT_BLUE_DARK)}" stroke-width="2.2" stroke-linecap="round"/><path d="M4,13 Q9.5,13 12,19" fill="none" stroke="${hex(BUTTER_DARK)}" stroke-width="4.4" stroke-linecap="round"/><circle cx="12.4" cy="19.6" r="2.2" fill="${hex(BUTTER)}"/></g>`;
    s += `<g class="svg-tool svg-tool-trowel" transform="translate(0 1.5) scale(0.82)"><rect x="-1.8" y="4" width="3.6" height="12" rx="1.8" fill="${hex(ROBOT_BLUE)}" stroke="${hex(INK)}" stroke-width="1.8"/><polygon points="-5,15 5,15 3.5,22 0,25 -3.5,22" fill="${hex(ROBOT_CREAM)}" stroke="${hex(INK)}" stroke-width="2" stroke-linejoin="round"/></g>`;
  }
  s += `</g></g></g>`;
  return s;
}

function legMarkup(prefix: string): string {
  let s = `<g class="svg-w-${prefix}Hip" transform="translate(${prefix === 'legNear' ? 3.5 : -3.5} -21.5) rotate(0)">`;
  s += jointSvg(0, 0, 4);
  s += `<rect x="-3.6" y="2.5" width="7.2" height="7" rx="3.2" fill="${hex(ROBOT_BLUE)}" stroke="${hex(INK)}" stroke-width="2.2"/>`;
  s += `<g class="svg-w-${prefix}Knee" transform="translate(0 8.5) rotate(0)">`;
  s += jointSvg(0, 0, 3.2);
  s += `<rect x="-3.1" y="2.5" width="6.2" height="6" rx="2.9" fill="${hex(ROBOT_CREAM)}" stroke="${hex(INK)}" stroke-width="2.1"/>`;
  s += `<rect x="-4" y="7.8" width="11.8" height="5" rx="2.6" fill="${hex(ROBOT_BLUE_DARK)}" stroke="${hex(INK)}" stroke-width="2.1"/>`;
  s += `</g></g>`;
  return s;
}

/** Q 版机器人：大圆头 + 小短身 + 短手脚，减少细节，保留圆润金环关节。 */
function workerMarkup(accent: number): string {
  let s = '';
  s += `<rect class="svg-w-hit" x="-22" y="-74" width="44" height="78" fill="transparent" pointer-events="all"/>`;
  s += `<ellipse cx="0" cy="2" rx="15" ry="5" fill="#1a100c" opacity="0.24"/>`;
  s += `<g class="svg-w-body">`;
  s += legMarkup('legFar') + legMarkup('legNear');
  s += armMarkup('armFar', false);
  // 背后小披风（需求色）
  s += `<polygon points="-9,-36 -19,-33 -9,-29" fill="${hex(accent)}" stroke="${hex(INK)}" stroke-width="1.9" stroke-linejoin="round"/>`;
  // 小短身 + 奶油肚兜
  s += `<g class="svg-w-torso"><rect x="-10.5" y="-38" width="21" height="20" rx="9" fill="${hex(ROBOT_BLUE)}" stroke="${hex(INK)}" stroke-width="2.4"/><rect x="-6.5" y="-34" width="13" height="11.5" rx="5.5" fill="${hex(ROBOT_CREAM)}" stroke="${hex(INK)}" stroke-width="1.7"/><circle cx="0" cy="-28.2" r="2.2" fill="${hex(BUTTER)}"/></g>`;
  // 大圆头
  s += `<g class="svg-w-head" transform="translate(0 -38) rotate(0)">`;
  s += jointSvg(0, 0, 3.2);
  s += `<rect x="-13" y="-22" width="26" height="22" rx="9.5" fill="${hex(ROBOT_CREAM)}" stroke="${hex(INK)}" stroke-width="2.5"/>`;
  s += `<path d="M-13,-14 Q-13,-22 -4,-22 L4,-22 Q13,-22 13,-14 Z" fill="${hex(ROBOT_BLUE)}" stroke="${hex(INK)}" stroke-width="2" stroke-linejoin="round"/>`;
  // 腮红
  s += `<ellipse cx="-4" cy="-6.5" rx="3" ry="2" fill="#ffb3a7" opacity="0.6"/>`;
  // 大眼睛墨镜面罩
  s += `<rect x="1" y="-14.5" width="13" height="10.5" rx="4.6" fill="#3a5f6f" stroke="${hex(INK)}" stroke-width="1.9"/>`;
  s += `<g class="svg-eye-open svg-eye"><circle cx="5" cy="-9.2" r="2.6" fill="#ffe08a"/><circle cx="9.9" cy="-9.2" r="2.6" fill="#ffe08a"/><circle cx="4.2" cy="-10" r="0.9" fill="#fffbe8"/><circle cx="9.1" cy="-10" r="0.9" fill="#fffbe8"/></g>`;
  s += `<g class="svg-eye-closed"><path d="M3.8,-8.8 q1.4,1.6 2.8,0" fill="none" stroke="#b3e4f4" stroke-width="2" stroke-linecap="round"/><path d="M8.3,-8.8 q1.4,1.6 2.8,0" fill="none" stroke="#b3e4f4" stroke-width="2" stroke-linecap="round"/></g>`;
  // 小天线（软黄圆球）
  s += `<line x1="-3" y1="-22" x2="-4.5" y2="-29" stroke="${hex(BUTTER_DARK)}" stroke-width="2.1" stroke-linecap="round"/>`;
  s += `<circle class="svg-antenna" cx="-4.5" cy="-30.5" r="3" fill="${hex(BUTTER)}" stroke="${hex(INK)}" stroke-width="1.8"/><circle cx="-5.4" cy="-31.4" r="0.8" fill="#fffbe8"/>`;
  s += `</g>`;
  s += armMarkup('armNear', true);
  s += `</g>`;
  // 水滴 / 肥料粒
  let water = '';
  for (let k = 0; k < 4; k++) water += `<circle class="svg-drop" cx="${26 + k * 3}" cy="-20" r="${2.2 + k * 0.25}" fill="#9fe0ff"/>`;
  let feed = '';
  for (let k = 0; k < 4; k++) feed += `<circle class="svg-drop" cx="${22 + k * 4}" cy="-20" r="2.1" fill="${hex(k % 2 === 0 ? BUTTER : LEAF_DARK)}"/>`;
  s += `<g class="svg-w-drops"><g class="svg-drops-water">${water}</g><g class="svg-drops-feed">${feed}</g></g>`;
  s += `<text class="svg-worker-zzz" x="12" y="-68" font-size="13" font-weight="800" fill="${hex(ROBOT_BLUE_DARK)}" stroke="${hex(CREAM)}" stroke-width="3" paint-order="stroke fill">z</text>`;
  // 头上「等你」数字徽章（owner 2026-12-17「每个机器人头上展示数字标记，一眼看到谁有问题」）：
  // 平时隐藏，名下有未读等你留言才亮；点击直达该需求的等你面板。
  s += `<g class="svg-w-badge"><circle cx="17" cy="-78" r="8.5" fill="${hex(BUTTER)}" stroke="${hex(INK)}" stroke-width="2.2"/><text class="svg-w-badge-n" x="17" y="-73.5" text-anchor="middle" font-size="12" font-weight="800" fill="${hex(INK)}">0</text></g>`;
  return s;
}

export function createWorkers(layer: SVGGElement, overlay: HTMLElement, hooks: WorkerHooks): WorkersController {
  const root = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  root.setAttribute('class', 'svg-workers-layer');
  layer.appendChild(root);
  const live = new Map<string, WorkerNode>();
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const make = (data: WorkerView): WorkerNode => {
    const el = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    el.setAttribute('class', 'svg-worker mode-idle');
    el.innerHTML = workerMarkup(colorOf(data.req));
    const q = <T extends Element>(sel: string): T => el.querySelector(sel) as T;
    const name = createBubble(overlay, 'svg-name');
    name.setText(data.label);
    name.setVisible(false);
    const worker: WorkerNode = {
      id: data.id,
      req: data.req,
      slot: 0,
      working: data.working,
      el,
      body: q('.svg-w-body'),
      legNearHip: q('.svg-w-legNearHip'),
      legNearKnee: q('.svg-w-legNearKnee'),
      legFarHip: q('.svg-w-legFarHip'),
      legFarKnee: q('.svg-w-legFarKnee'),
      armNearSh: q('.svg-w-armNearSh'),
      armNearEl: q('.svg-w-armNearEl'),
      armNearWr: q('.svg-w-armNearWr'),
      armFarSh: q('.svg-w-armFarSh'),
      armFarEl: q('.svg-w-armFarEl'),
      armFarWr: q('.svg-w-armFarWr'),
      head: q('.svg-w-head'),
      can: q('.svg-tool-can'),
      trowel: q('.svg-tool-trowel'),
      drops: q('.svg-w-drops'),
      badge: q('.svg-w-badge'),
      badgeText: q('.svg-w-badge-n'),
      badgeCount: -1,
      name,
      x: 0,
      y: TOWER.by + 12,
      tx: 0,
      dir: 1,
      face: 1,
      cheer: 0,
      hover: false,
      seed: (data.id.charCodeAt(data.id.length - 1) % 13) * 0.71,
      lean: 0,
      hipNear: 0,
      hipFar: 0,
      kneeNear: 0,
      kneeFar: 0,
      shNear: 0,
      shFar: 0,
      elNear: 0,
      elFar: 0,
      wrNear: 0,
      headTilt: 0,
      dying: false,
    };
    el.addEventListener('click', (event) => {
      event.stopPropagation();
      if (hooks.swallowed()) return;
      hooks.open(worker.id);
    });
    // 头上「等你」徽章：点击直达该需求的等你面板（stopPropagation 先于 el 的 click）。
    q('.svg-w-badge').addEventListener('click', (event) => {
      event.stopPropagation();
      if (hooks.swallowed()) return;
      hooks.openWaiting(worker.req);
    });
    el.addEventListener('pointerenter', () => {
      worker.hover = true;
      worker.name.setVisible(true);
      worker.name.setPos(worker.x, worker.y - 88);
    });
    el.addEventListener('pointerleave', () => {
      worker.hover = false;
      worker.name.setVisible(false);
    });
    root.appendChild(el);
    return worker;
  };

  const setTransform = (el: Element, value: string): void => {
    if (el.getAttribute('transform') !== value) el.setAttribute('transform', value);
  };

  const applyPose = (w: WorkerNode, lift: number): void => {
    setTransform(w.body, `translate(0 ${(-lift).toFixed(2)}) scale(${w.dir} 1) rotate(${deg(w.lean)})`);
    setTransform(w.legNearHip, `translate(3.5 -21.5) rotate(${deg(w.hipNear)})`);
    setTransform(w.legFarHip, `translate(-3.5 -21.5) rotate(${deg(w.hipFar)})`);
    setTransform(w.legNearKnee, `translate(0 8.5) rotate(${deg(w.kneeNear)})`);
    setTransform(w.legFarKnee, `translate(0 8.5) rotate(${deg(w.kneeFar)})`);
    setTransform(w.armNearSh, `translate(9.5 -32.5) rotate(${deg(w.shNear)})`);
    setTransform(w.armFarSh, `translate(-9.5 -32.5) rotate(${deg(w.shFar)})`);
    setTransform(w.armNearEl, `translate(0 12) rotate(${deg(w.elNear)})`);
    setTransform(w.armFarEl, `translate(0 12) rotate(${deg(w.elFar)})`);
    setTransform(w.armNearWr, `translate(0 10.5) rotate(${deg(w.wrNear)})`);
    setTransform(w.head, `translate(0 -38) rotate(${deg(w.headTilt)})`);
    setTransform(w.el, `translate(${w.x.toFixed(2)} ${w.y.toFixed(2)}) scale(${SCALE})`);
    setTransform(w.drops, `scale(${w.dir} 1)`);
  };

  return {
    setWorkers: (list, positionOf) => {
      const perReq = new Map<string, number>();
      const seen = new Set<string>();
      for (const data of list) {
        seen.add(data.id);
        const slot = perReq.get(data.req) ?? 0;
        perReq.set(data.req, slot + 1);
        let worker = live.get(data.id);
        const at = positionOf(data.req);
        const seat = DESK_SEATS[slot % DESK_SEATS.length];
        const tx = at ? at.x + seat.dx : TOWER.cx + 130;
        const ty = at ? at.y + seat.dy : TOWER.by + 12;
        const face = seat.dx < 0 ? 1 : -1;
        if (!worker) {
          worker = make(data);
          live.set(data.id, worker);
          worker.x = tx;
          worker.tx = tx;
          worker.y = ty;
        }
        worker.req = data.req;
        worker.slot = slot;
        worker.working = data.working;
        // 头上「等你」数字徽章（owner 2026-12-17）：只在数量变化时写 DOM。
        if (worker.badgeCount !== data.waiting) {
          worker.badgeCount = data.waiting;
          worker.badgeText.textContent = String(data.waiting);
          worker.el.classList.toggle('has-waiting', data.waiting > 0);
        }
        worker.face = face;
        worker.tx = tx;
        worker.name.setText(data.label);
      }
      for (const [id, worker] of live) {
        if (seen.has(id) || worker.dying) continue;
        worker.dying = true;
        worker.el.classList.add('is-dying');
        worker.name.setVisible(false);
        const timer = setTimeout(() => {
          timers.delete(timer);
          worker.name.destroy();
          worker.el.remove();
          live.delete(id);
        }, 320);
        timers.add(timer);
      }
    },
    tick: (dt, t) => {
      let active = false;
      for (const worker of live.values()) {
        if (worker.dying) continue;
        const dx = worker.tx - worker.x;
        const moving = Math.abs(dx) > 1.5;
        if (moving) {
          worker.x += Math.min(Math.max(dx, -150 * dt), 150 * dt);
          worker.dir = Math.sign(dx) || worker.dir;
        } else {
          worker.dir = worker.face;
        }
        const bucket = moving ? Math.floor((((t * 7.2 + worker.seed) % 1) + 1) % 1 * 6) : 0;
        const stride = moving ? Math.sin((bucket / 6) * Math.PI * 2) : 0;
        let lift = moving ? Math.abs(stride) * 2.2 : 0;
        let wantHipNear = moving ? -stride * 0.55 : 0;
        let wantHipFar = moving ? stride * 0.55 : 0;
        let wantKneeNear = moving ? Math.max(0, stride) * 0.85 : 0;
        let wantKneeFar = moving ? Math.max(0, -stride) * 0.85 : 0;
        let wantShNear = moving ? stride * 0.45 : 0;
        let wantShFar = moving ? -stride * 0.45 : 0;
        let wantElNear = moving ? -0.35 : -0.12;
        let wantElFar = moving ? -0.35 : -0.12;
        let wantWrNear = 0;
        let wantLean = moving ? 0.035 : 0;
        let wantHead = 0;
        let gardening: 'water' | 'feed' | null = null;
        const dozing = !worker.working && !moving && worker.cheer <= 0;
        if (worker.cheer > 0) {
          worker.cheer = Math.max(0, worker.cheer - dt);
          lift += Math.abs(Math.sin(worker.cheer * Math.PI * 3)) * 12;
          wantShNear = -2.45;
          wantShFar = -2.65;
          wantElNear = -0.25;
          wantElFar = -0.25;
          wantWrNear = 0.1;
          wantLean = -0.02;
          wantHead = -0.12;
        } else if (worker.working && !moving) {
          gardening = Math.floor(t / 6 + worker.seed * 2.7) % 2 === 1 ? 'feed' : 'water';
          if (gardening === 'water') {
            wantShNear = -1.05 + stepped(t, 1.9, worker.seed) * 0.24;
            wantElNear = 0.48 - stepped(t, 1.9, worker.seed + 0.7) * 0.18;
            wantWrNear = 0.35 + stepped(t, 1.9, worker.seed + 1.4) * 0.15;
            wantShFar = 0.12;
            wantElFar = -0.2;
            wantLean = 0.055;
            wantHead = 0.12 + stepped(t, 1.9, worker.seed + 2) * 0.025;
            lift += Math.abs(stepped(t, 3.8, worker.seed)) * 0.5;
          } else {
            wantShNear = -0.82 + stepped(t, 5.2, worker.seed) * 0.34;
            wantElNear = 0.62 + stepped(t, 5.2, worker.seed + 1.1) * 0.3;
            wantWrNear = 0.15 + stepped(t, 5.2, worker.seed + 2.2) * 0.18;
            wantShFar = 0.1;
            wantElFar = -0.25;
            wantLean = 0.075;
            wantHead = 0.16 + stepped(t, 5.2, worker.seed + 0.5) * 0.03;
            lift += Math.abs(stepped(t, 5.2, worker.seed)) * 1.1;
          }
        }
        if (dozing) {
          wantLean = 0.04;
          wantHead = 0.42;
          wantShNear = 0.1;
          wantShFar = -0.04;
          wantElNear = 0.22;
          wantElFar = 0.18;
          wantWrNear = 0.1;
          wantHipNear = 0.04;
          wantHipFar = -0.04;
          wantKneeNear = 0.08;
          wantKneeFar = 0.08;
        }
        const before = worker.hipNear + worker.hipFar + worker.kneeNear + worker.kneeFar + worker.shNear + worker.shFar + worker.elNear + worker.elFar + worker.wrNear + worker.headTilt + worker.lean;
        worker.hipNear = servo(worker.hipNear, wantHipNear, dt);
        worker.hipFar = servo(worker.hipFar, wantHipFar, dt);
        worker.kneeNear = servo(worker.kneeNear, wantKneeNear, dt);
        worker.kneeFar = servo(worker.kneeFar, wantKneeFar, dt);
        worker.shNear = servo(worker.shNear, wantShNear, dt);
        worker.shFar = servo(worker.shFar, wantShFar, dt);
        worker.elNear = servo(worker.elNear, wantElNear, dt);
        worker.elFar = servo(worker.elFar, wantElFar, dt);
        worker.wrNear = servo(worker.wrNear, wantWrNear, dt);
        worker.headTilt = servo(worker.headTilt, wantHead, dt, 16);
        worker.lean = servo(worker.lean, wantLean, dt, 10);
        const after = worker.hipNear + worker.hipFar + worker.kneeNear + worker.kneeFar + worker.shNear + worker.shFar + worker.elNear + worker.elFar + worker.wrNear + worker.headTilt + worker.lean;
        if (Math.abs(after - before) > 0.0005) active = true;
        if (moving || worker.cheer > 0 || worker.working) active = true;

        applyPose(worker, lift);

        // 工具 / 水滴 / 停机
        worker.can.style.display = gardening === 'water' ? '' : 'none';
        worker.trowel.style.display = gardening === 'feed' ? '' : 'none';
        worker.el.classList.toggle('mode-water', gardening === 'water');
        worker.el.classList.toggle('mode-feed', gardening === 'feed');
        worker.el.classList.toggle('mode-idle', gardening === null);
        worker.el.classList.toggle('is-dozing', dozing);
        if (worker.hover) worker.name.setPos(worker.x, worker.y - 88);
      }
      return active;
    },
    cheer: (req) => {
      for (const worker of live.values()) {
        if (worker.req === req) worker.cheer = 1.2;
      }
    },
    destroy: () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      for (const worker of live.values()) {
        worker.name.destroy();
        worker.el.remove();
      }
      live.clear();
      root.remove();
    },
  };
}
