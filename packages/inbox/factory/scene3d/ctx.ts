/**
 * 低多边形场景 · 各子系统共用的小底座：点选登记、标签、音效、对外回调。
 * 点选用「隐形命中代理」：每样可点的东西带一个不可见的盒子/圆柱（跟着主人走），
 * 射线只打代理——比打真实网格稳，也便宜。
 */
import * as THREE from 'three';
import type { Labels } from './labels';
import type { SfxName } from '../scene/audio';

export interface Pickable {
  /** 命中代理（场景里的隐形网格）。 */
  proxy: THREE.Mesh;
  onClick: () => void;
  /** 悬停名牌（没有就不出）。 */
  tip?: string;
  onHover?: (over: boolean) => void;
}

export interface PickRegistry {
  add: (entry: Pickable) => void;
  remove: (proxy: THREE.Object3D) => void;
  /** 屏幕点（NDC）→ 最近的命中。 */
  hit: (ndc: THREE.Vector2, camera: THREE.Camera) => Pickable | null;
}

export interface Ctx {
  labels: Labels;
  pick: PickRegistry;
  /** 出声（页面在后台时 world 会吞掉）。 */
  say: (name: SfxName) => void;
  /** 这次点击是否被镜头拖拽吃掉。 */
  swallowed: () => boolean;
  open: (key: string, id?: string) => void;
  select: (req: string | null) => void;
}

const proxyMaterial = new THREE.MeshBasicMaterial();

/** 隐形命中代理（盒子，中心在 at）。 */
export function proxyBox(w: number, h: number, d: number, at: [number, number, number] = [0, 0, 0]): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), proxyMaterial);
  mesh.position.set(at[0], at[1], at[2]);
  mesh.visible = false;
  return mesh;
}

/** 隐形命中代理（圆柱）。 */
export function proxyCyl(r: number, h: number, at: [number, number, number] = [0, 0, 0], seg = 8): THREE.Mesh {
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), proxyMaterial);
  mesh.position.set(at[0], at[1], at[2]);
  mesh.visible = false;
  return mesh;
}

export function createPickRegistry(): PickRegistry {
  const entries = new Map<THREE.Object3D, Pickable>();
  const raycaster = new THREE.Raycaster();
  const list: THREE.Object3D[] = [];
  return {
    add: (entry) => {
      entries.set(entry.proxy, entry);
      list.push(entry.proxy);
    },
    remove: (proxy) => {
      entries.delete(proxy);
      const at = list.indexOf(proxy);
      if (at >= 0) list.splice(at, 1);
      proxy.removeFromParent();
      (proxy as THREE.Mesh).geometry?.dispose();
    },
    hit: (ndc, camera) => {
      if (list.length === 0) return null;
      raycaster.setFromCamera(ndc, camera);
      for (const hit of raycaster.intersectObjects(list, false)) {
        const entry = entries.get(hit.object);
        if (entry) return entry;
      }
      return null;
    },
  };
}
