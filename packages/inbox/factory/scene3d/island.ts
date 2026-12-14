/**
 * 低多边形场景 · 浮岛：草地岛面（折面起伏）、土层与岩石底、池塘、石径、木栅、树石花草、
 * 路灯、飘过的云与夜里的萤火。静态件全部合并成几张网格；会动的只有云、水面、萤火与灯光。
 * 岛是长方形（128×88，owner 2026-12-14「面积大一点、整体像长方形」）。
 */
import * as THREE from 'three';
import { Kit, flatMesh, glowMesh, seeded, shade, triGeometry, type RGB, type Tri } from './geo';
import { glowSprite } from './glow';
import { ISLAND, POND, screenBack, screenRight } from './layout3d';

export interface Island {
  group: THREE.Group;
  update: (dt: number, t: number, night: number) => void;
}

const GRASS_A = 0x8fce6a;
const GRASS_B = 0x7fc45c;
const GRASS_C = 0xa3d97a;
const EARTH = 0xb98a5e;
const EARTH_DARK = 0x9a7350;
const ROCK = 0x8d93a0;
const ROCK_DARK = 0x70768a;

const HX = ISLAND.halfX;
const HZ = ISLAND.halfZ;

/** 长方形周长上的第 k 个点（共 m 个）。 */
function perimeter(k: number, m: number, halfX: number, halfZ: number): [number, number] {
  const t = (k / m) * 4;
  const side = Math.floor(t) % 4;
  const f = t - Math.floor(t);
  if (side === 0) return [-halfX + halfX * 2 * f, -halfZ];
  if (side === 1) return [halfX, -halfZ + halfZ * 2 * f];
  if (side === 2) return [halfX - halfX * 2 * f, halfZ];
  return [-halfX, halfZ - halfZ * 2 * f];
}

/** 岛面：长方形网格，内部顶点带一点抖动和小起伏，面的颜色按低频噪声在几种草色间取。 */
function topSurface(): THREE.BufferGeometry {
  const NX = 18;
  const NZ = 12;
  const rand = seeded(11);
  const stepX = (HX * 2) / NX;
  const stepZ = (HZ * 2) / NZ;
  const vx: number[][] = [];
  const vz: number[][] = [];
  const vy: number[][] = [];
  for (let i = 0; i <= NX; i++) {
    vx[i] = [];
    vz[i] = [];
    vy[i] = [];
    for (let j = 0; j <= NZ; j++) {
      const edge = i === 0 || j === 0 || i === NX || j === NZ;
      const jx = edge ? 0 : (rand() - 0.5) * stepX * 0.42;
      const jz = edge ? 0 : (rand() - 0.5) * stepZ * 0.42;
      vx[i][j] = -HX + i * stepX + jx;
      vz[i][j] = -HZ + j * stepZ + jz;
      vy[i][j] = edge ? 0 : (rand() - 0.5) * 0.34;
    }
  }
  const tris: Tri[] = [];
  for (let i = 0; i < NX; i++) {
    for (let j = 0; j < NZ; j++) {
      // 低频色块：整片草地有深有浅，而不是一张纯色。
      const tone = Math.sin(i * 0.9 + 1.3) * Math.cos(j * 0.7 + 0.4) * 0.5 + 0.5;
      const base = tone > 0.62 ? GRASS_C : tone < 0.3 ? GRASS_B : GRASS_A;
      const tint = (): RGB => shade(base, (rand() - 0.5) * 0.09);
      const p00: [number, number, number] = [vx[i][j], vy[i][j], vz[i][j]];
      const p10: [number, number, number] = [vx[i + 1][j], vy[i + 1][j], vz[i + 1][j]];
      const p01: [number, number, number] = [vx[i][j + 1], vy[i][j + 1], vz[i][j + 1]];
      const p11: [number, number, number] = [vx[i + 1][j + 1], vy[i + 1][j + 1], vz[i + 1][j + 1]];
      if ((i + j) % 2 === 0) {
        tris.push([tint(), ...p00, ...p01, ...p10], [tint(), ...p10, ...p01, ...p11]);
      } else {
        tris.push([tint(), ...p00, ...p01, ...p11], [tint(), ...p00, ...p11, ...p10]);
      }
    }
  }
  return triGeometry(tris);
}

/** 岛身：土层 → 岩层 → 收成尖底的浮岛。 */
function body(): THREE.BufferGeometry {
  const rand = seeded(23);
  const M = 36;
  const layers: { y: number; inset: number; color: RGB; wobble: number }[] = [
    { y: 0, inset: 0, color: EARTH, wobble: 0 },
    { y: -2.4, inset: 0.7, color: EARTH, wobble: 0.5 },
    { y: -8.2, inset: 2.0, color: EARTH_DARK, wobble: 1.0 },
    { y: -13.2, inset: 3.8, color: ROCK, wobble: 1.2 },
    { y: -20, inset: 16, color: ROCK_DARK, wobble: 2.2 },
  ];
  const rings = layers.map((layer, li) => {
    const pts: [number, number, number][] = [];
    for (let k = 0; k < M; k++) {
      const jitter = li > 0 ? rand() * layer.wobble : 0;
      const [x, z] = perimeter(k, M, Math.max(4, HX - layer.inset - jitter), Math.max(3, HZ - layer.inset - jitter));
      pts.push([x, layer.y + (li > 0 ? (rand() - 0.5) * layer.wobble : 0), z]);
    }
    return pts;
  });
  const tris: Tri[] = [];
  const tint = (color: RGB): RGB => shade(color, (rand() - 0.5) * 0.14);
  for (let li = 0; li < rings.length - 1; li++) {
    const a = rings[li];
    const b = rings[li + 1];
    const color = layers[li + 1].color;
    for (let k = 0; k < M; k++) {
      const k2 = (k + 1) % M;
      if ((k + li) % 2 === 0) {
        tris.push([tint(color), ...a[k], ...a[k2], ...b[k]], [tint(color), ...a[k2], ...b[k2], ...b[k]]);
      } else {
        tris.push([tint(color), ...a[k], ...a[k2], ...b[k2]], [tint(color), ...a[k], ...b[k2], ...b[k]]);
      }
    }
  }
  const last = rings[rings.length - 1];
  const tip: [number, number, number] = [3, -27, -3];
  for (let k = 0; k < M; k++) tris.push([tint(ROCK_DARK), ...last[k], ...last[(k + 1) % M], ...tip]);
  return triGeometry(tris);
}

export function createIsland(): Island {
  const group = new THREE.Group();
  const rand = seeded(5);

  const land = flatMesh(topSurface());
  land.castShadow = false;
  const under = flatMesh(body());
  under.castShadow = false;
  group.add(land, under);

  // 岛身两侧探出的岩块与垂下的石锥（近侧两条边外，机位看得见）。
  const kit = new Kit();
  for (const [x, z, s, y] of [[10, HZ + 1.4, 2.6, -9], [-28, HZ + 1.2, 2.0, -7.5], [HX + 1.4, 16, 2.4, -8.5], [HX + 1.2, -20, 1.9, -7], [38, HZ + 1.6, 1.6, -5.5], [HX + 1.6, 36, 1.5, -5]] as const) {
    kit.cone(s, s * 2.4, ROCK, { at: [x, y, z], rot: [Math.PI, 0, 0], jitter: 0.12 }, 5);
  }
  for (const [x, z, s, y] of [[24, HZ + 2.2, 1.5, -4.2], [HX + 2.2, 2, 1.4, -4.4], [-8, HZ + 2.2, 1.1, -3.6], [HX + 2.2, 28, 1.0, -3.4]] as const) {
    kit.ico(s, 0x9aa0ad, { at: [x, y, z], scale: [1.2, 0.8, 1], jitter: 0.12 });
  }

  // 池塘：沙岸 + 水面 + 睡莲 + 岸边石头与芦苇。
  const pond = new Kit();
  pond.cyl(POND.r + 1.3, POND.r + 1.6, 0.3, 0xdcc9a0, { at: [POND.x, 0.06, POND.z], jitter: 0.05 }, 11);
  for (const [dx, dz, s] of [[POND.r + 0.6, -2.5, 1.3], [-POND.r * 0.72, POND.r * 0.7, 1.0], [3.5, POND.r + 0.4, 0.8]] as const) {
    pond.ico(s, 0x9aa0ad, { at: [POND.x + dx, s * 0.45, POND.z + dz], scale: [1, 0.7, 1], jitter: 0.1 });
  }
  for (const [dx, dz] of [[-5.5, 5.5], [-6.5, 4.2], [-4.6, 6.6]] as const) {
    pond.cone(0.16, 2.6, 0x5ea24e, { at: [POND.x + dx, 1.3, POND.z + dz] }, 4);
  }
  const pondMesh = flatMesh(pond.build());
  const water = flatMesh(
    new Kit()
      .cyl(POND.r, POND.r, 0.36, 0x6fb7d9, { at: [0, 0, 0], jitter: 0.08 }, 11)
      .build(),
  );
  water.position.set(POND.x, 0.14, POND.z);
  water.castShadow = false;
  const pads = new Kit();
  for (const [dx, dz, s] of [[2.6, -1.8, 1.15], [-2.4, 2.6, 0.9], [4.6, 3.0, 0.75]] as const) {
    pads.cyl(s, s, 0.12, 0x5fae52, { at: [POND.x + dx, 0.4, POND.z + dz] }, 7);
    pads.octa(0.26, 0xff9fb2, { at: [POND.x + dx + 0.2, 0.62, POND.z + dz] });
  }
  group.add(pondMesh, water, flatMesh(pads.build()));

  // 石径：从近角沿两条近边铺开（入口 → 仓库 / 入口 → 池塘）。
  const stones = new Kit();
  const stoneAt = (x: number, z: number, s: number): void => {
    stones.cyl(s, s * 1.08, 0.28, 0xcfd3d8, { at: [x, 0.1, z], rot: [0, rand() * 3, 0], jitter: 0.06 }, 6);
  };
  for (let i = 0; i < 11; i++) {
    stoneAt(HX - 7 - (i % 2) * 1.6, HZ - 8 - i * 4.1, 1.5 + (i % 3) * 0.25);
    stoneAt(HX - 8.5 - i * 4.1, HZ - 7 - (i % 2) * 1.6, 1.5 + ((i + 1) % 3) * 0.25);
  }
  for (let i = 0; i < 7; i++) stoneAt(HX - 10.5 - i * 0.4, 3 - i * 4.4, 1.4 + (i % 2) * 0.3);
  group.add(flatMesh(stones.build()));

  // 木栅：沿两条远边。
  const fence = new Kit();
  const WOOD = 0xc9a27a;
  const fenceX = HX - 2.6;
  const fenceZ = HZ - 2.6;
  const posts = 13;
  for (let i = 0; i < posts; i++) {
    const at = -fenceX + (i * fenceX * 2) / (posts - 1);
    fence.box(0.8, 3.2, 0.8, WOOD, { at: [at, 1.6, -fenceZ], jitter: 0.08 });
  }
  for (let i = 0; i < posts; i++) {
    const at = -fenceZ + (i * fenceZ * 2) / (posts - 1);
    fence.box(0.8, 3.2, 0.8, WOOD, { at: [-fenceX, 1.6, at], jitter: 0.08 });
  }
  for (const y of [1.2, 2.5]) {
    fence.box(fenceX * 2, 0.45, 0.4, shade(WOOD, -0.12), { at: [0, y, -fenceZ] });
    fence.box(0.4, 0.45, fenceZ * 2, shade(WOOD, -0.12), { at: [-fenceX, y, 0] });
  }
  group.add(flatMesh(fence.build()));

  // 树（针叶 / 阔叶）、灌木、石头、小花：手工点位，避开树圃与建筑。
  const flora = new Kit();
  const conifer = (x: number, z: number, s: number): void => {
    flora.cyl(0.5 * s, 0.7 * s, 2.4 * s, 0x8a6a4a, { at: [x, 1.2 * s, z] }, 5);
    flora.cone(3.1 * s, 4.2 * s, 0x4f9a48, { at: [x, 4.2 * s, z], jitter: 0.08 }, 6);
    flora.cone(2.4 * s, 3.6 * s, 0x5ea24e, { at: [x, 6.6 * s, z], jitter: 0.08 }, 6);
    flora.cone(1.6 * s, 3.0 * s, 0x6fbf5a, { at: [x, 8.8 * s, z], jitter: 0.08 }, 6);
  };
  const leafy = (x: number, z: number, s: number, color: RGB): void => {
    flora.cyl(0.5 * s, 0.7 * s, 3.4 * s, 0x8a6a4a, { at: [x, 1.7 * s, z] }, 5);
    flora.ico(3.0 * s, color, { at: [x, 5.2 * s, z], jitter: 0.09 });
    flora.ico(2.0 * s, shade(color, 0.1), { at: [x + 1.6 * s, 6.6 * s, z - 0.6 * s], jitter: 0.09 });
  };
  for (const [x, z, s] of [[-57, 6, 1.0], [-58, 17, 0.8], [-54, -3, 0.85], [-57, 26, 0.7], [-20, 39, 0.8], [59, 9, 0.85], [59, -7, 1.0], [59, 21, 0.7], [54, -38, 0.8], [-30, -39.5, 0.75]] as const) {
    conifer(x, z, s);
  }
  for (const [x, z, s, c] of [[-34, 38.5, 0.9, 0x6fbf5a], [10, 39, 0.8, 0x7cc874], [59, 30, 0.85, 0x6fbf5a], [22, -38.5, 0.8, 0x7cc874]] as const) {
    leafy(x, z, s, c);
  }
  for (const [x, z, s] of [[-53, 13, 1.2], [-51, -13, 1.0], [51, -13, 1.1], [24, -38, 1.0], [-12, 37, 0.9], [57, 14, 0.9], [-60, -14, 1.0]] as const) {
    flora.ico(1.5 * s, 0x5ea24e, { at: [x, 0.9 * s, z], scale: [1.2, 0.8, 1.2], jitter: 0.1 });
    flora.ico(1.0 * s, 0x6fbf5a, { at: [x + 1.2 * s, 0.6 * s, z + 0.5 * s], jitter: 0.1 });
  }
  for (const [x, z, s] of [[-48, 2, 1.1], [48, -2, 0.9], [40, 38, 1.0], [-40, 38, 0.8], [10, -37, 0.9], [-57, 32, 0.8]] as const) {
    flora.ico(s, 0x9aa0ad, { at: [x, s * 0.4, z], scale: [1.2, 0.7, 1], jitter: 0.12 });
  }
  const petals = [0xffffff, 0xffd166, 0xff9fb2, 0xfff3b0];
  for (let i = 0; i < 72; i++) {
    // 小花只撒在岛边一圈与空地上：避开树圃、建筑、池塘。
    const side = i % 4;
    const along = -(HX - 9) + rand() * (HX - 9) * 2;
    const depthX = HX - rand() * 9;
    const depthZ = HZ - rand() * 8;
    const [x, z] = side === 0 ? [along, depthZ] : side === 1 ? [along, -depthZ] : side === 2 ? [depthX, along * 0.62] : [-depthX, along * 0.62];
    if (x > 33 && z < -29) continue; // 仓库
    if (x < -33 && z < -28) continue; // 看台
    if (Math.hypot(x - POND.x, z - POND.z) < POND.r + 2.5) continue; // 池塘
    flora.octa(0.3, petals[i % petals.length], { at: [x, 0.42, z] });
    flora.cone(0.1, 0.5, 0x5ea24e, { at: [x, 0.2, z] }, 3);
  }
  group.add(flatMesh(flora.build()));

  // 路灯（夜里亮）：沿石径与看台前。
  const lampSpots: [number, number][] = [[52, 28], [53, 2], [36, 36], [4, 36], [-32, -30], [30, -27]];
  const lampGeo = new Kit().box(1.1, 1.3, 1.1, 0xfff3b0, { jitter: 0 }).build();
  const postGeo = new Kit()
    .cyl(0.2, 0.26, 5.2, 0x59636f, { at: [0, 2.6, 0] }, 5)
    .cyl(0.9, 0.9, 0.22, 0x59636f, { at: [0, 6.05, 0] }, 6)
    .build();
  const lamps: THREE.Mesh[] = [];
  const glows: THREE.Sprite[] = [];
  for (const [x, z] of lampSpots) {
    const post = flatMesh(postGeo);
    post.position.set(x, 0, z);
    const lamp = glowMesh(lampGeo, 0xffd98a, 0);
    lamp.position.set(x, 5.3, z);
    const glow = glowSprite(0xffc66b, 9);
    glow.position.set(x, 5.3, z);
    group.add(post, lamp, glow);
    lamps.push(lamp);
    glows.push(glow);
  }

  // 云：几团低多边形白云绕着岛飘（有的在岛下，衬出「浮」）。
  const clouds: { mesh: THREE.Mesh; speed: number }[] = [];
  const cloudMat = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });
  for (const [right, back, y, s, speed] of [[-78, 44, 20, 1.3, 1.1], [70, 56, 26, 1.0, 0.8], [-34, 94, 16, 1.5, 1.3], [96, -12, -12, 1.2, 0.9], [-94, -34, -6, 1.0, 1.2], [24, -104, 8, 1.1, 0.7], [-12, -66, -22, 1.4, 1.0]] as const) {
    const cloud = new Kit();
    const blobs = 3 + Math.floor(rand() * 3);
    for (let b = 0; b < blobs; b++) {
      const r = (2.2 + rand() * 2.2) * s;
      cloud.ico(r, 0xffffff, { at: [(b - blobs / 2) * 3.1 * s, (rand() - 0.5) * 1.2 * s, (rand() - 0.5) * 2.4 * s], scale: [1.25, 0.72, 1], jitter: 0.035 });
    }
    const mesh = new THREE.Mesh(cloud.build(), cloudMat);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    const r = screenRight();
    const b = screenBack();
    mesh.position.set(r.x * right - b.x * back, y, r.z * right - b.z * back);
    group.add(mesh);
    clouds.push({ mesh, speed });
  }

  // 萤火：夜里在树圃与池塘上空游走的小光点。
  const FLY = 26;
  const flies = new THREE.InstancedMesh(new THREE.OctahedronGeometry(0.22, 0), new THREE.MeshBasicMaterial({ color: 0xe9ff9a }), FLY);
  flies.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const flySeed = Array.from({ length: FLY }, () => ({
    x: -(HX - 6) + rand() * (HX - 6) * 2,
    z: -(HZ - 6) + rand() * (HZ - 6) * 2,
    y: 2 + rand() * 5,
    p: rand() * 6.28,
    q: 0.4 + rand() * 0.8,
  }));
  const dummy = new THREE.Object3D();
  group.add(flies);

  return {
    group,
    update: (dt, t, night) => {
      const dir = screenRight();
      for (const cloud of clouds) {
        cloud.mesh.position.x += dir.x * cloud.speed * dt;
        cloud.mesh.position.z += dir.z * cloud.speed * dt;
        const along = cloud.mesh.position.x * dir.x + cloud.mesh.position.z * dir.z;
        if (along > 130) {
          cloud.mesh.position.x -= dir.x * 260;
          cloud.mesh.position.z -= dir.z * 260;
        }
      }
      water.position.y = 0.14 + Math.sin(t * 0.9) * 0.03;
      for (const lamp of lamps) (lamp.material as THREE.MeshLambertMaterial).emissiveIntensity = night * 1.6;
      for (const glow of glows) (glow.material as THREE.SpriteMaterial).opacity = night * 0.75;
      const size = night > 0.3 ? (night - 0.3) / 0.7 : 0;
      flies.visible = size > 0.01;
      if (flies.visible) {
        flySeed.forEach((f, i) => {
          const blink = 0.6 + Math.sin(t * 2.3 + f.p * 3) * 0.4;
          dummy.position.set(f.x + Math.sin(t * f.q + f.p) * 2.4, f.y + Math.sin(t * f.q * 1.7 + f.p) * 1.1, f.z + Math.cos(t * f.q * 0.8 + f.p) * 2.4);
          dummy.scale.setScalar(size * blink);
          dummy.updateMatrix();
          flies.setMatrixAt(i, dummy.matrix);
        });
        flies.instanceMatrix.needsUpdate = true;
      }
    },
  };
}
