/**
 * 低多边形场景 · 需求树圃：一个土堆 = 一张在線工单的需求之树，坑位固定（layout3d.pitAt），
 * 树圃按读书序落坑、离场补洞。空坑是翻好的浅土盘（标准 2×4=8 常驻，第三排按需现形）。
 *
 * 树按阶段长个：design=破土芽 → design-review=展叶苗 → dev=小树 → qa=孕蕾 →
 * code-review=开花 → done=金果满枝；阶段推进时弹一下、扬一把土。圃右后方立旗杆：
 * 小旗（需求色 / 完工染绿）+ 阶段牌 + 状态灯笼（干活呼吸 / 完工常亮 / 空闲暗）。
 * 完工盖金印章、树顶浮「入仓」钮。圃前木牌（DOM 标签）写着需求名、进度点、欠活角标、
 * 待签气泡与交付物数量。点树 = 档案；点木牌 = 选中；点待签 = 签字台；点交付物数 = 这张单的交付物。
 */
import * as THREE from 'three';
import { requirementStageLabel } from '@plannotator/core/requirements-types';
import type { CrateView } from '../model';
import { proxyCyl, type Ctx } from './ctx';
import { Kit, flatMaterial, flatMesh, glowMesh, mix } from './geo';
import { glowSprite } from './glow';
import type { Label } from './labels';
import { MAX_PITS, PIT, pitAt, poleOffset, signOffset } from './layout3d';

export interface Pits {
  group: THREE.Group;
  setPits: (list: CrateView[], selected: string | null) => void;
  /** 树心世界坐标（园丁站位、演出落点、镜头聚焦）。 */
  positionOf: (req: string) => THREE.Vector3 | null;
  /** 树顶高度（飘字挂在它上面）。 */
  labelY: (req: string) => number;
  /** 完工时树蹦一下。 */
  cheer: (req: string) => void;
  update: (dt: number, t: number, night: number) => void;
}

export interface PitsOptions {
  /** 阶段推进时在树脚扬一把土屑。 */
  onGrow: (at: THREE.Vector3) => void;
  /** 新工单（一包种子）落到圃里。 */
  onSow: (at: THREE.Vector3) => void;
}

interface Pit {
  req: string;
  data: CrateView;
  slot: number;
  group: THREE.Group;
  mound: THREE.Group;
  plant: THREE.Mesh;
  flag: THREE.Mesh;
  lantern: THREE.Mesh;
  glow: THREE.Sprite;
  stamp: THREE.Group;
  ring: THREE.Mesh;
  mark: THREE.Mesh;
  sack: THREE.Mesh;
  proxy: THREE.Mesh;
  sign: Label;
  stage: Label;
  store: Label;
  signing: Label;
  name: Label;
  /** 换坑的跳跃（剩余时长；<=0 不跳）。 */
  hop: number;
  fromX: number;
  fromZ: number;
  /** 种子落圃的剩余时长（<=0 已落定）。 */
  sow: number;
  /** 成长弹跳 / 完工欢呼的剩余时长。 */
  grow: number;
  cheer: number;
  hover: boolean;
  /** 退场（归档 / 销毁）的剩余时长；-1 = 还在。 */
  dying: number;
  seed: number;
}

const SOIL = 0xa8845c;
const SOIL_TOP = 0xb8966c;
const SOIL_DARK = 0x8a6a4a;
const LEAF = [0x5ea24e, 0x6fbf5a, 0x4f9a48];
/** 各阶段树顶高度（相对树根）：入仓钮、名牌、出场标记挂在它上面。 */
const TREE_TOP = [0, 3.4, 4.6, 8.6, 10.6, 12.4, 16.4];
const MOUND_TOP = 1.5;

const css = (color: number): string => `#${color.toString(16).padStart(6, '0')}`;

function treeGeometry(step: number): THREE.BufferGeometry {
  const k = new Kit();
  if (step <= 2) {
    const h = step === 1 ? 1.6 : 2.8;
    k.cyl(0.1, 0.14, h, 0x4d8a3f, { at: [0, h / 2, 0], jitter: 0.04 }, 4);
    const leaves = step === 1 ? 2 : 4;
    for (let i = 0; i < leaves; i++) {
      const a = (i / leaves) * Math.PI * 2 + 0.4;
      const r = step === 1 ? 0.75 : 1.0;
      const y = step === 1 ? h : h - (i % 2) * 0.9;
      k.octa(0.7, LEAF[i % 2], { at: [Math.cos(a) * r, y, Math.sin(a) * r], rot: [0, -a, 0.5], scale: [1.25, 0.35, 0.7], jitter: 0.06 });
    }
    return k.build();
  }
  const grow = (step - 3) / 3;
  const trunkH = 3.6 + grow * 4.6;
  const r = 2.3 + grow * 1.5;
  k.cyl(0.32 + grow * 0.12, 0.5 + grow * 0.2, trunkH + 0.6, 0x8a6a4a, { at: [0, trunkH / 2, 0], jitter: 0.07 }, 5);
  k.cyl(0.14, 0.2, 1.8, 0x8a6a4a, { at: [0.9, trunkH - 0.4, 0.2], rot: [0, 0, -0.9], jitter: 0.05 }, 4);
  const cy = trunkH + r * 0.55;
  k.ico(r, LEAF[0], { at: [-r * 0.42, cy, 0.1], jitter: 0.1 });
  k.ico(r * 0.86, LEAF[1], { at: [r * 0.5, cy + r * 0.12, -0.2], jitter: 0.1 });
  k.ico(r * 0.8, LEAF[2], { at: [0, cy + r * 0.72, 0.15], jitter: 0.1 });
  // 孕蕾（qa 起）
  if (step >= 4) {
    for (const [ax, ay, az] of [[-0.78, 0.05, 0.5], [0.8, 0.22, 0.45], [0.1, 1.25, 0.5]] as const) {
      k.octa(0.34, 0xff9fb2, { at: [ax * r, cy + ay * r, az * r], jitter: 0.03 });
    }
  }
  // 开花（code-review 起）
  if (step >= 5) {
    for (const [ax, ay, az] of [[-0.3, 0.5, 0.92], [0.55, 0.45, 0.78], [-0.62, 0.5, -0.62], [0.3, -0.1, 0.95], [0.05, 1.3, -0.35]] as const) {
      k.ico(0.36, 0xfffdf5, { at: [ax * r, cy + ay * r, az * r], jitter: 0 });
      k.octa(0.16, 0xffd166, { at: [ax * r * 1.07, cy + ay * r, az * r * 1.07], jitter: 0 });
    }
  }
  // 金果满枝（done）
  if (step >= 6) {
    for (const [ax, ay, az] of [[-0.6, -0.35, 0.82], [0.5, -0.3, 0.85], [0.05, 0.15, 1.0], [-0.95, 0.2, 0.2], [0.95, 0.25, 0.25], [0.3, 0.9, 0.6], [-0.4, 0.95, 0.55]] as const) {
      k.octa(0.5, 0xffd166, { at: [ax * r, cy + ay * r, az * r], jitter: 0.04 });
    }
  }
  return k.build();
}

export function createPits(ctx: Ctx, options: PitsOptions): Pits {
  const group = new THREE.Group();
  let selected: string | null = null;
  let first = true;

  /* ── 共享几何（每棵树只是换几何，不重画）── */
  const trees = new Map<number, THREE.BufferGeometry>();
  const treeOf = (step: number): THREE.BufferGeometry => {
    const s = Math.max(1, Math.min(6, step));
    let geo = trees.get(s);
    if (!geo) {
      geo = treeGeometry(s);
      trees.set(s, geo);
    }
    return geo;
  };
  const moundGeo = (() => {
    const k = new Kit();
    k.cyl(5.3, 7.0, 1.7, SOIL, { at: [0, 0.8, 0], jitter: 0.08 }, 9);
    k.cyl(4.2, 5.2, 0.5, SOIL_TOP, { at: [-0.3, 1.5, -0.2], jitter: 0.07 }, 8);
    for (const [x, z, s] of [[-5.8, 3.4, 0.5], [4.6, 5.2, 0.42], [6.3, -1.6, 0.46], [-3.2, -6.1, 0.4]] as const) {
      k.ico(s, SOIL_DARK, { at: [x, s * 0.5, z], scale: [1.2, 0.7, 1], jitter: 0.1 });
    }
    for (const [x, z] of [[-7.2, 1.2], [7.0, 2.2], [-6.2, -3.4], [6.6, -3.0]] as const) {
      for (const [dx, dz, h] of [[-0.3, 0, 1.2], [0.1, 0.2, 1.6], [0.35, -0.1, 1.0]] as const) {
        k.cone(0.2, h, 0x6fbf5a, { at: [x + dx, h / 2, z + dz], jitter: 0.06 }, 3);
      }
    }
    return k.build();
  })();
  const ringGeo = new THREE.RingGeometry(7.5, 8.3, 30).rotateX(-Math.PI / 2);
  const markGeo = new THREE.RingGeometry(8.9, 9.5, 36).rotateX(-Math.PI / 2);
  const poleGeo = (() => {
    const k = new Kit();
    k.cyl(0.14, 0.2, 11, 0x9c7a4e, { at: [0, 5.5, 0], jitter: 0.05 }, 5);
    k.box(1.5, 0.16, 0.16, 0x9c7a4e, { at: [-0.75, 6.1, 0], jitter: 0 });
    return k.build();
  })();
  const flagGeo = (() => {
    const k = new Kit();
    // 三角小旗（薄片）
    // 三棱柱放倒成一面三角旗：尖朝 +x，竖边贴着旗杆。
    k.add(new THREE.CylinderGeometry(1.25, 1.25, 0.1, 3), 0xffffff, { at: [0.63, 10.1, 0], rot: [Math.PI / 2, Math.PI / 2, 0], scale: [1, 1, 0.72], jitter: 0 });
    return k.build();
  })();
  const lanternGeo = new Kit().box(0.95, 1.25, 0.95, 0xfff3b0, { jitter: 0 }).build();
  const lanternCapGeo = new Kit().box(0.7, 0.2, 0.7, 0x9c7a4e, { at: [0, 0.72, 0], jitter: 0 }).box(0.7, 0.16, 0.7, 0x9c7a4e, { at: [0, -0.7, 0], jitter: 0 }).build();
  const stampGeo = (() => {
    const k = new Kit();
    k.cyl(1.35, 1.35, 0.34, 0xffd166, { jitter: 0.05 }, 8);
    k.box(0.26, 0.16, 0.9, 0x2b3440, { at: [-0.28, 0.2, 0.05], rot: [0, 0.75, 0], jitter: 0 });
    k.box(0.26, 0.16, 1.6, 0x2b3440, { at: [0.2, 0.2, -0.05], rot: [0, -0.75, 0], jitter: 0 });
    return k.build();
  })();
  const sackGeo = (() => {
    const k = new Kit();
    k.ico(0.95, 0xd9b98a, { scale: [1, 1.15, 1], jitter: 0.06 });
    k.cyl(0.3, 0.5, 0.5, 0xc9a27a, { at: [0, 1.15, 0], jitter: 0.05 }, 5);
    k.cyl(0.55, 0.55, 0.16, 0xffffff, { at: [0, 0.9, 0], jitter: 0 }, 6);
    return k.build();
  })();
  const emptyGeo = (() => {
    const k = new Kit();
    k.cyl(5.6, 6.2, 0.2, mix(0x8fce6a, SOIL, 0.42), { at: [0, 0.08, 0], jitter: 0.06 }, 9);
    k.cyl(3.6, 4.2, 0.16, mix(0x8fce6a, SOIL_DARK, 0.5), { at: [0.3, 0.14, -0.2], jitter: 0.06 }, 8);
    return k.build();
  })();
  const flagMaterial = (color: number): THREE.MeshLambertMaterial => new THREE.MeshLambertMaterial({ vertexColors: true, color });

  /* ── 空坑（翻好的浅土盘）── */
  const empties: THREE.Mesh[] = [];
  for (let i = 0; i < MAX_PITS; i++) {
    const mesh = flatMesh(emptyGeo);
    mesh.castShadow = false;
    const at = pitAt(i);
    mesh.position.set(at.x, 0, at.z);
    mesh.visible = false;
    group.add(mesh);
    empties.push(mesh);
  }

  const live = new Map<string, Pit>();

  const placeLabels = (pit: Pit): void => {
    const { x, z } = pit.group.position;
    const sign = signOffset();
    const pole = poleOffset();
    pit.sign.anchor.set(x + sign.x, 0.2, z + sign.z);
    // 等你有摘要行时牌变高,待签气泡跟着抬高,不压住牌面（owner 2026-12-15）。
    pit.signing.anchor.set(x + sign.x, 5.6 + (pit.data.waiting > 0 ? 3.4 : 0), z + sign.z);
    pit.stage.anchor.set(x + pole.x, 8.6, z + pole.z);
    pit.store.anchor.set(x, MOUND_TOP + TREE_TOP[pit.data.step] + 3.4, z);
    pit.name.anchor.set(x, MOUND_TOP + TREE_TOP[pit.data.step] + 2.2, z);
  };

  const make = (data: CrateView, slot: number): Pit => {
    const at = pitAt(slot);
    const node = new THREE.Group();
    node.position.set(at.x, 0, at.z);
    const mound = new THREE.Group();
    mound.add(flatMesh(moundGeo));
    const ring = new THREE.Mesh(ringGeo, new THREE.MeshLambertMaterial({ color: data.color, transparent: true, opacity: 0.62 }));
    ring.position.y = 0.14;
    ring.receiveShadow = true;
    const plant = flatMesh(treeOf(data.step));
    plant.position.y = MOUND_TOP;
    const poleAt = poleOffset();
    const pole = flatMesh(poleGeo);
    pole.position.set(poleAt.x, 0, poleAt.z);
    const flag = new THREE.Mesh(flagGeo, flagMaterial(data.color));
    flag.castShadow = true;
    flag.position.set(poleAt.x, 0, poleAt.z);
    const lantern = glowMesh(lanternGeo, 0xffe08a, 0);
    lantern.position.set(poleAt.x - 1.5, 5.3, poleAt.z);
    const cap = flatMesh(lanternCapGeo);
    cap.position.copy(lantern.position);
    const glow = glowSprite(0xffc66b, 8);
    glow.position.copy(lantern.position);
    const stamp = new THREE.Group();
    const stampMesh = flatMesh(stampGeo);
    stampMesh.rotation.x = Math.PI / 2 - 0.5;
    stamp.add(stampMesh);
    stamp.position.set(3.9, 2.0, 3.9);
    stamp.rotation.y = Math.PI / 4;
    stamp.visible = false;
    const mark = new THREE.Mesh(markGeo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9, depthWrite: false }));
    mark.position.y = 0.2;
    mark.visible = false;
    const sack = flatMesh(sackGeo);
    sack.visible = false;
    node.add(mound, ring, plant, pole, flag, lantern, cap, glow, stamp, mark, sack);

    const proxy = proxyCyl(6.4, 15, [0, 7.5, 0]);
    node.add(proxy);

    const sign = ctx.labels.create('fct3-sign');
    sign.el.style.setProperty('--c', css(data.color));
    sign.el.innerHTML = '<div class="t"></div><div class="r"><span class="dots"></span><span class="dlv"></span></div><div class="w" style="display:none"><b class="n"></b><span class="s"></span></div><b class="flag"></b>';
    const stage = ctx.labels.create('fct3-stage');
    const store = ctx.labels.create('fct3-btn', '<i></i><span>入仓</span>');
    const signing = ctx.labels.create('fct3-bubble amber', '待签');
    const name = ctx.labels.create('fct3-tip');
    name.visible = false;

    const pit: Pit = {
      req: data.req,
      data,
      slot,
      group: node,
      mound,
      plant,
      flag,
      lantern,
      glow,
      stamp,
      ring,
      mark,
      sack,
      proxy,
      sign,
      stage,
      store,
      signing,
      name,
      hop: 0,
      fromX: at.x,
      fromZ: at.z,
      sow: 0,
      grow: 0,
      cheer: 0,
      hover: false,
      dying: -1,
      seed: (data.req.charCodeAt(data.req.length - 1) % 17) * 0.37,
    };

    // 木牌：点牌选中；点交付物数开交付物；点待签开签字台；点入仓归档。
    sign.el.addEventListener('click', () => {
      if (!ctx.swallowed()) ctx.select(pit.req);
    });
    sign.el.addEventListener('pointerenter', () => {
      pit.hover = true;
    });
    sign.el.addEventListener('pointerleave', () => {
      pit.hover = false;
    });
    sign.el.querySelector('.dlv')?.addEventListener('click', (event) => {
      event.stopPropagation();
      ctx.say('click');
      ctx.open('dlv', pit.req);
    });
    // 木牌上的「等你 N · 摘要」行：点它开这个需求的等你留言面板（owner 2026-12-15）。
    sign.el.querySelector('.w')?.addEventListener('click', (event) => {
      event.stopPropagation();
      ctx.say('click');
      ctx.open('waiting', pit.req);
    });
    signing.el.addEventListener('click', () => {
      ctx.say('click');
      ctx.open('review', pit.req);
    });
    store.el.addEventListener('click', () => {
      ctx.say('click');
      ctx.open('archive', pit.req);
    });
    ctx.pick.add({
      proxy,
      onClick: () => {
        ctx.say('click');
        ctx.open('dossier', pit.req);
      },
      onHover: (over) => {
        pit.hover = over;
      },
    });

    group.add(node);
    return pit;
  };

  const paint = (pit: Pit): void => {
    const { data } = pit;
    const sign = pit.sign.el;
    const title = sign.querySelector('.t') as HTMLElement;
    const shown = data.title.length > 7 ? `${data.title.slice(0, 7)}…` : data.title;
    if (title.textContent !== shown) title.textContent = shown;
    const dots = sign.querySelector('.dots') as HTMLElement;
    const dotKey = `${data.step}:${data.color}`;
    if (dots.dataset.k !== dotKey) {
      dots.dataset.k = dotKey;
      dots.innerHTML = [0, 1, 2, 3, 4, 5].map((i) => `<i class="${i < data.step ? 'on' : ''}"></i>`).join('');
    }
    const dlv = sign.querySelector('.dlv') as HTMLElement;
    const dlvText = `果 ×${data.dlvs.length}`;
    if (dlv.textContent !== dlvText) dlv.textContent = dlvText;
    dlv.classList.toggle('zero', data.dlvs.length === 0);
    const flag = sign.querySelector('.flag') as HTMLElement;
    flag.textContent = data.flag > 99 ? '99' : String(data.flag);
    flag.style.display = data.flag > 0 ? '' : 'none';
    // 等你留言（owner 2026-12-15「等你留言放在需求园圃上」）:木牌上直接展示条数 + 最新摘要。
    const waitEl = sign.querySelector('.w') as HTMLElement;
    const waitN = sign.querySelector('.w .n') as HTMLElement;
    const waitS = sign.querySelector('.w .s') as HTMLElement;
    const waiting = data.waiting ?? 0;
    const waitingRead = data.waitingRead ?? 0;
    const hasWait = waiting > 0 || waitingRead > 0;
    waitEl.style.display = hasWait ? '' : 'none';
    sign.classList.toggle('has-wait', hasWait);
    // 只展示未读（owner 2026-12-15）;只剩已读时给一条灰色「已读 N」,点开面板里折叠看。
    waitEl.classList.toggle('read', waiting === 0 && waitingRead > 0);
    if (hasWait) {
      const nText = waiting > 0 ? `等你 ${waiting}` : `已读 ${waitingRead}`;
      if (waitN.textContent !== nText) waitN.textContent = nText;
      const sText = data.waitingSummary ?? '';
      if (waitS.textContent !== sText) waitS.textContent = sText;
    }
    const label = requirementStageLabel(data.stage as never);
    if (pit.stage.el.textContent !== label) pit.stage.el.textContent = label;
    pit.stage.el.classList.toggle('done', data.done);
    pit.name.el.textContent = data.title;
    const signingText = `待签 ×${data.signingCount}`;
    if (pit.signing.el.textContent !== signingText) pit.signing.el.textContent = signingText;
    pit.signing.visible = data.signing;
    pit.store.visible = data.done;
    pit.stamp.visible = data.done;
    (pit.flag.material as THREE.MeshLambertMaterial).color.setHex(data.done ? 0x2fd576 : data.color);
  };

  const setPits = (list: CrateView[], selectedReq: string | null): void => {
    selected = selectedReq;
    const onLine = list.filter((data) => data.station !== 'store');
    const seen = new Set<string>();
    const occupied = new Set<number>();

    onLine.forEach((data, index) => {
      seen.add(data.req);
      occupied.add(index);
      let pit = live.get(data.req);
      if (!pit) {
        pit = make(data, index);
        live.set(data.req, pit);
        if (!first && data.station === 'intake') {
          // 新工单：一包种子从天上落到圃里，落地后土堆与芽才冒出来。
          pit.sow = 0.6;
          pit.mound.scale.setScalar(0.001);
          pit.plant.scale.setScalar(0.001);
          pit.sack.visible = true;
        }
      } else if (pit.slot !== index) {
        // 补洞：跳去新坑。
        pit.fromX = pit.group.position.x;
        pit.fromZ = pit.group.position.z;
        pit.hop = 0.42;
        pit.slot = index;
      }
      if (pit.data.step !== data.step) {
        pit.plant.geometry = treeOf(data.step);
        pit.grow = 0.5;
        if (pit.data.stage !== data.stage) options.onGrow(pit.group.position);
      }
      if (data.done && !pit.data.done) pit.cheer = 1;
      pit.data = data;
      paint(pit);
    });

    // 空坑：常驻 2×4=8，第三排按需现形。
    const rows = Math.min(3, Math.max(PIT.rows, Math.ceil(Math.min(onLine.length, MAX_PITS) / PIT.cols)));
    empties.forEach((mesh, i) => {
      mesh.visible = i < rows * PIT.cols && !occupied.has(i);
    });

    for (const [req, pit] of live) {
      if (!seen.has(req) && pit.dying < 0) pit.dying = 0.35;
    }
    first = false;
  };

  const dispose = (pit: Pit): void => {
    ctx.pick.remove(pit.proxy);
    for (const label of [pit.sign, pit.stage, pit.store, pit.signing, pit.name]) label.remove();
    pit.group.removeFromParent();
    // 共享几何与共享材质不动；每棵树自己的材质（色圈 / 旗 / 灯笼 / 选中圈 / 光晕）要收。
    pit.group.traverse((node) => {
      const mesh = node as THREE.Mesh;
      const material = (mesh as { material?: THREE.Material | THREE.Material[] }).material;
      if (!material || Array.isArray(material) || material === flatMaterial()) return;
      material.dispose();
    });
  };

  const temp = new THREE.Vector3();

  return {
    group,
    setPits,
    positionOf: (req) => {
      const pit = live.get(req);
      if (!pit || pit.dying >= 0) return null;
      const at = pitAt(pit.slot);
      return temp.set(at.x, 0, at.z);
    },
    labelY: (req) => {
      const pit = live.get(req);
      return pit ? MOUND_TOP + TREE_TOP[Math.max(1, Math.min(6, pit.data.step))] : 12;
    },
    cheer: (req) => {
      const pit = live.get(req);
      if (pit) pit.cheer = 1;
    },
    update: (dt, t, night) => {
      for (const [req, pit] of live) {
        if (pit.dying >= 0) {
          pit.dying -= dt;
          const k = Math.max(0, pit.dying / 0.35);
          pit.group.scale.setScalar(Math.max(0.001, k));
          if (pit.dying <= 0) {
            dispose(pit);
            live.delete(req);
          }
          continue;
        }

        // 换坑的跳跃。
        const at = pitAt(pit.slot);
        if (pit.hop > 0) {
          pit.hop = Math.max(0, pit.hop - dt);
          const p = 1 - pit.hop / 0.42;
          const e = p * p * (3 - 2 * p);
          pit.group.position.set(pit.fromX + (at.x - pit.fromX) * e, Math.sin(p * Math.PI) * 2.6, pit.fromZ + (at.z - pit.fromZ) * e);
        } else {
          pit.group.position.set(at.x, 0, at.z);
        }

        // 种子落圃：落地后土堆与芽弹出来。
        if (pit.sow > 0) {
          pit.sow = Math.max(0, pit.sow - dt);
          const p = 1 - pit.sow / 0.6;
          pit.sack.position.set(0, 46 * (1 - p * p) + 1.8, 0);
          pit.sack.rotation.y = p * 5;
          if (pit.sow <= 0) {
            pit.sack.visible = false;
            pit.grow = 0.5;
            options.onSow(pit.group.position);
          }
        }
        const landed = pit.sow <= 0;

        // 树：风摆（干活时更欢）+ 成长弹跳 + 完工欢呼。
        const sway = landed ? Math.sin(t * (pit.data.working ? 3.1 : 1.7) + pit.seed * 3) * (pit.data.working ? 0.05 : 0.024) : 0;
        pit.plant.rotation.z = sway;
        pit.plant.rotation.x = sway * 0.6;
        let scale = landed ? 1 : 0.001;
        if (pit.grow > 0) {
          pit.grow = Math.max(0, pit.grow - dt);
          scale *= 1 + Math.sin((1 - pit.grow / 0.5) * Math.PI) * 0.2;
        }
        if (pit.cheer > 0) {
          pit.cheer = Math.max(0, pit.cheer - dt);
          scale *= 1 + Math.abs(Math.sin(pit.cheer * Math.PI * 3)) * 0.12;
        }
        pit.plant.scale.setScalar(scale);
        pit.mound.scale.setScalar(landed ? 1 : 0.001);

        // 小旗迎风；灯笼：完工常亮 / 干活呼吸 / 空闲暗（夜里更亮，带光晕）。
        pit.flag.rotation.y = Math.sin(t * 2.6 + pit.slot) * 0.35;
        const lit = pit.data.done ? 1 : pit.data.working ? 0.75 + Math.abs(Math.sin(t * 2.4)) * 0.25 : 0.3;
        (pit.lantern.material as THREE.MeshLambertMaterial).emissiveIntensity = lit * (0.35 + night * 1.5);
        (pit.glow.material as THREE.SpriteMaterial).opacity = night * lit * 0.8;

        const isSelected = selected === req;
        pit.mark.visible = isSelected;
        if (isSelected) (pit.mark.material as THREE.MeshBasicMaterial).opacity = 0.6 + Math.sin(t * 5) * 0.3;
        pit.sign.el.classList.toggle('on', isSelected);
        pit.name.visible = (pit.hover || isSelected) && landed;

        placeLabels(pit);
      }
    },
  };
}
