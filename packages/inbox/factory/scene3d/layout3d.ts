/**
 * 低多边形场景 · 场地坐标（世界单位，y 向上；岛面 y = 0）。
 *
 * 机位偏航 30°、俯角 38°（owner 2026-12-14「角度摆正一点，整体像长方形」）：
 *   屏幕「右」= R = (cos θ, −sin θ)   屏幕「上/远」= B = (−sin θ, −cos θ)
 * 岛是 128×88 的长方形浮岛（原 100×100 正方形；owner「场景太小、面积大一点」）：
 *   远边摆看台与仓库，左端池塘，近边是入口石径。树圃在岛心，4 列 × 2 排坑位。
 */

/** 岛的半宽（x）与半深（z）。 */
export const ISLAND = { halfX: 64, halfZ: 44 } as const;

/** 树圃坑位网格（坑固定，树按读书序落坑、离场补洞）。列距略宽，工作区显得大。 */
export const PIT = { cols: 4, rows: 2, gapX: 23, gapZ: 20, x0: -34.5, z0: -10 } as const;
export const MAX_PITS = 12;

export function pitAt(index: number): { x: number; z: number } {
  const col = ((index % PIT.cols) + PIT.cols) % PIT.cols;
  const row = Math.max(0, Math.floor(index / PIT.cols));
  return { x: PIT.x0 + col * PIT.gapX, z: PIT.z0 + row * PIT.gapZ };
}

/** 默认机位偏航角（弧度）；运行时可用 setLayoutYaw 切到 0°/90°/180°/270°。 */
export const YAW = (30 * Math.PI) / 180;
let layoutYaw = YAW;

/** 切换场地坐标用的方位（世界布局里「朝镜头」的偏移跟着转）。 */
export function setLayoutYaw(rad: number): void {
  layoutYaw = rad;
}
/** 地面上的「屏幕右」单位向量（随方位变）。 */
export function screenRight(): { x: number; z: number } {
  return { x: Math.cos(layoutYaw), z: -Math.sin(layoutYaw) };
}
/** 地面上的「屏幕上（远）」单位向量。 */
export function screenBack(): { x: number; z: number } {
  return { x: -Math.sin(layoutYaw), z: -Math.cos(layoutYaw) };
}

const at = (right: number, back: number): { x: number; z: number } => {
  const r = screenRight();
  const b = screenBack();
  return { x: r.x * right + b.x * back, z: r.z * right + b.z * back };
};

/** 园丁围着树的站位（相对树心）：先两翼、再外侧、最后往树后补第二排——不挡树冠中轴。
 *  都要站到土堆外沿之外（土堆底半径 7），不然人会陷进土里。 */
/** 园丁站位（每次调用按当前方位算）。 */
export function seats(): { x: number; z: number }[] {
  return [
    at(-8.8, -0.6),
    at(8.8, -0.6),
    at(-11.4, -1.6),
    at(11.4, -1.6),
    at(-7.6, 7.6),
    at(7.6, 7.6),
    at(-11.2, 5.4),
    at(11.2, 5.4),
  ];
}

/** 圃前木牌落点（相对树心，朝镜头方向）。牌要窄（≤96px）：同一屏幕行里相邻两坑只隔 97px。 */
export function signOffset(): { x: number; z: number } {
  return at(0, -10.6);
}
/** 旗杆落点（相对树心：圃右后方）。 */
export function poleOffset(): { x: number; z: number } {
  return at(7.2, 4.4);
}

/** 看台（工头猫头鹰在台上；台角信箱）。 */
export const GRANDSTAND = { x: -44, z: -33, top: 8.6 } as const;
/** 信箱（看台台面右前角）。 */
export const MAILBOX = { x: -35.6, z: -29.6 } as const;
/** 电报风铃。 */
export const CHIME = { x: -14, z: -40 } as const;
/** 仓库（红谷仓）。 */
export const BARN = { x: 44, z: -33 } as const;
/** 池塘（左端）。 */
export const POND = { x: -50, z: 32, r: 8.5 } as const;
/** 看门狗巡逻线（风铃与仓库之间的草地）。 */
export const PATROL = { x0: 4, x1: 34, z: -31 } as const;

/** 镜头：偏航 30°、俯角 38°；默认视野高度（世界单位）。 */
export const CAMERA = { yaw: YAW, pitch: (38 * Math.PI) / 180, viewH: 116, viewWMin: 150 } as const;
/** 默认注视点：岛心往屏幕上方挪一点，给顶栏与呼叫行让位。 */
export function cameraHome(): { x: number; z: number } {
  return at(0, 10);
}
