/**
 * 数字化工厂 · 厂房套件：厂房们共用的底座（图层、每帧循环、点击、动作登记）。
 * 厂房本身分两处画：传送线一线（line.ts）与厂房一排 + 带前（yard.ts）；总装在 buildings.ts。
 */
import { Container, Rectangle } from 'pixi.js';

/** 场景里能点开的去处（与 FactoryApp 的面板键同名）。 */
export type OpenKey = 'intake' | 'station-design' | 'station-build' | 'review' | 'ship' | 'board' | 'foreman' | 'trace' | 'config' | 'watchdog' | 'dlv';

export interface BuildingHooks {
  open: (key: OpenKey) => void;
  /** 悬停：view + 名字（null = 移开）。 */
  tip: (view: Container, name: string | null) => void;
  spark: (x: number, y: number) => void;
  puff: (x: number, y: number) => void;
}

/** 各栋厂房对外的动作（总装时转给 Buildings）。 */
export interface Setters {
  setPending: (count: number) => void;
  setBoard: (running: number, pending: number, shipped: number) => void;
  setTokens: (rate: number) => void;
  setWatchdog: (hits: number) => void;
  setDockCount: (count: number) => void;
  setStoreCount: (count: number) => void;
  setDesign: (on: boolean) => void;
  setBuild: (on: boolean, targetX: number | null) => void;
  pulseSpeaker: () => void;
  slamStamp: () => void;
  dropIntake: () => void;
  shipRun: () => void;
}

export interface Buildings extends Setters {
  view: Container;
  /** 压在工单箱上面的一层（机械臂伸到带上）。 */
  over: Container;
  /** 监控室玻璃房里的空位（工头猫头鹰摆在这）。 */
  owlSlot: Container;
  tick: (dt: number, t: number) => void;
  /** 设计工位绘图仪 / 实现工位机械臂有没有活干；机械臂焊哪只箱子（x）。 */
  setWork: (design: boolean, build: boolean, targetX: number | null) => void;
}

export interface Kit {
  hooks: BuildingHooks;
  view: Container;
  over: Container;
  owlSlot: Container;
  /** 每帧要跑的动画（各栋厂房往里加）。 */
  ticks: ((dt: number, t: number) => void)[];
  /** 给一个容器接上「点一下开某个面板」。 */
  tap: (target: Container, key: OpenKey) => void;
  set: Setters;
}

export function createKit(hooks: BuildingHooks): Kit {
  const view = new Container();
  // 机械臂与铭牌压在传送带上面，但不吃点击：点它们等于点后面的机器。
  const over = new Container();
  over.eventMode = 'none';
  const owlSlot = new Container();
  const noop = (): void => {};
  return {
    hooks,
    view,
    over,
    owlSlot,
    ticks: [],
    tap: (target, key) => {
      target.on('pointertap', () => hooks.open(key));
    },
    // 各栋厂房在创建时把自己的动作登记上来（没登记的保持空动作）。
    set: {
      setPending: noop,
      setBoard: noop,
      setTokens: noop,
      setWatchdog: noop,
      setDockCount: noop,
      setStoreCount: noop,
      setDesign: noop,
      setBuild: noop,
      pulseSpeaker: noop,
      slamStamp: noop,
      dropIntake: noop,
      shipRun: noop,
    },
  };
}

/** 可点的一栋：悬停放大 + 报名字（点击由 kit.tap 统一接）。 */
export function clickable(view: Container, cx: number, by: number, box: [number, number, number, number], name: string, hooks: BuildingHooks): Container {
  view.pivot.set(cx, by);
  view.position.set(cx, by);
  view.eventMode = 'static';
  view.cursor = 'pointer';
  view.hitArea = new Rectangle(box[0], box[1], box[2], box[3]);
  view.on('pointerover', () => {
    view.scale.set(1.035);
    hooks.tip(view, name);
  });
  view.on('pointerout', () => {
    view.scale.set(1);
    hooks.tip(view, null);
  });
  return view;
}
