/**
 * 低多边形场景 · 世界：Three.js 渲染器、等距正交相机、日光与天光、每帧循环、点选与镜头。
 *
 * 对外与 2D 场景同一套动作（scene/world.ts 的 FactoryWorld）：setView / fx / setSelected /
 * focus / resetCamera / setMuted / destroy——React 那边（FactoryScene）不用知道里面是 Pixi 还是 Three。
 *
 * 镜头：等距固定机位（偏航 45°、俯角 38°），滚轮绕着指针放大（1–3.2 倍），拖动平移。
 * 天色：按本机时间取（sky.ts），每 20 秒重算一次；夜里灯笼、窗、路灯、萤火亮起。
 */
import * as THREE from 'three';
import type { FactoryView, FxEvent } from '../model';
import { createSfx } from '../scene/audio';
import type { FactoryWorld, WorldHandlers } from '../scene/world';
import { createPickRegistry, type Ctx, type Pickable } from './ctx';
import { createFx } from './fx';
import { createGardeners } from './gardeners';
import { disposeTree } from './geo';
import { createIsland } from './island';
import { createLabels } from './labels';
import { BARN, CAMERA, GRANDSTAND, ISLAND, setLayoutYaw } from './layout3d';
import { createPits } from './pits';
import { createProps } from './props';
import { css, skyAt, type Sky } from './sky';

const xpWord = (xp: number, word: string): string => (xp > 0 ? `+${xp} 经验 · ${word}` : word);
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const hourNow = (): number => {
  const now = new Date();
  return now.getHours() + now.getMinutes() / 60;
};
/** 调试：地址带 `fct3q=0|1|2` 把画质档钉死（0 高 / 1 中 / 2 省），不自动降档。 */
const qualityOverride = (): number | null => {
  const hit = /[?&#]fct3q=([0-3])\b/.exec(`${window.location.search}${window.location.hash}`);
  return hit ? Number(hit[1]) : null;
};
/** 性能自检：地址带 `fct3fps` 时右下角显示实时帧率与画质档。 */
const fpsMeterOn = (): boolean => /[?&#]fct3fps\b/.test(`${window.location.search}${window.location.hash}`);
/** 预览用：地址带 `fct3hour=18.5`（? 或 # 里都行）把天色钉在那个钟点，不跟真实时间。 */
const hourOverride = (): number | null => {
  const hit = /[?&#]fct3hour=([\d.]+)/.exec(`${window.location.search}${window.location.hash}`);
  const hour = hit ? Number(hit[1]) : Number.NaN;
  return Number.isFinite(hour) ? hour : null;
};

export async function createFactoryWorld(
  mount: HTMLElement,
  handlers: WorldHandlers,
  initial: { view: FactoryView | null; selected: string | null; muted: boolean; yaw?: number },
): Promise<FactoryWorld> {
  // 性能：视网膜屏上限 1.5 倍（2 倍是 4 倍像素量）；像素密度够高时关掉 MSAA（屏幕本身已在缩放）。
  const dpr = window.devicePixelRatio || 1;
  const renderer = new THREE.WebGLRenderer({ antialias: dpr < 1.5, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(dpr, 1.5));
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  // 阴影不逐帧重算：每两帧更新一次（树摆、园丁这些小动作肉眼看不出来）。
  renderer.shadowMap.autoUpdate = false;
  renderer.domElement.className = 'fct3-canvas';
  mount.appendChild(renderer.domElement);
  const canvas = renderer.domElement;

  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 700);
  const hemi = new THREE.HemisphereLight(0xffffff, 0x888888, 1);
  const sun = new THREE.DirectionalLight(0xffffff, 1);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  sun.shadow.camera.left = -86;
  sun.shadow.camera.right = 86;
  sun.shadow.camera.top = 86;
  sun.shadow.camera.bottom = -86;
  sun.shadow.camera.near = 20;
  sun.shadow.camera.far = 420;
  sun.shadow.bias = -0.0006;
  sun.shadow.normalBias = 0.5;
  scene.add(hemi, sun, sun.target);

  const stars = document.createElement('div');
  stars.className = 'fct3-stars';
  mount.appendChild(stars);
  const labels = createLabels(mount);
  const hoverTip = document.createElement('div');
  hoverTip.className = 'fct3-hover';
  hoverTip.style.display = 'none';
  labels.root.appendChild(hoverTip);

  const sfx = createSfx();
  sfx.setMuted(initial.muted);
  /** 页面在后台时只画不说：不出声。 */
  const say = (name: Parameters<typeof sfx.play>[0]): void => {
    if (document.visibilityState === 'visible') sfx.play(name);
  };

  let down: { x: number; y: number } | null = null;
  let dragged = false;
  let hovered: Pickable | null = null;
  let pointer = { x: 0, y: 0, inside: false };
  const ctx: Ctx = {
    labels,
    pick: createPickRegistry(),
    say,
    swallowed: () => dragged,
    open: handlers.open,
    select: handlers.select,
  };

  const fx = createFx(labels);
  const island = createIsland();
  const props = createProps(ctx);
  const pits = createPits(ctx, {
    onGrow: (at) => fx.puff(new THREE.Vector3(at.x, 2, at.z), 5, 0xc9a27a),
    onSow: (at) => fx.puff(new THREE.Vector3(at.x, 2, at.z), 6, 0xc9a27a),
  });
  const gardeners = createGardeners(ctx, { drops: (at, color) => fx.drops(at, color) });
  scene.add(island.group, props.group, pits.group, gardeners.group, fx.group);

  /* ── 镜头 ── */
  const target = new THREE.Vector3();
  const home = new THREE.Vector3();
  const camDir = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const camBack = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const look = new THREE.Vector3();
  let zoom = 1;
  let width = 1;
  let height = 1;
  /** 方位角（度）：0 水平 / 30 斜角 / 90 / 180 / 270，用户可设。 */
  let yawDeg = initial.yaw ?? 30;

  /** 取景（owner 2026-12-14「牧场尽量大」）:按当前角度算牧场的实际投影范围，
   *  视野贴着它取——每个角度都尽量占满画面，且不裁切。 */
  const fit: { h: number; w: number; back: number } = { h: CAMERA.viewH, w: CAMERA.viewWMin, back: 0 };
  const computeFit = (rad: number): void => {
    const sp = Math.sin(CAMERA.pitch);
    const cp = Math.cos(CAMERA.pitch);
    // 岛在屏幕横向的半宽、以及沿「屏幕上下」方向的半深（矩形随角度旋转）。
    const halfW = ISLAND.halfX * Math.abs(Math.cos(rad)) + ISLAND.halfZ * Math.abs(Math.sin(rad));
    const halfDepth = ISLAND.halfX * Math.abs(Math.sin(rad)) + ISLAND.halfZ * Math.abs(Math.cos(rad));
    const above = sp * halfDepth + 18 * cp + 4;   // 顶：建筑最高处（谷仓屋顶）+ 余量
    const below = sp * halfDepth + 27 * cp + 6;   // 底：岛身下沿深 27 + 余量
    fit.h = above + below;
    fit.w = halfW * 2 + 12;
    // 上下不对称（底下有岛身）：把注视点沿「屏幕下」挪一点，让画面上下留白匀称。
    fit.back = (above - below) / 2 / sp;
  };

  /** 按当前方位角重算相机基向量与默认注视点（场地布局的「朝镜头」偏移也跟着转）。 */
  const applyOrientation = (): void => {
    const rad = (yawDeg * Math.PI) / 180;
    setLayoutYaw(rad);
    const pitch = CAMERA.pitch;
    camDir.set(Math.cos(pitch) * Math.sin(rad), Math.sin(pitch), Math.cos(pitch) * Math.cos(rad));
    camRight.set(Math.cos(rad), 0, -Math.sin(rad));
    camBack.set(-Math.sin(rad), 0, -Math.cos(rad));
    camUp.crossVectors(camRight, camDir.clone().negate()).normalize();
    computeFit(rad);
    props.setFacing(rad);
    home.set(0, 0, 0);
  };
  applyOrientation();

  const applyCamera = (): void => {
    const aspect = width / height;
    let h = fit.h / zoom;
    let w = h * aspect;
    if (w < fit.w / zoom) {
      w = fit.w / zoom;
      h = w / aspect;
    }
    camera.left = -w / 2;
    camera.right = w / 2;
    camera.top = h / 2;
    camera.bottom = -h / 2;
    // 抖动：相机与注视点一起挪，画面整体抖而不转。
    look.copy(target).addScaledVector(camBack, fit.back).addScaledVector(camRight, fx.offset.x).addScaledVector(camUp, fx.offset.y);
    camera.position.copy(look).addScaledVector(camDir, 260);
    camera.lookAt(look);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  };
  const clampTarget = (): void => {
    target.x = clamp(target.x, -ISLAND.halfX * 0.92, ISLAND.halfX * 0.92);
    target.z = clamp(target.z, -ISLAND.halfZ * 0.92, ISLAND.halfZ * 0.92);
  };
  const resize = (): void => {
    width = mount.clientWidth || 1;
    height = mount.clientHeight || 1;
    renderer.setSize(width, height, false);
    applyCamera();
  };
  const observer = new ResizeObserver(resize);
  observer.observe(mount);
  target.copy(home);
  resize();

  /* ── 指针：拖动平移、滚轮缩放、悬停名牌、点击 ── */
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const toNdc = (clientX: number, clientY: number): THREE.Vector2 => {
    const rect = canvas.getBoundingClientRect();
    return ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
  };
  const groundAt = (clientX: number, clientY: number): THREE.Vector3 | null => {
    ray.setFromCamera(toNdc(clientX, clientY), camera);
    return ray.ray.intersectPlane(ground, new THREE.Vector3());
  };

  const onDown = (event: PointerEvent): void => {
    down = { x: event.clientX, y: event.clientY };
    dragged = false;
    sfx.unlock();
    canvas.setPointerCapture(event.pointerId);
  };
  const onMove = (event: PointerEvent): void => {
    pointer = { x: event.clientX, y: event.clientY, inside: true };
    if (down) {
      const dx = event.clientX - down.x;
      const dy = event.clientY - down.y;
      if (!dragged && Math.hypot(dx, dy) < 6) return;
      dragged = true;
      const units = CAMERA.viewH / zoom / height;
      target.addScaledVector(camRight, -dx * units);
      target.addScaledVector(camBack, (dy * units) / Math.sin(CAMERA.pitch));
      clampTarget();
      applyCamera();
      return;
    }
    const entry = ctx.pick.hit(toNdc(event.clientX, event.clientY), camera);
    if (entry !== hovered) {
      hovered?.onHover?.(false);
      entry?.onHover?.(true);
      hovered = entry;
      canvas.style.cursor = entry ? 'pointer' : 'grab';
      hoverTip.textContent = entry?.tip ?? '';
    }
  };
  const onUp = (event: PointerEvent): void => {
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    if (down && !dragged) {
      const entry = ctx.pick.hit(toNdc(event.clientX, event.clientY), camera);
      if (entry) entry.onClick();
      else handlers.select(null);
    }
    down = null;
  };
  const onLeave = (): void => {
    pointer = { ...pointer, inside: false };
    hovered?.onHover?.(false);
    hovered = null;
    hoverTip.style.display = 'none';
  };
  const onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const before = groundAt(event.clientX, event.clientY);
    zoom = clamp(zoom * Math.exp(-event.deltaY * 0.0015), 1, 3.2);
    applyCamera();
    const after = groundAt(event.clientX, event.clientY);
    if (before && after) target.add(before).sub(after);
    clampTarget();
    applyCamera();
  };
  canvas.addEventListener('pointerdown', onDown);
  canvas.addEventListener('pointermove', onMove);
  canvas.addEventListener('pointerup', onUp);
  canvas.addEventListener('pointercancel', onUp);
  canvas.addEventListener('pointerleave', onLeave);
  // 滚轮挂在容器上而不是画布上：指针停在木牌 / 气泡这些标签上时也能缩放（标签不挡滚轮）。
  mount.addEventListener('wheel', onWheel, { passive: false });

  /* ── 天色 ── */
  const fixedHour = hourOverride();
  let sky: Sky = skyAt(fixedHour ?? hourNow());
  let skyClock = 0;
  const applySky = (next: Sky): void => {
    mount.style.background = `linear-gradient(180deg, ${css(next.top)} 0%, ${css(next.bottom)} 100%)`;
    sun.color.setHex(next.sun);
    sun.intensity = next.sunI * 2.5;
    sun.position.set(next.dir[0], next.dir[1], next.dir[2]).multiplyScalar(200);
    sun.target.position.set(0, 0, 0);
    hemi.color.setHex(next.hemiSky);
    hemi.groundColor.setHex(next.hemiGround);
    hemi.intensity = next.hemiI * 2.1;
    stars.style.opacity = String(next.night);
  };
  applySky(sky);

  /* ── 每帧 ── */
  // 帧率封顶 60：ProMotion 屏会按 120Hz 叫 rAF，翻倍的工作量换不来肉眼可见的流畅。
  const FRAME_MS = 1000 / 60;
  let last = performance.now();
  let time = 0;
  let frameCount = 0;
  // 弹层打开时整场暂停（dev 2026-12-16「审阅台弹框卡顿」根因）：签字台的磨砂弹层盖在
  // 画布上，画布还在 60fps 重绘时，backdrop-filter 每帧都要把整屏重新模糊一遍——GPU
  // 被持续打满，弹框里的滚动/输入全变橡皮。被弹层完全盖住时渲染是纯浪费，停表即治。
  let paused = false;
  renderer.shadowMap.needsUpdate = true;
  // 画质档：0 高 / 1 中 / 2 省 / 3 极省。降过档的设备记下来，下次直接进对档（不用每次现场降）。
  const QUALITY_KEY = 'plannotator-factory-quality';
  const savedQuality = (): number | null => {
    try {
      const raw = localStorage.getItem(QUALITY_KEY);
      const value = raw === null ? Number.NaN : Number(raw);
      return Number.isInteger(value) && value >= 0 && value <= 3 ? value : null;
    } catch {
      return null;
    }
  };
  let quality = savedQuality() ?? 0;
  let slowWindows = 0;
  const pinned = qualityOverride();
  let perfFrames = 0;
  let perfStart = performance.now();
  const applyQuality = (): void => {
    // 实测：填充率是大头（像素倍率），阴影贴图影响很小——省档也给 768，影子不至于糊。
    const shadow = [1024, 1024, 768, 512][quality] ?? 512;
    const ratio = [1.5, 1.25, 1, 0.9][quality] ?? 0.9;
    renderer.setPixelRatio(Math.min(dpr, ratio));
    if (sun.shadow.mapSize.x !== shadow) {
      sun.shadow.mapSize.set(shadow, shadow);
      sun.shadow.map?.dispose();
      sun.shadow.map = null;
    }
    renderer.shadowMap.needsUpdate = true;
  };
  if (pinned !== null) quality = pinned;
  applyQuality();
  const degrade = (): void => {
    quality = Math.min(3, quality + 1);
    applyQuality();
    // 降档后重新计窗口（前 1.5 秒是画质切换的抖动期，不算）。
    perfFrames = 0;
    perfStart = performance.now() + 1500;
    slowWindows = 0;
    try {
      localStorage.setItem(QUALITY_KEY, String(quality));
    } catch {
      /* 存不上就算了 */
    }
  };
  // 帧率读数（仅调试，地址带 fct3fps 时出现）：每 15 帧取一次平均。
  const meter = fpsMeterOn() ? document.createElement('div') : null;
  let meterFrames = 0;
  let meterLast = performance.now();
  if (meter) {
    meter.className = 'fct3-fps';
    mount.appendChild(meter);
  }
  const frame = (now: number): void => {
    raf = requestAnimationFrame(frame);
    if (paused) return;
    const elapsed = now - last;
    if (elapsed < FRAME_MS - 2) return;
    // 自动降档：与右下角读数同一口径——1.5 秒窗口里「渲染帧数 / 墙钟时间」算实际帧率。
    // 开局 2 秒不计（着色器编译、贴图上传的慢帧），之后连续两个窗口低于 55 帧才降一档。
    if (pinned === null && quality < 3 && time > 2) {
      perfFrames += 1;
      if (now - perfStart >= 1500) {
        const fps = (perfFrames * 1000) / (now - perfStart);
        perfFrames = 0;
        perfStart = now;
        if (fps < 55) {
          slowWindows += 1;
          if (slowWindows >= 2) degrade();
        } else {
          slowWindows = 0;
        }
      }
    }
    // 跳过的那几帧把时间攒回来，动画速度不受影响。
    last = now - (elapsed % FRAME_MS);
    const dt = Math.min(elapsed / 1000, 0.1);
    time += dt;
    frameCount += 1;
    skyClock -= dt;
    if (skyClock <= 0) {
      skyClock = 20;
      sky = skyAt(fixedHour ?? hourNow());
      applySky(sky);
      renderer.shadowMap.needsUpdate = true;
    }
    island.update(dt, time, sky.night);
    props.update(dt, time, sky.night);
    pits.update(dt, time, sky.night);
    gardeners.update(dt, time);
    fx.update(dt);
    applyCamera();
    // 标签 30fps 就够（文字位置肉眼跟着走），省一半 DOM 写。
    if (frameCount % 2 === 0) labels.update(camera, width, height);
    if (hovered?.tip && pointer.inside) {
      const rect = mount.getBoundingClientRect();
      hoverTip.style.display = '';
      hoverTip.style.transform = `translate(${pointer.x - rect.left}px, ${pointer.y - rect.top - 14}px) translate(-50%, -100%)`;
    } else {
      hoverTip.style.display = 'none';
    }
    // 阴影半速更新。
    if (frameCount % 2 === 1) renderer.shadowMap.needsUpdate = true;
    renderer.render(scene, camera);
    if (meter) {
      meterFrames += 1;
      if (meterFrames >= 15) {
        const fps = Math.round((meterFrames * 1000) / (now - meterLast));
        meterFrames = 0;
        meterLast = now;
        const calls = renderer.info.render.calls;
        const tris = renderer.info.render.triangles;
        meter.textContent = `${fps} fps · 画质 ${['高', '中', '省', '极省'][quality] ?? '极省'} · ${calls} 绘制 · ${(tris / 1000).toFixed(1)}k 面`;
      }
    }
  };
  let raf = requestAnimationFrame(frame);

  /* ── 数据 ── */
  let lastCrates: FactoryView['crates'] = [];
  let lastView: FactoryView | null = null;
  let selected = initial.selected;
  const setView = (view: FactoryView): void => {
    lastCrates = view.crates;
    lastView = view;
    pits.setPits(view.crates, selected);
    gardeners.setWorkers(view.workers, pits.positionOf);
    let store = 0;
    for (const crate of view.crates) {
      if (crate.station === 'store') store++;
    }
    props.setBarn(store);
    props.setWatchdog(view.watchdog);
    props.setOwl({ busy: view.foremanBusy, sleeping: view.foremanSleeping });
  };

  /** 树顶上方（飘字落点）。 */
  const above = (req: string, extra = 3): THREE.Vector3 => {
    const at = pits.positionOf(req);
    return at ? new THREE.Vector3(at.x, pits.labelY(req) + extra, at.z) : new THREE.Vector3(0, 16, 0);
  };
  const calloutTop = new THREE.Vector3(GRANDSTAND.x, GRANDSTAND.top + 9, GRANDSTAND.z);
  const barnTop = new THREE.Vector3(BARN.x, 18, BARN.z);

  const play = (events: FxEvent[]): void => {
    for (const event of events) {
      switch (event.kind) {
        case 'new-order':
          say('pop');
          fx.floatText(above(event.req, 6), xpWord(event.xp, '新工单'), 0xfff3b0);
          break;
        case 'advance':
          say('advance');
          fx.floatText(above(event.req), xpWord(event.xp, event.label), 0x9be28a);
          break;
        case 'ship': {
          // 完工留在圃里：树上结金果庆祝，归档才走。
          say('ship');
          pits.cheer(event.req);
          gardeners.cheer(event.req);
          const at = above(event.req, 4);
          fx.confetti(at, 46);
          fx.floatText(above(event.req, 8), xpWord(event.xp, '完工'), 0xffd166);
          break;
        }
        case 'store':
          say('pop');
          fx.floatText(barnTop, '入仓', 0xffffff);
          break;
        case 'start':
          say('click');
          fx.floatText(above(event.req), '开工!', 0x9be28a);
          break;
        case 'alarm':
          say('alarm');
          fx.floatText(calloutTop, `厂长呼叫 · ${event.count} 件待签`, 0xffb020);
          break;
        case 'stamp':
          say('stamp');
          fx.shake(0.9);
          fx.confetti(new THREE.Vector3(calloutTop.x, calloutTop.y - 4, calloutTop.z), 30);
          fx.floatText(calloutTop, '✓ 已签字', 0x9be28a);
          break;
        case 'deliver':
          say('ding');
          fx.floatText(above(event.req), xpWord(event.xp, '交付'), 0x8cc8ff);
          break;
        case 'verdict': {
          say(event.approved ? 'coin' : 'stamp');
          const at = above(event.req);
          fx.floatText(at, xpWord(event.xp, event.approved ? '批准' : '退回'), event.approved ? 0xffd166 : 0xff9fb2);
          if (event.approved) fx.confetti(at, 24);
          break;
        }
        case 'speech':
          props.owlSay(event.text);
          say('speech');
          break;
        case 'telegram':
          props.pulseChime();
          say('telegram');
          break;
        case 'levelup':
          say('levelup');
          fx.shake(1.3);
          for (const [x, z] of [[0, 0], [-26, 12], [24, -14]] as const) fx.confetti(new THREE.Vector3(x, 20, z), 60);
          break;
        case 'trophy':
          say('ding');
          fx.confetti(new THREE.Vector3(GRANDSTAND.x, GRANDSTAND.top + 12, GRANDSTAND.z), 36);
          break;
      }
    }
  };

  if (initial.view) setView(initial.view);

  return {
    setView,
    fx: play,
    setSelected: (req) => {
      selected = req;
      pits.setPits(lastCrates, selected);
    },
    focus: (req) => {
      const at = pits.positionOf(req);
      if (!at || zoom <= 1.01) return;
      target.set(at.x, 0, at.z);
      clampTarget();
      applyCamera();
    },
    resetCamera: () => {
      zoom = 1;
      target.copy(home);
      applyCamera();
    },
    setYaw: (deg) => {
      if (deg === yawDeg) return;
      yawDeg = deg;
      applyOrientation();
      // 方位变了：木牌 / 园丁站位这些「朝镜头」的偏移按新方位重排。
      if (lastView) setView(lastView);
      applyCamera();
    },
    setMuted: (muted) => sfx.setMuted(muted),
    // 弹层（签字台/档案/电报/会话框…）全屏盖住画布时暂停整场：磨砂层下的 60fps 重绘
    // 是纯浪费，还是弹框卡顿的根因。恢复时重置计时与降档观测，别把暂停期的停顿当卡顿。
    setPaused: (value: boolean) => {
      if (paused === value) return;
      paused = value;
      if (paused) {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
      } else {
        last = performance.now() - FRAME_MS;
        perfFrames = 0;
        perfStart = performance.now();
        slowWindows = 0;
        if (!raf) raf = requestAnimationFrame(frame);
      }
    },
    destroy: () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('pointerleave', onLeave);
      mount.removeEventListener('wheel', onWheel);
      labels.destroy();
      fx.destroy();
      disposeTree(scene);
      renderer.dispose();
      canvas.remove();
      stars.remove();
    },
  };
}
