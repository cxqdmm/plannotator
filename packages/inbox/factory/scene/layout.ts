/**
 * 数字化工厂 · 场地坐标（世界单位 1600×900，镜头按窗口等比缩放）。
 * 画图、摆位、命中都从这里取数，改布局只动这一个文件。
 *
 *   y≈60–262  基础设施区（owner 2026-12-11「分两区:基础设施在上,工作区在下」）:
 *              从左到右 看台(含信箱) · 电报风铃 · …… · 仓库（红谷仓）。
 *              投放口与签字台随园圃化退役（新工单从天而降,审批在看台信箱）。
 *   y≈400–800  工作区：需求树圃（坑位制，标准 2×4=8 坑常驻，第 9 棵起第三排）。
 *              一棵树 = 一张在線工单，树圃按读书序落坑、离场补洞；
 *              位置不承载含义，阶段看旗杆上的小牌。
 *   右下 出货口+卡车（完成单跳上去）· 出货带
 */
import type { StationId } from '../model';

export const WORLD_W = 1600;
export const WORLD_H = 900;

/** 厂房一排的基线（正面底边）。 */
export const ROW_Y = 262;

/* ── 基础设施区一排（y = ROW_Y 基线，从左到右）── */
/** 看台（工头猫头鹰在台上踱步，点它开厂长热线；台右角立信箱=签字台）。 */
export const TOWER = { cx: 185, by: ROW_Y } as const;
/** 电报风铃（紧挨看台右侧）。 */
export const SPEAKER = { cx: 372, by: ROW_Y } as const;
/** 信箱（=签字台+等你留言的收发点:立在看台台面右角，主人要动手的事都点这里）。 */
export const MAILBOX = { cx: TOWER.cx + 58, by: 170 } as const;
/** 仓库（红谷仓,归档的箱子飞进来）。 */
export const STORE = { cx: 1290, by: ROW_Y } as const;

/** 工作区：需求树圃坑位网格（坑固定，树圃落坑；owner 2026-12-12 桌阵改园圃种树）。
 *  左右边距相等：首圃左缘 = 末圃右缘到 1600 的边距一致（owner 2026-12-11「桌子到边左右一样」）。 */
export const DESKS = { x0: 120, x1: 1480, row0: 470, rowGap: 190, cols: 4, pitRows: 2 } as const;
/** 圃面宽：格子 340，圃间缝保持一致（土堆半径 84 + 色圈）。 */
export const DESK_W = 236;
/** 圃阵容量：标准 2×4=8 坑常驻，第 9 棵起加第三排，3×4=12 封顶。 */
export const MAX_DESKS = 12;

/** 工单箱：宽 / 正面高 / 顶面进深（历史尺寸,工单卡已退役）。 */
export const CRATE_W = 50;
export const CRATE_H = 30;
export const CRATE_D = 16;

/**
 * 第 index 个坑位（读书序：从左到右、从上到下）的坐标——坑固定不挪，
 * 桌子按占用顺序落坑（index = 广场上第几张桌），有单离场后面补洞。
 */
export function pitAt(index: number): { x: number; by: number } {
  const col = ((index % DESKS.cols) + DESKS.cols) % DESKS.cols;
  const row = Math.max(0, Math.floor(index / DESKS.cols));
  const cellW = (DESKS.x1 - DESKS.x0) / DESKS.cols;
  return { x: DESKS.x0 + cellW * (col + 0.5), by: DESKS.row0 + row * DESKS.rowGap };
}

/** 圃前需求宽木牌的落点（owner 2026-12-13「牌子再下来一点,不要遮住园圃」）：
 *  土堆正前方更远处的地上（牌上沿 by+18,土堆轮廓到 by+16,完全不遮）;牌宽 190 ≈ 花圃色圈。 */
export function deskCrateAt(desk: { x: number; by: number }): { x: number; y: number } {
  return { x: desk.x, y: desk.by + 66 };
}

/** 园丁围着树圃的站位（owner 2026-12-12「不挡树苗,又能点开直播」）：
 *  全部站两翼——|dx|≥36 让开树干/树冠中轴（树苗在 ±10 内），脚搭在土堆两肩上；
 *  人数多时先向外（±72、±104），再往更靠后的第二排补（dy=-58,横向错开树冠）；
 *  左翼最远 -104，给需求牌（-158,牌宽±30）留出通道。 */
export const DESK_SEATS: readonly { dx: number; dy: number }[] = [
  { dx: -36, dy: -26 },
  { dx: 36, dy: -26 },
  { dx: -72, dy: -30 },
  { dx: 72, dy: -30 },
  { dx: -104, dy: -24 },
  { dx: 104, dy: -24 },
  { dx: -68, dy: -58 },
  { dx: 68, dy: -58 },
];

/** 站位 → 是否还在广场树圃上（仓库里的不在）。 */
export function atDesk(station: StationId): boolean {
  return station === 'intake' || station === 'design' || station === 'build';
}
