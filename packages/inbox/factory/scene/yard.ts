/**
 * 数字化工厂 · 厂房一排与带前：全厂看板、监控室（工头猫头鹰在里面）、电报喇叭、
 * 签字台（待批件摞在桌上）、配电箱（电表）、看门狗、仓库（归档）、出货带托盘。
 */
import { Container, Graphics, type Text } from 'pixi.js';
import { INK, block, bubble, centered, clamp, plate, shade, softShadow, type Bubble } from './art';
import { clickable, type Kit } from './kit';
import { BOARD, BOOTH, DOGHOUSE, PALLET, POWER, SPEAKER, STORE, TOWER } from './layout';

const AMBER = 0xffb020;

export function buildYard(kit: Kit): void {
  /* ── 全厂看板 ── */
  {
    const { cx, by } = BOARD;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 4, by + 2, 104, 9, 0.18);
    for (const x of [cx - 90, cx + 80]) g.roundRect(x, 150, 10, 112, 3).fill(0x8a6a4a).stroke({ width: 2.5, color: INK });
    g.roundRect(cx - 104, 108, 208, 112, 12).fill(0x2f3b4a).stroke({ width: 3, color: INK });
    for (let i = 0; i < 3; i++) g.roundRect(cx - 94 + i * 64, 146, 56, 62, 9).fill(0x3f4e61);
    g.cacheAsTexture(true);
    const head = centered('全厂看板', 13, { color: 0xffffff });
    head.position.set(cx, 128);
    node.addChild(g, head);
    const tiles: Text[] = [];
    const captions: [string, number][] = [['在跑', 0x7ee2a8], ['待签', 0xffc24d], ['出货', 0x7cc0ff]];
    captions.forEach(([word, color], i) => {
      const value = centered('0', 23, { color, weight: '800' });
      value.position.set(cx - 66 + i * 64, 170);
      const cap = centered(word, 11, { color: 0xa9b9cb });
      cap.position.set(cx - 66 + i * 64, 194);
      node.addChild(value, cap);
      tiles.push(value);
    });
    clickable(node, cx, by, [cx - 108, 104, 216, 160], '全厂看板 · 实时局面', kit.hooks);
    kit.tap(node, 'board');
    kit.view.addChild(node);
    kit.set.setBoard = (running, pending, shipped) => {
      [running, pending, shipped].forEach((n, i) => {
        const next = String(n);
        if (tiles[i].text !== next) tiles[i].text = next;
      });
    };
  }

  /* ── 监控室（工头猫头鹰在玻璃房里）── */
  {
    const { cx, by } = TOWER;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 4, by + 2, 62, 9, 0.2);
    block(g, cx, by, 96, 118, 30, 0x7c8794, undefined, 10);
    g.roundRect(cx - 17, 204, 34, 58, 6).fill(0x59636f).stroke({ width: 2.5, color: INK });
    g.circle(cx + 9, 236, 2.5).fill(0xffd166);
    for (const x of [cx - 40, cx + 18]) g.roundRect(x, 158, 22, 26, 5).fill(0xbfe6f5).stroke({ width: 2.5, color: INK });
    // 玻璃房背板
    g.roundRect(cx - 62, 74, 124, 64, 10).fill(0x33414f).stroke({ width: 3, color: INK });
    g.cacheAsTexture(true);
    // 玻璃（盖在猫头鹰上面）
    const glass = new Graphics();
    glass.roundRect(cx - 60, 76, 120, 60, 8).fill({ color: 0xbfe6f5, alpha: 0.22 });
    glass.roundRect(cx - 52, 82, 26, 8, 4).fill({ color: 0xffffff, alpha: 0.35 });
    glass.moveTo(cx - 20, 76).lineTo(cx - 20, 136).stroke({ width: 2, color: INK, alpha: 0.35 });
    glass.moveTo(cx + 20, 76).lineTo(cx + 20, 136).stroke({ width: 2, color: INK, alpha: 0.35 });
    // 屋顶 + 旗杆
    const roof = new Graphics();
    roof.roundRect(cx - 72, 54, 144, 24, 9).fill(0xe05d75).stroke({ width: 3, color: INK });
    roof.roundRect(cx - 62, 58, 124, 5, 2.5).fill({ color: 0xffffff, alpha: 0.3 });
    roof.roundRect(cx + 56, 14, 4, 42, 2).fill(0x59636f).stroke({ width: 2, color: INK });
    const flag = new Graphics();
    flag.position.set(cx + 60, 16);
    node.addChild(g, kit.owlSlot, glass, roof, flag, plate('监控室', cx, 188, { size: 11 }));
    clickable(node, cx, by, [cx - 76, 10, 152, 254], '工头猫头鹰 · 厂长热线', kit.hooks);
    kit.tap(node, 'foreman');
    kit.view.addChild(node);
    kit.ticks.push((_dt, t) => {
      flag.clear();
      const wave = Math.sin(t * 4) * 3;
      flag.poly([0, 0, 30, 4 + wave, 30, 18 + wave, 0, 20]).fill(AMBER).stroke({ width: 2.5, color: INK, join: 'round' });
    });
  }

  /* ── 电报喇叭 ── */
  {
    const { cx, by } = SPEAKER;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 3, by + 2, 26, 6, 0.2);
    g.roundRect(cx - 17, by - 12, 34, 12, 4).fill(0x59636f).stroke({ width: 2.5, color: INK });
    g.roundRect(cx - 4, 150, 8, 102, 3).fill(0x7c8794).stroke({ width: 2.5, color: INK });
    g.poly([cx - 4, 166, cx - 42, 144, cx - 42, 194, cx - 4, 182]).fill(0xffd166).stroke({ width: 3, color: INK, join: 'round' });
    g.poly([cx + 4, 166, cx + 42, 144, cx + 42, 194, cx + 4, 182]).fill(0xffd166).stroke({ width: 3, color: INK, join: 'round' });
    g.roundRect(cx - 10, 160, 20, 28, 5).fill(0x59636f).stroke({ width: 2.5, color: INK });
    g.cacheAsTexture(true);
    const rings = new Graphics();
    node.addChild(g, rings, plate('电报', cx, 224, { size: 11 }));
    clickable(node, cx, by, [cx - 48, 138, 96, 126], '电报 · 事件轨迹', kit.hooks);
    kit.tap(node, 'trace');
    kit.view.addChild(node);
    let pulse = 0;
    kit.ticks.push((dt, t) => {
      pulse = Math.max(0, pulse - dt);
      rings.clear();
      if (pulse <= 0) return;
      const strength = Math.min(1, pulse / 0.6);
      for (const side of [-1, 1]) {
        for (let k = 0; k < 3; k++) {
          const r = 16 + ((t * 46 + k * 15) % 45);
          const alpha = strength * (1 - (r - 16) / 45) * 0.9;
          const a0 = side > 0 ? -0.6 : Math.PI - 0.6;
          rings.moveTo(cx + side * 46 + Math.cos(a0) * r, 169 + Math.sin(a0) * r).arc(cx + side * 46, 169, r, a0, a0 + 1.2).stroke({ width: 3, color: 0xe8833a, alpha, cap: 'round' });
        }
      }
    });
    kit.set.pulseSpeaker = () => {
      pulse = 2.4;
    };
  }

  /* ── 签字台（质检站）：待批件摞在桌上，警灯闪 ── */
  {
    const { cx, by } = BOOTH;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 5, by + 2, 112, 10, 0.2);
    const geo = block(g, cx, by, 196, 96, 44, 0x9b6dd6, undefined, 12);
    g.roundRect(cx - 76, geo.yFront + 26, 106, 56, 8).fill(0x2f3b4a).stroke({ width: 3, color: INK });
    g.roundRect(cx - 73, geo.yFront + 64, 100, 15, 4).fill(0xc9a27a);
    g.roundRect(cx + 48, geo.yFront + 30, 34, 66, 6).fill(shade(0x9b6dd6, -0.22)).stroke({ width: 2.5, color: INK });
    g.circle(cx + 56, geo.yFront + 64, 2.8).fill(0xffd166);
    for (let i = 0; i < 6; i++) g.rect(cx - 80 + i * 18, geo.yFront + 12, 18, 13).fill(i % 2 === 0 ? AMBER : 0xfffdf5);
    g.roundRect(cx - 80, geo.yFront + 12, 108, 13, 3).stroke({ width: 2.5, color: INK });
    g.roundRect(cx + 52, geo.yTop + 6, 26, 12, 4).fill(0x59636f).stroke({ width: 2.5, color: INK });
    g.cacheAsTexture(true);
    const papers = new Graphics();
    const stampTool = new Graphics();
    stampTool.roundRect(-4, -18, 8, 16, 3).fill(0xe05d75).stroke({ width: 2, color: INK });
    stampTool.roundRect(-11, -4, 22, 9, 3).fill(0xb9445a).stroke({ width: 2, color: INK });
    stampTool.position.set(cx - 6, geo.yFront + 64);
    const mark = new Graphics();
    mark.circle(0, 0, 17).stroke({ width: 4, color: 0xe05d75 });
    mark.moveTo(-8, 0).lineTo(-2, 7).lineTo(9, -7).stroke({ width: 4.5, color: 0xe05d75, cap: 'round', join: 'round' });
    mark.position.set(cx - 24, geo.yFront + 52);
    mark.visible = false;
    const beacon = new Graphics();
    beacon.circle(cx + 65, geo.yTop + 2, 11).fill(AMBER).stroke({ width: 2.5, color: INK });
    const rays = new Graphics();
    const badge = new Container();
    const badgeBg = new Graphics();
    badgeBg.circle(0, 0, 14).fill(0xe05d75).stroke({ width: 2.5, color: INK });
    const badgeText = centered('0', 13, { color: 0xffffff, weight: '800' });
    badge.addChild(badgeBg, badgeText);
    badge.position.set(cx + 92, geo.yTop + 2);
    node.addChild(g, papers, stampTool, mark, rays, beacon, badge, plate('签字台 · 质检站', cx - 14, geo.yTop - 6, { size: 12 }));
    clickable(node, cx, by, [cx - 102, geo.yTop - 20, 204, 164], '签字台 · 待厂长批示', kit.hooks);
    kit.tap(node, 'review');
    kit.view.addChild(node);

    let pending = 0;
    let slam = 0;
    const drawPapers = (): void => {
      papers.clear();
      const n = Math.min(pending, 6);
      for (let i = 0; i < n; i++) {
        papers.roundRect(cx - 62 + (i % 2) * 3, geo.yFront + 60 - i * 4, 30, 5, 1.5).fill(i % 2 === 0 ? 0xffffff : 0xf1ead8).stroke({ width: 1.5, color: INK });
      }
    };
    drawPapers();
    kit.ticks.push((dt, t) => {
      const lit = pending > 0;
      beacon.alpha = lit ? 0.45 + Math.abs(Math.sin(t * 5)) * 0.55 : 0.5;
      rays.clear();
      if (lit) {
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * Math.PI * 2 + t * 2;
          rays.moveTo(cx + 65 + Math.cos(a) * 16, geo.yTop + 2 + Math.sin(a) * 16).lineTo(cx + 65 + Math.cos(a) * 24, geo.yTop + 2 + Math.sin(a) * 24).stroke({ width: 3, color: AMBER, alpha: 0.35 + Math.abs(Math.sin(t * 5)) * 0.5, cap: 'round' });
        }
      }
      badge.visible = lit;
      badge.scale.set(lit ? 1 + Math.abs(Math.sin(t * 4)) * 0.12 : 1);
      // 盖章：印头砸下去，红圈弹出来再淡掉。
      if (slam > 0) {
        slam = Math.max(0, slam - dt);
        const age = 0.9 - slam;
        stampTool.y = geo.yFront + 64 - (age < 0.12 ? (age / 0.12) * 16 : Math.max(0, 16 - (age - 0.12) * 60));
        mark.visible = age > 0.1;
        const pop = clamp((age - 0.1) / 0.14, 0, 1);
        mark.scale.set(2.2 - 1.2 * pop);
        mark.alpha = slam < 0.3 ? slam / 0.3 : 1;
      } else {
        stampTool.y = geo.yFront + 64 - (lit ? Math.abs(Math.sin(t * 3)) * 4 : 0);
        mark.visible = false;
      }
    });
    kit.set.setPending = (count) => {
      if (count === pending) return;
      pending = count;
      drawPapers();
      const next = String(count);
      if (badgeText.text !== next) badgeText.text = next;
    };
    kit.set.slamStamp = () => {
      slam = 0.9;
    };
  }

  /* ── 配电箱（电表）：指针随 token 用量摆，涡轮转 ── */
  {
    const { cx, by } = POWER;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 5, by + 2, 108, 10, 0.2);
    const geo = block(g, cx, by, 188, 92, 44, 0x5d6a7a, undefined, 12);
    g.circle(cx - 50, geo.yFront + 50, 31).fill(0xfffdf5).stroke({ width: 3, color: INK });
    for (let i = 0; i <= 6; i++) {
      const a = Math.PI * (0.8 + (i / 6) * 1.4);
      g.moveTo(cx - 50 + Math.cos(a) * 22, geo.yFront + 50 + Math.sin(a) * 22).lineTo(cx - 50 + Math.cos(a) * 27, geo.yFront + 50 + Math.sin(a) * 27).stroke({ width: 2, color: INK });
    }
    g.poly([cx + 18, geo.yFront + 26, cx, geo.yFront + 52, cx + 12, geo.yFront + 52, cx + 4, geo.yFront + 78, cx + 26, geo.yFront + 44, cx + 14, geo.yFront + 44, cx + 22, geo.yFront + 26]).fill(0xffd166).stroke({ width: 2.5, color: INK, join: 'round' });
    g.roundRect(cx + 46, geo.yFront + 30, 30, 14, 7).fill(0x2f3b4a).stroke({ width: 2, color: INK });
    g.circle(cx + 68, geo.yFront + 37, 4.5).fill(0x7ee2a8);
    g.roundRect(cx + 46, geo.yFront + 54, 30, 14, 7).fill(0x2f3b4a).stroke({ width: 2, color: INK });
    g.circle(cx + 54, geo.yFront + 61, 4.5).fill(0x7ee2a8);
    // 烟囱
    g.roundRect(cx - 76, geo.yTop - 28, 22, 46, 4).fill(0x7c8794).stroke({ width: 2.5, color: INK });
    g.roundRect(cx - 80, geo.yTop - 34, 30, 10, 4).fill(0x59636f).stroke({ width: 2.5, color: INK });
    g.circle(cx + 52, geo.yTop + 22, 23).fill(0x2f3b4a).stroke({ width: 3, color: INK });
    g.cacheAsTexture(true);
    const needle = new Graphics();
    needle.moveTo(0, 2).lineTo(0, -22).stroke({ width: 3, color: 0xe05d75, cap: 'round' });
    needle.circle(0, 0, 4).fill(INK);
    needle.position.set(cx - 50, geo.yFront + 50);
    const turbine = new Container();
    for (let i = 0; i < 3; i++) {
      const blade = new Graphics();
      blade.roundRect(-4, -20, 8, 19, 4).fill({ color: 0xffffff, alpha: 0.85 });
      blade.rotation = (i / 3) * Math.PI * 2;
      turbine.addChild(blade);
    }
    const hubCap = new Graphics();
    hubCap.circle(0, 0, 5).fill(0xffd166).stroke({ width: 2, color: INK });
    turbine.addChild(hubCap);
    turbine.position.set(cx + 52, geo.yTop + 22);
    node.addChild(g, needle, turbine, plate('配电箱 · 电表', cx - 10, geo.yTop - 8, { size: 12 }));
    clickable(node, cx, by, [cx - 98, geo.yTop - 40, 196, 180], '配电箱 · 配置与检修', kit.hooks);
    kit.tap(node, 'config');
    kit.view.addChild(node);
    let rate = 0;
    let smoke = 0;
    kit.ticks.push((dt, t) => {
      needle.rotation = 2.2 - rate * 3.6 + Math.sin(t * 9) * 0.04 * (0.3 + rate);
      turbine.rotation += (0.8 + rate * 9) * dt;
      smoke -= dt;
      if (smoke <= 0) {
        smoke = 0.55 - rate * 0.3;
        kit.hooks.puff(cx - 65, geo.yTop - 38);
      }
    });
    kit.set.setTokens = (next) => {
      rate = clamp(next, 0, 1);
    };
  }

  /* ── 看门狗 ── */
  {
    const { cx, by } = DOGHOUSE;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 3, by + 2, 52, 8, 0.2);
    block(g, cx, by, 88, 46, 30, 0xc9705c, 0xe08a76, 10);
    g.moveTo(cx - 21, by - 1).lineTo(cx - 21, by - 24).arcTo(cx - 21, by - 42, cx, by - 42, 19).arcTo(cx + 21, by - 42, cx + 21, by - 24, 19).lineTo(cx + 21, by - 1).closePath().fill(0x2f3b4a).stroke({ width: 2.5, color: INK });
    g.cacheAsTexture(true);
    const dog = new Container();
    const dg = new Graphics();
    dg.ellipse(-12, -10, 5, 9).fill(0x8a5a34).stroke({ width: 2, color: INK });
    dg.ellipse(12, -10, 5, 9).fill(0x8a5a34).stroke({ width: 2, color: INK });
    dg.circle(0, 0, 14).fill(0xb9824f).stroke({ width: 2.5, color: INK });
    dg.ellipse(0, 5, 7, 5).fill(0xe8c9a0);
    dg.circle(-5, -3, 2.6).fill(INK);
    dg.circle(5, -3, 2.6).fill(INK);
    dg.ellipse(0, 3, 3, 2.2).fill(INK);
    const mouth = new Graphics();
    mouth.ellipse(0, 9, 3.5, 3).fill(0xe05d75);
    dog.addChild(dg, mouth);
    dog.position.set(cx, by - 18);
    const woof: Bubble = bubble('汪!', 12, { bg: 0xfffdf5 });
    woof.view.position.set(cx + 30, by - 58);
    woof.view.visible = false;
    node.addChild(g, dog, woof.view, plate('看门狗', cx, by - 90, { size: 11 }));
    clickable(node, cx, by, [cx - 48, by - 104, 96, 108], '看门狗 · 投递超时', kit.hooks);
    kit.tap(node, 'watchdog');
    kit.view.addChild(node);
    let hits = 0;
    let bark = 0;
    kit.ticks.push((dt, t) => {
      const alert = hits > 0;
      bark = alert ? (bark + dt) % 2.6 : 0;
      const jumping = alert && bark < 0.5;
      dog.y = by - 18 - (jumping ? Math.abs(Math.sin(bark * Math.PI * 4)) * 7 : Math.sin(t * 2.2) * 1.2);
      mouth.visible = jumping;
      woof.view.visible = alert && bark < 1.3;
      woof.view.scale.set(jumping ? 1.1 : 1);
    });
    kit.set.setWatchdog = (count) => {
      hits = count;
    };
  }

  /* ── 仓库（归档）── */
  {
    const { cx, by } = STORE;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 5, by + 3, 124, 11, 0.2);
    const geo = block(g, cx, by, 216, 98, 52, 0xb9a27a, undefined, 12);
    g.roundRect(cx - 68, by - 84, 136, 84, 6).fill(0x2f3b4a).stroke({ width: 3, color: INK });
    g.roundRect(cx - 68, by - 84, 136, 9, 3).fill(0xf2c14e);
    g.roundRect(cx + 78, by - 72, 22, 24, 5).fill(0xbfe6f5).stroke({ width: 2.5, color: INK });
    g.moveTo(geo.x0 + 14, geo.yTop + 26).lineTo(geo.x1 - 14, geo.yTop + 26).stroke({ width: 2, color: INK, alpha: 0.18 });
    g.cacheAsTexture(true);
    const signBg = new Graphics();
    signBg.roundRect(cx - 62, geo.yTop - 22, 124, 28, 14).fill(0xfffdf5).stroke({ width: 2.5, color: INK });
    const signText = centered('仓库 · 归档', 12);
    signText.position.set(cx, geo.yTop - 8);
    node.addChild(g, signBg, signText);
    clickable(node, cx, by, [cx - 112, geo.yTop - 26, 224, 178], '仓库 · 已归档的工单', kit.hooks);
    kit.tap(node, 'ship');
    kit.view.addChild(node);
    kit.set.setStoreCount = (count) => {
      const next = count > 0 ? `仓库 · 归档 ${count}` : '仓库 · 归档';
      if (signText.text !== next) signText.text = next;
    };
  }

  /* ── 出货带尽头的托盘 ── */
  {
    const { cx, by } = PALLET;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 3, by + 2, 44, 7, 0.2);
    g.roundRect(cx - 38, by - 16, 76, 16, 3).fill(0xc9a27a).stroke({ width: 2.5, color: INK });
    for (const x of [cx - 24, cx, cx + 24]) g.roundRect(x - 3, by - 13, 6, 10, 1.5).fill(0x8a6a4a);
    block(g, cx - 14, by - 16, 36, 22, 12, 0xd9b23a, undefined, 5);
    block(g, cx + 18, by - 16, 30, 18, 11, 0x57b8c4, undefined, 5);
    g.cacheAsTexture(true);
    node.addChild(g, plate('出货带 · 交付物', cx - 20, by - 74, { size: 11 }));
    clickable(node, cx, by, [cx - 66, by - 92, 132, 98], '出货带 · 全部交付物', kit.hooks);
    kit.tap(node, 'dlv');
    kit.view.addChild(node);
  }

}
