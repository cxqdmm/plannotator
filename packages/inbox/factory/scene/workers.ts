/**
 * 园圃 · 园丁（owner 2026-12-12「工人改园丁:干活=浇水施肥」）：一位园丁 = 一个执行会话，
 * 围着自己那棵需求树站着。在出活就打理树——浇水或施肥随机轮换（纯日常劳作，与审查无关），
 * 待命就坐树下打瞌睡（zZZ），树圃重排就跟过去，需求完工时举手蹦一下。点园丁 = 打开该会话的直播。
 */
import { Container, Graphics, Rectangle, type Text } from 'pixi.js';
import { INK, bubble, centered, clamp, shade, type Bubble } from './art';
import { DESK_SEATS, TOWER } from './layout';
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
  /** 完工=收工空手；其余在出活就打理树（浇水/施肥随机，与阶段无关）。 */
  kind: 'design' | 'build' | 'done';
  view: Container;
  body: Container;
  legL: Graphics;
  legR: Graphics;
  armR: Container;
  /** 洒水壶（浇水时亮）。 */
  can: Graphics;
  /** 小铲（施肥时亮）。 */
  trowel: Graphics;
  /** 水滴 / 肥料粒（按当前劳作画在脚下）。 */
  drops: Graphics;
  /** 头部一组（挂在脖子上，打瞌睡时低头点头）。 */
  headGroup: Container;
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
  /** 当前低头角度（弧度，向 wantTilt 平滑趋近）。 */
  headTilt: number;
  /** 面朝小树的方向（站圃左=1 朝右,站圃右=-1 朝左;setWorkers 按落位算）。 */
  face: number;
}

export interface Workers {
  view: Container;
  tick: (dt: number, t: number) => void;
  setWorkers: (list: WorkerView[], positionOf: (req: string) => { x: number; y: number } | null) => void;
  cheer: (req: string) => void;
}

/** 同一棵树周围最多站八位：前排四、两侧四（DESK_SEATS 的顺序）。 */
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
    // 侧影腿（owner 2026-12-13「侧身只看到一条腿」）:双条细腿+前掌鞋,静止时重叠成一条,
    // 走路前后错步;远腿深一档做前后景深。
    const legL = new Graphics();
    legL.roundRect(-2.5, -13, 5, 14, 2.5).fill(0x3d4f66).stroke({ width: 2, color: INK });
    legL.roundRect(-2.5, 2, 8.5, 6, 3).fill(0x2b3440).stroke({ width: 2, color: INK });
    const legR = new Graphics();
    legR.roundRect(-2.5, -13, 5, 14, 2.5).fill(0x33415a).stroke({ width: 2, color: INK });
    legR.roundRect(-2.5, 2, 8.5, 6, 3).fill(0x2b3440).stroke({ width: 2, color: INK });

    const torso = new Graphics();
    // 侧身（owner 2026-12-13「整个身体也要侧过来朝着树」）:躯干收窄成侧影,浅块朝面向侧。
    torso.roundRect(-8, -28, 16, 20, 6).fill(OVERALL).stroke({ width: 2.5, color: INK });
    torso.roundRect(1, -22, 6, 6, 2).fill(shade(OVERALL, 0.25));

    const armR = new Container();
    const armRG = new Graphics();
    armRG.roundRect(-3, 0, 6, 13, 3).fill(OVERALL).stroke({ width: 2, color: INK });
    armRG.circle(0, 13, 3.2).fill(SKIN).stroke({ width: 1.5, color: INK });
    // 洒水壶（浇水时拎着）：蓝壶身、提梁,壶嘴从壶底斜垂朝下（倒水冲地,owner 2026-12-13）。
    const can = new Graphics();
    can.roundRect(-8, 12, 16, 13, 3).fill(0x6fa8d9).stroke({ width: 2, color: INK });
    can.moveTo(-7, 23).lineTo(-14, 31).stroke({ width: 2.5, color: 0x6fa8d9, cap: 'round' });
    can.circle(-15, 32, 2.4).fill(0x6fa8d9).stroke({ width: 1.6, color: INK });
    can.circle(0, 12, 4).stroke({ width: 2, color: INK });
    // 小铲（施肥松土时拿着）：柄在上、铲头朝下（垂臂时铲头贴地,owner 2026-12-13）。
    const trowel = new Graphics();
    trowel.roundRect(-1.5, 10, 3, 11, 1.5).fill(0x8a6a4a).stroke({ width: 1.5, color: INK });
    trowel.poly([-5, 21, 5, 21, 3, 28, -3, 28]).fill(0x9aa7b5).stroke({ width: 1.8, color: INK, join: 'round' });
    armR.addChild(armRG, can, trowel);
    armR.position.set(6, -25);

    // 头部一组挂在脖子上（0,-28）：打瞌睡时整组低头点头（owner 2026-12-12「睡觉头低下来」）。
    const headGroup = new Container();
    headGroup.position.set(1.5, -28);
    const head = new Graphics();
    head.circle(0, -9, 11).fill(SKIN).stroke({ width: 2.5, color: INK });
    // 侧脸朝向（owner 2026-12-13「干活脸要朝着树,不是正对屏幕」）:
    // 五官集中画在面向那一侧（+x）,翻面时跟 body.scale.x 一起翻——呆照正脸退役。
    head.circle(-3, -4, 2).fill({ color: 0xff9fb2, alpha: 0.45 });
    head.circle(7.5, -5, 2.4).fill({ color: 0xff9fb2, alpha: 0.6 });
    const eyes = new Graphics();
    eyes.circle(1.8, -9, 1.8).fill(INK);
    eyes.circle(6.6, -9, 1.8).fill(INK);
    eyes.position.set(0, -9);
    eyes.pivot.set(0, -9);
    // 草帽（园丁版安全帽）：麦秆黄帽身，帽带仍用需求色保住「颜色身份」。
    const helmet = new Graphics();
    helmet.ellipse(0, -14, 17, 5).fill(0xf2c14e).stroke({ width: 2.2, color: INK });
    helmet.moveTo(-10, -15).arcTo(-10, -27, 0, -27, 10).arcTo(10, -27, 10, -15, 10).closePath().fill(0xf2c14e).stroke({ width: 2.2, color: INK, join: 'round' });
    helmet.roundRect(-10, -17, 20, 4, 2).fill(hat);
    headGroup.addChild(head, eyes, helmet);

    body.addChild(legL, legR, torso, headGroup, armR);

    const zzz = centered('z', 13, { color: 0x5d6a7a, weight: '800' });
    zzz.visible = false;
    const drops = new Graphics();
    const name = bubble(data.label, 11);
    name.view.position.set(0, -62);
    name.view.visible = false;

    node.addChild(shadow, body, zzz, drops, name.view);
    node.scale.set(SCALE);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = new Rectangle(-16, -56, 32, 60);

    const worker: Worker = {
      id: data.id,
      req: data.req,
      slot: 0,
      working: data.working,
      kind: data.kind,
      view: node,
      body,
      legL,
      legR,
      armR,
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
      cheer: 0,
      hover: false,
      dying: -1,
      seed: (data.id.charCodeAt(data.id.length - 1) % 13) * 0.71,
      armAngle: 0.25,
      headTilt: 0,
      face: 1,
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
      // 木牌还没落位的新会话,先在看台边候着（投放口已退役）。
      const tx = at ? at.x + seat.dx : TOWER.cx + 130;
      const ty = at ? at.y + seat.dy : TOWER.by + 12;
      // 面朝小树:站圃左翼朝右,右翼朝左（owner 2026-12-13「干活人脸朝小树」）。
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
      // 在出活就带上园艺工具（浇壶/铲子按当次劳作在 tick 里二选一），完工收工空手。
      const gardening = data.working && data.kind !== 'done';
      worker.can.visible = gardening;
      worker.trowel.visible = gardening;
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
      // 侧影步态（owner 2026-12-13「侧身只见一条腿一只手,动作自然」）:双腿前后错步
      // （静止重叠成一条）+ 前臂随步反摆 + 身子前倾;劳作/打盹各有姿态。
      const stride = moving ? Math.sin(t * 13 + worker.seed) : 0;
      worker.legL.x = -3.5 + stride * 3.4;
      worker.legR.x = 1.5 - stride * 3.4;
      worker.legL.rotation = stride * 0.15;
      worker.legR.rotation = -stride * 0.15;
      let lift = moving ? Math.abs(stride) * 2.4 : 0;

      let wantArm = 0.2;
      let wantLean = 0;
      let gardening: 'water' | 'feed' | null = null;
      worker.can.rotation = 0;
      const dozing = !worker.working && !moving && worker.cheer <= 0;
      if (worker.cheer > 0) {
        worker.cheer = Math.max(0, worker.cheer - dt);
        lift += Math.abs(Math.sin(worker.cheer * Math.PI * 3)) * 12;
        wantArm = Math.PI - 0.35;
        worker.can.visible = false;
        worker.trowel.visible = false;
        worker.dir = worker.face;
        wantLean = 0;
      } else if (worker.working && !moving && worker.kind !== 'done') {
        // 浇水 / 施肥随机轮换（owner 2026-12-12「动作随机,和审查没关系」）。
        // 劳作角度取负=手臂朝面向侧前垂（Pixi 正角度向后摆,壶铲会甩到背后）:
        // 浇水是慢呼吸式压壶-抬壶;施肥一下一下刨,身子跟着探。
        gardening = Math.floor(t / 6 + worker.seed * 2.7) % 2 === 1 ? 'feed' : 'water';
        worker.can.visible = gardening === 'water';
        worker.trowel.visible = gardening === 'feed';
        if (gardening === 'water') {
          wantArm = -0.5 + Math.sin(t * 1.6 + worker.seed) * 0.2;
          worker.can.rotation = -0.45 - Math.max(0, Math.sin(t * 1.6 + worker.seed)) * 0.3;
          wantLean = -0.14;
          lift += Math.sin(t * 3.2 + worker.seed) * 0.4;
        } else {
          wantArm = -0.85 + Math.sin(t * 5 + worker.seed) * 0.32;
          wantLean = -0.26;
          lift += Math.abs(Math.sin(t * 5 + worker.seed)) * 1.4;
        }
        worker.dir = worker.face;
      } else if (worker.working && !moving) {
        // 完工树的园丁空手站着（树已结果，只剩陪伴）。
        worker.can.visible = false;
        worker.trowel.visible = false;
      }
      if (moving) wantLean = -0.08;
      if (dozing) wantLean = -0.05 + Math.sin(t * 1.2 + worker.seed) * 0.03;
      worker.armAngle += (wantArm - worker.armAngle) * (1 - Math.exp(-14 * dt));
      worker.armR.rotation = worker.armAngle + (moving ? stride * 0.5 : 0);
      worker.body.rotation += (wantLean - worker.body.rotation) * (1 - Math.exp(-8 * dt));
      worker.body.y = -lift;
      worker.body.scale.x = worker.dir;

      // 水滴 / 肥料粒：按当前劳作落在树脚下（前方地面,朝向跟着面树方向翻）。
      worker.drops.clear();
      if (gardening === 'water') {
        for (let k = 0; k < 3; k++) {
          const p = (t * 1.4 + k / 3 + worker.seed) % 1;
          worker.drops.circle(worker.dir * (16 + p * 3), -4 + p * 6, 1.6 + p * 0.8).fill({ color: 0x7cc0ff, alpha: (1 - p) * 0.85 });
        }
      } else if (gardening === 'feed') {
        for (let k = 0; k < 4; k++) {
          const p = (t * 1.1 + k / 4 + worker.seed) % 1;
          worker.drops.circle(worker.dir * (10 + p * 14), -16 + p * (8 + p * 14), 1.5).fill({ color: k % 2 === 0 ? 0xd9b23a : 0xa8845c, alpha: (1 - p) * 0.9 });
        }
      }

      worker.zzz.visible = dozing;
      if (dozing) {
        const cycle = (t * 0.55 + worker.seed) % 1;
        worker.zzz.position.set(12 + cycle * 6, -54 - cycle * 16);
        worker.zzz.alpha = Math.sin(cycle * Math.PI) * 0.9;
      }
      // 打瞌睡低头点头，醒着抬头（帧率无关趋近）；睡觉闭眼，醒着偶尔眨眼。
      const wantTilt = dozing ? 0.62 + Math.sin(t * 1.1 + worker.seed * 2) * 0.06 : 0;
      worker.headTilt += (wantTilt - worker.headTilt) * (1 - Math.exp(-6 * dt));
      worker.headGroup.rotation = worker.headTilt;
      worker.eyes.scale.y = dozing ? 0.15 : (t * 0.31 + worker.seed) % 1 < 0.04 ? 0.15 : 1;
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
