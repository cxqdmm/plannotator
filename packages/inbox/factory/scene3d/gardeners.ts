/**
 * 低多边形场景 · 园丁：一位园丁 = 一个执行会话，围着自己那棵需求树站着。
 * 在出活就打理树——浇水或施肥随机轮换（纯日常劳作，与审查无关）；待命就坐树下打瞌睡（zZ）；
 * 树圃重排就跟过去；需求完工时举手蹦一下。点园丁 = 打开该会话的直播。
 */
import * as THREE from 'three';
import { colorOf, type WorkerView } from '../model';
import { proxyBox, type Ctx } from './ctx';
import { Kit, flatMesh } from './geo';
import type { Label } from './labels';
import { GRANDSTAND, seats } from './layout3d';

export interface Gardeners {
  group: THREE.Group;
  setWorkers: (list: WorkerView[], positionOf: (req: string) => THREE.Vector3 | null) => void;
  cheer: (req: string) => void;
  update: (dt: number, t: number) => void;
}

export interface GardenersOptions {
  /** 浇水的水滴 / 施肥的土粒。 */
  drops: (at: THREE.Vector3, color: number) => void;
}

interface Gardener {
  id: string;
  req: string;
  slot: number;
  working: boolean;
  kind: WorkerView['kind'];
  group: THREE.Group;
  body: THREE.Group;
  legL: THREE.Mesh;
  legR: THREE.Mesh;
  arm: THREE.Group;
  can: THREE.Mesh;
  trowel: THREE.Mesh;
  zzz: Label;
  name: Label;
  proxy: THREE.Mesh;
  x: number;
  z: number;
  tx: number;
  tz: number;
  /** 树的坐标（面朝它）。 */
  px: number;
  pz: number;
  face: number;
  cheer: number;
  hover: boolean;
  dying: number;
  seed: number;
  armAngle: number;
  lean: number;
  dropClock: number;
}

const SKIN = 0xffd9b0;
const OVERALL = 0x4a6fa5;
const SCALE = 0.85;

export function createGardeners(ctx: Ctx, options: GardenersOptions): Gardeners {
  const group = new THREE.Group();
  const live = new Map<string, Gardener>();
  let first = true;

  /* ── 共享几何 ── */
  const legGeo = new Kit().box(0.6, 1.9, 0.7, 0x3d4f66, { at: [0, -0.95, 0], jitter: 0.05 }).build();
  const armGeo = (() => {
    const k = new Kit();
    k.box(0.52, 1.8, 0.52, OVERALL, { at: [0, -0.9, 0], jitter: 0.05 });
    k.ico(0.36, SKIN, { at: [0, -1.95, 0], jitter: 0 });
    return k.build();
  })();
  const canGeo = (() => {
    const k = new Kit();
    k.box(1.15, 0.95, 0.8, 0x6fa8d9, { at: [0, -2.5, 0.2], jitter: 0.05 });
    k.cyl(0.1, 0.14, 1.0, 0x6fa8d9, { at: [0, -2.3, 1.05], rot: [1.0, 0, 0], jitter: 0 }, 4);
    k.box(0.12, 0.5, 0.6, 0x2b3440, { at: [0, -1.9, 0.2], jitter: 0 });
    return k.build();
  })();
  const trowelGeo = (() => {
    const k = new Kit();
    k.cyl(0.09, 0.09, 1.1, 0x8a6a4a, { at: [0, -2.4, 0.15], jitter: 0 }, 4);
    k.box(0.7, 0.9, 0.1, 0x9aa7b5, { at: [0, -3.2, 0.2], jitter: 0.04 });
    return k.build();
  })();
  // 身体 + 头 + 草帽：帽带用需求色（颜色身份），按颜色缓存几何。
  const bodyGeos = new Map<number, THREE.BufferGeometry>();
  const bodyGeo = (color: number): THREE.BufferGeometry => {
    let geo = bodyGeos.get(color);
    if (!geo) {
      const k = new Kit();
      k.box(1.75, 2.3, 1.25, OVERALL, { at: [0, 3.05, 0], jitter: 0.06 });
      k.box(0.7, 0.6, 0.1, 0x6f8fc0, { at: [0, 3.1, 0.66], jitter: 0 });
      k.ico(1.2, SKIN, { at: [0, 5.2, 0], jitter: 0.03 }, 1);
      k.cone(2.2, 1.15, 0xf2c14e, { at: [0, 6.35, 0], jitter: 0.05 }, 8);
      k.cyl(2.5, 2.5, 0.16, 0xf2c14e, { at: [0, 5.82, 0], jitter: 0.04 }, 8);
      k.cyl(1.25, 1.55, 0.34, color, { at: [0, 6.0, 0], jitter: 0 }, 8);
      geo = k.build();
      bodyGeos.set(color, geo);
    }
    return geo;
  };

  const make = (data: WorkerView, x: number, z: number): Gardener => {
    const node = new THREE.Group();
    const body = new THREE.Group();
    body.add(flatMesh(bodyGeo(colorOf(data.req))));
    const arm = new THREE.Group();
    arm.position.set(1.05, 4.0, 0);
    const can = flatMesh(canGeo);
    const trowel = flatMesh(trowelGeo);
    can.visible = false;
    trowel.visible = false;
    arm.add(flatMesh(armGeo), can, trowel);
    body.add(arm);
    const legL = flatMesh(legGeo);
    legL.position.set(-0.42, 1.9, 0);
    const legR = flatMesh(legGeo);
    legR.position.set(0.42, 1.9, 0);
    node.add(legL, legR, body);
    node.scale.setScalar(SCALE);
    const proxy = proxyBox(3.0, 7.4, 3.0, [0, 3.7, 0]);
    node.add(proxy);

    const zzz = ctx.labels.create('fct3-z', 'z');
    zzz.visible = false;
    const name = ctx.labels.create('fct3-tip');
    name.visible = false;
    name.el.textContent = data.label;

    const gardener: Gardener = {
      id: data.id,
      req: data.req,
      slot: 0,
      working: data.working,
      kind: data.kind,
      group: node,
      body,
      legL,
      legR,
      arm,
      can,
      trowel,
      zzz,
      name,
      proxy,
      x,
      z,
      tx: x,
      tz: z,
      px: x,
      pz: z,
      face: 0,
      cheer: 0,
      hover: false,
      dying: -1,
      seed: (data.id.charCodeAt(data.id.length - 1) % 13) * 0.71,
      armAngle: 0.1,
      lean: 0,
      dropClock: 0,
    };
    ctx.pick.add({
      proxy,
      onClick: () => {
        ctx.say('click');
        ctx.open('thread', gardener.id);
      },
      onHover: (over) => {
        gardener.hover = over;
      },
    });
    node.position.set(x, 0, z);
    group.add(node);
    return gardener;
  };

  const remove = (gardener: Gardener): void => {
    ctx.pick.remove(gardener.proxy);
    gardener.zzz.remove();
    gardener.name.remove();
    gardener.group.removeFromParent();
  };

  return {
    group,
    setWorkers: (list, positionOf) => {
      const perReq = new Map<string, number>();
      const seen = new Set<string>();
      for (const data of list) {
        seen.add(data.id);
        const slot = perReq.get(data.req) ?? 0;
        perReq.set(data.req, slot + 1);
        const pit = positionOf(data.req);
        const spots = seats();
        const seat = spots[slot % spots.length];
        // 木牌还没落位的新会话，先在看台边候着。
        const tx = pit ? pit.x + seat.x : GRANDSTAND.x + 14 + (slot % 4) * 2.4;
        const tz = pit ? pit.z + seat.z : GRANDSTAND.z + 13 + Math.floor(slot / 4) * 2.4;
        let gardener = live.get(data.id);
        if (!gardener) {
          // 头一回加载直接站到位；之后新来的从看台边走进来。
          const fresh = first;
          gardener = make(data, fresh ? tx : GRANDSTAND.x + 14 + (slot % 4) * 2.4, fresh ? tz : GRANDSTAND.z + 13);
          live.set(data.id, gardener);
        }
        gardener.req = data.req;
        gardener.slot = slot;
        gardener.working = data.working;
        gardener.kind = data.kind;
        gardener.tx = tx;
        gardener.tz = tz;
        gardener.px = pit ? pit.x : tx;
        gardener.pz = pit ? pit.z : tz - 6;
        gardener.name.el.textContent = data.label;
      }
      for (const [id, gardener] of live) {
        if (!seen.has(id) && gardener.dying < 0) gardener.dying = 0.3;
      }
      first = false;
    },
    cheer: (req) => {
      for (const gardener of live.values()) {
        if (gardener.req === req) gardener.cheer = 1.2;
      }
    },
    update: (dt, t) => {
      for (const [id, gardener] of live) {
        if (gardener.dying >= 0) {
          gardener.dying -= dt;
          gardener.group.scale.setScalar(Math.max(0.001, (gardener.dying / 0.3) * SCALE));
          if (gardener.dying <= 0) {
            remove(gardener);
            live.delete(id);
          }
          continue;
        }
        const dx = gardener.tx - gardener.x;
        const dz = gardener.tz - gardener.z;
        const dist = Math.hypot(dx, dz);
        const moving = dist > 0.15;
        if (moving) {
          const step = Math.min(dist, 13 * dt);
          gardener.x += (dx / dist) * step;
          gardener.z += (dz / dist) * step;
        }
        // 面朝：走路朝前，站定朝树。
        const wantFace = moving ? Math.atan2(dx, dz) : Math.atan2(gardener.px - gardener.x, gardener.pz - gardener.z);
        let turn = wantFace - gardener.face;
        while (turn > Math.PI) turn -= Math.PI * 2;
        while (turn < -Math.PI) turn += Math.PI * 2;
        gardener.face += turn * (1 - Math.exp(-10 * dt));

        const stride = moving ? Math.sin(t * 12 + gardener.seed) : 0;
        let lift = moving ? Math.abs(stride) * 0.28 : 0;
        let wantArm = 0.1;
        let wantLean = moving ? 0.1 : 0;
        let sit = 0;
        let gardening: 'water' | 'feed' | null = null;
        const dozing = !gardener.working && !moving && gardener.cheer <= 0;
        gardener.can.visible = false;
        gardener.trowel.visible = false;
        if (gardener.cheer > 0) {
          gardener.cheer = Math.max(0, gardener.cheer - dt);
          lift += Math.abs(Math.sin(gardener.cheer * Math.PI * 3)) * 2.6;
          wantArm = -2.9;
        } else if (gardener.working && !moving && gardener.kind !== 'done') {
          // 浇水 / 施肥随机轮换：动作只是日常劳作，与审查无关。
          gardening = Math.floor(t / 6 + gardener.seed * 2.7) % 2 === 1 ? 'feed' : 'water';
          if (gardening === 'water') {
            gardener.can.visible = true;
            wantArm = -0.9 + Math.sin(t * 1.6 + gardener.seed) * 0.2;
            wantLean = 0.14;
          } else {
            gardener.trowel.visible = true;
            wantArm = -1.05 + Math.sin(t * 5 + gardener.seed) * 0.35;
            wantLean = 0.26;
            lift += Math.abs(Math.sin(t * 5 + gardener.seed)) * 0.15;
          }
        } else if (dozing) {
          sit = 1;
          wantLean = 0.22 + Math.sin(t * 1.1 + gardener.seed) * 0.04;
        }
        gardener.armAngle += (wantArm - gardener.armAngle) * (1 - Math.exp(-14 * dt));
        gardener.lean += (wantLean - gardener.lean) * (1 - Math.exp(-8 * dt));
        gardener.arm.rotation.x = gardener.armAngle + (moving ? stride * 0.5 : 0);
        gardener.body.rotation.x = gardener.lean;
        gardener.body.position.y = lift - sit * 0.75;
        gardener.legL.rotation.x = sit ? -1.45 : stride * 0.6;
        gardener.legR.rotation.x = sit ? -1.45 : -stride * 0.6;
        gardener.legL.position.y = 1.9 - sit * 0.75;
        gardener.legR.position.y = 1.9 - sit * 0.75;

        // 水滴 / 土粒落在树脚下（园丁身前）。
        if (gardening) {
          gardener.dropClock -= dt;
          if (gardener.dropClock <= 0) {
            gardener.dropClock = gardening === 'water' ? 0.07 : 0.12;
            const reach = gardening === 'water' ? 2.6 : 2.0;
            options.drops(new THREE.Vector3(gardener.x + Math.sin(gardener.face) * reach, gardening === 'water' ? 1.6 : 0.7, gardener.z + Math.cos(gardener.face) * reach), gardening === 'water' ? 0x7cc0ff : Math.random() > 0.5 ? 0xd9b23a : 0xa8845c);
          }
        }

        gardener.zzz.visible = dozing;
        if (dozing) {
          const cycle = (t * 0.55 + gardener.seed) % 1;
          gardener.zzz.anchor.set(gardener.x + 1.2 + cycle * 0.8, 5.6 + cycle * 2.2, gardener.z);
          gardener.zzz.el.style.opacity = String(Math.sin(cycle * Math.PI) * 0.9);
        }
        gardener.name.visible = gardener.hover;
        if (gardener.hover) gardener.name.anchor.set(gardener.x, 7.4, gardener.z);

        gardener.group.position.set(gardener.x, lift, gardener.z);
        gardener.group.rotation.y = gardener.face;
      }
    },
  };
}
