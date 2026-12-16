/**
 * 猫头鹰重工 2D · SVG/DOM 演出：飘字、彩带、烟尘、火花、镜头轻抖。
 * 全部用 Web Animations API 在原生 DOM 元素上做一次性动画（完成即移除），不占常驻渲染循环。
 */
import { BUTTER, CREAM, LEAF, SKY_BLUE, TOMATO, WATER_LIGHT, hex } from './gfx';

export interface Fx {
  view: HTMLElement;
  sparks: (x: number, y: number, count?: number) => void;
  confetti: (x: number, y: number, count?: number) => void;
  puff: (x: number, y: number, count?: number) => void;
  floatText: (x: number, y: number, text: string, color?: number) => void;
  shake: (amount: number) => void;
  destroy: () => void;
}

const CONFETTI = [TOMATO, BUTTER, LEAF, CREAM, SKY_BLUE, WATER_LIGHT];
const SPARKS = [CREAM, BUTTER, SKY_BLUE];
const MAX_PARTICLES = 160;

export function createFx(overlay: HTMLElement, shakeTarget: HTMLElement): Fx {
  const view = document.createElement('div');
  view.className = 'svg-fx-layer';
  overlay.appendChild(view);
  let live = 0;
  const rand = (min: number, max: number): number => min + Math.random() * (max - min);

  const spawnDot = (cls: string, x: number, y: number, size: number, color: string, opts: { dx: number; dy: number; dur: number; rise?: number; grow?: number; fade?: number }): void => {
    if (live >= MAX_PARTICLES) return;
    live += 1;
    const el = document.createElement('div');
    el.className = `svg-fx-dot${cls ? ` ${cls}` : ''}`;
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.width = `${size}px`;
    el.style.height = `${size}px`;
    el.style.background = color;
    view.appendChild(el);
    const endScale = opts.grow ?? 0.2;
    const anim = el.animate(
      [
        { transform: 'translate(-50%, -50%) translate(0px, 0px) scale(1)', opacity: opts.fade ?? 1, offset: 0 },
        { transform: `translate(-50%, -50%) translate(${(opts.dx * 0.5).toFixed(1)}px, ${(opts.dy * 0.5).toFixed(1)}px) scale(${((1 + endScale) / 2).toFixed(2)})`, opacity: (opts.fade ?? 1) * 0.85, offset: 0.5 },
        { transform: `translate(-50%, -50%) translate(${opts.dx.toFixed(1)}px, ${(opts.dy + (opts.rise ?? 0)).toFixed(1)}px) scale(${endScale})`, opacity: 0, offset: 1 },
      ],
      { duration: opts.dur, easing: 'cubic-bezier(0.2, 0.7, 0.4, 1)' },
    );
    const done = (): void => {
      live -= 1;
      el.remove();
    };
    anim.onfinish = done;
    anim.oncancel = done;
  };

  return {
    view,
    sparks: (x, y, count = 3) => {
      for (let i = 0; i < count; i++) {
        const a = rand(-Math.PI, 0);
        const speed = rand(60, 150) * 0.5;
        spawnDot('', x, y, rand(4, 8), hex(SPARKS[Math.floor(Math.random() * SPARKS.length)]!), {
          dx: Math.cos(a) * speed,
          dy: Math.sin(a) * speed + 50,
          dur: rand(280, 520),
          grow: 0.1,
          fade: 1,
        });
      }
    },
    confetti: (x, y, count = 40) => {
      for (let i = 0; i < count; i++) {
        if (live >= MAX_PARTICLES) break;
        live += 1;
        const el = document.createElement('div');
        el.className = 'svg-fx-confetti';
        el.style.left = `${x}px`;
        el.style.top = `${y}px`;
        el.style.background = hex(CONFETTI[Math.floor(Math.random() * CONFETTI.length)]!);
        view.appendChild(el);
        const a = rand(-Math.PI * 0.95, -Math.PI * 0.05);
        const speed = rand(120, 360);
        const vx = Math.cos(a) * speed * 0.5;
        const vy = Math.sin(a) * speed * 0.5;
        const dur = rand(1100, 1900);
        const rot = rand(-9, 9) * 90;
        const g = 280;
        const anim = el.animate(
          [
            { transform: 'translate(-50%, -50%) rotate(0deg) translate(0px, 0px)', opacity: 1, offset: 0 },
            { transform: `translate(-50%, -50%) rotate(${(rot * 0.5).toFixed(0)}deg) translate(${vx.toFixed(1)}px, ${(vy + g * 0.25).toFixed(1)}px)`, opacity: 1, offset: 0.55 },
            { transform: `translate(-50%, -50%) rotate(${rot.toFixed(0)}deg) translate(${(vx * 2).toFixed(1)}px, ${(vy * 2 + g).toFixed(1)}px)`, opacity: 0, offset: 1 },
          ],
          { duration: dur, easing: 'cubic-bezier(0.15, 0.6, 0.4, 1)' },
        );
        const done = (): void => {
          live -= 1;
          el.remove();
        };
        anim.onfinish = done;
        anim.oncancel = done;
      }
    },
    puff: (x, y, count = 1) => {
      for (let i = 0; i < count; i++) {
        spawnDot('svg-fx-puff', x + rand(-4, 4), y, rand(8, 12), Math.random() > 0.5 ? '#ffffff' : '#e6ebf0', {
          dx: rand(-12, 12),
          dy: rand(-28, -10),
          dur: rand(700, 1200),
          grow: 2.2,
          fade: 0.55,
        });
      }
    },
    floatText: (x, y, text, color = 0xffffff) => {
      const el = document.createElement('div');
      el.className = 'svg-float-text';
      el.textContent = text;
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      el.style.color = hex(color);
      view.appendChild(el);
      const anim = el.animate(
        [
          { transform: 'translate(-50%, -50%) translateY(0px) scale(0.4)', opacity: 0, offset: 0 },
          { transform: 'translate(-50%, -50%) translateY(-8px) scale(1.18)', opacity: 1, offset: 0.12 },
          { transform: 'translate(-50%, -50%) translateY(-11px) scale(1)', opacity: 1, offset: 0.22 },
          { transform: 'translate(-50%, -50%) translateY(-22px) scale(1)', opacity: 1, offset: 0.7 },
          { transform: 'translate(-50%, -50%) translateY(-28px) scale(1)', opacity: 0, offset: 1 },
        ],
        { duration: 1600, easing: 'linear' },
      );
      anim.onfinish = () => el.remove();
      anim.oncancel = () => el.remove();
    },
    shake: (amount) => {
      if (typeof shakeTarget.animate !== 'function') return;
      const frames: Keyframe[] = [];
      for (let i = 0; i < 7; i++) {
        const k = 1 - i / 6;
        frames.push({ transform: `translate(${((Math.random() - 0.5) * 2 * amount * k).toFixed(2)}px, ${((Math.random() - 0.5) * 2 * amount * k).toFixed(2)}px)` });
      }
      frames.push({ transform: 'translate(0px, 0px)' });
      shakeTarget.animate(frames, { duration: 350, easing: 'ease-out' });
    },
    destroy: () => {
      view.remove();
      live = 0;
    },
  };
}
