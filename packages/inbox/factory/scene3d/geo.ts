/**
 * 低多边形几何工具箱：把基础体（方块、圆柱、圆锥、二十面体…）做成「每个三角面独立顶点 +
 * 面颜色」的折面几何，再合并成一个网格——low-poly 的「平面着色」就来自这里（面法线各自独立）。
 *
 * 全场景只用一种材质（顶点色 Lambert），静态件合并后一次绘制；发光件（灯笼、窗）另用发光材质。
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** 0xRRGGBB。 */
export type RGB = number;

export function shade(color: RGB, amount: number): RGB {
  const channel = (value: number): number => Math.round(amount >= 0 ? value + (255 - value) * amount : value * (1 + amount));
  return (channel((color >> 16) & 255) << 16) | (channel((color >> 8) & 255) << 8) | channel(color & 255);
}

export function mix(a: RGB, b: RGB, t: number): RGB {
  const channel = (shift: number): number => Math.round(((a >> shift) & 255) * (1 - t) + ((b >> shift) & 255) * t);
  return (channel(16) << 16) | (channel(8) << 8) | channel(0);
}

/** 固定种子的伪随机（装饰摆放每次一样）。 */
export function seeded(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

const tmpColor = new THREE.Color();

/**
 * 任意几何 → 折面几何：拆成独立三角面，每面一个法线、每面一个颜色（按 jitter 随机明暗）。
 * jitter=0 时整块同色；越大越「碎」——low-poly 的质感来源。
 */
export function facet(source: THREE.BufferGeometry, color: RGB, jitter = 0.05, seed = 7): THREE.BufferGeometry {
  const flat = source.index ? source.toNonIndexed() : source.clone();
  const position = flat.getAttribute('position');
  const count = position.count;
  const normals = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const rand = seeded(seed * 7919 + count);
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const n = new THREE.Vector3();
  for (let i = 0; i < count; i += 3) {
    a.fromBufferAttribute(position, i);
    b.fromBufferAttribute(position, i + 1);
    c.fromBufferAttribute(position, i + 2);
    n.subVectors(b, a).cross(c.clone().sub(a)).normalize();
    tmpColor.setHex(color);
    if (jitter > 0) {
      const k = 1 + (rand() - 0.5) * 2 * jitter;
      tmpColor.multiplyScalar(k);
    }
    for (let v = 0; v < 3; v++) {
      const at = (i + v) * 3;
      normals[at] = n.x;
      normals[at + 1] = n.y;
      normals[at + 2] = n.z;
      colors[at] = tmpColor.r;
      colors[at + 1] = tmpColor.g;
      colors[at + 2] = tmpColor.b;
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(position.array.slice(), 3));
  out.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  out.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  flat.dispose();
  return out;
}

/** 一个三角面：颜色 + 三个顶点（绕序决定法线朝向，外侧为正）。 */
export type Tri = [RGB, number, number, number, number, number, number, number, number, number];

/** 三角面列表 → 折面几何（每面一个颜色，面法线各自独立）。 */
export function triGeometry(tris: Tri[]): THREE.BufferGeometry {
  const positions = new Float32Array(tris.length * 9);
  const colors = new Float32Array(tris.length * 9);
  const color = new THREE.Color();
  tris.forEach((tri, i) => {
    color.setHex(tri[0]);
    for (let v = 0; v < 3; v++) {
      positions.set(tri.slice(1 + v * 3, 4 + v * 3), i * 9 + v * 3);
      colors.set([color.r, color.g, color.b], i * 9 + v * 3);
    }
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export interface Place {
  /** 位置 [x, y, z]。 */
  at?: [number, number, number];
  /** 欧拉角 [x, y, z]（弧度）。 */
  rot?: [number, number, number];
  /** 缩放：单值或 [x, y, z]。 */
  scale?: number | [number, number, number];
  /** 面颜色随机明暗幅度（0 = 纯色）。 */
  jitter?: number;
}

/** 几何拼装器：往里加基础体，最后 build() 合并成一个折面几何。 */
export class Kit {
  private parts: THREE.BufferGeometry[] = [];
  private seed = 1;

  add(geometry: THREE.BufferGeometry, color: RGB, place: Place = {}): this {
    const [px, py, pz] = place.at ?? [0, 0, 0];
    const [rx, ry, rz] = place.rot ?? [0, 0, 0];
    const s = place.scale ?? 1;
    const [sx, sy, sz] = typeof s === 'number' ? [s, s, s] : s;
    const matrix = new THREE.Matrix4().compose(
      new THREE.Vector3(px, py, pz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)),
      new THREE.Vector3(sx, sy, sz),
    );
    const moved = geometry.clone().applyMatrix4(matrix);
    this.parts.push(facet(moved, color, place.jitter ?? 0.05, this.seed++));
    moved.dispose();
    geometry.dispose();
    return this;
  }

  /** 方块（中心在 at）。 */
  box(w: number, h: number, d: number, color: RGB, place: Place = {}): this {
    return this.add(new THREE.BoxGeometry(w, h, d), color, place);
  }

  /** 圆柱 / 圆台（seg 边；默认 6 边）。 */
  cyl(rTop: number, rBottom: number, h: number, color: RGB, place: Place = {}, seg = 6): this {
    return this.add(new THREE.CylinderGeometry(rTop, rBottom, h, seg), color, place);
  }

  /** 圆锥。 */
  cone(r: number, h: number, color: RGB, place: Place = {}, seg = 6): this {
    return this.add(new THREE.ConeGeometry(r, h, seg), color, place);
  }

  /** 二十面体（detail=0 最「棱」，1 稍圆）。 */
  ico(r: number, color: RGB, place: Place = {}, detail = 0): this {
    return this.add(new THREE.IcosahedronGeometry(r, detail), color, place);
  }

  /** 八面体（小果子、花、石头）。 */
  octa(r: number, color: RGB, place: Place = {}): this {
    return this.add(new THREE.OctahedronGeometry(r, 0), color, place);
  }

  /** 合并成一个几何（调用后清空）。 */
  build(): THREE.BufferGeometry {
    const merged = mergeGeometries(this.parts, false);
    for (const part of this.parts) part.dispose();
    this.parts = [];
    if (!merged) throw new Error('lowpoly: 没有可合并的几何');
    return merged;
  }
}

/** 全场景共用的折面材质（顶点色）。 */
let shared: THREE.MeshLambertMaterial | null = null;
export function flatMaterial(): THREE.MeshLambertMaterial {
  shared ??= new THREE.MeshLambertMaterial({ vertexColors: true });
  return shared;
}

/** 折面网格（投射 + 接收阴影）。 */
export function flatMesh(geometry: THREE.BufferGeometry, material: THREE.Material = flatMaterial()): THREE.Mesh {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

/** 纯色折面网格（发光件：灯笼、窗——颜色直接当自发光，夜里调 intensity）。 */
export function glowMesh(geometry: THREE.BufferGeometry, color: RGB, intensity = 1): THREE.Mesh {
  const material = new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: intensity, flatShading: true });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  return mesh;
}

/** 释放一棵对象树的几何与材质（共享材质不动）。 */
export function disposeTree(root: THREE.Object3D): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (mesh.isMesh) {
      mesh.geometry?.dispose();
      if ((mesh as THREE.InstancedMesh).isInstancedMesh) (mesh as THREE.InstancedMesh).dispose();
      const material = mesh.material;
      if (material && !Array.isArray(material) && material !== shared) material.dispose();
      return;
    }
    const sprite = node as THREE.Sprite;
    if (sprite.isSprite) sprite.material?.dispose();
  });
}
