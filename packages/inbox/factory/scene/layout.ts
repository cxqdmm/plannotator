/**
 * 数字化工厂 · 场地坐标（世界单位 1600×900，镜头按窗口等比缩放）。
 * 画图、摆位、命中都从这里取数，改布局只动这一个文件。
 *
 *   y≈60–262  基础设施区（owner 2026-12-11「分两区:基础设施在上,工作区在下」）:
 *              从左到右 监控室(含电报喇叭) · 投放口 · 看门狗(中间) · 签字台 · 仓库。
 *              全厂看板与配电箱从场景退役——它们在页面顶部各是一个圆角模块/图标。
 *   y≈400–800  工作区：需求桌广场（坑位制，标准 2×4=8 坑常驻，第 9 张起第三排）。
 *              一张桌子 = 一张在線工单，桌子按读书序落坑、离场补洞；
 *              位置不承载含义，阶段看桌上立牌。
 *   右下 出货口+卡车（完成单跳上去）· 出货带
 */
import type { StationId } from '../model';

export const WORLD_W = 1600;
export const WORLD_H = 900;

/** 厂房一排的基线（正面底边）。 */
export const ROW_Y = 262;

/* ── 基础设施区一排（y = ROW_Y 基线，从左到右）── */
/** 监控室（工头猫头鹰在玻璃房里，点它开厂长热线）。 */
export const TOWER = { cx: 185, by: ROW_Y } as const;
/** 电报喇叭（紧挨监控室右侧）。 */
export const SPEAKER = { cx: 372, by: ROW_Y } as const;
/** 投放口（新工单从这里掉下来落到自己桌上）。 */
export const INTAKE = { cx: 580, by: ROW_Y } as const;
/** 看门狗（基础设施区正中间）。 */
export const DOGHOUSE = { cx: 772, by: ROW_Y } as const;
/** 签字台（质检站）。 */
export const BOOTH = { cx: 1010, by: ROW_Y } as const;
/** 仓库（归档的箱子飞进来）。 */
export const STORE = { cx: 1290, by: ROW_Y } as const;

/** 工作区：需求桌广场坑位网格（坑固定，桌落坑）。
 *  左右边距相等：首桌左缘 172 = 末桌右缘到 1600 的 172（owner 2026-12-11「桌子到边左右一样」）。 */
export const DESKS = { x0: 120, x1: 1480, row0: 470, rowGap: 152, cols: 4, pitRows: 2 } as const;
/** 桌面宽：格子 340，桌间缝 104 保持一致；长方形（236×64）。 */
export const DESK_W = 236;
/** 桌子：正面高 / 顶面进深（桌面在 by - 64）。 */
export const DESK_FRONT_H = 40;
export const DESK_DEPTH = 24;
/** 桌上工单箱的落点（桌面再往上抬一点点）。 */
export const DESK_CRATE_LIFT = 70;
/** 桌阵容量：标准 2×4=8 坑常驻，第 9 张起加第三排，3×4=12 封顶。 */
export const MAX_DESKS = 12;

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
