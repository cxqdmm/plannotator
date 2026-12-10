/**
 * 数字化工厂 · 地面固定建筑（owner 2026-12-11 传送带退役后留下的两件）:
 * 投放口（新工单从这里掉下来落到自己桌上）与出货口（出货平台 + 卡车,出货时开走再倒回来）。
 * 设计/实现工位随传送带一起退役——工作场地变成了办公桌（desks.ts）。
 */
import { Container, Graphics, Rectangle } from 'pixi.js';
import { INK, block, centered, clamp, plate, softShadow } from './art';
import { clickable, type Kit } from './kit';
import { DOCK, INTAKE, TRUCK } from './layout';

const AMBER = 0xffb020;

export function createGround(kit: Kit): void {
  /* ── 投放口 ── */
  {
    const { cx } = INTAKE;
    const by = INTAKE.by;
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

  /* ── 出货平台 + 卡车 ── */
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
    const truck = new Container();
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

  void AMBER;
}
