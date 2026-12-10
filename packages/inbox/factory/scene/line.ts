/**
 * 数字化工厂 · 传送线一线：带前小景、投放口、设计工位（绘图仪画图）、实现工位（机械臂焊接）、
 * 出货平台与卡车（出货时开走再倒回来）。每栋都是「静态件（画一次缓存）+ 会动的零件」。
 */
import { Container, Graphics, Rectangle } from 'pixi.js';
import { INK, block, blob, centered, clamp, plate, softShadow } from './art';
import { clickable, type Kit } from './kit';
import { BELT, DOCK, MACHINE_Y, SEGMENTS, TRUCK } from './layout';

const AMBER = 0xffb020;

export function buildLine(kit: Kit): void {
  /* ── 带前小景：长椅、盆栽（纯装饰）── */
  {
    const g = new Graphics();
    for (const x of [470, 700]) {
      softShadow(g, x + 2, 642, 36, 6, 0.16);
      g.roundRect(x - 32, 616, 64, 11, 4).fill(0xc9a27a).stroke({ width: 2.5, color: INK });
      g.roundRect(x - 27, 627, 6, 14, 2).fill(0x8a6a4a).stroke({ width: 2, color: INK });
      g.roundRect(x + 21, 627, 6, 14, 2).fill(0x8a6a4a).stroke({ width: 2, color: INK });
    }
    for (const [x, s] of [[330, 1], [905, 1.1], [1085, 0.9]] as const) {
      softShadow(g, x + 2, 644, 18 * s, 5 * s, 0.18);
      g.poly([x - 13 * s, 624, x + 13 * s, 624, x + 9 * s, 646, x - 9 * s, 646]).fill(0xd98a5a).stroke({ width: 2.5, color: INK, join: 'round' });
      blob(g, [[x - 9 * s, 612, 11 * s], [x + 9 * s, 611, 11 * s], [x, 600, 13 * s]], 0x5ea24e);
    }
    g.cacheAsTexture(true);
    kit.view.addChild(g);
  }

  /* ── 投放口 ── */
  {
    const { cx } = SEGMENTS.intake;
    const by = MACHINE_Y;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 5, by + 3, 102, 12, 0.2);
    const geo = block(g, cx, by, 176, 84, 44, 0x3a9ba8, undefined, 12);
    g.poly([cx - 54, geo.yFront - 8, cx + 54, geo.yFront - 8, cx + 32, geo.yTop - 20, cx - 32, geo.yTop - 20]).fill(0x2f8490).stroke({ width: 3, color: INK, join: 'round' });
    g.ellipse(cx, geo.yTop - 20, 32, 8).fill(0x1f2a36).stroke({ width: 3, color: INK });
    g.roundRect(cx - 38, geo.yFront + 30, 76, 54, 10).fill(0x22303a).stroke({ width: 3, color: INK });
    g.roundRect(cx - 36, geo.yFront + 32, 72, 13, 6).fill(0x7fd3dc);
    g.roundRect(cx - 80, geo.yFront + 34, 24, 44, 6).fill(0x2f8490).stroke({ width: 2.5, color: INK });
    g.roundRect(cx + 58, geo.yFront + 50, 22, 28, 6).fill(0x2f8490).stroke({ width: 2.5, color: INK });
    g.cacheAsTexture(true);
    const lamp = new Graphics();
    lamp.circle(cx + 68, geo.yFront + 36, 8).fill(0x7ee2a8).stroke({ width: 2.5, color: INK });
    node.addChild(g, lamp, plate('投放口', cx, geo.yFront + 15, { size: 12 }));
    clickable(node, cx, by, [cx - 92, geo.yTop - 30, 184, 160], '投放口 · 立一张新工单', kit.hooks);
    kit.tap(node, 'intake');
    kit.view.addChild(node);
    let flash = 0;
    kit.ticks.push((dt, t) => {
      flash = Math.max(0, flash - dt);
      lamp.alpha = flash > 0 ? 0.45 + Math.abs(Math.sin(t * 14)) * 0.55 : 0.55 + Math.sin(t * 2) * 0.15;
    });
    kit.set.dropIntake = () => {
      flash = 1.6;
    };
  }

  /* ── 设计工位：绘图仪在屏上画方案 ── */
  {
    const { cx } = SEGMENTS.design;
    const by = MACHINE_Y;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 5, by + 3, 102, 12, 0.2);
    const geo = block(g, cx, by, 176, 84, 44, 0x4a90d9, undefined, 12);
    const sx = cx - 72;
    const sy = geo.yFront + 24;
    g.roundRect(sx, sy, 98, 52, 8).fill(0xf4fbff).stroke({ width: 3, color: INK });
    for (let i = 1; i < 4; i++) g.moveTo(sx + 6, sy + i * 13).lineTo(sx + 92, sy + i * 13).stroke({ width: 1, color: 0x9cc9f0, alpha: 0.7 });
    for (let i = 1; i < 6; i++) g.moveTo(sx + i * 16, sy + 5).lineTo(sx + i * 16, sy + 47).stroke({ width: 1, color: 0x9cc9f0, alpha: 0.7 });
    g.circle(cx + 46, geo.yFront + 34, 7).fill(AMBER).stroke({ width: 2.5, color: INK });
    g.circle(cx + 68, geo.yFront + 34, 7).fill(0x7ee2a8).stroke({ width: 2.5, color: INK });
    g.circle(cx + 57, geo.yFront + 60, 11).fill(0xfffdf5).stroke({ width: 2.5, color: INK });
    // 顶面上的图纸与铅笔
    g.roundRect(cx - 58, geo.yTop + 9, 62, 24, 3).fill(0xfffdf5).stroke({ width: 2.5, color: INK });
    g.moveTo(cx - 50, geo.yTop + 17).lineTo(cx - 8, geo.yTop + 17).stroke({ width: 2, color: 0x9cc9f0 });
    g.moveTo(cx - 50, geo.yTop + 25).lineTo(cx - 22, geo.yTop + 25).stroke({ width: 2, color: 0x9cc9f0 });
    g.roundRect(cx + 16, geo.yTop + 14, 46, 7, 3).fill(0xffd166).stroke({ width: 2, color: INK });
    g.cacheAsTexture(true);
    const plan = new Graphics();
    const pen = new Graphics();
    pen.circle(0, 0, 4.5).fill(0xe05d75).stroke({ width: 2, color: INK });
    const needle = new Graphics();
    needle.moveTo(0, 0).lineTo(0, -8).stroke({ width: 2.5, color: 0xe05d75, cap: 'round' });
    needle.position.set(cx + 57, geo.yFront + 60);
    node.addChild(g, plan, pen, needle, plate('设计工位', cx, geo.yFront + 13, { size: 12 }));
    clickable(node, cx, by, [cx - 92, geo.yTop - 6, 184, 138], '设计工位 · 看会话直播', kit.hooks);
    kit.tap(node, 'station-design');
    kit.view.addChild(node);
    const route: [number, number][] = [[0.08, 0.8], [0.24, 0.3], [0.38, 0.68], [0.54, 0.2], [0.68, 0.74], [0.9, 0.34]];
    let drawing = false;
    let progress = 1;
    kit.ticks.push((dt, t) => {
      if (drawing) progress = (progress + dt * 0.3) % 1.7;
      const p = Math.min(progress, 1);
      plan.clear();
      const at = (k: number): [number, number] => [sx + 6 + route[k][0] * 86, sy + 5 + route[k][1] * 42];
      plan.moveTo(...at(0));
      let tip = at(0);
      for (let k = 1; k < route.length; k++) {
        const part = clamp(p * (route.length - 1) - (k - 1), 0, 1);
        if (part <= 0) break;
        const [x0, y0] = at(k - 1);
        const [x1, y1] = at(k);
        tip = [x0 + (x1 - x0) * part, y0 + (y1 - y0) * part];
        plan.lineTo(tip[0], tip[1]);
      }
      plan.stroke({ width: 3, color: 0x2a6fc4, join: 'round', cap: 'round' });
      pen.position.set(tip[0], tip[1]);
      pen.visible = drawing && p < 1;
      needle.rotation = drawing ? Math.sin(t * 5) * 0.7 : 0.5;
    });
    kit.set.setDesign = (on) => {
      drawing = on;
      if (!on) progress = 1;
    };
  }

  /* ── 实现工位：机械臂焊接 ── */
  {
    const { cx } = SEGMENTS.build;
    const by = MACHINE_Y;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 5, by + 3, 102, 12, 0.2);
    const geo = block(g, cx, by, 176, 84, 44, 0xe8833a, undefined, 12);
    g.roundRect(cx - 74, geo.yFront + 24, 72, 52, 8).fill(0x2f3b4a).stroke({ width: 3, color: INK });
    g.circle(cx - 38, geo.yFront + 58, 10).fill(0xfffdf5).stroke({ width: 2, color: INK });
    g.roundRect(cx + 24, geo.yFront + 24, 52, 12, 6).fill(0x2f3b4a).stroke({ width: 2, color: INK });
    g.cacheAsTexture(true);
    const lights = [0, 1, 2].map((i) => {
      const dot = new Graphics();
      dot.circle(cx - 60 + i * 17, geo.yFront + 38, 5).fill(0x7ee2a8);
      node.addChild(dot);
      return dot;
    });
    const needle = new Graphics();
    needle.moveTo(0, 0).lineTo(0, -7).stroke({ width: 2, color: 0xe05d75, cap: 'round' });
    needle.position.set(cx - 38, geo.yFront + 58);
    // 齿轮：八个齿各是绕圆心摆好的子图形，整体一转就跟着转。
    const gear = new Container();
    for (let i = 0; i < 8; i++) {
      const tooth = new Graphics();
      tooth.roundRect(-4, -24, 8, 11, 2).fill(0xffd166).stroke({ width: 2, color: INK });
      tooth.rotation = (i / 8) * Math.PI * 2;
      gear.addChild(tooth);
    }
    const hub = new Graphics();
    hub.circle(0, 0, 17).fill(0xffd166).stroke({ width: 2.5, color: INK });
    hub.circle(0, 0, 6).fill(0xe8833a).stroke({ width: 2, color: INK });
    gear.addChild(hub);
    gear.position.set(cx + 50, geo.yFront + 54);
    node.addChild(needle, gear);
    clickable(node, cx, by, [cx - 92, geo.yTop - 6, 184, 138], '实现工位 · 看会话直播', kit.hooks);
    kit.tap(node, 'station-build');
    kit.view.addChild(node);

    // 机械臂（压在传送带上面）：两节，逆运动学去够正在做的箱子。
    const L1 = 62;
    const L2 = 60;
    const base = { x: cx + 46, y: geo.yTop + 22 };
    const armBase = new Graphics();
    armBase.circle(base.x, base.y, 13).fill(0x59636f).stroke({ width: 3, color: INK });
    const upper = new Container();
    const upperArm = new Graphics();
    upperArm.roundRect(-7, -4, 14, L1 + 8, 7).fill(0xffd166).stroke({ width: 3, color: INK });
    upper.addChild(upperArm);
    upper.position.set(base.x, base.y);
    const fore = new Container();
    const foreArm = new Graphics();
    foreArm.roundRect(-6, -4, 12, L2 + 4, 6).fill(0xffd166).stroke({ width: 3, color: INK });
    fore.addChild(foreArm);
    fore.position.set(0, L1);
    const joint = new Graphics();
    joint.circle(0, 0, 7).fill(0x59636f).stroke({ width: 2.5, color: INK });
    const tip = new Graphics();
    tip.roundRect(-7, -6, 14, 16, 4).fill(0x59636f).stroke({ width: 2.5, color: INK });
    tip.circle(0, 14, 4).fill(0xfff3b0);
    tip.position.set(0, L2);
    fore.addChild(tip);
    upper.addChild(fore, joint);
    // 铭牌压在机械臂上面：臂伸过去时从牌子后面过，名字始终看得见。
    kit.over.addChild(armBase, upper, plate('实现工位', cx, geo.yFront + 13, { size: 12 }));

    let working = false;
    let targetX: number | null = null;
    let a1 = -0.7;
    let a2 = 1.6;
    let sparkClock = 0;
    kit.ticks.push((dt, t) => {
      // 目标：没活时收臂轻晃；有活时焊点落在箱子顶面，绕着它小幅游走。
      let tx = base.x - 20 + Math.sin(t * 0.9) * 14;
      let ty = base.y + 62;
      if (working && targetX !== null) {
        tx = clamp(targetX, base.x - 112, base.x + 60) + Math.sin(t * 7) * 5;
        ty = BELT.y - 22 + Math.cos(t * 5.3) * 3;
      }
      const dx = tx - base.x;
      const dy = ty - base.y;
      const d = clamp(Math.hypot(dx, dy), Math.abs(L1 - L2) + 4, L1 + L2 - 2);
      const baseAngle = Math.atan2(dx, dy);
      const elbow = Math.acos(clamp((L1 * L1 + d * d - L2 * L2) / (2 * L1 * d), -1, 1));
      const inner = Math.acos(clamp((L1 * L1 + L2 * L2 - d * d) / (2 * L1 * L2), -1, 1));
      const want1 = baseAngle - elbow;
      const want2 = Math.PI - inner;
      const rate = working ? 14 : 3;
      a1 += (want1 - a1) * (1 - Math.exp(-rate * dt));
      a2 += (want2 - a2) * (1 - Math.exp(-rate * dt));
      upper.rotation = -a1;
      fore.rotation = -a2;
      const tipX = base.x + Math.sin(a1) * L1 + Math.sin(a1 + a2) * L2;
      const tipY = base.y + Math.cos(a1) * L1 + Math.cos(a1 + a2) * L2;
      if (working && targetX !== null && Math.hypot(tipX - tx, tipY - ty) < 10) {
        sparkClock -= dt;
        if (sparkClock <= 0) {
          sparkClock = 0.09;
          kit.hooks.spark(tipX, tipY + 4);
        }
      }
      lights.forEach((dot, i) => {
        dot.alpha = working ? (Math.floor(t * 6) % 3 === i ? 1 : 0.3) : 0.35;
      });
      needle.rotation = working ? Math.sin(t * 6) * 0.9 : 0.4;
      gear.rotation += (working ? 2.6 : 0.35) * dt;
    });
    kit.set.setBuild = (on, x) => {
      working = on;
      targetX = x;
    };
  }

  /* ── 出货平台 + 卡车 ── */
  let truck: Container;
  {
    const cx = (DOCK.x0 + DOCK.x1) / 2;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 4, DOCK.y + 3, 80, 9, 0.2);
    const geo = block(g, cx, DOCK.y, DOCK.x1 - DOCK.x0, 34, 26, 0x7c8794, undefined, 8);
    for (let i = 0; i < 9; i++) {
      g.poly([geo.x0 + 6 + i * 14, geo.yFront + 8, geo.x0 + 14 + i * 14, geo.yFront + 8, geo.x0 + 8 + i * 14, DOCK.y - 5, geo.x0 + i * 14, DOCK.y - 5])
        .fill(i % 2 === 0 ? 0xf2c14e : 0x2b3440);
    }
    g.roundRect(geo.x1 - 8, geo.yTop - 62, 6, 90, 3).fill(0x59636f).stroke({ width: 2, color: INK });
    g.cacheAsTexture(true);
    const signBg = new Graphics();
    signBg.roundRect(cx - 50, geo.yTop - 90, 100, 30, 15).fill(0xfffdf5).stroke({ width: 2.5, color: INK });
    const signText = centered('出货口', 13);
    signText.position.set(cx, geo.yTop - 75);
    node.addChild(g, signBg, signText);
    clickable(node, cx, DOCK.y, [DOCK.x0 - 4, geo.yTop - 96, DOCK.x1 - DOCK.x0 + 8, 160], '出货口 · 已完成与仓库', kit.hooks);
    kit.tap(node, 'ship');
    kit.view.addChild(node);
    kit.set.setDockCount = (count) => {
      const next = count > 0 ? `出货口 ✓${count}` : '出货口';
      if (signText.text !== next) signText.text = next;
    };

    // 卡车：车头朝右，出货时开走，再倒车回来。
    truck = new Container();
    const tg = new Graphics();
    const { cx: tcx, by } = TRUCK;
    softShadow(tg, tcx + 16, by + 4, 96, 10, 0.22);
    const cargo = block(tg, tcx - 6, by - 6, 112, 58, 34, 0xf4f1ea, 0xffffff, 8);
    tg.roundRect(cargo.x0 + 8, cargo.yFront + 14, 96, 22, 6).fill(0xe8e2d2);
    block(tg, tcx + 80, by - 6, 54, 44, 30, 0xe05d75, undefined, 10);
    tg.roundRect(tcx + 70, by - 42, 30, 16, 4).fill(0xbfe6f5).stroke({ width: 2.5, color: INK });
    tg.circle(tcx + 100, by - 18, 4).fill(0xfff3b0).stroke({ width: 2, color: INK });
    for (const x of [tcx - 38, tcx + 78]) {
      tg.circle(x, by - 4, 11).fill(0x2b3440);
      tg.circle(x, by - 4, 4.5).fill(0x9aa7b5);
    }
    tg.cacheAsTexture(true);
    const logo = centered('猫头鹰速运', 11, { color: 0x59636f });
    logo.position.set(tcx - 6, cargo.yFront + 25);
    truck.addChild(tg, logo);
    truck.eventMode = 'static';
    truck.cursor = 'pointer';
    truck.hitArea = new Rectangle(tcx - 64, cargo.yTop - 4, 196, 100);
    truck.on('pointerover', () => kit.hooks.tip(truck, '卡车 · 出货口'));
    truck.on('pointerout', () => kit.hooks.tip(truck, null));
    kit.tap(truck, 'ship');
    kit.view.addChild(truck);

    let phase: 'parked' | 'out' | 'wait' | 'back' = 'parked';
    let clock = 0;
    let puffClock = 0;
    kit.ticks.push((dt) => {
      clock += dt;
      let offset = 0;
      if (phase === 'out') {
        const p = clamp(clock / 1.3, 0, 1);
        offset = p * p * 460;
        if (p >= 1) {
          phase = 'wait';
          clock = 0;
        }
      } else if (phase === 'wait') {
        offset = 460;
        if (clock > 1.1) {
          phase = 'back';
          clock = 0;
        }
      } else if (phase === 'back') {
        const p = clamp(clock / 1.6, 0, 1);
        offset = 460 * (1 - p) * (1 - p);
        if (p >= 1) {
          phase = 'parked';
          clock = 0;
        }
      }
      const squash = phase === 'parked' ? Math.exp(-clock * 9) * Math.sin(clock * 26) * 0.05 : 0;
      truck.position.set(offset, 0);
      truck.scale.set(1 + squash, 1 - squash);
      if (phase !== 'parked') {
        puffClock -= dt;
        if (puffClock <= 0) {
          puffClock = 0.12;
          kit.hooks.puff(tcx + 62, by + 2);
        }
      }
    });
    kit.set.shipRun = () => {
      if (phase === 'parked') {
        phase = 'out';
        clock = 0;
      }
    };
  }

}
