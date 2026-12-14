/**
 * 低多边形场景 · 标签层：文字不进 3D（中文用 DOM 最清楚），而是一批跟着世界坐标走的
 * DOM 元素，每帧按相机投影摆位。牌子、阶段牌、气泡、飘字、名牌都是它。
 * 标签不参与遮挡（永远在最上），需要点的东西（入仓钮、待签气泡、交付物数）自己带点击。
 */
import * as THREE from 'three';

export interface Label {
  el: HTMLElement;
  /** 世界坐标锚点（标签底边中点对准它）。 */
  anchor: THREE.Vector3;
  /** 屏幕像素偏移。 */
  offset: { x: number; y: number };
  visible: boolean;
  /** 远近排序用（投影后的深度）。 */
  depth: number;
  /** 上一次写进样式的值（没变就跳过，省掉每秒几十次样式重算）。 */
  shown: { x: number; y: number; display: string; z: number; visible: boolean };
  remove: () => void;
}

export interface Labels {
  root: HTMLElement;
  create: (className: string, html?: string) => Label;
  update: (camera: THREE.Camera, width: number, height: number) => void;
  destroy: () => void;
}

const projected = new THREE.Vector3();

export function createLabels(host: HTMLElement): Labels {
  const root = document.createElement('div');
  root.className = 'fct3-labels';
  host.appendChild(root);
  const live = new Set<Label>();

  return {
    root,
    create: (className, html = '') => {
      const el = document.createElement('div');
      el.className = `fct3-label ${className}`;
      el.innerHTML = html;
      root.appendChild(el);
      const label: Label = {
        el,
        anchor: new THREE.Vector3(),
        offset: { x: 0, y: 0 },
        visible: true,
        depth: 0,
        shown: { x: Number.POSITIVE_INFINITY, y: Number.POSITIVE_INFINITY, display: '', z: -1, visible: true },
        remove: () => {
          live.delete(label);
          el.remove();
        },
      };
      live.add(label);
      return label;
    },
    update: (camera, width, height) => {
      for (const label of live) {
        const shown = label.shown;
        if (!label.visible) {
          if (shown.visible) {
            label.el.style.display = 'none';
            shown.visible = false;
          }
          continue;
        }
        projected.copy(label.anchor).project(camera);
        const x = (projected.x * 0.5 + 0.5) * width + label.offset.x;
        const y = (-projected.y * 0.5 + 0.5) * height + label.offset.y;
        if (x < -200 || x > width + 200 || y < -200 || y > height + 200) {
          if (shown.visible) {
            label.el.style.display = 'none';
            shown.visible = false;
          }
          continue;
        }
        label.depth = projected.z;
        const z = Math.round((1 - projected.z) * 5000);
        // 屏幕位置变化不到 0.5px 就不写：省掉每帧一次样式重算。
        if (!shown.visible) {
          label.el.style.display = '';
          shown.visible = true;
          shown.display = '';
        }
        // 第一次（x 是无穷大）无条件写；之后变化不到 0.5px 就不写，省样式重算。
        if (!Number.isFinite(shown.x) || Math.abs(shown.x - x) > 0.5 || Math.abs(shown.y - y) > 0.5) {
          label.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -100%)`;
          shown.x = x;
          shown.y = y;
        }
        // 近的压住远的（正交相机下 z 是线性的）。
        if (shown.z !== z) {
          label.el.style.zIndex = String(z);
          shown.z = z;
        }
      }
    },
    destroy: () => {
      for (const label of [...live]) label.remove();
      root.remove();
    },
  };
}
