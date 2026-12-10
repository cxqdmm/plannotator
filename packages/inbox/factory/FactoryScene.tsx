/**
 * 数字化工厂 · 场景的 React 壳：挂载 Pixi 世界，把数据 / 选中 / 静音同步进去。
 * 世界是命令式的（scene/world.ts），这里只做三件事：创建、转发、销毁。
 */
import { useEffect, useRef, useState } from 'react';
import type { FactoryView } from './model';
import { createFactoryWorld, type FactoryWorld } from './scene/world';

export interface FactorySceneProps {
  view: FactoryView | null;
  selected: string | null;
  muted: boolean;
  onSelect: (req: string | null) => void;
  onOpen: (key: string, id?: string) => void;
  onReady: (world: FactoryWorld) => void;
}

export function FactoryScene({ view, selected, muted, onSelect, onOpen, onReady }: FactorySceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const worldRef = useRef<FactoryWorld | null>(null);
  const [failed, setFailed] = useState(false);
  // 世界创建是异步的：期间回调与初值都走这份「最新」快照。
  const latest = useRef({ view, selected, muted, onSelect, onOpen, onReady });
  latest.current = { view, selected, muted, onSelect, onOpen, onReady };

  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;
    let disposed = false;
    let world: FactoryWorld | null = null;
    void createFactoryWorld(
      mount,
      {
        select: (req) => latest.current.onSelect(req),
        open: (key, id) => latest.current.onOpen(key, id),
      },
      { view: latest.current.view, selected: latest.current.selected, muted: latest.current.muted },
    )
      .then((made) => {
        if (disposed) {
          made.destroy();
          return;
        }
        world = made;
        worldRef.current = made;
        // 世界就绪时把此刻最新的状态补进去（就绪前发生的变化没有 effect 会再跑）。
        if (latest.current.view) made.setView(latest.current.view);
        made.setSelected(latest.current.selected);
        made.setMuted(latest.current.muted);
        latest.current.onReady(made);
      })
      .catch((cause: unknown) => {
        console.error('[factory] 场景没能启动', cause);
        if (!disposed) setFailed(true);
      });
    return () => {
      disposed = true;
      world?.destroy();
      worldRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (view) worldRef.current?.setView(view);
  }, [view]);
  useEffect(() => {
    worldRef.current?.setSelected(selected);
  }, [selected]);
  useEffect(() => {
    worldRef.current?.setMuted(muted);
  }, [muted]);

  return (
    <div className="fct-scene" ref={mountRef}>
      {failed && <p className="fct-scene-fail">场景没能启动（这台设备或浏览器不支持 WebGL）。上方按钮仍可打开各面板。</p>}
    </div>
  );
}
