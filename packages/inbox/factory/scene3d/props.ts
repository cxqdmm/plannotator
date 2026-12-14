/**
 * 低多边形场景 · 基础设施：看台（工头猫头鹰在台上踱步 / 打盹，台角信箱）· 电报风铃 ·
 * 看门狗（沿草地巡逻，有超时件就蹦着吠）· 仓库（红谷仓，挂着归档计数）。
 * 每栋都是「静态件合并成一个网格 + 少量会动的零件」，点一下开对应面板。
 */
import * as THREE from 'three';
import { proxyBox, type Ctx } from './ctx';
import { Kit, flatMesh, glowMesh, shade, triGeometry, type RGB, type Tri } from './geo';
import { glowSprite } from './glow';
import type { Label } from './labels';
import { BARN, CHIME, GRANDSTAND, MAILBOX, PATROL } from './layout3d';

export interface Props {
  group: THREE.Group;
  /** 朝向镜头的物件（猫头鹰 / 信箱 / 风铃）按当前视角方位转正。 */
  setFacing: (rad: number) => void;
  /** 信箱：要主人动手的事总数（待批示 + 等你留言）。 */
  setMailbox: (count: number) => void;
  wiggleMailbox: () => void;
  pulseChime: () => void;
  setBarn: (count: number) => void;
  setWatchdog: (hits: number) => void;
  setOwl: (state: { busy: boolean; sleeping: boolean }) => void;
  owlSay: (text: string) => void;
  update: (dt: number, t: number, night: number) => void;
}

const WOOD = 0xc9a27a;
const WOOD_TOP = 0xd9b98a;
const WOOD_DARK = 0x8a6a4a;
const FUR = 0x8a6a4a;
const FUR_DARK = 0x6b5236;
const CREAM = 0xdcc09a;
const ORANGE = 0xf2a23a;

/** 双坡屋顶（三棱柱，屋脊沿 z，檐口在 y）。 */
function gable(w: number, h: number, d: number, y: number, color: RGB): THREE.BufferGeometry {
  const x = w / 2;
  const z = d / 2;
  const top = y + h;
  type V3 = [number, number, number];
  const A: V3 = [-x, y, z];
  const B: V3 = [-x, y, -z];
  const C: V3 = [0, top, -z];
  const D: V3 = [0, top, z];
  const E: V3 = [x, y, -z];
  const F: V3 = [x, y, z];
  const G: V3 = [0, top, z];
  const H: V3 = [0, top, -z];
  const tris: Tri[] = [
    [shade(color, 0.06), ...A, ...C, ...B], [shade(color, -0.04), ...A, ...D, ...C],
    [shade(color, -0.1), ...E, ...G, ...F], [shade(color, -0.02), ...E, ...H, ...G],
    [shade(color, 0.02), ...A, ...F, ...D],
    [shade(color, -0.14), ...B, ...H, ...E],
  ];
  return triGeometry(tris);
}

export function createProps(ctx: Ctx): Props {
  const group = new THREE.Group();
  const click = (key: string) => () => {
    ctx.say('click');
    ctx.open(key);
  };

  /* ── 看台 ── */
  const stand = new THREE.Group();
  stand.position.set(GRANDSTAND.x, 0, GRANDSTAND.z);
  {
    const k = new Kit();
    k.box(22, 1.4, 11, WOOD_TOP, { at: [0, 7.9, 0], jitter: 0.08 });
    k.box(22.8, 0.6, 11.8, WOOD, { at: [0, 7.0, 0] });
    for (const lx of [-9.6, 0, 9.6]) for (const lz of [-4.3, 4.3]) k.box(1.3, 7, 1.3, WOOD_DARK, { at: [lx, 3.5, lz], jitter: 0.07 });
    for (const lz of [-4.3, 4.3]) k.box(20.4, 0.7, 0.7, WOOD, { at: [0, 3.2, lz] });
    for (const lx of [-9.6, 9.6]) k.box(0.7, 0.7, 9.2, WOOD, { at: [lx, 3.2, 0] });
    for (let i = 0; i < 4; i++) {
      const h = 1.75 * (i + 1);
      k.box(5, h, 1.9, i % 2 ? WOOD_TOP : WOOD, { at: [8, h / 2, 6.45 + (3 - i) * 1.9], jitter: 0.06 });
    }
    for (let i = 0; i <= 6; i++) k.box(0.5, 2.6, 0.5, WOOD, { at: [-10.5 + i * 3.5, 9.9, -5.2] });
    k.box(21.6, 0.5, 0.6, WOOD_DARK, { at: [0, 11.2, -5.2] });
    k.box(21.6, 0.35, 0.4, WOOD, { at: [0, 10.2, -5.2] });
    k.ico(1.5, 0x5ea24e, { at: [-12.6, 1.0, 4.6], scale: [1.1, 0.8, 1.1], jitter: 0.1 });
    k.ico(1.1, 0x6fbf5a, { at: [-11.2, 0.7, 5.8], jitter: 0.1 });
    k.ico(1.3, 0x5ea24e, { at: [-12.4, 0.9, -3.4], scale: [1.1, 0.8, 1.1], jitter: 0.1 });
    stand.add(flatMesh(k.build()));
    const proxy = proxyBox(23, 12.5, 12, [0, 6.2, 0]);
    stand.add(proxy);
    ctx.pick.add({ proxy, onClick: click('foreman'), tip: '工头猫头鹰 · 厂长热线' });
  }
  const standPlate: Label = ctx.labels.create('fct3-plate', '<span>看台</span>');
  standPlate.anchor.set(GRANDSTAND.x - 3, 0.2, GRANDSTAND.z + 8.5);
  group.add(stand);

  /* ── 猫头鹰（形态即状态：工作=踱步冒…，打盹=闭眼 zZ，其余=睁眼站定）── */
  const owl = new THREE.Group();
  owl.position.set(0, GRANDSTAND.top, -1.2);
  owl.rotation.y = Math.PI / 4;
  {
    const k = new Kit();
    k.ico(2.7, FUR, { at: [0, 2.7, 0], scale: [1, 1.08, 0.92], jitter: 0.06 }, 1);
    k.ico(1.9, CREAM, { at: [0, 2.15, 1.2], scale: [1, 1.1, 0.72], jitter: 0.04 }, 1);
    k.cone(0.42, 0.95, ORANGE, { at: [0, 2.75, 2.7], rot: [Math.PI * 0.62, 0, 0] }, 4);
    for (const sx of [-1, 1]) {
      k.cone(0.55, 1.6, FUR_DARK, { at: [sx * 1.5, 5.05, 0.1], rot: [0, 0, -sx * 0.35] }, 4);
      k.box(0.9, 0.35, 1.2, ORANGE, { at: [sx * 0.95, 0.18, 0.55], jitter: 0 });
      k.ico(1.3, FUR_DARK, { at: [sx * 2.6, 2.5, -0.1], scale: [0.36, 1.25, 0.85], jitter: 0.06 });
      k.ico(1.0, 0xffffff, { at: [sx * 1.05, 3.55, 1.9], jitter: 0 }, 1);
    }
    k.ico(2.3, 0xffb020, { at: [0, 4.9, 0], scale: [1, 0.6, 1], jitter: 0.05 }, 1);
    k.cyl(2.6, 2.6, 0.24, 0xffb020, { at: [0, 4.75, 0.35], jitter: 0.03 }, 8);
    owl.add(flatMesh(k.build()));
  }
  const pupilGeo = new Kit().ico(0.46, 0x2b3440, { jitter: 0 }, 1).build();
  const lidGeo = new Kit().ico(1.08, FUR, { jitter: 0.04 }, 1).build();
  const pupils = [-1, 1].map((sx) => {
    const mesh = flatMesh(pupilGeo.clone());
    mesh.position.set(sx * 1.05, 3.55, 2.72);
    owl.add(mesh);
    return mesh;
  });
  const lids = [-1, 1].map((sx) => {
    const mesh = flatMesh(lidGeo.clone());
    mesh.position.set(sx * 1.05, 3.55, 1.92);
    mesh.scale.y = 0.02;
    owl.add(mesh);
    return mesh;
  });
  stand.add(owl);
  const speech: Label = ctx.labels.create('fct3-bubble');
  const typing: Label = ctx.labels.create('fct3-bubble');
  const zzz: Label = ctx.labels.create('fct3-z', 'z');
  let speechLeft = 0;
  let busy = false;
  let sleeping = false;
  let walkX = 0;
  let walkDir = 1;

  /* ── 信箱（签字台）：待批件越多，口里探出的信封越多、投递旗立起、徽章计数 ── */
  const mailbox = new THREE.Group();
  mailbox.position.set(MAILBOX.x, GRANDSTAND.top, MAILBOX.z);
  mailbox.rotation.y = Math.PI / 4;
  {
    const k = new Kit();
    k.box(0.7, 3.4, 0.7, WOOD_DARK, { at: [0, 1.7, 0] });
    k.box(3.2, 2.4, 2.2, 0xf7ecd2, { at: [0, 4.6, 0], jitter: 0.04 });
    k.box(3.7, 0.5, 2.7, 0xc9705c, { at: [0, 6.05, 0], jitter: 0.05 });
    k.box(1.9, 0.32, 0.12, 0x2f3b4a, { at: [0, 5.15, 1.12], jitter: 0 });
    mailbox.add(flatMesh(k.build()));
  }
  const letters = [0, 1, 2].map((i) => {
    const mesh = flatMesh(new Kit().box(1.3, 0.9, 0.12, 0xfffdf5, { jitter: 0 }).build());
    mesh.position.set(-0.3 + i * 0.3, 5.25 + i * 0.32, 1.2 + i * 0.1);
    mesh.rotation.z = (i - 1) * 0.12;
    mesh.visible = false;
    mailbox.add(mesh);
    return mesh;
  });
  const flagArm = new THREE.Group();
  flagArm.position.set(1.75, 5.2, 0);
  flagArm.add(flatMesh(new Kit().box(0.14, 1.9, 0.14, 0x59636f, { at: [0, 0.95, 0], jitter: 0 }).box(1.1, 0.7, 0.08, 0xe05d75, { at: [0.6, 1.55, 0], jitter: 0 }).build()));
  flagArm.rotation.z = -1.15;
  mailbox.add(flagArm);
  {
    const proxy = proxyBox(4.4, 7.4, 3.6, [0, 3.7, 0]);
    mailbox.add(proxy);
    ctx.pick.add({ proxy, onClick: click('mailbox'), tip: '信箱 · 要主人动手的事都在这' });
  }
  group.add(mailbox);
  // 待批计数：像贴在信箱右上角的小红牌（owner 2026-12-14：不要飘，钉在箱子上）。
  const badge: Label = ctx.labels.create('fct3-badge');
  badge.anchor.set(MAILBOX.x, GRANDSTAND.top + 6.1, MAILBOX.z);
  badge.offset.x = 18;
  badge.offset.y = -2;
  badge.visible = false;
  let pending = 0;
  let wiggle = 0;

  /* ── 电报风铃（来报铃响）── */
  const chime = new THREE.Group();
  chime.position.set(CHIME.x, 0, CHIME.z);
  chime.rotation.y = Math.PI / 4;
  {
    const k = new Kit();
    k.box(3.2, 0.8, 3.2, 0x85653e, { at: [0, 0.4, 0], jitter: 0.06 });
    k.cyl(0.42, 0.55, 9.6, 0x9c7a4e, { at: [0, 5.2, 0], jitter: 0.05 }, 5);
    k.box(9.4, 0.6, 0.6, 0x8a6a4a, { at: [0, 9.7, 0], jitter: 0.05 });
    chime.add(flatMesh(k.build()));
    const proxy = proxyBox(11, 12, 4, [0, 6, 0]);
    chime.add(proxy);
    ctx.pick.add({ proxy, onClick: click('trace'), tip: '电报 · 事件轨迹' });
  }
  const bells = [-3.1, 0, 3.1].map((bx) => {
    const bell = new THREE.Group();
    bell.position.set(bx, 9.4, 0);
    const k = new Kit();
    k.box(0.1, 1.3, 0.1, 0x2b3440, { at: [0, -0.65, 0], jitter: 0 });
    k.cyl(0.45, 1.3, 1.8, 0xffd166, { at: [0, -2.1, 0], jitter: 0.05 }, 6);
    k.ico(0.32, 0x8a6a4a, { at: [0, -3.2, 0], jitter: 0 });
    bell.add(flatMesh(k.build()));
    chime.add(bell);
    return bell;
  });
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xe8833a, transparent: true, opacity: 0, depthWrite: false });
  const rings = [-1, 1].map((side) => {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(1, 0.1, 4, 12), ringMat);
    ring.position.set(side * 5.4, 7.3, 0);
    chime.add(ring);
    return ring;
  });
  group.add(chime);
  const chimePlate: Label = ctx.labels.create('fct3-plate', '<span>电报</span>');
  chimePlate.anchor.set(CHIME.x + 2.2, 0.2, CHIME.z + 2.8);
  let pulse = 0;

  /* ── 仓库（红谷仓：双坡顶 + 白包边 + 大门 + 干草垛）── */
  const barn = new THREE.Group();
  barn.position.set(BARN.x, 0, BARN.z);
  {
    const k = new Kit();
    k.box(15.8, 0.6, 12.8, 0x9aa0ad, { at: [0, 0.3, 0], jitter: 0.06 });
    k.box(15, 8.2, 12, 0xc8452f, { at: [0, 4.7, 0], jitter: 0.08 });
    for (const sx of [-1, 1]) k.box(0.5, 8.2, 0.5, 0xf4efe6, { at: [sx * 7.4, 4.7, 5.95], jitter: 0.02 });
    k.box(15.4, 0.5, 0.5, 0xf4efe6, { at: [0, 8.6, 5.95], jitter: 0.02 });
    k.box(5, 6, 0.3, 0x8f2f22, { at: [0, 3.6, 6.05], jitter: 0.05 });
    for (const sx of [-1, 1]) k.box(0.4, 6.4, 0.4, 0xf4efe6, { at: [sx * 2.7, 3.6, 6.12], jitter: 0.02 });
    k.box(5.8, 0.4, 0.4, 0xf4efe6, { at: [0, 6.7, 6.12], jitter: 0.02 });
    k.box(0.3, 7.4, 0.2, 0xf4efe6, { at: [0, 3.6, 6.24], rot: [0, 0, 0.72], jitter: 0.02 });
    k.box(0.3, 7.4, 0.2, 0xf4efe6, { at: [0, 3.6, 6.24], rot: [0, 0, -0.72], jitter: 0.02 });
    k.cyl(1.5, 1.5, 2.4, 0xe8c95a, { at: [10.2, 1.5, 2.6], rot: [Math.PI / 2, 0, 0], jitter: 0.07 }, 8);
    k.cyl(1.3, 1.3, 2.2, 0xe8c95a, { at: [10.6, 1.3, -1.2], rot: [Math.PI / 2, 0, 0], jitter: 0.07 }, 8);
    barn.add(flatMesh(k.build()));
    const roof = new THREE.Mesh(gable(17, 5.6, 13.6, 8.6, 0x5d6470), new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    roof.castShadow = true;
    roof.receiveShadow = true;
    barn.add(roof);
    const proxy = proxyBox(17, 14.5, 14, [0, 7.2, 0]);
    barn.add(proxy);
    ctx.pick.add({ proxy, onClick: click('ship'), tip: '仓库 · 已归档的工单' });
  }
  // 窗（夜里透暖光）
  const windows = [
    glowMesh(new Kit().box(1.9, 1.9, 0.2, 0xfff3b0, { jitter: 0 }).build(), 0xffd98a, 0),
    glowMesh(new Kit().box(0.2, 2.2, 2.2, 0xfff3b0, { jitter: 0 }).build(), 0xffd98a, 0),
  ];
  windows[0].position.set(0, 10.6, 6.86);
  windows[1].position.set(7.56, 4.8, -1.5);
  const barnGlow = glowSprite(0xffc66b, 16);
  barnGlow.position.set(3, 7, 7.5);
  barn.add(windows[0], windows[1], barnGlow);
  group.add(barn);
  const barnSign: Label = ctx.labels.create('fct3-plate barn', '<span>仓库 · 归档</span>');
  barnSign.anchor.set(BARN.x, 15.4, BARN.z);

  /* ── 看门狗（沿风铃与仓库之间的草地巡逻）── */
  const dog = new THREE.Group();
  {
    const k = new Kit();
    k.box(3.0, 1.7, 1.6, FUR, { at: [0, 2.15, 0], jitter: 0.06 });
    k.box(2.3, 0.5, 1.3, CREAM, { at: [0.15, 1.4, 0], jitter: 0.03 });
    k.box(1.9, 1.7, 1.7, FUR, { at: [2.0, 3.35, 0], jitter: 0.06 });
    k.box(1.0, 0.8, 1.0, CREAM, { at: [3.3, 2.95, 0], jitter: 0.03 });
    k.box(0.32, 0.32, 0.42, 0x2b3440, { at: [3.85, 3.22, 0], jitter: 0 });
    for (const sz of [-1, 1]) {
      k.box(0.5, 1.15, 0.36, FUR_DARK, { at: [1.75, 4.15, sz * 0.78], rot: [sz * 0.25, 0, 0], jitter: 0.05 });
      k.box(0.12, 0.8, 0.8, 0x2b3440, { at: [2.98, 3.6, sz * 0.45], jitter: 0 });
      k.box(0.14, 0.56, 0.56, 0xbfdff0, { at: [3.0, 3.6, sz * 0.45], jitter: 0 });
    }
    k.box(0.12, 0.12, 0.5, 0x2b3440, { at: [2.98, 3.65, 0], jitter: 0 });
    k.box(0.34, 1.78, 1.78, 0xe05d75, { at: [1.2, 2.95, 0], jitter: 0.03 });
    dog.add(flatMesh(k.build()));
  }
  const legs = ([[1.1, 0.5], [1.1, -0.5], [-1.1, 0.5], [-1.1, -0.5]] as const).map(([lx, lz]) => {
    const leg = new THREE.Group();
    leg.position.set(lx, 1.35, lz);
    leg.add(flatMesh(new Kit().box(0.42, 1.4, 0.42, lz > 0 ? FUR : FUR_DARK, { at: [0, -0.7, 0], jitter: 0.05 }).build()));
    dog.add(leg);
    return leg;
  });
  const tail = new THREE.Group();
  tail.position.set(-1.5, 2.8, 0);
  tail.add(flatMesh(new Kit().box(0.3, 1.4, 0.3, FUR, { at: [0, 0.6, 0], jitter: 0.05 }).build()));
  tail.rotation.z = 0.7;
  dog.add(tail);
  dog.scale.setScalar(1.2);
  let paused = false;
  {
    const proxy = proxyBox(6.6, 5.6, 3.2, [0.8, 2.8, 0]);
    dog.add(proxy);
    ctx.pick.add({
      proxy,
      onClick: click('watchdog'),
      tip: '看门狗 · 投递超时',
      onHover: (over) => {
        paused = over;
      },
    });
  }
  group.add(dog);
  const woof: Label = ctx.labels.create('fct3-bubble', '汪!');
  woof.visible = false;
  let px = (PATROL.x0 + PATROL.x1) / 2;
  let dir = 1;
  let hits = 0;
  let bark = 0;

  const setFacing = (rad: number): void => {
    owl.rotation.y = rad;
    mailbox.rotation.y = rad;
    chime.rotation.y = rad;
  };

  return {
    group,
    setFacing,
    setMailbox: (count) => {
      if (count === pending) return;
      pending = count;
      letters.forEach((letter, i) => {
        letter.visible = i < Math.min(count, 3);
      });
      badge.visible = count > 0;
      badge.el.textContent = String(count);
    },
    wiggleMailbox: () => {
      wiggle = 0.6;
    },
    pulseChime: () => {
      pulse = 2.4;
    },
    setBarn: (count) => {
      const next = count > 0 ? `仓库 · 归档 ${count}` : '仓库 · 归档';
      const span = barnSign.el.firstElementChild;
      if (span && span.textContent !== next) span.textContent = next;
    },
    setWatchdog: (count) => {
      hits = count;
    },
    setOwl: (state) => {
      busy = state.busy;
      sleeping = state.sleeping;
    },
    owlSay: (text) => {
      speech.el.textContent = text.length > 16 ? `${text.slice(0, 16)}…` : text;
      speechLeft = 7;
    },
    update: (dt, t, night) => {
      /* 猫头鹰 */
      speechLeft = Math.max(0, speechLeft - dt);
      const dozing = sleeping && !busy;
      if (busy) {
        walkX += walkDir * 3.4 * dt;
        if (walkX > 2.6) {
          walkX = 2.6;
          walkDir = -1;
        }
        if (walkX < -6.4) {
          walkX = -6.4;
          walkDir = 1;
        }
        owl.position.x = walkX;
        owl.position.y = GRANDSTAND.top + Math.abs(Math.sin(t * 7)) * 0.28;
        owl.rotation.z = Math.sin(t * 7) * 0.05;
      } else {
        owl.position.x += (0 - owl.position.x) * (1 - Math.exp(-2.5 * dt));
        owl.position.y = GRANDSTAND.top + (dozing ? Math.sin(t * 1.1) * 0.08 : Math.sin(t * 2) * 0.06);
        owl.rotation.z = Math.sin(t * (dozing ? 0.9 : 1.3)) * (dozing ? 0.05 : 0.03);
      }
      owl.scale.y = dozing ? 0.94 + Math.sin(t * 1.1) * 0.015 : 1;
      const blink = (t * 0.23 + 0.4) % 1 < 0.035;
      for (const lid of lids) lid.scale.y = dozing || blink ? 1 : 0.02;
      const lookX = Math.sin(t * 0.7) * 0.26;
      const lookY = Math.cos(t * 0.9) * 0.12;
      pupils.forEach((pupil, i) => {
        pupil.position.x = (i === 0 ? -1.05 : 1.05) + lookX;
        pupil.position.y = 3.55 + lookY;
        pupil.visible = !(dozing || blink);
      });
      const headX = GRANDSTAND.x + owl.position.x;
      const headY = GRANDSTAND.top + 7.8;
      const headZ = GRANDSTAND.z + owl.position.z;
      typing.visible = busy;
      if (busy) {
        typing.el.textContent = '·'.repeat(1 + (Math.floor(t * 3) % 3));
        typing.anchor.set(headX, headY, headZ);
      }
      speech.visible = !busy && speechLeft > 0;
      if (speech.visible) {
        speech.anchor.set(headX, headY, headZ);
        speech.el.style.opacity = String(Math.min(1, speechLeft / 0.4));
      }
      zzz.visible = dozing;
      if (dozing) {
        const cycle = (t * 0.5) % 1;
        zzz.anchor.set(headX + 1.6 + cycle * 0.8, headY - 1.5 + cycle * 2.4, headZ);
        zzz.el.style.opacity = String(Math.sin(cycle * Math.PI) * 0.9);
      }

      /* 信箱 */
      const want = pending > 0 ? 0 : -1.15;
      flagArm.rotation.z += (want - flagArm.rotation.z) * (1 - Math.exp(-8 * dt));
      if (wiggle > 0) {
        wiggle = Math.max(0, wiggle - dt);
        flagArm.rotation.z += Math.sin(wiggle * 30) * 0.3 * wiggle;
      }

      /* 风铃 */
      pulse = Math.max(0, pulse - dt);
      const swing = 0.05 + (pulse > 0 ? Math.min(1, pulse / 0.8) * 0.42 : 0);
      bells.forEach((bell, i) => {
        bell.rotation.z = Math.sin(t * (pulse > 0 ? 9 : 1.6) + i * 1.9) * swing;
      });
      if (pulse > 0) {
        const k = 1 - Math.min(1, pulse / 2.4);
        ringMat.opacity = Math.min(1, pulse / 0.6) * (1 - k) * 0.9;
        for (const ring of rings) ring.scale.setScalar(1 + ((t * 2.2 + k * 3) % 1) * 3);
      } else {
        ringMat.opacity = 0;
      }

      /* 仓库夜灯 */
      for (const win of windows) (win.material as THREE.MeshLambertMaterial).emissiveIntensity = night * 1.5;
      (barnGlow.material as THREE.SpriteMaterial).opacity = night * 0.5;

      /* 看门狗 */
      const alert = hits > 0;
      if (!paused) {
        px += dir * 7.5 * dt;
        if (px > PATROL.x1) {
          px = PATROL.x1;
          dir = -1;
        }
        if (px < PATROL.x0) {
          px = PATROL.x0;
          dir = 1;
        }
      }
      bark = alert ? (bark + dt) % 2.6 : 0;
      const jumping = alert && bark < 0.5;
      dog.position.set(px, jumping ? Math.abs(Math.sin(bark * Math.PI * 4)) * 1.3 : 0, PATROL.z);
      dog.rotation.y = dir > 0 ? 0 : Math.PI;
      const stride = paused ? 0 : Math.sin(t * 10);
      legs[0].rotation.z = stride * 0.55;
      legs[3].rotation.z = stride * 0.55;
      legs[1].rotation.z = -stride * 0.55;
      legs[2].rotation.z = -stride * 0.55;
      tail.rotation.x = Math.sin(t * (alert ? 16 : 7)) * 0.5;
      woof.visible = alert && bark < 1.3;
      if (woof.visible) woof.anchor.set(px + dir * 2.4, 6.6 + (jumping ? 1 : 0), PATROL.z);
    },
  };
}
