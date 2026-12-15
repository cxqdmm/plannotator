/**
 * 数字化工厂 · 演出：火花、彩带、烟尘、飘字、镜头抖动。
 * 粒子用对象池（三种现生成的贴图），飘字用完即毁；全部挂在场景最上层。
 */
import { Container, Graphics, Sprite, type Renderer, type Texture } from 'pixi.js';
import { BUTTER, CREAM, FONT, INK, LEAF, SKY_BLUE, TOMATO, WATER_LIGHT, centered, lerp } from './art';

interface Particle {
  sprite: Sprite;
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  life: number;
  max: number;
  vrot: number;
  s0: number;
  s1: number;
  a0: number;
  /** 最后这段比例里淡出。 */
  fade: number;
}

interface FloatText {
  view: ReturnType<typeof centered>;
  x: number;
  y: number;
  age: number;
}

export interface Fx {
  view: Container;
  /** 镜头抖动偏移（由 world 叠到世界容器上）。 */
  offset: { x: number; y: number };
  tick: (dt: number) => void;
  sparks: (x: number, y: number, count?: number) => void;
  confetti: (x: number, y: number, count?: number) => void;
  puff: (x: number, y: number, count?: number) => void;
  floatText: (x: number, y: number, text: string, color?: number) => void;
  shake: (amount: number) => void;
  destroy: () => void;
}

const CONFETTI = [TOMATO, BUTTER, LEAF, CREAM, SKY_BLUE, WATER_LIGHT];
const SPARKS = [CREAM, BUTTER, SKY_BLUE];
const MAX_PARTICLES = 420;

export function createFx(renderer: Renderer): Fx {
  const view = new Container();
  view.eventMode = 'none';
  const bake = (draw: (g: Graphics) => void): Texture => {
    const g = new Graphics();
    draw(g);
    const texture = renderer.generateTexture({ target: g, resolution: 2 });
    g.destroy();
    return texture;
  };
  const textures: Record<'dot' | 'sq', Texture> = {
    dot: bake((g) => g.circle(8, 8, 7).fill(0xffffff)),
    sq: bake((g) => g.roundRect(0, 0, 12, 8, 2).fill(0xffffff)),
  };

  const pool: Particle[] = [];
  const floats: FloatText[] = [];
  const offset = { x: 0, y: 0 };
  let shakeLeft = 0;
  let shakeAmount = 0;

  const spawn = (kind: 'dot' | 'sq', color: number): Particle => {
    let p = pool.find((entry) => !entry.active);
    if (!p) {
      if (pool.length >= MAX_PARTICLES) {
        p = pool[0];
        view.removeChild(p.sprite);
      } else {
        const sprite = new Sprite(textures[kind]);
        sprite.anchor.set(0.5);
        p = { sprite, active: false, x: 0, y: 0, vx: 0, vy: 0, gravity: 0, drag: 0, life: 0, max: 1, vrot: 0, s0: 1, s1: 1, a0: 1, fade: 0.3 };
        pool.push(p);
      }
    }
    p.sprite.texture = textures[kind];
    p.sprite.tint = color;
    p.sprite.visible = true;
    p.sprite.alpha = 1;
    p.sprite.rotation = Math.random() * Math.PI * 2;
    p.active = true;
    view.addChild(p.sprite);
    return p;
  };

  const rand = (min: number, max: number): number => min + Math.random() * (max - min);

  const fx: Fx = {
    view,
    offset,
    tick: (dt) => {
      for (const p of pool) {
        if (!p.active) continue;
        p.life += dt;
        const k = p.life / p.max;
        if (k >= 1) {
          p.active = false;
          p.sprite.visible = false;
          continue;
        }
        p.vy += p.gravity * dt;
        const damp = Math.exp(-p.drag * dt);
        p.vx *= damp;
        p.vy *= damp;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.sprite.position.set(p.x, p.y);
        p.sprite.rotation += p.vrot * dt;
        p.sprite.scale.set(lerp(p.s0, p.s1, k));
        p.sprite.alpha = k > 1 - p.fade ? p.a0 * ((1 - k) / p.fade) : p.a0;
      }
      for (let i = floats.length - 1; i >= 0; i--) {
        const f = floats[i];
        f.age += dt;
        const k = f.age / 1.6;
        if (k >= 1) {
          view.removeChild(f.view);
          f.view.destroy();
          floats.splice(i, 1);
          continue;
        }
        const rise = 1 - (1 - k) * (1 - k);
        f.view.position.set(f.x, f.y - rise * 28);
        const pop = k < 0.12 ? lerp(0.4, 1.18, k / 0.12) : k < 0.22 ? lerp(1.18, 1, (k - 0.12) / 0.1) : 1;
        f.view.scale.set(pop);
        f.view.alpha = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
      }
      if (shakeLeft > 0) {
        shakeLeft = Math.max(0, shakeLeft - dt);
        const power = shakeAmount * (shakeLeft / 0.35);
        offset.x = (Math.random() - 0.5) * 2 * power;
        offset.y = (Math.random() - 0.5) * 2 * power;
      } else {
        offset.x = 0;
        offset.y = 0;
      }
    },
    sparks: (x, y, count = 3) => {
      for (let i = 0; i < count; i++) {
        const p = spawn('dot', SPARKS[Math.floor(Math.random() * SPARKS.length)]);
        const a = rand(-Math.PI, 0);
        const speed = rand(60, 170);
        Object.assign(p, { x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, gravity: 420, drag: 0.4, life: 0, max: rand(0.25, 0.5), vrot: 0, s0: rand(0.35, 0.6), s1: 0.08, a0: 1, fade: 0.5 });
      }
    },
    confetti: (x, y, count = 40) => {
      for (let i = 0; i < count; i++) {
        const p = spawn('sq', CONFETTI[Math.floor(Math.random() * CONFETTI.length)]);
        const a = rand(-Math.PI * 0.95, -Math.PI * 0.05);
        const speed = rand(120, 380);
        Object.assign(p, { x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, gravity: 560, drag: 0.9, life: 0, max: rand(1.1, 1.9), vrot: rand(-9, 9), s0: rand(0.8, 1.3), s1: 0.7, a0: 1, fade: 0.3 });
      }
    },
    puff: (x, y, count = 1) => {
      for (let i = 0; i < count; i++) {
        const p = spawn('dot', Math.random() > 0.5 ? 0xffffff : 0xe6ebf0);
        Object.assign(p, { x: x + rand(-4, 4), y, vx: rand(-14, 14), vy: rand(-34, -14), gravity: -6, drag: 0.8, life: 0, max: rand(0.7, 1.2), vrot: 0, s0: rand(0.7, 1), s1: rand(1.9, 2.6), a0: 0.55, fade: 0.6 });
      }
    },
    floatText: (x, y, text, color = 0xffffff) => {
      const words = centered(text, 17, { color, stroke: INK, strokeWidth: 4.5, weight: '800', font: FONT });
      words.position.set(x, y);
      view.addChild(words);
      floats.push({ view: words, x, y, age: 0 });
    },
    shake: (amount) => {
      shakeAmount = amount;
      shakeLeft = 0.35;
    },
    destroy: () => {
      for (const f of floats) f.view.destroy();
      floats.length = 0;
      textures.dot.destroy(true);
      textures.sq.destroy(true);
    },
  };
  return fx;
}
