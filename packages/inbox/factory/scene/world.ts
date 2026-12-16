/**
 * 数字化工厂 · 世界：Pixi 应用、图层、镜头、每帧循环。
 *
 * 对外只有五个动作：setView（数据变了）/ fx（演出）/ setSelected / focus / resetCamera。
 * 数据怎么来的、面板怎么开的，都在 React 那边；这里只管把「工厂此刻长什么样」画出来。
 *
 * 镜头：默认整座工厂等比铺满窗口；滚轮放大（1–3 倍，绕着指针），拖动平移。
 */
import 'pixi.js/unsafe-eval';
import { Application, Container } from 'pixi.js';
import { CREAM, WOOD_DARK, bubble, clamp } from './art';
import { createSfx } from './audio';
import { createBuildings, type OpenKey } from './buildings';
import { createCrates } from './crates';
import { createDesks } from './desks';
import { createFx } from './fx';
import { STORE, TOWER, WORLD_H, WORLD_W } from './layout';
import { createOwl } from './owl';
import { createCloudShadows, drawTerrain } from './terrain';
import { createWorkers } from './workers';
import type { FactoryView, FxEvent } from '../model';

export interface WorldHandlers {
  select: (req: string | null) => void;
  /** key=面板键（buildings 的 OpenKey、'thread'、'dossier'）；id=工单 req 或会话 threadId。 */
  open: (key: string, id?: string) => void;
}

export interface FactoryWorld {
  setView: (view: FactoryView) => void;
  fx: (events: FxEvent[]) => void;
  setSelected: (req: string | null) => void;
  /** 镜头拉近时把某只箱子放到画面中央。 */
  focus: (req: string) => void;
  resetCamera: () => void;
  setMuted: (muted: boolean) => void;
  /** 全屏弹层盖住画布时暂停整场（2D 回退同样照办）。 */
  setPaused?: (paused: boolean) => void;
  /** 低多边形场景的镜头方位（度）；2D 回退没有这个动作。 */
  setYaw?: (deg: number) => void;
  destroy: () => void;
}

const xpWord = (xp: number, word: string): string => (xp > 0 ? `+${xp} 经验 · ${word}` : word);

export async function createFactoryWorld(
  mount: HTMLElement,
  handlers: WorldHandlers,
  initial: { view: FactoryView | null; selected: string | null; muted: boolean; /** 3D 场景才有；2D 忽略。 */ yaw?: number },
): Promise<FactoryWorld> {
  const app = new Application();
  await app.init({
    background: 0x7bc964,
    antialias: true,
    resizeTo: mount,
    resolution: Math.min(window.devicePixelRatio || 1, 2),
    autoDensity: true,
    preference: 'webgl',
  });
  mount.appendChild(app.canvas);

  const world = new Container();
  const sfx = createSfx();
  sfx.setMuted(initial.muted);
  const fx = createFx(app.renderer);
  /** 页面在后台时只画不说：不出声。 */
  const say = (name: Parameters<typeof sfx.play>[0]): void => {
    if (document.visibilityState === 'visible') sfx.play(name);
  };

  // 悬停名牌（厂房用；箱子和工人有自己的名字气泡）。
  const tip = bubble('', 12, { bg: CREAM, fg: WOOD_DARK });
  tip.view.visible = false;
  fx.view.addChild(tip.view);
  let tipFor: Container | null = null;
  let tipName: string | null = null;
  const showTip = (view: Container, name: string | null): void => {
    if (!name) {
      tip.view.visible = false;
      tipFor = null;
      tipName = null;
      return;
    }
    tipName = name;
    const bounds = view.getBounds();
    const at = world.toLocal({ x: bounds.x + bounds.width / 2, y: bounds.y });
    tip.setText(name);
    tip.view.position.set(at.x, at.y - 2);
    tip.view.visible = true;
    tipFor = view;
  };

  // 镜头拖拽：移动超过 6px 就算拖，这一轮松手不再算点击。
  let down: { x: number; y: number } | null = null;
  let dragged = false;
  const swallowed = (): boolean => dragged;

  const buildings = createBuildings({
    open: (key: OpenKey) => {
      say('click');
      handlers.open(key);
    },
    tip: showTip,
    spark: (x, y) => fx.sparks(x, y),
    puff: (x, y) => fx.puff(x, y),
  });
  const desks = createDesks({
    openDossier: (req) => {
      say('click');
      handlers.open('dossier', req);
    },
    archive: (req) => {
      say('click');
      handlers.open('archive', req);
    },
    puff: (x, y, count) => fx.puff(x, y, count),
    swallowed,
  });
  // 悬浮层：hover 名牌 / 待签气泡等「必须在最顶」的浮动件（world 最后一个孩子）。
  const overlay = new Container();
  const crates = createCrates({
    select: (req) => {
      say('select');
      handlers.select(req);
    },
    openSign: (req) => {
      say('click');
      handlers.open('review', req);
    },
    openDlv: (req) => {
      say('click');
      handlers.open('dlv', req);
    },
    openWaiting: (req) => {
      say('click');
      handlers.open('waiting', req);
    },
    overlay,
    swallowed,
    land: (x, y) => fx.puff(x, y, 3),
  });
  const workers = createWorkers({
    open: (threadId) => {
      say('click');
      handlers.open('thread', threadId);
    },
    swallowed,
  });
  const owl = createOwl();
  buildings.owlSlot.addChild(owl.view);

  const terrain = drawTerrain();
  terrain.cacheAsTexture(true);
  const cloud = createCloudShadows();
  // 园丁站位居已后撤到土堆后沿之外（dy=-26），与土堆几乎无像素重叠，
  // 图层保持原始顺序（园丁最上）——点击判定「后画的优先」，园丁才能点到开直播（owner 2026-12-12）。
  world.addChild(terrain, cloud.view, desks.view, buildings.view, crates.view, buildings.over, workers.view, fx.view, overlay);
  app.stage.addChild(world);

  /* ── 镜头 ── */
  const cam = { zoom: 1, cx: WORLD_W / 2, cy: WORLD_H / 2 };
  const applyCamera = (): void => {
    const { width, height } = app.screen;
    const scale = Math.min(width / WORLD_W, height / WORLD_H) * cam.zoom;
    const halfW = width / scale / 2;
    const halfH = height / scale / 2;
    // 画面比工厂大时居中；比工厂小时不许拖出边界（留一点余量给边缘的树）。
    cam.cx = clamp(cam.cx, Math.min(WORLD_W / 2, halfW - 140), Math.max(WORLD_W / 2, WORLD_W - halfW + 140));
    cam.cy = clamp(cam.cy, Math.min(WORLD_H / 2, halfH - 90), Math.max(WORLD_H / 2, WORLD_H - halfH + 90));
    world.scale.set(scale);
    world.position.set(width / 2 - cam.cx * scale + fx.offset.x, height / 2 - cam.cy * scale + fx.offset.y);
  };

  app.stage.eventMode = 'static';
  app.stage.hitArea = app.screen;
  app.stage.on('pointerdown', (event) => {
    down = { x: event.global.x, y: event.global.y };
    dragged = false;
    sfx.unlock();
  });
  app.stage.on('pointermove', (event) => {
    if (!down) return;
    const dx = event.global.x - down.x;
    const dy = event.global.y - down.y;
    if (!dragged && Math.hypot(dx, dy) < 6) return;
    dragged = true;
    cam.cx -= dx / world.scale.x;
    cam.cy -= dy / world.scale.y;
    down = { x: event.global.x, y: event.global.y };
    applyCamera();
  });
  const release = (): void => {
    down = null;
  };
  app.stage.on('pointerup', release);
  app.stage.on('pointerupoutside', release);
  app.stage.on('pointertap', (event) => {
    if (event.target === app.stage && !dragged) handlers.select(null);
  });

  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const rect = app.canvas.getBoundingClientRect();
    const pointer = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    const before = world.toLocal(pointer);
    cam.zoom = clamp(cam.zoom * Math.exp(-event.deltaY * 0.0015), 1, 3);
    applyCamera();
    const after = world.toLocal(pointer);
    cam.cx += before.x - after.x;
    cam.cy += before.y - after.y;
    applyCamera();
  };
  app.canvas.addEventListener('wheel', onWheel, { passive: false });
  app.renderer.on('resize', () => {
    app.stage.hitArea = app.screen;
    applyCamera();
  });

  /* ── 每帧 ── */
  let time = 0;
  app.ticker.add((ticker) => {
    const dt = Math.min(ticker.deltaMS / 1000, 0.1);
    time += dt;
    cloud.tick(dt);
    desks.tick(dt, time);
    buildings.tick(dt, time);
    crates.tick(dt, time);
    workers.tick(dt, time);
    owl.tick(dt, time);
    fx.tick(dt);
    if (tipFor && tipName) showTip(tipFor, tipName);
    applyCamera();
  });

  /* ── 数据 ── */
  const setView = (view: FactoryView): void => {
    crates.setCrates(view.crates);
    desks.setDesks(view.crates);
    workers.setWorkers(view.workers, crates.positionOf);
    let store = 0;
    for (const crate of view.crates) {
      if (crate.station === 'store') store++;
    }
    buildings.setStoreCount(store);
    buildings.setWatchdog(view.watchdog);
    owl.setState({ busy: view.foremanBusy, sleeping: view.foremanSleeping });
  };

  // 演出落点：箱子所在桌的桌前（仓库里的箱子落在仓库门口）。
  const place = (req: string, fallback: { x: number; y: number }): { x: number; y: number } => {
    const at = crates.positionOf(req);
    return at && (at.x !== 0 || at.y !== 0) ? at : fallback;
  };

  const play = (events: FxEvent[]): void => {
    for (const event of events) {
      switch (event.kind) {
        case 'new-order': {
          say('pop');
          const at = place(event.req, { x: WORLD_W / 2, y: 430 });
          fx.floatText(at.x, at.y - 130, xpWord(event.xp, '新工单'), 0xfff6cf);
          break;
        }
        case 'advance': {
          say('advance');
          const at = place(event.req, { x: WORLD_W / 2, y: 430 });
          fx.floatText(at.x, at.y - 66, xpWord(event.xp, event.label), 0xa8e2a0);
          break;
        }
        case 'ship': {
          // 完工留在圃里（owner 2026-12-11 定稿,2026-12-12 园圃化）：树上结金果庆祝，归档才走。
          say('ship');
          crates.cheer(event.req);
          workers.cheer(event.req);
          const at = place(event.req, { x: WORLD_W / 2, y: 430 });
          fx.confetti(at.x, at.y - 60, 46);
          fx.floatText(at.x, at.y - 210, xpWord(event.xp, '完工'), 0xffd67a);
          break;
        }
        case 'store':
          say('pop');
          fx.floatText(STORE.cx, STORE.by - 140, '入仓', 0xffffff);
          break;
        case 'start': {
          say('click');
          const at = place(event.req, { x: WORLD_W / 2, y: 430 });
          fx.floatText(at.x, at.y - 66, '开工!', 0xa8e2a0);
          break;
        }
        case 'alarm':
          say('alarm');
          fx.floatText(TOWER.cx, 120, `厂长呼叫 · ${event.count} 件待签`, 0xffe08a);
          break;
        case 'stamp':
          say('stamp');
          fx.shake(5);
          fx.confetti(TOWER.cx, 140, 30);
          fx.floatText(TOWER.cx, 120, '✓ 已签字', 0xa8e2a0);
          break;
        case 'deliver': {
          say('ding');
          const at = place(event.req, { x: STORE.cx, y: STORE.by });
          fx.floatText(at.x, at.y - 96, xpWord(event.xp, '交付'), 0xb3e4f4);
          break;
        }
        case 'verdict': {
          say(event.approved ? 'coin' : 'stamp');
          const at = place(event.req, { x: STORE.cx, y: STORE.by });
          fx.floatText(at.x, at.y - 96, xpWord(event.xp, event.approved ? '批准' : '退回'), event.approved ? 0xffd67a : 0xffb3c1);
          if (event.approved) fx.confetti(at.x, at.y - 60, 24);
          break;
        }
        case 'speech':
          owl.say(event.text);
          say('speech');
          break;
        case 'telegram':
          buildings.pulseSpeaker();
          say('telegram');
          break;
        case 'levelup':
          say('levelup');
          fx.shake(7);
          for (const x of [300, 800, 1300]) fx.confetti(x, 300, 60);
          break;
        case 'trophy':
          say('ding');
          fx.confetti(TOWER.cx, 150, 36);
          break;
      }
    }
  };

  if (initial.view) setView(initial.view);
  crates.setSelected(initial.selected);
  applyCamera();

  return {
    setView,
    fx: play,
    setSelected: (req) => crates.setSelected(req),
    focus: (req) => {
      const at = crates.positionOf(req);
      if (!at || cam.zoom <= 1.01) return;
      cam.cx = at.x;
      cam.cy = at.y - 60;
      applyCamera();
    },
    resetCamera: () => {
      cam.zoom = 1;
      cam.cx = WORLD_W / 2;
      cam.cy = WORLD_H / 2;
      applyCamera();
    },
    setMuted: (muted) => sfx.setMuted(muted),
    setPaused: (paused) => {
      // 弹层全屏盖住画布时停 Pixi ticker：磨砂层下的重绘是纯浪费（同 3D 场景的根因）。
      if (paused) app.ticker.stop();
      else app.ticker.start();
    },
    destroy: () => {
      app.canvas.removeEventListener('wheel', onWheel);
      fx.destroy();
      app.destroy(true, { children: true, texture: true });
    },
  };
}
