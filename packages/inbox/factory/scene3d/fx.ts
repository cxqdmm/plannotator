/**
 * 低多边形场景 · 演出：彩带、土屑烟尘、水滴 / 土粒、飘字、镜头抖动。
 * 粒子用三组 InstancedMesh（一次绘制一批），飘字是 DOM 标签（内层 span 走 CSS 动画）。
 */
import * as THREE from 'three';
import type { Label, Labels } from './labels';

export interface Fx {
  group: THREE.Group;
  /** 镜头抖动偏移（world 叠到相机上）。 */
  offset: THREE.Vector3;
  confetti: (at: THREE.Vector3, count?: number) => void;
  puff: (at: THREE.Vector3, count?: number, color?: number) => void;
  drops: (at: THREE.Vector3, color: number) => void;
  floatText: (at: THREE.Vector3, text: string, color?: number) => void;
  shake: (amount: number) => void;
  update: (dt: number) => void;
  destroy: () => void;
}

interface Particle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  life: number;
  max: number;
  rot: number;
  spin: number;
  s0: number;
  s1: number;
  /** 最后这段比例里缩小到 0。 */
  fade: number;
}

interface Float {
  label: Label;
  base: THREE.Vector3;
  age: number;
}

const CONFETTI = [0xe05d75, 0xffb020, 0x6fbf5a, 0x4a90d9, 0x9b6dd6, 0x3a9ba8];
const rand = (min: number, max: number): number => min + Math.random() * (max - min);

interface Pool {
  mesh: THREE.InstancedMesh;
  items: Particle[];
  /** 下一个可复用的下标（满了就顶掉最老的）。 */
  cursor: number;
  gravity: number;
  drag: number;
  /** 活粒子数（0 时整池不扫）。 */
  alive: number;
}

export function createFx(labels: Labels): Fx {
  const group = new THREE.Group();
  const offset = new THREE.Vector3();
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const floats: Float[] = [];
  let shakeLeft = 0;
  let shakeAmount = 0;

  const makePool = (geometry: THREE.BufferGeometry, material: THREE.Material, size: number, gravity: number, drag: number): Pool => {
    const mesh = new THREE.InstancedMesh(geometry, material, size);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    const items: Particle[] = [];
    dummy.scale.setScalar(0);
    dummy.updateMatrix();
    for (let i = 0; i < size; i++) {
      items.push({ active: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, rot: 0, spin: 0, s0: 1, s1: 1, fade: 0.3 });
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, color.setHex(0xffffff));
    }
    group.add(mesh);
    return { mesh, items, cursor: 0, gravity, drag, alive: 0 };
  };

  const confettiPool = makePool(new THREE.PlaneGeometry(1.0, 0.6), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }), 360, -22, 0.9);
  const puffPool = makePool(new THREE.IcosahedronGeometry(0.7, 0), new THREE.MeshLambertMaterial({ flatShading: true }), 160, 1.5, 1.4);
  const dropPool = makePool(new THREE.OctahedronGeometry(0.24, 0), new THREE.MeshBasicMaterial(), 220, -20, 0.3);

  const spawn = (pool: Pool, tint: number): Particle => {
    const index = pool.cursor;
    pool.cursor = (pool.cursor + 1) % pool.items.length;
    const p = pool.items[index];
    if (!p.active) pool.alive += 1;
    p.active = true;
    p.life = 0;
    p.rot = Math.random() * 6.28;
    pool.mesh.setColorAt(index, color.setHex(tint));
    if (pool.mesh.instanceColor) pool.mesh.instanceColor.needsUpdate = true;
    return p;
  };

  const step = (pool: Pool, dt: number): void => {
    // 没有活粒子就整池跳过（常态，游戏大部分时间不演）。
    if (pool.alive === 0) return;
    let dirty = false;
    const damp = Math.exp(-pool.drag * dt);
    pool.items.forEach((p, i) => {
      if (!p.active) return;
      dirty = true;
      p.life += dt;
      const k = p.life / p.max;
      if (k >= 1) {
        p.active = false;
        pool.alive -= 1;
        dummy.scale.setScalar(0);
        dummy.updateMatrix();
        pool.mesh.setMatrixAt(i, dummy.matrix);
        return;
      }
      p.vy += pool.gravity * dt;
      p.vx *= damp;
      p.vz *= damp;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.spin * dt;
      const size = k > 1 - p.fade ? (p.s0 + (p.s1 - p.s0) * k) * ((1 - k) / p.fade) : p.s0 + (p.s1 - p.s0) * k;
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(p.rot, p.rot * 1.3, p.rot * 0.7);
      dummy.scale.setScalar(size);
      dummy.updateMatrix();
      pool.mesh.setMatrixAt(i, dummy.matrix);
    });
    if (dirty) pool.mesh.instanceMatrix.needsUpdate = true;
  };

  return {
    group,
    offset,
    confetti: (at, count = 40) => {
      for (let i = 0; i < count; i++) {
        const p = spawn(confettiPool, CONFETTI[Math.floor(Math.random() * CONFETTI.length)]);
        const a = Math.random() * Math.PI * 2;
        const speed = rand(3, 11);
        Object.assign(p, { x: at.x, y: at.y, z: at.z, vx: Math.cos(a) * speed, vy: rand(11, 22), vz: Math.sin(a) * speed, max: rand(1.2, 2.1), spin: rand(-9, 9), s0: rand(0.9, 1.5), s1: 0.8, fade: 0.25 });
      }
    },
    puff: (at, count = 1, tint = 0xffffff) => {
      for (let i = 0; i < count; i++) {
        const p = spawn(puffPool, tint);
        Object.assign(p, { x: at.x + rand(-0.8, 0.8), y: at.y + rand(0, 0.6), z: at.z + rand(-0.8, 0.8), vx: rand(-2.2, 2.2), vy: rand(1.5, 4.2), vz: rand(-2.2, 2.2), max: rand(0.55, 1.0), spin: rand(-1.5, 1.5), s0: rand(0.5, 0.9), s1: rand(1.6, 2.4), fade: 0.45 });
      }
    },
    drops: (at, tint) => {
      const p = spawn(dropPool, tint);
      Object.assign(p, { x: at.x + rand(-0.3, 0.3), y: at.y, z: at.z + rand(-0.3, 0.3), vx: rand(-1.2, 1.2), vy: rand(1.5, 3.6), vz: rand(-1.2, 1.2), max: rand(0.4, 0.65), spin: rand(-6, 6), s0: 1, s1: 0.5, fade: 0.3 });
    },
    floatText: (at, text, tint = 0xffffff) => {
      const label = labels.create('fct3-float', `<span style="color:#${tint.toString(16).padStart(6, '0')}">${text.replace(/[<>&]/g, '')}</span>`);
      label.anchor.copy(at);
      floats.push({ label, base: at.clone(), age: 0 });
    },
    shake: (amount) => {
      shakeAmount = amount;
      shakeLeft = 0.35;
    },
    update: (dt) => {
      step(confettiPool, dt);
      step(puffPool, dt);
      step(dropPool, dt);
      for (let i = floats.length - 1; i >= 0; i--) {
        const f = floats[i];
        f.age += dt;
        const k = f.age / 1.6;
        if (k >= 1) {
          f.label.remove();
          floats.splice(i, 1);
          continue;
        }
        f.label.anchor.set(f.base.x, f.base.y + (1 - (1 - k) * (1 - k)) * 4.5, f.base.z);
      }
      if (shakeLeft > 0) {
        shakeLeft = Math.max(0, shakeLeft - dt);
        const power = shakeAmount * (shakeLeft / 0.35);
        offset.set((Math.random() - 0.5) * 2 * power, (Math.random() - 0.5) * 2 * power, 0);
      } else {
        offset.set(0, 0, 0);
      }
    },
    destroy: () => {
      for (const f of floats) f.label.remove();
      floats.length = 0;
      for (const pool of [confettiPool, puffPool, dropPool]) {
        pool.mesh.geometry.dispose();
        (pool.mesh.material as THREE.Material).dispose();
        pool.mesh.dispose();
      }
    },
  };
}
