/**
 * 数字化工厂 · 场地坐标（世界单位 1600×900，镜头按窗口等比缩放）。
 * 画图、摆位、命中都从这里取数，改布局只动这一个文件。
 *
 *   y≈100–262  厂房一排：全厂看板 · 监控室(工头) · 电报喇叭 · 签字台(质检站) · 配电箱
 *   y≈440–800  需求桌广场（owner 2026-12-11「工作广场就是需求桌摆放广场，坑位制」）:
 *              标准阵型 2×4=8 个坑常驻可见（地贴），有需求进场桌上坑；
 *              第 9 张起加第三排（3×4=12 封顶）。坑位固定，桌子按读书序落坑、
 *              有单离场后面补洞——位置不承载含义，阶段看桌上立牌。
 *   左上 投放口（入口，新单掉下来）· 右下 仓库（归档飞进来）· 左下 看门狗
 */
import type { StationId } from '../model';

export const WORLD_W = 1600;
export const WORLD_H = 900;

/** 厂房一排的基线（正面底边）。 */
export const ROW_Y = 262;

/** 投放口（桌阵左上的「入口闸机」）：新工单从这里掉下来落到自己桌上。 */
export const INTAKE = { cx: 185, by: 452 } as const;

/** 需求桌广场：坑位网格（坑固定，桌落坑）。 */
export const DESKS = { x0: 356, x1: 1236, row0: 486, rowGap: 150, cols: 4, pitRows: 2 } as const;
/** 桌面宽（一张桌子占一格）。 */
export const DESK_W = 196;
/** 桌子：正面高 / 顶面进深（桌面在 by - 70）。 */
export const DESK_FRONT_H = 46;
export const DESK_DEPTH = 24;
/** 桌上工单箱的落点（桌面再往上抬一点点）。 */
export const DESK_CRATE_LIFT = 70;
/** 桌阵容量：标准 2×4=8 坑常驻，第 9 张起加第三排，3×4=12 封顶。 */
export const MAX_DESKS = 12;

/** 仓库（桌阵右下，归档的箱子飞进来）。 */
export const STORE = { cx: 1440, by: 726 } as const;

export const BOARD = { cx: 205, by: ROW_Y } as const;
export const TOWER = { cx: 520, by: ROW_Y } as const;
export const SPEAKER = { cx: 745, by: ROW_Y } as const;
export const BOOTH = { cx: 985, by: ROW_Y } as const;
export const POWER = { cx: 1290, by: ROW_Y } as const;
export const DOGHOUSE = { cx: 128, by: 650 } as const;

/** 工单箱：宽 / 正面高 / 顶面进深。 */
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

/** 桌上工单箱的落点（桌面 y ≈ by - 70）。 */
export function deskCrateAt(desk: { x: number; by: number }): { x: number; y: number } {
  return { x: desk.x, y: desk.by - DESK_FRONT_H - 24 };
}

/** 工人围着桌子的站位：前排四人、两侧各一（最多八位，多出的并排挤一挤）。 */
export const DESK_SEATS: readonly { dx: number; dy: number }[] = [
  { dx: -70, dy: 12 },
  { dx: -23, dy: 12 },
  { dx: 23, dy: 12 },
  { dx: 70, dy: 12 },
  { dx: -122, dy: 16 },
  { dx: 122, dy: 16 },
  { dx: -104, dy: 12 },
  { dx: 104, dy: 12 },
];

/** 仓库门里的摞位。 */
export function storeSlot(index: number): { x: number; y: number } {
  const col = index % 3;
  const row = Math.floor(index / 3) % 2;
  return { x: STORE.cx - 44 + col * 44, y: STORE.by - 4 - row * 26 };
}

/** 站位 → 是否还在广场桌上（仓库里的不在）。 */
export function atDesk(station: StationId): boolean {
  return station === 'intake' || station === 'design' || station === 'build';
}
