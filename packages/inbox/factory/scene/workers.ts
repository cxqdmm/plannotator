/**
 * 猫头鹰重工 2D · 剪纸风机关机器人（owner 2026-12-15「工人换成机器人，要有关节，
 * 行动也像机器人，整体葫芦娃中国剪纸风格」）：一位机器人 = 一个执行会话，围着需求树停靠。
 * 朱红漆身 + 金关节（肩/肘/腕/胯/膝一应金环墨心）+ 宣纸机壳；在出活就挥葫芦水壶浇水 /
 * 持金铲松土（伺服步进感），待命就停机垂头打盹（zZZ），移动是分段机械步。点它开直播。
 */
import { Container, Graphics, Rectangle, type Text } from 'pixi.js';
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
  TOMATO,
  bubble,
  centered,
  clamp,
  joint,
  type Bubble,
} from './art';
import { DESK_SEATS, TOWER } from './layout';
import { colorOf, type WorkerView } from '../model';

export interface WorkerHooks {
  open: (threadId: string) => void;
  swallowed: () => boolean;
}

interface ArmRig {
  shoulder: Container;
  elbow: Container;
  wrist: Container;
}

interface LegRig {
  hip: Container;
  knee: Container;
}

interface Worker {
  id: string;
  req: string;
  slot: number;
  working: boolean;
  kind: 'design' | 'build' | 'done';
  view: Container;
  body: Container;
  legNear: LegRig;
  legFar: LegRig;
  armNear: ArmRig;
  armFar: ArmRig;
  can: Graphics;
  trowel: Graphics;
  drops: Graphics;
  headGroup: Container;
  eyes: Graphics;
  zzz: Text;
  name: Bubble;
  x: number;
  y: number;
  tx: number;
  dir: number;
  /** 面朝小树的方向（站圃左=1 朝右,站圃右=-1 朝左）。 */
  face: number;
  cheer: number;
  hover: boolean;
  dying: number;
  seed: number;
  /** 关节当前角度（伺服趋近用）。 */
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
}

export interface Workers {
  view: Container;
  tick: (dt: number, t: number) => void;
  setWorkers: (list: WorkerView[], positionOf: (req: string) => { x: number; y: number } | null) => void;
  cheer: (req: string) => void;
}

const SCALE = 1.3;
const EYE_ON = 0xffe08a;

/** 伺服趋近：快而稳，配合离散步进目标像机械关节。 */
const servo = (current: number, target: number, dt: number, rate = 28): number =>
  target + (current - target) * Math.exp(-rate * dt);

/** 离散台阶正弦：把连续波形量化成几档，做出机器人关节一格一格的机械感。 */
const stepped = (t: number, speed: number, phase: number, levels = 4): number =>
  Math.round(Math.sin(t * speed + phase) * levels) / levels;

/** 一条有肩/肘/腕三道金关节的剪纸机械臂。返回关节容器，工具挂到 near 臂的 wrist。 */
function buildArm(): ArmRig {
  const shoulder = new Container();
  const upper = new Graphics();
  // 肩关节 + 上臂（朱红漆段 + 金箍）
  joint(upper, 0, 0, 4.2, BUTTER);
  upper.roundRect(-3.4, 3, 6.8, 9.5, 3).fill(ROBOT_BLUE).stroke({ width: 2.2, color: INK });

  const elbow = new Container();
  elbow.position.set(0, 12.5);
  const fore = new Graphics();
  joint(fore, 0, 0, 3.7, BUTTER);
  fore.roundRect(-3.2, 3, 6.4, 8.5, 3).fill(ROBOT_CREAM).stroke({ width: 2.2, color: INK });

  const wrist = new Container();
  wrist.position.set(0, 12.5);
  const hand = new Graphics();
  joint(hand, 0, 0, 3.2, BUTTER);
  hand.roundRect(-3.4, 2.5, 6.8, 6.5, 3.2).fill(ROBOT_CREAM).stroke({ width: 1.9, color: INK });
  wrist.addChild(hand);

  elbow.addChild(fore, wrist);
  shoulder.addChild(upper, elbow);
  return { shoulder, elbow, wrist };
}

/** 一条有胯/膝金关节的剪纸机械腿。 */
function buildLeg(): LegRig {
  const hip = new Container();
  const thigh = new Graphics();
  joint(thigh, 0, 0, 4.5, BUTTER);
  thigh.roundRect(-3.6, 3, 7.2, 9.5, 3).fill(ROBOT_BLUE).stroke({ width: 2.3, color: INK });

  const knee = new Container();
  knee.position.set(0, 12.5);
  const shin = new Graphics();
  joint(shin, 0, 0, 3.8, BUTTER);
  shin.roundRect(-3.1, 3, 6.2, 8.2, 3).fill(ROBOT_CREAM).stroke({ width: 2.2, color: INK });
  // 简笔小靴
  shin.roundRect(-4.2, 9.5, 12.4, 4.8, 2.4).fill(ROBOT_BLUE_DARK).stroke({ width: 2.1, color: INK });
  knee.addChild(shin);
  hip.addChild(thigh, knee);
  return { hip, knee };
}

/** 葫芦水壶（剪纸金葫芦 + 朱红壶嘴）。 */
function drawGourdCan(g: Graphics): void {
  g.circle(0, 9, 5).fill(SKY_BLUE).stroke({ width: 2, color: INK });
  g.circle(0, 15, 6.5).fill(SKY_BLUE).stroke({ width: 2.2, color: INK });
  g.moveTo(-4, 6).quadraticCurveTo(0, 2.5, 4, 6).stroke({ width: 2.2, color: ROBOT_BLUE_DARK, cap: 'round' });
  g.moveTo(4, 13).quadraticCurveTo(9.5, 13, 12, 19).stroke({ width: 4.4, color: BUTTER_DARK, cap: 'round' });
  g.circle(12.4, 19.6, 2.2).fill(BUTTER);
}

/** 金铲（松土施肥）。 */
function drawShovel(g: Graphics): void {
  g.roundRect(-1.8, 4, 3.6, 12, 1.8).fill(ROBOT_BLUE).stroke({ width: 1.8, color: INK });
  g.poly([-5, 15, 5, 15, 3.5, 22, 0, 25, -3.5, 22]).fill(ROBOT_CREAM).stroke({ width: 2, color: INK, join: 'round' });
}

export function createWorkers(hooks: WorkerHooks): Workers {
  const view = new Container();
  view.sortableChildren = true;
  const live = new Map<string, Worker>();

  const make = (data: WorkerView): Worker => {
    const node = new Container();
    const body = new Container();

    const shadow = new Graphics();
    shadow.ellipse(0, 2, 15, 5).fill({ color: 0x1a100c, alpha: 0.24 });

    const legNear = buildLeg();
    const legFar = buildLeg();
    legNear.hip.position.set(3, -24);
    legFar.hip.position.set(-3, -24);

    const armNear = buildArm();
    const armFar = buildArm();
    armNear.shoulder.position.set(4, -36);
    armFar.shoulder.position.set(-5, -36);

    // 躯干：朱红漆胸甲（切角金边）+ 胸前金齿轮窗花 + 腰箍
    const torso = new Graphics();
    // 背后小披风/三角旗（需求色身份）
    const scarf = new Graphics();
    scarf.poly([-10, -40, -22, -38, -15, -34, -24, -28, -9, -32])
      .fill(colorOf(data.req))
      .stroke({ width: 2, color: INK, join: 'round' });
    torso.roundRect(-11, -42, 22, 23, 8).fill(ROBOT_BLUE).stroke({ width: 2.5, color: INK });
    // 圆形胸徽（简化：黄圆 + 深蓝点）
    torso.circle(0, -31, 6).fill(BUTTER).stroke({ width: 1.8, color: INK });
    torso.circle(0, -31, 2.4).fill(ROBOT_BLUE_DARK);

    // 头组（挂在颈 -41 处，可低头/抬头发条声）
    const headGroup = new Container();
    headGroup.position.set(0, -42);
    const head = new Graphics();
    // 颈关节金环
    joint(head, 0, 0, 3.5, BUTTER);
    // 圆润机壳头（奶油白 + 浅蓝顶盖）
    head.roundRect(-10.5, -18, 21, 18, 6.5).fill(ROBOT_CREAM).stroke({ width: 2.5, color: INK });
    head.roundRect(-10.5, -18, 21, 6, 3.2).fill(ROBOT_BLUE).stroke({ width: 2, color: INK });
    // 柔蓝面罩（发光眼画在 eyes 层）
    head.roundRect(1.5, -12, 11.5, 8.2, 2.8).fill(0x3a5f6f).stroke({ width: 1.9, color: INK });
    // 头顶小天线（黄球灯）
    head.moveTo(-3.5, -18).lineTo(-5.5, -26).stroke({ width: 2.2, color: BUTTER_DARK, cap: 'round' });
    head.circle(-5.5, -27, 2.7).fill(BUTTER).stroke({ width: 1.7, color: INK });
    const eyes = new Graphics();
    headGroup.addChild(head, eyes);

    // 近臂工具（挂在腕上）
    const can = new Graphics();
    drawGourdCan(can);
    const trowel = new Graphics();
    drawShovel(trowel);
    can.visible = false;
    trowel.visible = false;
    armNear.wrist.addChild(can, trowel);

    body.addChild(legFar.hip, legNear.hip, armFar.shoulder, scarf, torso, headGroup, armNear.shoulder);

    const zzz = centered('z', 13, { color: ROBOT_BLUE_DARK, stroke: CREAM, strokeWidth: 3, weight: '800' });
    zzz.visible = false;
    const drops = new Graphics();
    const name = bubble(data.label, 11);
    name.view.position.set(0, -80);
    name.view.visible = false;

    node.addChild(shadow, body, drops, zzz, name.view);
    node.scale.set(SCALE);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = new Rectangle(-22, -76, 44, 80);

    const worker: Worker = {
      id: data.id,
      req: data.req,
      slot: 0,
      working: data.working,
      kind: data.kind,
      view: node,
      body,
      legNear,
      legFar,
      armNear,
      armFar,
      can,
      trowel,
      drops,
      headGroup,
      eyes,
      zzz,
      name,
      x: 0,
      y: TOWER.by + 12,
      tx: 0,
      dir: 1,
      face: 1,
      cheer: 0,
      hover: false,
      dying: -1,
      seed: (data.id.charCodeAt(data.id.length - 1) % 13) * 0.71,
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
    };
    node.on('pointertap', () => {
      if (!hooks.swallowed()) hooks.open(worker.id);
    });
    node.on('pointerover', () => {
      worker.hover = true;
    });
    node.on('pointerout', () => {
      worker.hover = false;
    });
    return worker;
  };

  const setWorkers = (list: WorkerView[], positionOf: (req: string) => { x: number; y: number } | null): void => {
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
        view.addChild(worker.view);
        worker.x = tx;
        worker.tx = tx;
        worker.y = ty;
      }
      worker.req = data.req;
      worker.slot = slot;
      worker.working = data.working;
      worker.kind = data.kind;
      worker.face = face;
      const gardening = data.working && data.kind !== 'done';
      if (!gardening) {
        worker.can.visible = false;
        worker.trowel.visible = false;
      }
      worker.tx = tx;
      worker.name.setText(data.label);
    }
    for (const [id, worker] of live) {
      if (!seen.has(id) && worker.dying < 0) worker.dying = 0.3;
    }
  };

  const tick = (dt: number, t: number): void => {
    for (const [id, worker] of live) {
      const node = worker.view;
      if (worker.dying >= 0) {
        worker.dying -= dt;
        node.alpha = clamp(worker.dying / 0.3, 0, 1);
        if (worker.dying <= 0) {
          view.removeChild(node);
          node.destroy({ children: true });
          live.delete(id);
        }
        continue;
      }
      const dx = worker.tx - worker.x;
      const moving = Math.abs(dx) > 1.5;
      if (moving) {
        worker.x += clamp(dx, -150 * dt, 150 * dt);
        worker.dir = Math.sign(dx) || worker.dir;
      } else {
        worker.dir = worker.face;
      }

      // 机械步态：6 帧一循环的离散踏步 + 刚性身体起伏。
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
      let awake = true;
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
        worker.can.visible = false;
        worker.trowel.visible = false;
      } else if (worker.working && !moving && worker.kind !== 'done') {
        gardening = Math.floor(t / 6 + worker.seed * 2.7) % 2 === 1 ? 'feed' : 'water';
        worker.can.visible = gardening === 'water';
        worker.trowel.visible = gardening === 'feed';
        if (gardening === 'water') {
          // 举葫芦壶浇树：肩-肘-腕三关节分段伺服，壶嘴朝树根。
          wantShNear = -1.05 + stepped(t, 1.9, worker.seed) * 0.24;
          wantElNear = 0.48 - stepped(t, 1.9, worker.seed + 0.7) * 0.18;
          wantWrNear = 0.35 + stepped(t, 1.9, worker.seed + 1.4) * 0.15;
          wantShFar = 0.12;
          wantElFar = -0.2;
          wantLean = 0.055;
          wantHead = 0.12 + stepped(t, 1.9, worker.seed + 2) * 0.025;
          lift += Math.abs(stepped(t, 3.8, worker.seed)) * 0.5;
        } else {
          // 金铲松土：快节奏伺服。
          wantShNear = -0.82 + stepped(t, 5.2, worker.seed) * 0.34;
          wantElNear = 0.62 + stepped(t, 5.2, worker.seed + 1.1) * 0.3;
          wantWrNear = 0.15 + stepped(t, 5.2, worker.seed + 2.2) * 0.18;
          wantShFar = 0.1;
          wantElFar = -0.25;
          wantLean = 0.075;
          wantHead = 0.16 + stepped(t, 5.2, worker.seed + 0.5) * 0.03;
          lift += Math.abs(stepped(t, 5.2, worker.seed)) * 1.1;
        }
      } else if (worker.working && !moving) {
        worker.can.visible = false;
        worker.trowel.visible = false;
      }

      if (dozing) {
        // 停机待命：垂头、闭眼、关节松垂，偶尔伺服轻颤。
        awake = false;
        wantLean = 0.04 + stepped(t, 0.8, worker.seed) * 0.01;
        wantHead = 0.42 + stepped(t, 1.1, worker.seed * 2) * 0.025;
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

      // 关节伺服趋近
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

      worker.legNear.hip.rotation = worker.hipNear;
      worker.legFar.hip.rotation = worker.hipFar;
      worker.legNear.knee.rotation = worker.kneeNear;
      worker.legFar.knee.rotation = worker.kneeFar;
      worker.armNear.shoulder.rotation = worker.shNear;
      worker.armFar.shoulder.rotation = worker.shFar;
      worker.armNear.elbow.rotation = worker.elNear;
      worker.armFar.elbow.rotation = worker.elFar;
      worker.armNear.wrist.rotation = worker.wrNear;
      worker.headGroup.rotation = worker.headTilt;

      worker.body.rotation += (wantLean - worker.body.rotation) * (1 - Math.exp(-10 * dt));
      worker.body.y = -lift;
      worker.body.scale.x = worker.dir;

      // 机械眼 / 天线灯
      worker.eyes.clear();
      if (!awake) {
        worker.eyes.roundRect(3.6, -8.6, 7, 1.7, 0.8).fill({ color: 0x5a7a86, alpha: 0.95 });
        worker.eyes.circle(-5.5, -27, 1.6).fill({ color: BUTTER_DARK, alpha: 0.5 });
      } else {
        const blink = (t * 0.31 + worker.seed) % 1 < 0.045;
        const eyeH = blink ? 1.2 : 4.4;
        const top = -10 + (4.4 - eyeH) / 2;
        worker.eyes.roundRect(3.8, top, 3, eyeH, 1.1).fill(EYE_ON);
        worker.eyes.roundRect(8, top, 3, eyeH, 1.1).fill(EYE_ON);
        worker.eyes.circle(-5.5, -27, 1.9).fill(Math.floor(t * 2) % 2 === 0 ? TOMATO : BUTTER);
      }

      // 水滴 / 肥料粒（落在树根前地面，朝向跟面树方向翻）
      worker.drops.clear();
      if (gardening === 'water') {
        for (let k = 0; k < 4; k++) {
          const p = (t * 1.5 + k / 4 + worker.seed) % 1;
          const dx = 26 + p * 10;
          const dy = -22 + p * 23;
          worker.drops.circle(worker.dir * dx, dy, 2.3 + p * 0.9).fill({ color: 0x9fe0ff, alpha: (1 - p) * 0.95 });
          worker.drops.circle(worker.dir * dx - 0.8, dy - 0.8, 1).fill({ color: CREAM, alpha: (1 - p) * 0.85 });
        }
      } else if (gardening === 'feed') {
        for (let k = 0; k < 4; k++) {
          const p = (t * 1.1 + k / 4 + worker.seed) % 1;
          const dx = 22 + p * 15;
          const dy = -22 + p * 25;
          worker.drops.circle(worker.dir * dx, dy, 2.1).fill({ color: k % 2 === 0 ? BUTTER : LEAF_DARK, alpha: (1 - p) * 0.95 });
          worker.drops.circle(worker.dir * dx - 0.7, dy - 0.7, 0.9).fill({ color: CREAM, alpha: (1 - p) * 0.8 });
        }
      }

      worker.zzz.visible = dozing;
      if (dozing) {
        const cycle = (t * 0.55 + worker.seed) % 1;
        worker.zzz.position.set(12 + cycle * 6, -72 - cycle * 16);
        worker.zzz.alpha = Math.sin(cycle * Math.PI) * 0.9;
      }
      worker.name.view.visible = worker.hover;
      worker.zzz.scale.set(1 / SCALE);

      node.position.set(worker.x, worker.y);
      node.zIndex = worker.y;
    }
  };

  return {
    view,
    tick,
    setWorkers,
    cheer: (req) => {
      for (const worker of live.values()) {
        if (worker.req === req) worker.cheer = 1.2;
      }
    },
  };
}
