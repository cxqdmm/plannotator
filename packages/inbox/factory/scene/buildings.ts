/**
 * 数字化工厂 · 厂房总装：把传送线一线（line.ts）和厂房一排（yard.ts）装进一个套件（kit.ts），
 * 对外只给 scene/world.ts 用的那几个动作。画法各自在 line / yard 里，这里只做接线。
 */
import { buildLine } from './line';
import { createKit, type BuildingHooks, type Buildings } from './kit';
import { buildYard } from './yard';

export type { BuildingHooks, Buildings, OpenKey } from './kit';

export function createBuildings(hooks: BuildingHooks): Buildings {
  const kit = createKit(hooks);
  buildLine(kit);
  buildYard(kit);
  const { set } = kit;
  return {
    view: kit.view,
    over: kit.over,
    owlSlot: kit.owlSlot,
    tick: (dt, t) => {
      for (const fn of kit.ticks) fn(dt, t);
    },
    setPending: (count) => set.setPending(count),
    setBoard: (running, pending, shipped) => set.setBoard(running, pending, shipped),
    setTokens: (rate) => set.setTokens(rate),
    setWatchdog: (hits) => set.setWatchdog(hits),
    setDockCount: (count) => set.setDockCount(count),
    setStoreCount: (count) => set.setStoreCount(count),
    setDesign: (on) => set.setDesign(on),
    setBuild: (on, targetX) => set.setBuild(on, targetX),
    setWork: (design, build, targetX) => {
      set.setDesign(design);
      set.setBuild(build, targetX);
    },
    pulseSpeaker: () => set.pulseSpeaker(),
    slamStamp: () => set.slamStamp(),
    dropIntake: () => set.dropIntake(),
    shipRun: () => set.shipRun(),
  };
}
