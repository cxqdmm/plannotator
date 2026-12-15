/**
 * 管家事件组（doc/管家事件管理-spec.md，owner 2026-12-05）：一需求一组的事件收件箱、
 * 租约式批处理消费（认领在内存、确认在落盘、失败自动归还）。本文件测纯策略层
 * （选组顺序）与存储层（groups.json 落盘/ack 清箱/崩溃复读防护）——引擎层（定时器
 * 与租约）见下个 describe，全部注入假依赖。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createButlerEventGroups, selectEventGroup, type GroupInboxEvent } from "./inbox-butler-groups";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "butler-groups-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

let dir = "";

const ev = (at: string, level: "record" | "notify" | "act", kind = "thread.agent_message"): GroupInboxEvent => ({
  id: `be_${at}_${kind}`,
  at,
  kind,
  level,
  summary: `${kind} @ ${at}`,
  subject: {},
});

describe("选组策略（纯函数：act 优先，否则最老优先，record-only 不成候选）", () => {
  test("多组都有未处理事件：最老的组先处理（先老后新）", () => {
    const groups = [
      { req: "req_b", events: [ev("2026-12-05T03:00:00Z", "notify")] },
      { req: "req_a", events: [ev("2026-12-05T01:00:00Z", "notify")] },
      { req: "req_c", events: [ev("2026-12-05T02:00:00Z", "notify")] },
    ];
    expect(selectEventGroup(groups)?.req).toBe("req_a");
  });

  test("含 act 级事件的组插队：act 组优先于更老的 notify 组", () => {
    const groups = [
      { req: "req_old", events: [ev("2026-12-05T01:00:00Z", "notify")] },
      { req: "req_act", events: [ev("2026-12-05T05:00:00Z", "act", "session.failed")] },
    ];
    expect(selectEventGroup(groups)?.req).toBe("req_act");
  });

  test("多条 act：最新 act 的组优先", () => {
    const groups = [
      { req: "req_act1", events: [ev("2026-12-05T01:00:00Z", "act")] },
      { req: "req_act2", events: [ev("2026-12-05T06:00:00Z", "act")] },
    ];
    expect(selectEventGroup(groups)?.req).toBe("req_act2");
  });

  test("只有 record 级事件的组不成候选（攒着等 notify/act 带着一起处理）", () => {
    const groups = [{ req: "req_quiet", events: [ev("2026-12-05T01:00:00Z", "record", "session.working")] }];
    expect(selectEventGroup(groups)).toBeNull();
  });

  test("record 与 notify 混合的组是候选；全空返回 null", () => {
    const groups = [{ req: "req_mix", events: [ev("2026-12-05T01:00:00Z", "record"), ev("2026-12-05T02:00:00Z", "notify")] }];
    expect(selectEventGroup(groups)?.req).toBe("req_mix");
    expect(selectEventGroup([])).toBeNull();
    expect(selectEventGroup([{ req: "req_x", events: [] }])).toBeNull();
  });
});

describe("存储层（groups.json：入箱、ack 清箱、跨重启不复读）", () => {
  test("需求事件入组落盘；无归属事件不入组", () => {
    const engine = make();
    engine.ingest({ ...ev("2026-12-05T01:00:00Z", "notify"), subject: { requirement: "req_a" }, kind: "thread.agent_question" });
    engine.ingest({ ...ev("2026-12-05T01:01:00Z", "notify"), subject: {}, kind: "session.failed" });
    const snapshot = engine.groups();
    expect(snapshot).toHaveLength(1);
    expect(snapshot[0]).toMatchObject({ req: "req_a", count: 1 });
    const raw = JSON.parse(readFileSync(join(dir, "groups.json"), "utf8")) as { groups: Record<string, { inbox: unknown[] }> };
    expect(raw.groups["req_a"]!.inbox).toHaveLength(1);
  });

  test("ack 清箱并记游标；同批事件重放不再入箱（复读防护）", () => {
    const engine = make();
    const event = { ...ev("2026-12-05T01:00:00Z", "notify"), subject: { requirement: "req_a" } };
    engine.ingest(event);
    engine.ack("req_a");
    // 空组不进快照（视图契约）：清箱 = 组从快照消失。
    expect(engine.groups()).toHaveLength(0);
    // 重放（重启后 changesSince 补课的形态）：at ≤ 游标 → 不回箱。
    engine.ingest(event);
    expect(engine.groups()).toHaveLength(0);
  });

  test("跨重启：新实例读到未消费 inbox；已 ack 的不再出现", () => {
    const first = make();
    first.ingest({ ...ev("2026-12-05T01:00:00Z", "notify"), subject: { requirement: "req_a" } });
    first.ingest({ ...ev("2026-12-05T02:00:00Z", "notify"), subject: { requirement: "req_b" } });
    first.ack("req_a");
    const second = make();
    const snapshot = second.groups();
    expect(snapshot.map((g) => g.req)).toEqual(["req_b"]);
    expect(snapshot[0]?.count).toBe(1);
  });

  test("事件 ref（deliverable id）随入箱保留：模型看事件行即知精确 id", () => {
    const engine = make();
    engine.ingest({
      ...ev("2026-12-05T01:00:00Z", "notify", "requirement.delivered"),
      subject: { requirement: "req_a" },
      ref: { kind: "deliverable", id: "dlv_123" },
    });
    const group = engine.groups()[0];
    expect(group?.events[0]?.ref).toEqual({ kind: "deliverable", id: "dlv_123" });
    // 跨重启（落盘再读）仍在。
    expect(make().groups()[0]?.events[0]?.ref).toEqual({ kind: "deliverable", id: "dlv_123" });
  });

  test("同键事件去重（一事实一入箱）", () => {
    const engine = make();
    const event = { ...ev("2026-12-05T01:00:00Z", "notify"), subject: { requirement: "req_a" }, id: "be_x", dedupe: "msg:1:agent" } as GroupInboxEvent & { dedupe: string };
    engine.ingest(event);
    engine.ingest({ ...event });
    expect(engine.groups()[0]?.count).toBe(1);
  });

  test("遗忘联动：需求删除 forget 单组；全部清空 forgetAll 回空簿", () => {
    const engine = make();
    engine.ingest({ ...ev("2026-12-05T01:00:00Z", "notify"), subject: { requirement: "req_a" } });
    engine.ingest({ ...ev("2026-12-05T02:00:00Z", "notify"), subject: { requirement: "req_b" } });
    engine.forget("req_a");
    expect(engine.groups().map((g) => g.req)).toEqual(["req_b"]);
    engine.forgetAll();
    expect(engine.groups()).toHaveLength(0);
    const second = make();
    expect(second.groups()).toHaveLength(0);
  });
});

function make() {
  return createButlerEventGroups({ dir, now: () => Date.parse("2026-12-05T12:00:00Z") });
}

describe("引擎层（租约三动作：认领在内存、确认在落盘、失败自动归还）", () => {
  test("空闲 + 有候选组 → 认领并整组批处理；回合成功 → ack 清箱", async () => {
    const processed: { req: string; count: number }[] = [];
    let clock = Date.parse("2026-12-05T12:00:00Z");
    const engine = createButlerEventGroups({
      dir,
      now: () => clock,
      canProcess: () => true,
      process: async (group) => {
        processed.push({ req: group.req, count: group.events.length });
        return true;
      },
    });
    engine.ingest({ ...ev("2026-12-05T01:00:00Z", "notify"), subject: { requirement: "req_a" }, kind: "thread.agent_question" });
    engine.ingest({ ...ev("2026-12-05T02:00:00Z", "record", "thread.agent_message"), subject: { requirement: "req_a" } });
    engine.tick();
    await engine.settled();
    expect(processed).toEqual([{ req: "req_a", count: 2 }]);
    expect(engine.groups()).toHaveLength(0);
  });

  test("认领中不重复拉起（串行）：处理中第二拍是空操作", async () => {
    let release: (() => void) | null = null;
    const seen: string[] = [];
    const engine = createButlerEventGroups({
      dir,
      now: () => Date.parse("2026-12-05T12:00:00Z"),
      canProcess: () => true,
      process: (group) => {
        seen.push(group.req);
        // 第一组挂起等放行（测认领中的互斥）；第二组直接成功。
        if (group.req === "req_b") return Promise.resolve(true);
        return new Promise<boolean>((resolve) => {
          release = () => resolve(true);
        });
      },
    });
    engine.ingest({ ...ev("2026-12-05T01:00:00Z", "notify"), subject: { requirement: "req_a" } });
    engine.ingest({ ...ev("2026-12-05T03:00:00Z", "notify"), subject: { requirement: "req_b" } });
    engine.tick();
    engine.tick(); // 第一批还在处理：这一拍不该再拉任何组
    expect(seen).toEqual(["req_a"]);
    // 认领可见性：处理中的组在快照里标 claimed，事件仍在（供实况页展示）。
    expect(engine.groups().find((g) => g.req === "req_a")?.state).toBe("claimed");
    release!();
    await engine.settled();
    engine.tick(); // 下一拍拉第二个组（先老后新）
    await engine.settled();
    expect(seen).toEqual(["req_a", "req_b"]);
    expect(engine.groups()).toHaveLength(0);
  });

  test("回合失败 → 归还：事件回组，下一拍重试", async () => {
    let attempts = 0;
    const engine = createButlerEventGroups({
      dir,
      now: () => Date.parse("2026-12-05T12:00:00Z"),
      canProcess: () => true,
      // 第一次 false（归还），第二次 true（消费）。
      process: async () => ++attempts > 1,
    });
    engine.ingest({ ...ev("2026-12-05T01:00:00Z", "notify"), subject: { requirement: "req_a" } });
    engine.tick();
    await engine.settled();
    expect(engine.groups()).toHaveLength(1); // 归还：组还在
    engine.tick();
    await engine.settled();
    expect(attempts).toBe(2);
    expect(engine.groups()).toHaveLength(0); // 第二次成功 → 清箱
  });

  test("管家不空闲（忙碌/熔断）→ 不拉起；空闲后恢复", async () => {
    let idle = false;
    const processed: string[] = [];
    const engine = createButlerEventGroups({
      dir,
      now: () => Date.parse("2026-12-05T12:00:00Z"),
      canProcess: () => idle,
      process: async (group) => {
        processed.push(group.req);
        return true;
      },
    });
    engine.ingest({ ...ev("2026-12-05T01:00:00Z", "notify"), subject: { requirement: "req_a" } });
    engine.tick();
    await engine.settled();
    expect(processed).toEqual([]);
    idle = true;
    engine.tick();
    await engine.settled();
    expect(processed).toEqual(["req_a"]);
  });

  test("租约超时（10 分钟）→ 视为失败归还，事件回组；在途回合的迟到成功不得 ack", async () => {
    let clock = Date.parse("2026-12-05T12:00:00Z");
    let idle = true;
    let lateResolve: ((ok: boolean) => void) | null = null;
    const engine = createButlerEventGroups({
      dir,
      now: () => clock,
      leaseMs: 10 * 60_000,
      canProcess: () => idle,
      process: () => new Promise<boolean>((resolve) => {
        lateResolve = resolve;
      }),
    });
    engine.ingest({ ...ev("2026-12-05T01:00:00Z", "notify"), subject: { requirement: "req_a" } });
    engine.tick();
    expect(engine.groups().find((g) => g.req === "req_a")?.state).toBe("claimed");
    idle = false; // 挡住超时后的立刻重挑，单看归还
    clock += 11 * 60_000; // 超过租约
    engine.tick();
    expect(engine.groups().find((g) => g.req === "req_a")?.state).toBe("pending"); // 已归还
    lateResolve?.(true); // 卡死回合此刻才迟到地"成功"——代数已过，不得 ack
    await engine.settled();
    expect(engine.groups()).toHaveLength(1); // 事件仍在组里
  });
});
