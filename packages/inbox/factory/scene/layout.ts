/**
 * 数字化工厂 · 场地坐标（世界单位 1600×900，镜头按窗口等比缩放）。
 * 画图、摆位、命中都从这里取数，改布局只动这一个文件。
 *
 *   y≈100–262  厂房一排：全厂看板 · 监控室(工头) · 电报喇叭 · 签字台(质检站) · 配电箱
 *   y≈402–660  办公桌区（owner 2026-12-11「传送带改成办公桌，一个需求一张桌子」）:
 *              一张桌子 = 一张在線工单，工人围着桌子干活，桌子上摆工单箱与进度牌。
 *              桌子按需扩展——来一张新工单就多一张桌子，不再有固定工位。
 *   y≈480–500  出货平台 + 卡车（右）；y≈689–723 出货带；右下 仓库（归档）
 */
import type { StationId } from '../model';

export const WORLD_W = 1600;
export const WORLD_H = 900;

/** 厂房一排的基线（正面底边）。 */
export const ROW_Y = 262;

/** 投放口（固定建筑）：新工单从这里掉下来。 */
export const INTAKE = { cx: 185, by: 452 } as const;

/** 办公桌区：桌子网格的摆放范围。 */
export const DESKS = { x0: 356, x1: 1236, row0: 486, rowGap: 168 } as const;
/** 桌面宽（一张桌子占的格宽按数量均分）。 */
export const DESK_W = 196;
/** 桌子：正面高 / 顶面进深（桌面在 by - 70）。 */
export const DESK_FRONT_H = 46;
export const DESK_DEPTH = 24;
/** 桌上工单箱的落点（桌面再往上抬一点点）。 */
export const DESK_CRATE_LIFT = 70;
/** 一片区域最多摆几张桌（超出的工单先进仓库语义，现实中很少同时超过）。 */
export const MAX_DESKS = 12;

/** 出货平台（桌区右边）。 */
export const DOCK = { x0: 1262, x1: 1400, y: 480 } as const;
/** 卡车停位。 */
export const TRUCK = { cx: 1492, by: 494 } as const;
/** 出货带。 */
export const DLV_BELT = { x0: 80, x1: 1150, y: 706, h: 34 } as const;
/** 出货带尽头的托盘。 */
export const PALLET = { cx: 1206, by: 724 } as const;

export const BOARD = { cx: 205, by: ROW_Y } as const;
export const TOWER = { cx: 520, by: ROW_Y } as const;
export const SPEAKER = { cx: 745, by: ROW_Y } as const;
export const BOOTH = { cx: 985, by: ROW_Y } as const;
export const POWER = { cx: 1290, by: ROW_Y } as const;
export const DOGHOUSE = { cx: 128, by: 650 } as const;
export const STORE = { cx: 1440, by: 726 } as const;

/** 工单箱：宽 / 正面高 / 顶面进深。 */
export const CRATE_W = 50;
export const CRATE_H = 30;
export const CRATE_D = 16;

/**
 * 第 index 张桌（共 count 张在線工单）的桌位：x 中心与正面基线。
 * 一行最多 4 张，行距固定；需求越多桌越密，但永远一张桌子一张单。
 */
export function deskSlot(index: number, count: number): { x: number; by: number } {
  const n = Math.max(1, Math.min(count, MAX_DESKS));
  const cols = Math.min(4, n);
  const col = index % cols;
  const row = Math.floor(index / cols);
  const cellW = (DESKS.x1 - DESKS.x0) / cols;
  const inRow = Math.min(count - row * cols, cols);
  const rowW = cellW * Math.max(1, Math.min(inRow, cols));
  const rowX0 = DESKS.x0 + ((DESKS.x1 - DESKS.x0) - rowW) / 2;
  return { x: rowX0 + (cellW * (col + 0.5)), by: DESKS.row0 + row * DESKS.rowGap };
}

/** 桌上工单箱的落点（桌面 y ≈ by - 70）。 */
export function deskCrateAt(desk: { x: number; by: number }): { x: number; y: number } {
  return { x: desk.x, y: desk.by - DESK_FRONT_H - 24 };
}

/** 工人围着桌子的站位：前排四人、两侧各一（最多六位，多出的并排挤一挤）。 */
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

/** 出货平台上的摞位（先底层后上层）。 */
export function dockSlot(index: number): { x: number; y: number } {
  const col = index % 2;
  const row = Math.floor(index / 2) % 2;
  return { x: DOCK.x0 + 42 + col * 56, y: DOCK.y - 36 - row * 28 };
}

/** 仓库门里的摞位。 */
export function storeSlot(index: number): { x: number; y: number } {
  const col = index % 3;
  const row = Math.floor(index / 3) % 2;
  return { x: STORE.cx - 44 + col * 44, y: STORE.by - 4 - row * 26 };
}

/** 站位 → 是否还在办公桌区（出货平台与仓库不在）。 */
export function atDesk(station: StationId): boolean {
  return station === 'intake' || station === 'design' || station === 'build';
}
