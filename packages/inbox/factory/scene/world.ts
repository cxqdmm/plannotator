/**
 * 猫头鹰重工 2D · SVG/DOM 世界（owner 2026-12-16「2D 模式改造成 SVG DOM 结构」）：
 * 不再用 PixiJS/WebGL——整幅场景是原生 SVG + HTML 气泡：静态底景/建筑只画一次；
 * 动效优先 CSS（云、树摆、旗、灯、猫头鹰、狗、机器人水滴）；只有机器人关节/木牌落位
 * 这类需要逻辑的补间才开一个轻量 requestAnimationFrame，闲下来就停表。
 * 对外动作与 3D 场景完全同一套（FactoryWorld）：setView / fx / setSelected / focus / resetCamera / setMuted / setPaused / destroy。
 */
import { createSfx, type SfxName } from './audio';
import { createCrates } from './crates';
import { createDesks } from './desks';
import { createFx } from './fx';
import { createBubble, GRASS, hex } from './gfx';
import { STORE, TOWER, WORLD_H, WORLD_W } from './layout';
import { terrainSvg } from './terrain';
import { createWorkers } from './workers';
import { createYard } from './yard';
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
  focus: (req: string) => void;
  resetCamera: () => void;
  setMuted: (muted: boolean) => void;
  setPaused?: (paused: boolean) => void;
  destroy: () => void;
}

const xpWord = (xp: number, word: string): string => (xp > 0 ? `+${xp} 经验 · ${word}` : word);
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** 基础设施区的最高点（世界坐标）：看台猫头鹰的「干活中」气泡顶 ≈ y40（typing 气泡锚 y74、体上沿 ≈44）。 */
const TOP_WORLD_Y = 40;
/** 视口顶部净空（px）：顶栏（fct-top ≈50px 高）+ 余量——场景内容不许进这条带。 */
const TOP_CLEAR_PX = 64;

export async function createFactoryWorld(
  mount: HTMLElement,
  handlers: WorldHandlers,
  initial: { view: FactoryView | null; selected: string | null; muted: boolean },
): Promise<FactoryWorld> {
  mount.classList.add('fct-svg-mount');
  mount.style.background = hex(GRASS);

  const camera = document.createElement('div');
  camera.className = 'fct-svg-camera';
  const world = document.createElement('div');
  world.className = 'fct-svg-world';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('class', 'fct-svg-stage');
  svg.setAttribute('width', String(WORLD_W));
  svg.setAttribute('height', String(WORLD_H));
  svg.setAttribute('viewBox', `0 0 ${WORLD_W} ${WORLD_H}`);
  svg.setAttribute('aria-hidden', 'true');
  const terrainG = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  terrainG.setAttribute('class', 'svg-terrain');
  terrainG.innerHTML = terrainSvg();
  svg.appendChild(terrainG);
  const mkLayer = (cls: string): SVGGElement => {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('class', cls);
    svg.appendChild(g);
    return g;
  };
  const desksLayer = mkLayer('svg-layer-desks');
  const buildingsLayer = mkLayer('svg-layer-buildings');
  const cratesLayer = mkLayer('svg-layer-crates');
  const workersLayer = mkLayer('svg-layer-workers');
  const overlay = document.createElement('div');
  overlay.className = 'fct-svg-overlay';
  world.appendChild(svg);
  world.appendChild(overlay);
  camera.appendChild(world);
  mount.appendChild(camera);

  const sfx = createSfx();
  sfx.setMuted(initial.muted);
  const say = (name: SfxName): void => {
    if (document.visibilityState === 'visible') sfx.play(name);
  };

  /* ── 镜头拖拽 / 滚轮缩放 ── */
  let down: { x: number; y: number } | null = null;
  let dragged = false;
  const swallowed = (): boolean => dragged;
  const cam = { zoom: 1, cx: WORLD_W / 2, cy: WORLD_H / 2 };
  let width = 1;
  let height = 1;
  let camScale = 1;
  let camX = 0;
  let camY = 0;
  const applyCamera = (): void => {
    const scale = Math.min(width / WORLD_W, height / WORLD_H) * cam.zoom;
    const halfW = width / scale / 2;
    const halfH = height / scale / 2;
    cam.cx = clamp(cam.cx, Math.min(WORLD_W / 2, halfW - 140), Math.max(WORLD_W / 2, WORLD_W - halfW + 140));
    cam.cy = clamp(cam.cy, Math.min(WORLD_H / 2, halfH - 90), Math.max(WORLD_H / 2, WORLD_H - halfH + 90));
    camScale = scale;
    camX = width / 2 - cam.cx * scale;
    camY = height / 2 - cam.cy * scale;
    // 小窗不遮猫头鹰（owner 2026-12-17「限制 2D 画面离页面顶部的距离」）：默认全景
    // （zoom=1，此时纵向本就锁在居中、没有自由平移）下，基础设施区最高点（看台气泡
    // ≈世界 y40）距视口顶不足顶栏净空时，整幅画面下移补足——顶栏盖不住猫头鹰；
    // 底部多裁掉的草地被提示条压住，无碍。放大/平移后不干预，镜头照常自由。
    if (cam.zoom <= 1) {
      const topAt = TOP_WORLD_Y * scale + camY;
      if (topAt < TOP_CLEAR_PX) camY += TOP_CLEAR_PX - topAt;
    }
    camera.style.transform = `translate(${camX.toFixed(2)}px, ${camY.toFixed(2)}px) scale(${scale.toFixed(4)})`;
  };

  const fx = createFx(overlay, world);
  const tip = createBubble(overlay, 'svg-tip');
  tip.setVisible(false);
  const showTip = (name: string | null, x?: number, y?: number): void => {
    if (!name) {
      tip.setVisible(false);
      return;
    }
    tip.setText(name);
    tip.setPos(Number.isFinite(x) ? (x as number) : WORLD_W / 2, Number.isFinite(y) ? (y as number) - 8 : 100);
    tip.setVisible(true);
  };

  const desks = createDesks(desksLayer, {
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

  const crates = createCrates(cratesLayer, overlay, {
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
    land: (x, y) => fx.puff(x, y, 3),
    swallowed,
  });

  const workers = createWorkers(workersLayer, overlay, {
    open: (threadId) => {
      say('click');
      handlers.open('thread', threadId);
    },
    openWaiting: (req) => {
      say('click');
      handlers.open('waiting', req);
    },
    swallowed,
  });

  const yard = createYard(buildingsLayer, overlay, {
    say,
    swallowed,
    open: (key) => {
      handlers.open(key);
    },
    tip: showTip,
  });

  /* ── 轻量主循环：只有机器人/木牌补间需要时才跑，闲下来自动停表 ── */
  let paused = false;
  let destroyed = false;
  let running = false;
  let raf = 0;
  let time = 0;
  let last = performance.now();
  const frame = (now: number): void => {
    raf = 0;
    if (destroyed || paused || document.hidden) {
      running = false;
      return;
    }
    const raw = (now - last) / 1000;
    last = now;
    const dt = Math.min(raw, 0.1);
    time += dt;
    const crateActive = crates.tick(dt, time);
    const workerActive = workers.tick(dt, time);
    if (crateActive || workerActive) {
      raf = requestAnimationFrame(frame);
    } else {
      running = false;
    }
  };
  const wake = (): void => {
    if (destroyed || paused || document.hidden || running) return;
    running = true;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  };

  const onResize = (): void => {
    width = mount.clientWidth || 1;
    height = mount.clientHeight || 1;
    applyCamera();
  };
  const observer = new ResizeObserver(onResize);
  observer.observe(mount);
  width = mount.clientWidth || 1;
  height = mount.clientHeight || 1;
  applyCamera();

  const onDown = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    down = { x: event.clientX, y: event.clientY };
    dragged = false;
    sfx.unlock();
  };
  const onMove = (event: PointerEvent): void => {
    if (!down) return;
    const dx = event.clientX - down.x;
    const dy = event.clientY - down.y;
    if (!dragged && Math.hypot(dx, dy) < 6) return;
    if (!dragged) {
      // 只有真的拖起来才捕获指针，避免普通点击被重定向到挂载容器。
      try {
        mount.setPointerCapture(event.pointerId);
      } catch {
        /* 忽略 */
      }
    }
    dragged = true;
    mount.classList.add('is-dragging');
    cam.cx -= dx / camScale;
    cam.cy -= dy / camScale;
    down = { x: event.clientX, y: event.clientY };
    applyCamera();
  };
  const release = (event?: PointerEvent): void => {
    if (event && mount.hasPointerCapture(event.pointerId)) {
      try {
        mount.releasePointerCapture(event.pointerId);
      } catch {
        /* 忽略 */
      }
    }
    down = null;
    mount.classList.remove('is-dragging');
  };
  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const rect = mount.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    const beforeX = (px - camX) / camScale;
    const beforeY = (py - camY) / camScale;
    cam.zoom = clamp(cam.zoom * Math.exp(-event.deltaY * 0.0015), 1, 3);
    applyCamera();
    const afterX = (px - camX) / camScale;
    const afterY = (py - camY) / camScale;
    cam.cx += beforeX - afterX;
    cam.cy += beforeY - afterY;
    applyCamera();
  };
  const onBackgroundClick = (): void => {
    if (!dragged) handlers.select(null);
  };
  const onVisibility = (): void => {
    if (document.hidden) {
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    } else if (!paused) {
      wake();
    }
  };
  const onLeave = (): void => release();
  mount.addEventListener('pointerdown', onDown);
  mount.addEventListener('pointermove', onMove);
  mount.addEventListener('pointerup', release);
  mount.addEventListener('pointercancel', release);
  mount.addEventListener('pointerleave', onLeave);
  mount.addEventListener('wheel', onWheel, { passive: false });
  mount.addEventListener('click', onBackgroundClick);
  document.addEventListener('visibilitychange', onVisibility);

  /* ── 数据 ── */
  const setView = (view: FactoryView): void => {
    crates.setCrates(view.crates);
    desks.setDesks(view.crates);
    workers.setWorkers(view.workers, crates.positionOf);
    let store = 0;
    for (const crate of view.crates) {
      if (crate.station === 'store') store++;
    }
    yard.setStoreCount(store);
    yard.setWatchdog(view.watchdog);
    yard.setOwlState({ busy: view.foremanBusy, sleeping: view.foremanSleeping });
    wake();
  };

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
          yard.sayOwl(event.text);
          say('speech');
          break;
        case 'telegram':
          yard.pulseSpeaker();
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
    wake();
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
    setPaused: (value) => {
      if (paused === value) return;
      paused = value;
      mount.classList.toggle('fct-svg-paused', paused);
      if (paused) {
        running = false;
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      } else {
        last = performance.now();
        wake();
      }
    },
    destroy: () => {
      destroyed = true;
      running = false;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      observer.disconnect();
      mount.removeEventListener('pointerdown', onDown);
      mount.removeEventListener('pointermove', onMove);
      mount.removeEventListener('pointerup', release);
      mount.removeEventListener('pointercancel', release);
      mount.removeEventListener('pointerleave', onLeave);
      mount.removeEventListener('wheel', onWheel);
      mount.removeEventListener('click', onBackgroundClick);
      document.removeEventListener('visibilitychange', onVisibility);
      desks.destroy();
      crates.destroy();
      workers.destroy();
      yard.destroy();
      tip.destroy();
      fx.destroy();
      camera.remove();
      mount.classList.remove('fct-svg-mount', 'fct-svg-paused', 'is-dragging');
    },
  };
}
