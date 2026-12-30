/**
 * 数字化工厂 · 面板目录：每个面板承载一项既有能力（场景里的建筑 / HUD 按钮点开的就是它们）。
 * 键与 scene/buildings.ts 的 OpenKey 同名，另加几个只有 HUD 能开的（留言签 / 工单 / 成就）。
 */
export type PanelKey =
  | 'foreman'
  | 'intake'
  | 'review'
  | 'waiting'
  | 'dossier'
  | 'dlv'
  | 'ship'
  | 'watchdog'
  | 'trace'
  | 'board'
  | 'config'
  | 'orders'
  | 'progress'
  | 'panel';

export const PANEL_META: Record<PanelKey, { t: string; s: string }> = {
  foreman: { t: '厂长热线', s: '和工头猫头鹰对话' },
  intake: { t: '工单投放口', s: '立一张新工单' },
  review: { t: '审批', s: '待厂长批示' },
  waiting: { t: '等你留言', s: '这个需求在等主人答复/拍板' },
  dossier: { t: '工单档案', s: '台账 + 会话 + 交付物' },
  dlv: { t: '交付物', s: '全厂最新交付 · 点桌角小箱子看一张单的' },
  ship: { t: '仓库', s: '已完成 / 已归档' },
  watchdog: { t: '投递看门狗', s: '5 分钟没开工就递卡' },
  trace: { t: '事件电报', s: '工头行为轨迹' },
  board: { t: '全厂看板', s: '实时局面' },
  config: { t: '配电箱', s: '配置 + 引擎 + 检修' },
  orders: { t: '线上工单', s: '点一条，镜头找过去' },
  progress: { t: '成长与成就', s: '经验全部来自真实交付' },
  panel: { t: '个性化面板', s: '管家按技能为这张卡生成的 HTML 工作台' },
};
