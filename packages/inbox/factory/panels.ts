/**
 * 数字化工厂 · 面板目录：每个面板承载一项既有能力（场景里的建筑 / HUD 按钮点开的就是它们）。
 * 键与 scene/buildings.ts 的 OpenKey 同名，另加几个只有 HUD 能开的（留言签 / 工单 / 成就）。
 */
export type PanelKey =
  | 'foreman'
  | 'notices'
  | 'intake'
  | 'station-design'
  | 'station-build'
  | 'review'
  | 'dossier'
  | 'dlv'
  | 'ship'
  | 'watchdog'
  | 'trace'
  | 'board'
  | 'config'
  | 'orders'
  | 'progress';

export const PANEL_META: Record<PanelKey, { t: string; s: string }> = {
  foreman: { t: '厂长热线', s: '和工头猫头鹰对话' },
  notices: { t: '工头留言签', s: '管家消息卡片' },
  intake: { t: '工单投放口', s: '立一张新工单' },
  'station-design': { t: '设计工位', s: '工人与直播' },
  'station-build': { t: '实现工位', s: '工人与直播' },
  review: { t: '签字台 · 质检站', s: '待厂长批示' },
  dossier: { t: '工单档案', s: '台账 + 会话 + 交付物' },
  dlv: { t: '交付物', s: '全厂最新交付 · 点桌角小箱子看一张单的' },
  ship: { t: '仓库', s: '已完成 / 已归档' },
  watchdog: { t: '投递看门狗', s: '5 分钟没开工就递卡' },
  trace: { t: '事件电报', s: '工头行为轨迹' },
  board: { t: '全厂看板', s: '实时局面' },
  config: { t: '配电箱', s: '配置 + 引擎 + 检修' },
  orders: { t: '线上工单', s: '点一条，镜头找过去' },
  progress: { t: '成长与成就', s: '经验全部来自真实交付' },
};
