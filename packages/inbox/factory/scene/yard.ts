/**
 * 猫头鹰重工 2D · 青青草原基础设施区（简化版，owner 2026-12-16「线条太多→简单干爽」）：
 * 看台（叶环圆窗 + 暖木台 + 花灯）· 电报（木杆三铃 + 小花箱）· 看门狗（金毛眼镜犬）·
 * 仓库（奶油墙 + 珊瑚圆瓦顶 + 南瓜）。全部大色块 + 单一柔棕描边，去掉内部碎纹与装饰线。
 */
import { Container, Graphics, Rectangle } from 'pixi.js';
import {
  BUTTER,
  BUTTER_DARK,
  CREAM,
  INK,
  LEAF,
  LEAF_DARK,
  LEAF_LIGHT,
  SKY_BLUE,
  TOMATO,
  WATER_LIGHT,
  WOOD,
  WOOD_DARK,
  WOOD_LIGHT,
  bubble,
  centered,
  plate,
  softShadow,
  unionCircles,
  type Bubble,
} from './art';
import { clickable, type Kit } from './kit';
import { SPEAKER, STORE, TOWER } from './layout';

/** 简笔花丛：两团叶子 + 一朵小花。 */
function clump(g: Graphics, x: number, y: number, s = 1): void {
  unionCircles(g, [[x - 9 * s, y - 6 * s, 9 * s], [x + 9 * s, y - 6 * s, 9 * s], [x, y - 13 * s, 10 * s]], LEAF, { width: 2 });
  g.circle(x, y - 15 * s, 3.4 * s).fill(CREAM);
  g.circle(x, y - 15 * s, 1.4 * s).fill(BUTTER);
}

/** 小圆灯。 */
function lamp(g: Graphics, x: number, y: number, s = 1): void {
  g.moveTo(x, y - 13 * s).lineTo(x, y - 8 * s).stroke({ width: 1.8, color: WOOD_DARK });
  g.ellipse(x - 4 * s, y - 10 * s, 4 * s, 2.2 * s).fill(LEAF_LIGHT);
  g.circle(x, y, 8 * s).fill(CREAM).stroke({ width: 2, color: INK });
  g.circle(x, y, 3.8 * s).fill(BUTTER);
}

function pumpkin(g: Graphics, x: number, y: number, s = 1): void {
  g.ellipse(x, y - 6 * s, 9 * s, 7 * s).fill(TOMATO).stroke({ width: 2, color: INK });
  g.moveTo(x, y - 13 * s).lineTo(x + 3 * s, y - 17 * s).stroke({ width: 2.2, color: LEAF_DARK, cap: 'round' });
}

export function buildYard(kit: Kit): void {
  /* ── 看台：叶环圆窗 + 暖木台 + 花灯 ── */
  {
    const { cx, by } = TOWER;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 4, by + 2, 96, 11, 0.16);

    // 叶环（三团大叶）
    unionCircles(g, [[cx - 42, 108, 26], [cx, 88, 30], [cx + 42, 108, 26]], LEAF, { width: 2.2 });
    // 圆窗（奶油外圈 + 浅蓝内窗）
    g.circle(cx, 132, 54).fill(CREAM).stroke({ width: 2.5, color: INK });
    g.circle(cx, 132, 44).fill(WATER_LIGHT);
    // 两侧木柱 + 顶梁
    g.roundRect(cx - 76, 134, 8, 56, 4).fill(WOOD).stroke({ width: 2.2, color: INK });
    g.roundRect(cx + 68, 134, 8, 56, 4).fill(WOOD).stroke({ width: 2.2, color: INK });
    g.roundRect(cx - 86, 124, 172, 9, 4.5).fill(WOOD).stroke({ width: 2.3, color: INK });
    // 三面小彩旗
    for (const [fx, col] of [[cx - 28, SKY_BLUE], [cx, BUTTER], [cx + 28, TOMATO]] as const) {
      g.poly([fx - 7, 133, fx + 7, 133, fx, 145]).fill(col).stroke({ width: 1.5, color: INK, join: 'round' });
    }
    // 两侧小花灯
    lamp(g, cx - 82, 152, 0.9);
    lamp(g, cx + 82, 152, 0.9);
    // 台面 + 围板
    g.roundRect(cx - 82, 152, 164, 22, 8).fill(WOOD_LIGHT).stroke({ width: 2.5, color: INK });
    g.roundRect(cx - 82, 172, 164, 22, 6).fill(WOOD).stroke({ width: 2.5, color: INK });
    // 四条台腿 + 横撑
    for (const lx of [cx - 62, cx + 62]) g.roundRect(lx - 4.5, 194, 9, 62, 4).fill(WOOD).stroke({ width: 2.2, color: INK });
    for (const lx of [cx - 28, cx + 28]) g.roundRect(lx - 4, 194, 8, 62, 4).fill(WOOD_DARK).stroke({ width: 2, color: INK });
    g.roundRect(cx - 68, 224, 136, 7, 3.5).fill(WOOD_DARK).stroke({ width: 2.1, color: INK });
    // 右侧两级台阶
    g.roundRect(cx + 24, 212, 46, 26, 7).fill(CREAM).stroke({ width: 2.3, color: INK });
    g.roundRect(cx + 24, 238, 46, 24, 7).fill(WOOD_LIGHT).stroke({ width: 2.3, color: INK });
    // 台脚花草
    clump(g, cx - 82, by - 4, 0.8);
    clump(g, cx + 82, by - 4, 0.8);
    g.cacheAsTexture(true);

    node.addChild(g, kit.owlSlot, plate('看台', cx, 206, { size: 11 }));
    clickable(node, cx, by, [cx - 96, 66, 192, 200], '工头猫头鹰 · 厂长热线', kit.hooks);
    kit.tap(node, 'foreman');
    kit.view.addChild(node);
  }

  /* ── 电报：木杆三铃 + 小花箱 ── */
  {
    const { cx, by } = SPEAKER;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 3, by + 2, 26, 6, 0.16);
    // 花箱底座
    g.roundRect(cx - 22, by - 15, 44, 15, 5).fill(WOOD).stroke({ width: 2.3, color: INK });
    unionCircles(g, [[cx - 9, by - 18, 7], [cx + 9, by - 18, 7]], LEAF, { width: 1.8 });
    g.circle(cx, by - 22, 2.8).fill(CREAM);
    g.circle(cx, by - 22, 1.1).fill(BUTTER);
    // 木杆
    g.roundRect(cx - 4.5, 152, 9, 100, 4).fill(WOOD).stroke({ width: 2.3, color: INK });
    // 杆顶两片叶
    g.ellipse(cx - 7, 147, 8, 4).fill(LEAF_LIGHT).stroke({ width: 1.5, color: INK });
    g.ellipse(cx + 7, 147, 8, 4).fill(LEAF).stroke({ width: 1.5, color: INK });
    // 横梁
    g.roundRect(cx - 48, 156, 96, 9, 4.5).fill(WOOD_DARK).stroke({ width: 2.3, color: INK });
    // 三只黄铜铃（简笔）
    for (const bx of [cx - 30, cx, cx + 30]) {
      g.moveTo(bx, 165).lineTo(bx, 174).stroke({ width: 1.8, color: WOOD_DARK });
      g.moveTo(bx - 9, 191).arcTo(bx - 9, 174, bx, 174, 9).arcTo(bx + 9, 174, bx + 9, 191, 9).closePath()
        .fill(BUTTER).stroke({ width: 2.2, color: INK, join: 'round' });
      g.circle(bx, 194, 2.8).fill(WOOD_DARK);
    }
    g.cacheAsTexture(true);
    const rings = new Graphics();
    node.addChild(g, rings, plate('电报', cx, 228, { size: 11 }));
    clickable(node, cx, by, [cx - 56, 116, 112, 148], '电报 · 事件轨迹', kit.hooks);
    kit.tap(node, 'trace');
    kit.view.addChild(node);
    let pulse = 0;
    kit.ticks.push((dt, t) => {
      pulse = Math.max(0, pulse - dt);
      rings.clear();
      if (pulse <= 0) return;
      const strength = Math.min(1, pulse / 0.6);
      for (const side of [-1, 1]) {
        for (let k = 0; k < 2; k++) {
          const r = 20 + ((t * 40 + k * 20) % 42);
          const alpha = strength * (1 - (r - 20) / 42) * 0.75;
          const a0 = side > 0 ? -0.55 : Math.PI - 0.55;
          rings.moveTo(cx + side * 48 + Math.cos(a0) * r, 182 + Math.sin(a0) * r)
            .arc(cx + side * 48, 182, r, a0, a0 + 1.1)
            .stroke({ width: 2.6, color: SKY_BLUE, alpha, cap: 'round' });
        }
      }
    });
    kit.set.pulseSpeaker = () => {
      pulse = 2.4;
    };
  }

  /* ── 看门狗（简笔金毛 + 圆眼镜） ── */
  {
    const node = new Container();
    const figure = new Container();
    const FUR = 0xeab65f;
    const FUR_DARK = 0xc08b48;
    const FUR_SHADOW = 0xa9753a;

    const shadow = new Graphics();
    shadow.ellipse(0, 4, 24, 6).fill({ color: 0x35532f, alpha: 0.18 });
    node.addChild(shadow);

    // 尾巴（简单卷尾）
    const tail = new Graphics();
    tail.moveTo(-12, -22).quadraticCurveTo(-26, -24, -22, -37).quadraticCurveTo(-13, -34, -9, -26).closePath()
      .fill(FUR_DARK).stroke({ width: 2.2, color: INK, join: 'round' });

    // 两条腿（各一个圆角条）
    const legB = new Graphics();
    legB.roundRect(-3.5, 0, 7, 16, 3.5).fill(FUR_DARK).stroke({ width: 2.1, color: INK });
    legB.position.set(-8, -13);
    const legF = new Graphics();
    legF.roundRect(-3.5, 0, 7, 16, 3.5).fill(FUR).stroke({ width: 2.1, color: INK });
    legF.position.set(9, -13);

    // 身体
    const body = new Graphics();
    body.ellipse(0, -21, 19, 11).fill(FUR).stroke({ width: 2.4, color: INK });
    body.ellipse(4, -17, 10, 5.5).fill(CREAM);
    body.roundRect(5, -30, 9, 6, 2.5).fill(TOMATO);
    body.circle(12, -24, 3.2).fill(BUTTER).stroke({ width: 1.6, color: INK });

    // 头
    const head = new Container();
    const hg = new Graphics();
    hg.ellipse(-8, -48, 5, 9).fill(FUR_SHADOW).stroke({ width: 2.2, color: INK });
    hg.ellipse(16, -50, 5, 9).fill(FUR_SHADOW).stroke({ width: 2.2, color: INK });
    hg.ellipse(3, -40, 17, 14).fill(FUR).stroke({ width: 2.4, color: INK });
    hg.ellipse(14, -33, 10, 7).fill(CREAM);
    hg.circle(22, -37, 3).fill(INK);
    hg.moveTo(20, -32).quadraticCurveTo(15, -27, 11, -31).stroke({ width: 2, color: INK, cap: 'round' });
    hg.ellipse(15, -29, 2.4, 1.8).fill(0xffa6a0);
    // 圆眼镜（两镜片 + 鼻梁）
    for (const ex of [-2.5, 7.5]) {
      hg.circle(ex, -40, 4.5).fill({ color: 0xcdeef9, alpha: 0.5 }).stroke({ width: 1.9, color: BUTTER_DARK });
    }
    hg.moveTo(2, -40).lineTo(3, -40).stroke({ width: 1.5, color: INK });
    const eyes = new Graphics();
    head.addChild(hg, eyes);

    const woof: Bubble = bubble('汪!', 12, { bg: BUTTER });
    woof.view.position.set(34, -62);
    woof.view.visible = false;
    figure.addChild(tail, legB, legF, body, head);
    node.addChild(figure, woof.view);
    node.scale.set(1.18);
    node.eventMode = 'static';
    node.cursor = 'pointer';
    node.hitArea = new Rectangle(-32, -62, 78, 72);
    node.on('pointerover', () => kit.hooks.tip(node, '看门狗 · 投递超时'));
    node.on('pointerout', () => kit.hooks.tip(node, null));
    kit.tap(node, 'watchdog');
    kit.view.addChild(node);
    const HOME_X = (SPEAKER.cx + STORE.cx) / 2;
    const HOME_Y = STORE.by - 1;
    let hits = 0;
    let bark = 0;
    node.position.set(HOME_X, HOME_Y);
    kit.ticks.push((dt, t) => {
      const alert = hits > 0;
      bark = alert ? (bark + dt) % 2.6 : 0;
      const jumping = alert && bark < 0.5;
      node.y = HOME_Y - (jumping ? Math.abs(Math.sin(bark * Math.PI * 4)) * 10 : Math.sin(t * 1.6) * 0.8);
      head.y = Math.sin(t * 1.6) * 0.8;
      woof.view.visible = alert && bark < 0.55;
      eyes.clear();
      const blink = (t * 0.37 + 0.2) % 1 < 0.055;
      const gaze = Math.sin(t * 0.4) * 0.9;
      const r = hits > 0 ? 2.3 : 1.8;
      for (const ex of [-2.5, 7.5]) {
        if (blink) {
          eyes.moveTo(ex - 2, -40).lineTo(ex + 2, -40).stroke({ width: 1.5, color: INK, cap: 'round' });
        } else {
          eyes.circle(ex + gaze, -40, r).fill(INK);
        }
      }
    });
    kit.set.setWatchdog = (count) => {
      hits = count;
    };
  }

  /* ── 仓库：奶油小屋 + 珊瑚圆瓦顶 + 南瓜 ── */
  {
    const { cx, by } = STORE;
    const node = new Container();
    const g = new Graphics();
    softShadow(g, cx + 4, by + 3, 96, 10, 0.16);

    // 两条侧腿 + 横撑（简化）
    for (const lx of [cx - 60, cx + 60]) g.roundRect(lx - 4.5, 196, 9, 62, 4).fill(WOOD).stroke({ width: 2.2, color: INK });
    for (const lx of [cx - 26, cx + 26]) g.roundRect(lx - 4, 196, 8, 62, 4).fill(WOOD_DARK).stroke({ width: 2, color: INK });
    g.roundRect(cx - 66, 224, 132, 7, 3.5).fill(WOOD_DARK).stroke({ width: 2.1, color: INK });

    // 仓身（奶油墙）
    g.roundRect(cx - 72, 150, 144, 48, 8).fill(CREAM).stroke({ width: 2.6, color: INK });
    // 两扇浅蓝窗（无窗棂线）
    for (const wx of [cx - 56, cx + 38]) {
      g.roundRect(wx, 160, 24, 24, 5).fill(WATER_LIGHT).stroke({ width: 2.1, color: INK });
    }
    // 圆顶木门
    g.roundRect(cx - 18, 160, 36, 38, 14).fill(WOOD).stroke({ width: 2.3, color: INK });
    g.circle(cx, 174, 5).fill(WATER_LIGHT).stroke({ width: 1.6, color: INK });
    g.circle(cx + 10, 184, 2).fill(BUTTER);

    // 圆瓦屋顶（单一色块 + 檐口）
    g.moveTo(cx - 96, 152)
      .quadraticCurveTo(cx - 88, 136, cx - 74, 130)
      .quadraticCurveTo(cx - 48, 102, cx - 24, 100)
      .lineTo(cx + 24, 100)
      .quadraticCurveTo(cx + 48, 102, cx + 74, 130)
      .quadraticCurveTo(cx + 88, 136, cx + 96, 152)
      .lineTo(cx - 96, 152)
      .closePath().fill(TOMATO).stroke({ width: 2.6, color: INK, join: 'round' });
    g.roundRect(cx - 78, 145, 156, 7, 3.5).fill(CREAM).stroke({ width: 2, color: INK });
    g.circle(cx, 114, 7).fill(CREAM).stroke({ width: 2, color: INK });

    // 台阶（两块）
    g.roundRect(cx - 66, 214, 44, 24, 7).fill(CREAM).stroke({ width: 2.3, color: INK });
    g.roundRect(cx - 66, 238, 44, 24, 7).fill(WOOD_LIGHT).stroke({ width: 2.3, color: INK });
    // 南瓜两只 + 一丛小花
    pumpkin(g, cx + 88, by - 6, 0.9);
    pumpkin(g, cx + 108, by - 4, 0.65);
    clump(g, cx - 82, by - 4, 0.78);
    g.cacheAsTexture(true);

    const sign = new Graphics();
    sign.roundRect(cx - 62, 124, 124, 26, 13).fill(CREAM).stroke({ width: 2.3, color: INK });
    const signText = centered('仓库 · 归档', 12, { color: WOOD_DARK, weight: '800' });
    signText.position.set(cx, 137);
    node.addChild(g, sign, signText);
    clickable(node, cx, by, [cx - 96, 88, 192, 180], '仓库 · 已归档的工单', kit.hooks);
    kit.tap(node, 'ship');
    kit.view.addChild(node);
    kit.set.setStoreCount = (count) => {
      const next = count > 0 ? `仓库 · 归档 ${count}` : '仓库 · 归档';
      if (signText.text !== next) signText.text = next;
    };
  }
}
