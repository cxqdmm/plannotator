/**
 * 数字化工厂的成长（progress.ts）。要挡住的问题：经验口径漂移（升级进度条对不上）、
 * 等级边界算错、成就提前解锁或永远解锁不了、每日目标不看当天。
 */
import { expect, test } from 'bun:test';
import type { Deliverable, Requirement } from '@plannotator/core/requirements-types';
import { computeProgress, levelOf, titleOf, xpForLevel, xpOf } from './progress';

const requirement = (id: string, over: Partial<Requirement> = {}): Requirement => ({
  id, title: id, notes: '', stage: 'design', priority: 'none', deliverables: [], threads: [], suggestions: [], contexts: [],
  created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...over,
});
const deliverable = (id: string, over: Partial<Deliverable> = {}): Deliverable => ({
  id, kind: 'file', ref: `${id}.md`, created_at: '2026-12-10T00:00:00Z', ...over,
});
const now = new Date('2026-12-10T12:00:00Z');
const progress = (requirements: Requirement[], over: Partial<Parameters<typeof computeProgress>[0]> = {}) =>
  computeProgress({ requirements, running: 0, sessions: 0, decidedToday: 0, now, ...over });

test('一张单的经验：阶段每格 20、出货 200、交付 30、批准 70、退回 10', () => {
  expect(xpOf(requirement('a'))).toBe(20);
  expect(xpOf(requirement('a', { stage: 'dev' }))).toBe(60);
  expect(xpOf(requirement('a', { stage: 'done' }))).toBe(320);
  // 没做完就入仓的也算出货。
  expect(xpOf(requirement('a', { stage: 'dev', archived_at: '2026-12-05T00:00:00Z' }))).toBe(260);
  expect(xpOf(requirement('a', { deliverables: [deliverable('d1')] }))).toBe(50);
  expect(xpOf(requirement('a', { deliverables: [deliverable('d1', { verdict: 'approved' })] }))).toBe(120);
  expect(xpOf(requirement('a', { deliverables: [deliverable('d1', { verdict: 'annotated' })] }))).toBe(60);
  // 历史遗留的 triage 按设计算（第一格）。
  expect(xpOf(requirement('a', { stage: 'triage' }))).toBe(20);
});

test('等级：恰好够升级就升，差一分不升', () => {
  expect(xpForLevel(1)).toBe(0);
  expect(levelOf(0)).toEqual({ level: 1, into: 0, need: xpForLevel(2) });
  expect(levelOf(xpForLevel(2) - 1).level).toBe(1);
  expect(levelOf(xpForLevel(2))).toEqual({ level: 2, into: 0, need: xpForLevel(3) - xpForLevel(2) });
  expect(levelOf(xpForLevel(3) - 1)).toEqual({ level: 2, into: xpForLevel(3) - 1 - xpForLevel(2), need: xpForLevel(3) - xpForLevel(2) });
  expect(titleOf(1)).toBe('学徒工坊');
  expect(titleOf(99)).toBe('传奇重工');
});

test('成就：第一张工单 / 开工 / 首件交付 / 盖章 / 出货各有各的条件', () => {
  const empty = progress([]);
  expect(empty.unlocked).toBe(0);
  expect(empty.achievements.map((entry) => entry.id)).toContain('zero-rework');

  const one = progress([requirement('a', { threads: ['t1'] })]);
  const unlocked = (p: ReturnType<typeof progress>): string[] => p.achievements.filter((entry) => entry.unlocked).map((entry) => entry.id);
  expect(unlocked(one).sort()).toEqual(['first-order', 'first-shift']);

  const delivered = progress([requirement('a', { threads: ['t1'], deliverables: [deliverable('d1')] })]);
  expect(unlocked(delivered).sort()).toEqual(['first-delivery', 'first-order', 'first-shift']);
  const approved = progress([requirement('a', { threads: ['t1'], deliverables: [deliverable('d1', { verdict: 'approved' })] })]);
  expect(unlocked(approved)).toContain('first-stamp');
  expect(unlocked(approved)).not.toContain('first-ship');
  const done = progress([requirement('a', { threads: ['t1'], stage: 'done' })]);
  expect(unlocked(done)).toContain('first-ship');
});

test('成就：零返工要求通过 5 件且一件没退；退过就再也拿不到', () => {
  const five = (verdicts: Deliverable['verdict'][]): Requirement =>
    requirement('a', { deliverables: verdicts.map((verdict, i) => deliverable(`d${i}`, { verdict })) });
  const clean = progress([five(Array(5).fill('approved'))]);
  expect(clean.achievements.find((entry) => entry.id === 'zero-rework')).toMatchObject({ unlocked: true, have: 5, need: 5 });
  const oneBack = progress([five([...Array(4).fill('approved'), 'annotated'])]);
  const entry = oneBack.achievements.find((row) => row.id === 'zero-rework')!;
  expect(entry.unlocked).toBe(false);
  expect(entry.desc).toContain('已退回 1 件');
  const notEnough = progress([five(Array(4).fill('approved'))]);
  expect(notEnough.achievements.find((row) => row.id === 'zero-rework')).toMatchObject({ unlocked: false, have: 4, need: 5 });
});

test('成就：实时量看台账（同时在出活 / 在册会话 / 今日签批）', () => {
  const p = progress([requirement('a')], { running: 3, sessions: 5, decidedToday: 1 });
  expect(p.achievements.find((entry) => entry.id === 'three-lines')?.unlocked).toBe(true);
  expect(p.achievements.find((entry) => entry.id === 'full-crew')?.unlocked).toBe(true);
  const idle = progress([requirement('a')], { running: 2, sessions: 4 });
  expect(idle.achievements.find((entry) => entry.id === 'three-lines')?.unlocked).toBe(false);
  expect(idle.achievements.find((entry) => entry.id === 'full-crew')?.unlocked).toBe(false);
});

test('今日目标：当天交付满 3 件、签批 1 件才算达成', () => {
  const today = (count: number): Requirement[] => [requirement('a', { deliverables: Array.from({ length: count }, (_, i) => deliverable(`d${i}`, { created_at: '2026-12-10T01:00:00Z' })) })];
  const none = progress(today(0));
  expect(none.daily.map((goal) => goal.done)).toEqual([false, false]);
  expect(none.dailyDone).toBe(false);
  // 昨天的交付不算今天。
  const yesterday = progress([requirement('a', { deliverables: Array.from({ length: 5 }, (_, i) => deliverable(`d${i}`, { created_at: '2026-12-09T23:00:00Z' })) })]);
  expect(yesterday.daily[0]).toMatchObject({ have: 0, done: false });
  const all = progress(today(3), { decidedToday: 1 });
  expect(all.daily.map((goal) => goal.done)).toEqual([true, true]);
  expect(all.dailyDone).toBe(true);
});

test('总经验 = 各张单之和；空工厂是 1 级', () => {
  const p = progress([
    requirement('a', { stage: 'done', deliverables: [deliverable('d1', { verdict: 'approved' })] }),
    requirement('b', { stage: 'dev' }),
  ]);
  expect(p.xp).toBe(xpOf(requirement('a', { stage: 'done', deliverables: [deliverable('d1', { verdict: 'approved' })] })) + 60);
  expect(progress([])).toMatchObject({ xp: 0, level: 1, title: '学徒工坊', into: 0 });
});
