/**
 * 数字化工厂 · 工人：一位工人 = 一个执行会话，站在自己工单的箱子前。
 * 在出活就抡锤（实现工位的机械臂同时在焊），待命就打瞌睡，箱子换站就跟着走过去，
 * 工单出货时举手蹦一下。点工人 = 打开该会话的直播。
 */
import { Container, Graphics, Rectangle, type Text } from 'pixi.js';
import { INK, bubble, centered, clamp, shade, type Bubble } from './art';
import { SEGMENTS, WORKER_Y } from './layout';
import { colorOf, type WorkerView } from '../model';

export interface WorkerHooks {
  open: (threadId: string) => void;
  /** 这次点击是否被镜头拖拽吃掉。 */
  swallowed: () => boolean;
}

interface Worker {
  id: string;
  req: string;
  slot: number;
  working: boolean;
  view: Container;
  body: Container;
  legL: Graphics;
  legR: Graphics;
  armL: Graphics;
  armR: Container;
  eyes: Graphics;
  zzz: Text;
  name: Bubble;
  x: number;
  y: number;
  tx: number;
  dir: number;
  cheer: number;
  hover: boolean;
  dying: number;
  seed: number;
  armAngle: number;
}

export interface Workers {
  view: Container;
  tick: (dt: number, t: number) => void;
  setWorkers: (list: WorkerView[], positionOf: (req: string) => { x: number; y: number } | null) => void;
  cheer: (req: string) => void;
}

/** 同一只箱子周围最多站五位：正前、左、右、左后、右后。 */
const OFFSETS = [0, -42, 42, -21, 21];
/** 工人整体放大（Q 版：大一点才看得清表情）。 */
const SCALE = 1.3;
const SKIN = 0xffd9b0;
const OVERALL = 0x4a6fa5;

export function createWorkers(hooks: WorkerHooks): Workers {
  const view = new Container();
  view.sortableChildren = true;
  const live = new Map<string, Worker>();

  const make = (data: WorkerView): Worker => {
    const node = new Container();
    const body = new Container();
    const hat = colorOf(data.req);

    const shadow = new Graphics();
    shadow.ellipse(0, 2, 14, 5).fill({ color: 0x1f2933, alpha: 0.22 });
    const legL = new Graphics();
    legL.roundRect(-8, -11, 7, 12, 3).fill(0x3d4f66).stroke({ width: 2, color: INK });
    const legR = new Graphics();
    legR.roundRect(1, -11, 7, 12, 3).fill(0x3d4f66).stroke({ width: 2, color: INK });

    const torso = new Graphics();
    torso.roundRect(-11, -28, 22, 20, 7).fill(OVERALL).stroke({ width: 2.5, color: INK });
    torso.roundRect(-4, -21, 8, 6, 2).fill(shade(OVERALL, 0.25));

    const armL = new Graphics();
    armL.roundRect(-3, 0, 6, 13, 3).fill(OVERALL).stroke({ width: 2, color: INK });
    armL.circle(0, 13, 3.2).fill(SKIN).stroke({ width: 1.5, color: INK });
    armL.position.set(-11, -24);

    const armR = new Container();
    const armRG = new Graphics();
    armRG.roundRect(-3, 0, 6, 13, 3).fill(OVERALL).stroke({ width: 2, color: INK });
    armRG.circle(0, 13, 3.2).fill(SKIN).stroke({ width: 1.5, color: INK });
    const hammer = new Graphics();
    hammer.roundRect(-1.5, 9, 3, 17, 1).fill(0x8a6a4a);
    hammer.roundRect(-7, 23, 14, 8, 2).fill(0x7c8794).stroke({ width: 2, color: INK });
    armR.addChild(armRG, hammer);
    armR.position.set(11, -24);

    const head = new Graphics();
    head.circle(0, -37, 11).fill(SKIN).stroke({ width: 2.5, color: INK });
    head.circle(-7.5, -33, 2.4).fill({ color: 0xff9fb2, alpha: 0.6 });
    head.circle(7.5, -33, 2.4).fill({ color: 0xff9fb2, alpha: 0.6 });
    const eyes = new Graphics();
    eyes.circle(-4, -37, 1.7).fill(INK);
    eyes.circle(4, -37, 1.7).fill(INK);
    eyes.position.set(0, -37);
    eyes.pivot.set(0, -37);
    const helmet = new Graphics();
    helmet.moveTo(-12, -41).arcTo(-12, -53, 0, -53, 12).arcTo(12, -53, 12, -41, 12).closePath().fill(hat).stroke({ width: 2.5, color: INK, join: 'round' });
    helmet.roundRect(-2, -53, 4, 9, 2).fill(shade(hat, -0.18));
    helmet.roundRect(-14.5, -43, 29, 5, 2.5).fill(hat).stroke({ width: 2.5, color: INK });

    body.addChild(legL, legR, armL, torso, head, eyes, helmet, armR);

    const zzz = centered('z', 13, { color: 0x5d6a7a, weight: '800' });
    zzz.visible = false;
    const name = bubble(data.label, 11);
    name.view.position.set(0, -62);
    name.view.visible = false;

    node.addChild(shadow, body, zzz, name.view);
    node.scale.set(SCALE);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = new Rectangle(-16, -56, 32, 60);

    const worker: Worker = {
      id: data.id,
      req: data.req,
      slot: 0,
      working: data.working,
      view: node,
      body,
      legL,
      legR,
      armL,
      armR,
      eyes,
      zzz,
      name,
      x: 0,
      y: WORKER_Y,
      tx: 0,
      dir: 1,
      cheer: 0,
      hover: false,
      dying: -1,
      seed: (data.id.charCodeAt(data.id.length - 1) % 13) * 0.71,
      armAngle: 0.25,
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
      const tx = at ? at.x + OFFSETS[slot % OFFSETS.length] : SEGMENTS.intake.cx;
      const ty = WORKER_Y + (slot >= 2 ? 10 : 0);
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
      }
      const stride = moving ? Math.sin(t * 14 + worker.seed) : 0;
      worker.legL.y = stride * 2.5;
      worker.legR.y = -stride * 2.5;
      let lift = moving ? Math.abs(stride) * 2 : 0;

      let wantArm = 0.25;
      let armL = 0;
      if (worker.cheer > 0) {
        worker.cheer = Math.max(0, worker.cheer - dt);
        lift += Math.abs(Math.sin(worker.cheer * Math.PI * 3)) * 12;
        wantArm = Math.PI - 0.35;
        armL = -Math.PI + 0.35;
        worker.dir = 1;
      } else if (worker.working && !moving) {
        wantArm = Math.PI + Math.sin(t * 10 + worker.seed) * 0.55;
        armL = Math.sin(t * 10 + worker.seed) * 0.2;
        lift += Math.abs(Math.sin(t * 10 + worker.seed)) * 1.2;
        worker.dir = 1;
      }
      worker.armAngle += (wantArm - worker.armAngle) * (1 - Math.exp(-18 * dt));
      worker.armR.rotation = worker.armAngle;
      worker.armL.rotation = armL;
      worker.body.y = -lift;
      worker.body.scale.x = worker.dir;

      const dozing = !worker.working && !moving && worker.cheer <= 0;
      worker.zzz.visible = dozing;
      if (dozing) {
        const cycle = (t * 0.55 + worker.seed) % 1;
        worker.zzz.position.set(12 + cycle * 6, -54 - cycle * 16);
        worker.zzz.alpha = Math.sin(cycle * Math.PI) * 0.9;
      }
      worker.eyes.scale.y = (t * 0.31 + worker.seed) % 1 < 0.04 ? 0.15 : 1;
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
