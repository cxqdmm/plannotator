/**
 * 数字化工厂 · 成长（纯函数，无 React / Pixi）：经验、等级、成就、今日目标。
 *
 * 全部从真实数据现算，不落库、不记账——所以每台设备看到同一座工厂，清了数据
 * 等级也跟着回去（没有假账可对）。经验口径与 model.ts 的 XP 同源：
 * 阶段每进一格 +20、出货 +200、交付 +30、批准 +70、退回 +10。
 */
import type { Requirement } from '@plannotator/core/requirements-types';
import { stageStep, XP } from './model';

export interface ProgressInput {
  /** 线上 + 已归档的全部需求。 */
  requirements: Requirement[];
  /** 线上正在出活的工单数 / 在册会话数（台账实时）。 */
  running: number;
  sessions: number;
  /** 今天已签批的件数（审批原件的 decided_at 落在今天）。 */
  decidedToday: number;
  now: Date;
}

export interface Achievement {
  id: string;
  name: string;
  desc: string;
  icon: string;
  have: number;
  need: number;
  unlocked: boolean;
}

export interface DailyGoal {
  id: string;
  name: string;
  have: number;
  need: number;
  done: boolean;
}

export interface Progress {
  xp: number;
  level: number;
  title: string;
  /** 本级已得 / 本级所需。 */
  into: number;
  need: number;
  achievements: Achievement[];
  unlocked: number;
  daily: DailyGoal[];
  dailyDone: boolean;
}

/** 一张需求贡献的经验。 */
export function xpOf(requirement: Requirement): number {
  const finished = requirement.stage === 'done' || !!requirement.archived_at;
  let xp = XP.step * stageStep(requirement.stage) + (finished ? XP.ship : 0);
  for (const deliverable of requirement.deliverables ?? []) {
    xp += XP.deliver + (deliverable.verdict === 'approved' ? XP.approved : deliverable.verdict === 'annotated' ? XP.annotated : 0);
  }
  return xp;
}

/** 升到 level 级所需的累计经验（1 级 = 0）。 */
export function xpForLevel(level: number): number {
  return level <= 1 ? 0 : Math.round(120 * Math.pow(level - 1, 1.6));
}

export function levelOf(xp: number): { level: number; into: number; need: number } {
  let level = 1;
  while (level < 99 && xpForLevel(level + 1) <= xp) level++;
  const floor = xpForLevel(level);
  return { level, into: xp - floor, need: xpForLevel(level + 1) - floor };
}

const TITLES = ['学徒工坊', '家庭作坊', '车间班组', '流水线长', '模范工厂', '工业新星', '智造先锋', '灯塔工厂', '未来工厂', '传奇重工'];

export function titleOf(level: number): string {
  return TITLES[Math.min(Math.max(level, 1), TITLES.length) - 1];
}

const DAY_MS = 24 * 60 * 60 * 1000;

function isSameDay(iso: string, now: Date): boolean {
  const at = new Date(iso);
  return !Number.isNaN(at.getTime()) && at.toDateString() === now.toDateString();
}

/** 全部需求 → 成长面板。 */
export function computeProgress(input: ProgressInput): Progress {
  const all = input.requirements;
  let xp = 0;
  let finished = 0;
  let archived = 0;
  let deliverables = 0;
  let approved = 0;
  let annotated = 0;
  let deliveredToday = 0;
  const threads = new Set<string>();
  let oldest = Number.POSITIVE_INFINITY;
  for (const requirement of all) {
    xp += xpOf(requirement);
    if (requirement.stage === 'done' || requirement.archived_at) finished++;
    if (requirement.archived_at) archived++;
    for (const deliverable of requirement.deliverables ?? []) {
      deliverables++;
      if (deliverable.verdict === 'approved') approved++;
      if (deliverable.verdict === 'annotated') annotated++;
      if (isSameDay(deliverable.created_at, input.now)) deliveredToday++;
    }
    for (const threadId of requirement.threads ?? []) threads.add(threadId);
    const created = new Date(requirement.created_at).getTime();
    if (!Number.isNaN(created) && created < oldest) oldest = created;
  }
  const ageDays = Number.isFinite(oldest) ? Math.floor((input.now.getTime() - oldest) / DAY_MS) : 0;

  const goal = (id: string, name: string, desc: string, icon: string, have: number, need: number, unlocked = have >= need): Achievement => ({
    id, name, desc, icon, have: Math.min(have, need), need, unlocked,
  });
  const achievements: Achievement[] = [
    goal('first-order', '第一张工单', '线上立起第一张工单', '📋', all.length, 1),
    goal('first-shift', '开工大吉', '第一个执行会话上工', '👷', threads.size, 1),
    goal('first-delivery', '首件交付', '第一件交付物落地', '📦', deliverables, 1),
    goal('first-stamp', '盖章出厂', '第一件交付物通过审阅', '💮', approved, 1),
    goal('first-ship', '首单出货', '第一张工单做完', '🚚', finished, 1),
    goal('three-lines', '三线并进', '同时 3 张工单在出活', '⚙', input.running, 3),
    goal('full-crew', '满编班组', '线上同时 5 个会话在册', '🧑‍🏭', input.sessions, 5),
    goal('stamp-master', '印章大师', '累计 10 件交付物通过审阅', '🏅', approved, 10),
    goal('zero-rework', '零返工', annotated > 0 ? `5 件通过且零退回（已退回 ${annotated} 件）` : '5 件通过审阅且没有一件退回', '✨', approved, 5, approved >= 5 && annotated === 0),
    goal('ship-ten', '十单俱发', '累计 10 张工单做完', '🏆', finished, 10),
    goal('archive-five', '颗粒归仓', '5 张工单入仓归档', '🏬', archived, 5),
    goal('reviewer', '交付狂人', '累计 25 件交付物', '🎁', deliverables, 25),
    goal('veteran', '老厂', '工厂开张满 30 天', '🎂', ageDays, 30),
  ];

  const daily: DailyGoal[] = [
    { id: 'daily-deliver', name: '今日交付 3 件', have: Math.min(deliveredToday, 3), need: 3, done: deliveredToday >= 3 },
    { id: 'daily-sign', name: '今日签批 1 件', have: Math.min(input.decidedToday, 1), need: 1, done: input.decidedToday >= 1 },
  ];

  const { level, into, need } = levelOf(xp);
  return {
    xp,
    level,
    title: titleOf(level),
    into,
    need,
    achievements,
    unlocked: achievements.filter((entry) => entry.unlocked).length,
    daily,
    dailyDone: daily.every((entry) => entry.done),
  };
}
