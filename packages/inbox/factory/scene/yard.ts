/**
 * 园圃 · 基础设施区（页面顶部一排，从左到右）:看台（工头猫头鹰在台上踱步,台角信箱=签字台）·
 * 电报风铃 · 巡检犬（沿步道走来走去）· 仓库（红谷仓,归档）。
 * 投放口与签字台随园圃化退役（新工单从天而降,审批在看台信箱）。
 */
import { Container, Graphics, Rectangle } from 'pixi.js';
import { INK, block, bubble, centered, plate, shade, softShadow, type Bubble } from './art';
import { clickable, type Kit } from './kit';
import { MAILBOX, SPEAKER, STORE, TOWER } from './layout';

export function buildYard(kit: Kit): void {
  /* ── 看台（工头猫头鹰在台上来回踱步，owner 2026-12-12「树屋不像,改看台;
      形态即状态:工作=踱步冒…,休息=闭眼打盹 zZ,有未读=举!」）── */
  {
    const { cx, by } = TOWER;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 6, by + 2, 92, 11, 0.2);
    // 台面（架高木平台:前檐板 + 顶面）
    const geo = block(g, cx, 190, 150, 16, 22, 0xc9a27a, 0xd9b98a, 10);
    for (const yy of [geo.yTop + 7, geo.yTop + 13]) g.moveTo(cx - 62, yy).lineTo(cx + 62, yy).stroke({ width: 1.5, color: 0xb8966c, alpha: 0.9 });
    // 四条台腿 + 横撑
    for (const lx of [cx - 64, cx - 30, cx + 30, cx + 64]) g.roundRect(lx - 5, 190, 10, 72, 4).fill(shade(0xc9a27a, -0.28)).stroke({ width: 2.2, color: INK });
    g.roundRect(cx - 70, 226, 140, 6, 3).fill(shade(0xc9a27a, -0.34)).stroke({ width: 2, color: INK });
    // 台前台阶（右侧两级）
    g.roundRect(cx + 22, 214, 46, 24, 5).fill(0xd9b98a).stroke({ width: 2.4, color: INK });
    g.roundRect(cx + 22, 238, 46, 24, 5).fill(0xc9a27a).stroke({ width: 2.4, color: INK });
    // 后沿栏杆（猫头鹰在栏前踱步）
    for (const rx of [cx - 62, cx - 20, cx + 20, cx + 62]) g.roundRect(rx - 2.5, 126, 5, 28, 2.5).fill(shade(0xc9a27a, -0.12)).stroke({ width: 2, color: INK });
    g.roundRect(cx - 70, 124, 140, 7, 3.5).fill(0xc9a27a).stroke({ width: 2.2, color: INK });
    g.roundRect(cx - 70, 140, 140, 5, 2.5).fill(0xd9b98a).stroke({ width: 1.8, color: INK, alpha: 0.9 });
    // 台脚的灌木
    const shrubs = new Graphics();
    shrubs.circle(cx - 74, by - 4, 10).fill(0x6fbf5a).stroke({ width: 2.2, color: INK });
    shrubs.circle(cx - 66, by - 10, 8).fill(0x5ea24e).stroke({ width: 2.2, color: INK });
    shrubs.circle(cx + 74, by - 4, 9).fill(0x6fbf5a).stroke({ width: 2.2, color: INK });
    g.cacheAsTexture(true);
    node.addChild(g, kit.owlSlot, shrubs, plate('看台', cx, 206, { size: 11 }));
    clickable(node, cx, by, [cx - 92, 96, 184, 174], '工头猫头鹰 · 厂长热线', kit.hooks);
    kit.tap(node, 'foreman');
    kit.view.addChild(node);
  }

  /* ── 电报风铃（来报铃响,园圃味）── */
  {
    const { cx, by } = SPEAKER;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 3, by + 2, 26, 6, 0.2);
    g.roundRect(cx - 17, by - 12, 34, 12, 4).fill(0x85653e).stroke({ width: 2.5, color: INK });
    g.roundRect(cx - 4, 150, 8, 102, 3).fill(0x9c7a4e).stroke({ width: 2.5, color: INK });
    // 横梁 + 三只铜铃（园圃风铃,来报就晃出声浪）
    g.roundRect(cx - 46, 154, 92, 7, 3.5).fill(0x8a6a4a).stroke({ width: 2.5, color: INK });
    for (const bx of [cx - 28, cx, cx + 28]) {
      g.moveTo(bx, 161).lineTo(bx, 170).stroke({ width: 2, color: INK });
      g.moveTo(bx - 9, 184).arcTo(bx - 9, 170, bx, 170, 9).arcTo(bx + 9, 170, bx + 9, 184, 9).closePath().fill(0xffd166).stroke({ width: 2.5, color: INK, join: 'round' });
      g.circle(bx, 186, 2.2).fill(0x8a6a4a).stroke({ width: 1.5, color: INK });
    }
    g.cacheAsTexture(true);
    const rings = new Graphics();
    node.addChild(g, rings, plate('电报', cx, 224, { size: 11 }));
    clickable(node, cx, by, [cx - 52, 138, 104, 126], '电报 · 事件轨迹', kit.hooks);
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
          rings.moveTo(cx + side * 46 + Math.cos(a0) * r, 172 + Math.sin(a0) * r).arc(cx + side * 46, 172, r, a0, a0 + 1.2).stroke({ width: 3, color: 0xe8833a, alpha, cap: 'round' });
        }
      }
    });
    kit.set.pulseSpeaker = () => {
      pulse = 2.4;
    };
  }

  /* ── 信箱（签字台退役,功能搬上看台,owner 2026-12-12「看台上有一个信箱,就是签字台的作用」）:
      待批件越多投递旗立得越高、投信口探出的信封越多;厂长批示完（盖章事件）信箱晃一下 ── */
  {
    const { cx, by } = MAILBOX;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 2, by + 2, 18, 5, 0.18);
    // 木柱（立在看台台面右角）
    g.roundRect(cx - 3, by - 46, 6, 46, 2).fill(0x8a6a4a).stroke({ width: 2, color: INK });
    // 信箱体（浅木 + 红顶）
    g.roundRect(cx - 16, by - 74, 32, 30, 5).fill(0xf7ecd2).stroke({ width: 2.6, color: INK });
    g.roundRect(cx - 16, by - 74, 32, 10, 5).fill(0xc9705c).stroke({ width: 2, color: INK });
    // 投信口 + 小门
    g.roundRect(cx - 10, by - 58, 15, 4, 2).fill(0x2f3b4a);
    g.roundRect(cx + 4, by - 52, 10, 14, 2).stroke({ width: 1.8, color: INK });
    g.cacheAsTexture(true);
    // 口里探出的信封（有待批才有,最多三封）
    const letters = new Graphics();
    // 投递旗（有待批立起,批示完垂下;盖章时晃两下）
    const flagArm = new Container();
    const flagG = new Graphics();
    flagG.moveTo(0, 0).lineTo(14, -4).lineTo(14, 8).closePath().fill(0xe05d75).stroke({ width: 2, color: INK, join: 'round' });
    flagArm.addChild(flagG);
    flagArm.position.set(cx + 14, by - 66);
    flagArm.rotation = 1.15;
    // 待批计数徽章（红圈白字,挂在箱体右上角;老签字台的数字角标搬过来）
    const badge = new Container();
    const badgeBg = new Graphics();
    badgeBg.circle(0, 0, 12).fill(0xe05d75).stroke({ width: 2.5, color: INK });
    const badgeText = centered('0', 12, { color: 0xffffff, weight: '800' });
    badge.addChild(badgeBg, badgeText);
    badge.position.set(cx + 22, by - 76);
    badge.visible = false;
    node.addChild(g, letters, flagArm, badge);
    clickable(node, cx, by - 40, [cx - 20, by - 78, 40, 76], '信箱 · 要主人动手的事都在这', kit.hooks);
    kit.tap(node, 'mailbox');
    kit.view.addChild(node);
    let pending = 0;
    let wiggle = 0;
    const drawLetters = (): void => {
      letters.clear();
      const n = Math.min(pending, 3);
      for (let i = 0; i < n; i++) {
        letters.roundRect(cx - 8 + i * 2, by - 61 - i * 4, 14, 9, 2).fill(0xfffdf5).stroke({ width: 1.6, color: INK });
        letters.moveTo(cx - 8 + i * 2, by - 61 - i * 4).lineTo(cx - 1 + i * 2, by - 56 - i * 4).lineTo(cx + 6 + i * 2, by - 61 - i * 4).stroke({ width: 1.2, color: INK, alpha: 0.8 });
      }
    };
    drawLetters();
    kit.ticks.push((dt, t) => {
      const want = pending > 0 ? -0.15 : 1.15;
      flagArm.rotation += (want - flagArm.rotation) * (1 - Math.exp(-8 * dt));
      if (wiggle > 0) {
        wiggle = Math.max(0, wiggle - dt);
        flagArm.rotation += Math.sin(wiggle * 30) * 0.35 * wiggle;
      }
      badge.visible = pending > 0;
      badge.scale.set(pending > 0 ? 1 + Math.abs(Math.sin(t * 4)) * 0.12 : 1);
    });
    kit.set.setPending = (count) => {
      if (count === pending) return;
      pending = count;
      drawLetters();
      const next = String(count);
      if (badgeText.text !== next) badgeText.text = next;
    };
    kit.set.slamStamp = () => {
      wiggle = 0.6;
    };
  }

  /* ── 看门狗（owner 2026-12-12「不要在窝中,在场地中走来走去,像在巡检」;
      2026-12-13「路线与仓库底部同一水平线;画可爱点」）: Q 版小狗沿仓库门前那线来回巡逻,
      hover 停步,点击开投递超时面板;有超时件就边蹦边吠 ── */
  {
    const node = new Container();
    const figure = new Container();
    // 小猪佩奇画风（owner 2026-12-13「做成小猪佩奇的画风」+「色调和猫头鹰差不多,
    // 身体肚子区分开,最好有熊猫眼」）:平涂无描边,毛色用猫头鹰同款棕系,
    // 肚皮奶白区分,眼睛带深色熊猫眼圈。
    const FUR = 0x8a6a4a;        // 猫头鹰同款身毛棕
    const FUR_DARK = 0x6b5236;   // 耳朵/远腿深一档
    // 火柴腿（绕胯做钟摆,前后反相）
    const legF = new Graphics();
    legF.moveTo(0, 0).lineTo(0, 14).stroke({ width: 3.5, color: FUR, cap: 'round' });
    legF.position.set(8, -11);
    const legB = new Graphics();
    legB.moveTo(0, 0).lineTo(0, 14).stroke({ width: 3.5, color: FUR_DARK, cap: 'round' });
    legB.position.set(-8, -11);
    // 平涂身体（奶白肚皮区分）+ 细线尾巴 + 红项圈
    const body = new Graphics();
    body.ellipse(0, -17, 15, 10).fill(FUR);
    body.ellipse(3, -13, 8, 5).fill(0xdcc09a);
    body.moveTo(-14, -21).quadraticCurveTo(-23, -25, -19, -32).stroke({ width: 3, color: FUR, cap: 'round' });
    body.roundRect(6, -27, 5, 11, 2).fill(0xe05d75);
    // 大头组（椭圆头 + 顶上两只垂耳 + 奶白口吻 + 熊猫眼圈）
    const head = new Container();
    const hg = new Graphics();
    hg.ellipse(11, -34, 14, 11).fill(FUR);
    hg.ellipse(4, -44, 4.5, 8).fill(FUR_DARK);
    hg.ellipse(14, -45, 4.5, 8).fill(FUR_DARK);
    hg.ellipse(26, -31, 8.5, 5.5).fill(0xdcc09a);
    hg.circle(26, -32, 1.3).fill(0x8a5a34);
    hg.circle(29.5, -30.5, 1.3).fill(0x8a5a34);
    // 圆框眼镜（owner 2026-12-13「给狗狗戴一副眼镜」）:淡蓝镜片 + 鼻梁架 + 两条镜腿
    hg.circle(13.5, -38, 3.4).fill({ color: 0xbfe6f5, alpha: 0.4 }).stroke({ width: 1.6, color: 0x2b3440 });
    hg.circle(20.5, -38, 3.4).fill({ color: 0xbfe6f5, alpha: 0.4 }).stroke({ width: 1.6, color: 0x2b3440 });
    hg.moveTo(16.9, -38).lineTo(17.1, -38).stroke({ width: 1.6, color: 0x2b3440 });
    hg.moveTo(10.1, -38).lineTo(6, -36).stroke({ width: 1.6, color: 0x2b3440, cap: 'round' });
    hg.moveTo(23.9, -38).lineTo(27, -36).stroke({ width: 1.6, color: 0x2b3440, cap: 'round' });
    // 眼珠单独一层（tick 每帧重画:瞟向/眨眼/瞪大,owner 2026-12-13「眼睛要灵动」）
    const eyes = new Graphics();
    head.addChild(hg, eyes);
    const woof: Bubble = bubble('汪!', 12, { bg: 0xfffdf5 });
    woof.view.position.set(36, -56);
    woof.view.visible = false;
    figure.addChild(legB, legF, body, head);
    node.addChild(figure, woof.view);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = new Rectangle(-30, -50, 70, 56);
    let paused = false;
    node.on('pointerover', () => {
      paused = true;
      kit.hooks.tip(node, '看门狗 · 投递超时');
    });
    node.on('pointerout', () => {
      paused = false;
      kit.hooks.tip(node, null);
    });
    kit.tap(node, 'watchdog');
    kit.view.addChild(node);
    // 巡逻线:电报风铃 ↔ 仓库之间的草地,水平居中,高度与仓库底部同一水平线（火柴腿脚底贴线）。
    const PATROL_MIN = SPEAKER.cx + 30;
    const PATROL_MAX = STORE.cx - 30;
    const PATROL_Y = STORE.by - 3;
    let px = (PATROL_MIN + PATROL_MAX) / 2;
    let dir = 1;
    let hits = 0;
    let bark = 0;
    node.position.set(px, PATROL_Y);
    kit.ticks.push((dt, t) => {
      const alert = hits > 0;
      if (!paused) {
        px += dir * 62 * dt;
        if (px > PATROL_MAX) {
          px = PATROL_MAX;
          dir = -1;
        }
        if (px < PATROL_MIN) {
          px = PATROL_MIN;
          dir = 1;
        }
        node.x = px;
        figure.scale.x = dir;
        // 佩奇步:火柴腿前后钟摆 + 大头一点一点 + 身子微摇
        const stride = Math.sin(t * 10);
        legF.rotation = stride * 0.55;
        legB.rotation = -stride * 0.55;
        head.y = Math.abs(stride) * 1.4;
        figure.rotation = Math.sin(t * 10) * 0.035;
      }
      bark = alert ? (bark + dt) % 2.6 : 0;
      const jumping = alert && bark < 0.5;
      node.y = PATROL_Y - (jumping ? Math.abs(Math.sin(bark * Math.PI * 4)) * 10 : 0);
      woof.view.visible = alert && bark < 1.3;
      woof.view.scale.set(jumping ? 1.1 : 1);
      // 灵动眼（owner 2026-12-13「眼睛无神」）:大眼珠+高光,瞟向行进方向,偶尔瞟别处,
      // 定时眨一下;有超时件时瞪大盯着。
      eyes.clear();
      const blink = (t * 0.37 + 0.2) % 1 < 0.055;
      const gaze = alert ? 1.2 : Math.sin(t * 0.55) * 1.2;
      const r = hits > 0 ? 2.3 : 1.8;
      for (const ex of [13.5, 20.5]) {
        if (blink) {
          eyes.moveTo(ex - 1.8, -38).lineTo(ex + 1.8, -38).stroke({ width: 1.4, color: 0x2b3440, cap: 'round' });
        } else {
          eyes.circle(ex + gaze, -38 + Math.sin(t * 0.9) * 0.4, r).fill(0x2b3440);
          eyes.circle(ex + gaze - 0.6, -38.8, 0.7).fill(0xffffff);
        }
      }
    });
    kit.set.setWatchdog = (count) => {
      hits = count;
    };
  }

  /* ── 仓库（owner 2026-12-13「改成看台风格的框架结构」）:架空木仓——四腿+横撑撑起
      仓身,单坡棚顶,侧边小台阶;归档计数挂棚前招牌,里面不堆木牌 ── */
  {
    const { cx, by } = STORE;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 5, by + 3, 96, 10, 0.2);
    // 四条仓腿 + 横撑（与看台同族配色）
    for (const lx of [cx - 64, cx - 30, cx + 30, cx + 64]) g.roundRect(lx - 5, 190, 10, 72, 4).fill(shade(0xc9a27a, -0.28)).stroke({ width: 2.2, color: INK });
    g.roundRect(cx - 70, 226, 140, 6, 3).fill(shade(0xc9a27a, -0.34)).stroke({ width: 2, color: INK });
    // 仓身（架高的储物柜体）
    const geo = block(g, cx, 190, 150, 56, 22, 0xc9a27a, 0xd9b98a, 8);
    // 柜门
    g.roundRect(cx - 22, 142, 44, 48, 4).fill(0x6b5236).stroke({ width: 2.5, color: INK });
    g.circle(cx + 12, 168, 2.5).fill(0xffd166);
    // 侧边小台阶（两级,与看台同款）
    g.roundRect(cx - 68, 214, 46, 24, 5).fill(0xd9b98a).stroke({ width: 2.4, color: INK });
    g.roundRect(cx - 68, 238, 46, 24, 5).fill(0xc9a27a).stroke({ width: 2.4, color: INK });
    // 单坡棚顶（厚木板）
    g.roundRect(geo.x0 - 12, geo.yTop - 18, 174, 13, 6).fill(0x85653e).stroke({ width: 3, color: INK });
    // 门口的干草垛
    for (const [hx, hy, hs] of [[cx + 86, by - 16, 1], [cx + 112, by - 8, 0.7]] as const) {
      g.roundRect(hx - 16 * hs, hy - 14 * hs, 32 * hs, 14 * hs, 6 * hs).fill(0xe8c95a).stroke({ width: 2, color: INK });
      g.moveTo(hx - 16 * hs, hy - 7 * hs).lineTo(hx + 16 * hs, hy - 7 * hs).stroke({ width: 1.6, color: 0xc9a227, alpha: 0.9 });
    }
    g.cacheAsTexture(true);
    // 招牌挂柜檐下
    const signBg = new Graphics();
    signBg.roundRect(cx - 62, geo.yTop - 4, 124, 28, 14).fill(0xfffdf5).stroke({ width: 2.5, color: INK });
    const signText = centered('仓库 · 归档', 12);
    signText.position.set(cx, geo.yTop + 10);
    node.addChild(g, signBg, signText);
    clickable(node, cx, by, [cx - 90, geo.yTop - 24, 180, 220], '仓库 · 已归档的工单', kit.hooks);
    kit.tap(node, 'ship');
    kit.view.addChild(node);
    kit.set.setStoreCount = (count) => {
      const next = count > 0 ? `仓库 · 归档 ${count}` : '仓库 · 归档';
      if (signText.text !== next) signText.text = next;
    };
  }

}
