/**
 * 收敛看护（doc/管家需求变更与收敛-spec.md，owner 2026-12-05；owner 2026-12-06 第二程
 * 阶段编排全量去自动化收臂）：裁决退回 → 自动记 R（裁决退回也是一轮，不靠管家记得）——
 * 只记 R、解锁、解档，阶段不再随它动。原「批准收敛 → 自动标记完成」臂已拆：done 由
 * 管家按判断（set-stage）或主人亲手（工坊 PATCH）推，批准后阶段原地不动。
 * 纯注入依赖，store 用真件。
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

describe("收敛看护（去自动化后）", () => {
  test("裁决退回 → 自动记 R(source=verdict,批注为依据)；阶段不随退回回卷", () => {
    const watch = watchSink();
    const guard = createButlerConvergence({ watch: watch as never, store: routes.store });
    guard.start();
    const made = routes.store.create({ title: "桌宠" });
    const deliverable = routes.store.deliver(made.id, { kind: "design-doc", ref: "C:/tmp/a.md", title: "v1" });
    // 卡在 qa（比 dev 靠后）：旧看护会把它机械卷回 dev，去自动化后必须原地不动。
    routes.store.patch(made.id, { stage: "qa" });
    routes.store.reviewVerdict(made.id, deliverable.id, "annotated", 2);
    watch.emit({ id: "evt_x", req: made.id, kind: "say", field: "审阅裁决", from: deliverable.id, to: "annotated", note: "退回,批注 2 条" });
    const record = routes.store.get(made.id)!.requirement as { changes?: { no: number; source: string; open?: boolean }[]; stage: string };
    expect(record.changes).toHaveLength(1);
    expect(record.changes![0]).toMatchObject({ source: "verdict", open: true });
    expect(record.stage).toBe("qa"); // 复工是管家的判断，机器只记账
    guard.stop();
  });

  test("批准收敛后阶段原地不动：不自动标记完成（去自动化第二程）", () => {
    const watch = watchSink();
    const guard = createButlerConvergence({ watch: watch as never, store: routes.store });
    guard.start();
    const made = routes.store.create({ title: "桌宠" });
    const d1 = routes.store.deliver(made.id, { kind: "design-doc", ref: "C:/tmp/a.md", title: "v1" });
    routes.store.reviewVerdict(made.id, d1.id, "approved", null);
    watch.emit({ id: "evt_z", req: made.id, kind: "say", field: "审阅裁决", from: d1.id, to: "approved" });
    const record = routes.store.get(made.id)!.requirement as { stage: string; archived_at: string | null };
    expect(record.stage).toBe("design"); // 无未决变更 + 最新批准 = 收敛，但 done 由管家/主人推
    expect(record.archived_at ?? null).toBeNull(); // 看护自己绝不归档（独角兽案拍板保持）
    guard.stop();
  });

  test("批准事件的消费不挑阶段：done 单再批一次也安静（无重复动作可重复）", () => {
    const watch = watchSink();
    const guard = createButlerConvergence({ watch: watch as never, store: routes.store });
    guard.start();
    const made = routes.store.create({ title: "桌宠" });
    const d1 = routes.store.deliver(made.id, { kind: "design-doc", ref: "C:/tmp/a.md", title: "v1" });
    routes.store.patch(made.id, { stage: "done" }); // 主人已亲手标记完成
    const before = routes.store.get(made.id)!.events.length;
    routes.store.reviewVerdict(made.id, d1.id, "approved", null);
    watch.emit({ id: "evt_a", req: made.id, kind: "say", field: "审阅裁决", from: d1.id, to: "approved" });
    expect(routes.store.get(made.id)!.requirement.stage).toBe("done");
    // 看护对批准事件不再写任何东西（事件数只多裁决自己那条）。
    expect(routes.store.get(made.id)!.events.length).toBe(before + 1);
    guard.stop();
  });
});
