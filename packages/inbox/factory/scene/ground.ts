/**
 * 数字化工厂 · 地面固定建筑：投放口——桌阵左上的「入口闸机」，
 * 新工单从这里掉下来落到自己坑位的桌上（owner 2026-12-11 坑位广场定稿）。
 * 出货平台与卡车随「完工留桌」退役：完工的单桌上盖章庆祝，归档才飞仓库。
 */
import { Container, Graphics } from 'pixi.js';
import { INK, block, plate, softShadow } from './art';
import { clickable, type Kit } from './kit';
import { INTAKE } from './layout';

export function createGround(kit: Kit): void {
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
