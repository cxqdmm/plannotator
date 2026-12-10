/**
 * 数字化工厂 · 场地坐标（世界单位 1600×900，镜头按窗口等比缩放）。
 * 画图、摆位、命中都从这里取数，改布局只动这一个文件。
 *
 *   y≈100–262  厂房一排：全厂看板 · 监控室(工头) · 电报喇叭 · 签字台(质检站) · 配电箱
 *   y≈300–430  三台机器站在传送带后面：投放口 · 设计工位 · 实现工位
 *   y≈433–479  主传送带（左→右），工单箱停在自己阶段的段位里
 *   y≈500–590  工人站在带前干活
 *   y≈689–723  出货带（交付物箱子往右送）
 *   右下        仓库（归档）；右中 出货平台 + 卡车
 */
import type { StationId } from '../model';

export const WORLD_W = 1600;
export const WORLD_H = 900;

/** 厂房一排的基线（正面底边）。 */
export const ROW_Y = 262;

/** 主传送带：中心线 y、厚度 h。 */
export const BELT = { x0: 80, x1: 1262, y: 456, h: 46 } as const;

/** 线上三段：x0..x1 是工单箱可停的范围，cx 是机器中心。 */
export const SEGMENTS = {
  intake: { x0: 96, x1: 392, cx: 244 },
  design: { x0: 408, x1: 712, cx: 560 },
  build: { x0: 728, x1: 1040, cx: 884 },
} as const;

export type BeltStation = 'intake' | 'design' | 'build';

/** 机器正面底边（紧贴传送带上沿）。 */
export const MACHINE_Y = 431;
/** 工人站位（传送带前）。 */
export const WORKER_Y = 552;
/** 出货平台（传送带尽头）。 */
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

/** 工单箱：宽 / 正面高 / 顶面进深；一段最多摆几只（再多只显示「+N」）。 */
export const CRATE_W = 50;
export const CRATE_H = 30;
export const CRATE_D = 16;
export const MAX_PER_SEGMENT = 6;

/** 一段里第 index 只（共 count 只）工单箱的 x。 */
export function beltSlot(station: BeltStation, index: number, count: number): number {
  const seg = SEGMENTS[station];
  const room = seg.x1 - seg.x0 - CRATE_W;
  if (count <= 1) return seg.cx;
  const gap = Math.min(58, room / (Math.min(count, MAX_PER_SEGMENT) - 1));
  return (seg.x0 + seg.x1) / 2 - (gap * (Math.min(count, MAX_PER_SEGMENT) - 1)) / 2 + index * gap;
}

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

/** 站位 → 线上段位（出货平台与仓库不在带上）。 */
export function beltStationOf(station: StationId): BeltStation | null {
  return station === 'intake' || station === 'design' || station === 'build' ? station : null;
}
