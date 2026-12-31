/**
 * 管家台状态图标（doc/管家台图标化-spec.html；owner 2026-12-06 三定案：线性 Outline
 * 风格族 + 纯 A 呈现「图标为主，文字退为 title/aria」+ 裁决词保留文字）。
 *
 * 全套与 ui icons（Heroicons outline）同 DNA：24 网格、stroke 1.6、圆头圆角、
 * currentColor——描边由 `.pn-inbox svg.ib-ic` 统一给，本文件只出 path。复用母题
 * 直接走 ui 的 `Icon`（不动发布件）；新绘母题（ui 没有的 8 个）住本文件：
 * design 笔尖压基线 / dreview 稿上放大镜 / qa 夹板打勾 / running 脉搏 / stamp 印章 /
 * terminalOff 终端加横线 / cardPlus 纸页加号 / history 时钟回拨。
 */
import { Icon, type IconName } from '../icons';
import { requirementStageLabel, type RequirementStage } from '@plannotator/core/requirements-types';
import type { InboxButlerApproval } from '../api';

/** 新绘母题的 path（每图 1–3 段，全走 stroke；坐标 ≤2 位小数，主形贴 24 网格关键线）。 */
const DRAW_PATHS = {
  design: ['M4 20.25h16', 'M15.4 3.85 20.15 8.6 8.9 19.85 3.5 21.25 4.9 15.85Z', 'm13.9 5.35 4.75 4.75'],
  dreview: [
    'M6.75 3.25h6.1l5.4 5.4v9.1a2.25 2.25 0 0 1-2.25 2.25h-9.25a2.25 2.25 0 0 1-2.25-2.25V5.5a2.25 2.25 0 0 1 2.25-2.25Z',
    'M12.85 3.25v5.4h5.4',
    'M13.25 13.6a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
    'm12.55 15.4 2.2 2.2',
  ],
  qa: [
    'M8.9 5.75H7.25a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h9.5a2 2 0 0 0 2-2v-11a2 2 0 0 0-2-2H15.1',
    'M9.4 5.5a1.4 1.4 0 0 1 1.4-1.4h2.8a1.4 1.4 0 0 1 1.4 1.4v.6a1.4 1.4 0 0 1-1.4 1.4h-2.8a1.4 1.4 0 0 1-1.4-1.4Z',
    'm9.6 14.2 1.95 1.95 3.6-4.3',
  ],
  running: ['M3.25 12h3.6l2.3-5.7 4.7 11.4 2.3-5.7h4.6'],
  stamp: [
    'M9.4 8.1a2.6 2.6 0 1 1 5.2 0c0 1.35-.85 1.8-.85 3.15h-3.5c0-1.35-.85-1.8-.85-3.15Z',
    'M5.4 16.4a1.9 1.9 0 0 1 1.9-1.9h9.4a1.9 1.9 0 0 1 1.9 1.9v.6H5.4Z',
    'M4.6 19.9h14.8',
  ],
  terminalOff: [
    'M4.75 5.25h14.5a2 2 0 0 1 2 2v9.5a2 2 0 0 1-2 2H4.75a2 2 0 0 1-2-2v-9.5a2 2 0 0 1 2-2Z',
    'm6.75 9.5 2.5 1.875-2.5 1.875',
    'M13.75 14.5h3.5',
  ],
  cardPlus: [
    'M6.75 3.25h6.1l5.4 5.4v9.1a2.25 2.25 0 0 1-2.25 2.25h-9.25a2.25 2.25 0 0 1-2.25-2.25V5.5a2.25 2.25 0 0 1 2.25-2.25Z',
    'M12.85 3.25v5.4h5.4',
    'M11.5 12.4v5.2m-2.6-2.6h5.2',
  ],
  history: ['M3.75 12a8.25 8.25 0 1 0 2.4-5.8L3.75 8.4', 'M3.75 3.75v4.65h4.65', 'M12 7.75V12l2.9 1.7'],
} as const;

export type ButlerDraw = keyof typeof DRAW_PATHS;

/** 一段新绘母题；给 `label` 时套上 role=img 的实义壳（title/aria 齐备），否则纯装饰。 */
export function ButlerGlyph({ draw, size = 14, label, className }: { draw: ButlerDraw; size?: number; label?: string; className?: string }) {
  const svg = (
    <svg
      className={`ib-ic${className ? ` ${className}` : ''}`}
      viewBox="0 0 24 24"
      style={{ width: size, height: size }}
      aria-hidden="true"
      focusable="false"
      data-icon={`butler-${draw}`}
    >
      {DRAW_PATHS[draw].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
  if (!label) return svg;
  return (
    <span className="b-icmark" role="img" aria-label={label} title={label}>
      {svg}
    </span>
  );
}

/** 阶段 → 母题（spec §2）：复用 ui 图标的走 `icon`，新绘的走 `draw`。 */
const STAGE_GLYPH: Record<RequirementStage, { draw?: ButlerDraw; icon?: IconName }> = {
  triage: { icon: 'inbox' },
  design: { draw: 'design' },
  'design-review': { draw: 'dreview' },
  dev: { icon: 'code' },
  qa: { draw: 'qa' },
  'code-review': { icon: 'pullRequest' },
  done: { icon: 'checkCircle' },
};

/** 需求阶段的图标（纯 A：图标为主，全词在 title/aria）。triage 一直缺中文标签，这里补上
 *  「待跟进」；不认识的阶段退回原文文字，永不空白。 */
export function ButlerStageIcon({ stage, size = 14 }: { stage: string; size?: number }) {
  const glyph = STAGE_GLYPH[stage as RequirementStage];
  if (!glyph) return <span className="ib-butler-stagetext">{stage}</span>;
  const label = stage === 'triage' ? '待跟进' : requirementStageLabel(stage as RequirementStage);
  return (
    <span className="b-stage" role="img" aria-label={`阶段：${label}`} title={label} data-stage={stage}>
      {glyph.draw ? <ButlerGlyph draw={glyph.draw} size={size} /> : <Icon name={glyph.icon!} size={size} />}
    </span>
  );
}

/** 审批动作 → 母题（spec §2 的十种 kind；同一语义一个母题）。 */
const ACTION_GLYPH: Record<InboxButlerApproval['action'], { draw?: ButlerDraw; icon?: IconName }> = {
  'create-requirement': { draw: 'cardPlus' },
  'update-requirement': { icon: 'pen' },
  'launch-session': { icon: 'play' },
  'annotate-deliverable': { icon: 'cube' },
  'request-review': { icon: 'external' },
  'stop-session': { icon: 'stop' },
  'set-stage': { icon: 'fastForward' },
  'set-automation': { icon: 'settings' },
  'register-project': { icon: 'folderPlus' },
  'record-review': { draw: 'history' },
  'record-change': { icon: 'swap' },
};

/** 审批动作的图标（装饰级：词由调用方放进 title/aria 或保留在旁）。 */
export function ButlerActionIcon({ action, size = 13 }: { action: InboxButlerApproval['action']; size?: number }) {
  const glyph = ACTION_GLYPH[action];
  if (!glyph) return null;
  return glyph.draw ? <ButlerGlyph draw={glyph.draw} size={size} /> : <Icon name={glyph.icon!} size={size} />;
}

/** 审批/交付物的裁决词图标（裁决词本身保留文字——owner 定案②，图标只作前缀）。 */
export function ButlerVerdictIcon({ status, size = 12 }: { status: 'pending' | 'approved' | 'denied' | 'failed' | string; size?: number }) {
  if (status === 'pending') return <ButlerGlyph draw="stamp" size={size} />;
  const icon: IconName = status === 'approved' ? 'check' : status === 'denied' ? 'reply' : status === 'ignored' ? 'x' : 'warn';
  return <Icon name={icon} size={size} />;
}
