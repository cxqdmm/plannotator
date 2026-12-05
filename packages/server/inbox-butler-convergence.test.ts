/**
 * 收敛看护（doc/管家需求变更与收敛-spec.md，owner 2026-12-05）：裁决事件上的两个机械
 * 动作——退回自动记 R（裁决退回也是一轮，不靠管家记得）、收敛自动归档（归档是收敛的
 * 机械结果，不是主人的决定）。纯注入依赖，store 用真件。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createButlerConvergence } from "./inbox-butler-convergence";
import { createBunRequirementRoutes } from "./requirements";

let root = "";
let dataDir = "";
let routes: ReturnType<typeof createBunRequirementRoutes>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "butler-convergence-"));
  dataDir = join(root, "data");
  routes = createBunRequirementRoutes({ dataDir });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function watchSink() {
  const listeners = new Set<(event: Record<string, unknown>) => void>();
  return {
    subscribeEvents: (listener: (event: Record<string, unknown>) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit: (event: Record<string, unknown>) => {
      for (const listener of listeners) listener(event);
    },
  };
}

describe("收敛看护", () => {
  test("裁决退回 → 自动记 R(source=verdict,批注为依据),未决挡住收敛", () => {
    const watch = watchSink();
    const archived: string[] = [];
    const guard = createButlerConvergence({
      watch: watch as never,
      store: routes.store,
      archive: (req) => {
        archived.push(req);
        return true;
      },
    });
    guard.start();
    const made = routes.store.create({ title: "桌宠" });
    const deliverable = routes.store.deliver(made.id, { kind: "design-doc", ref: "C:/tmp/a.md", title: "v1" });
    routes.store.reviewVerdict(made.id, deliverable.id, "annotated", 2);
    watch.emit({ id: "evt_x", req: made.id, kind: "say", field: "审阅裁决", from: deliverable.id, to: "annotated", note: "退回,批注 2 条" });
    const record = routes.store.get(made.id)!.requirement as { changes?: { no: number; source: string; open?: boolean }[] };
    expect(record.changes).toHaveLength(1);
    expect(record.changes![0]).toMatchObject({ source: "verdict", open: true });
    guard.stop();
  });

  test("变更晚于交付 → 批准也不归档(未决挡住收敛)", () => {
    const watch = watchSink();
    const archived: string[] = [];
    const guard = createButlerConvergence({
      watch: watch as never,
      store: routes.store,
      archive: (req) => {
        archived.push(req);
        return true;
      },
    });
    guard.start();
    const made = routes.store.create({ title: "桌宠" });
    const d1 = routes.store.deliver(made.id, { kind: "design-doc", ref: "C:/tmp/a.md", title: "v1" });
    // 交付之后才来的变更（比如主人在裁决前又说了一嘴）：v1 救不了它,R 未决。
    routes.store.change(made.id, { source: "owner", what: "裁决前补一条:配色改深色" });
    routes.store.reviewVerdict(made.id, d1.id, "approved", null);
    watch.emit({ id: "evt_y", req: made.id, kind: "say", field: "审阅裁决", from: d1.id, to: "approved" });
    expect(archived).toEqual([]); // 未决变更在,不收敛
    guard.stop();
  });

  test("完整螺旋:变更 → 交付消化 → 批准 → 收敛归档", () => {
    const watch = watchSink();
    const archived: string[] = [];
    const guard = createButlerConvergence({
      watch: watch as never,
      store: routes.store,
      archive: (req) => {
        archived.push(req);
        return true;
      },
    });
    guard.start();
    const made = routes.store.create({ title: "桌宠" });
    const d1 = routes.store.deliver(made.id, { kind: "design-doc", ref: "C:/tmp/a.md", title: "v1" });
    routes.store.reviewVerdict(made.id, d1.id, "approved", null);
    watch.emit({ id: "evt_z", req: made.id, kind: "say", field: "审阅裁决", from: d1.id, to: "approved" });
    expect(archived).toEqual([made.id]); // 无未决变更 + 最新批准 = 收敛 → 归档
    guard.stop();
  });
});
