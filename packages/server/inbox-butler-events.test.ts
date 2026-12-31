/**
 * 管家事件机制（doc/管家-事件机制设计.md，M1 观察面）：the projector's deterministic
 * output per fact, the ledger's todos/next step, the merge and dedupe rules, the
 * cursor (a restart replays only what it missed), and the brief.
 *
 * Everything is sandboxed under a temp folder: the requirements store writes in
 * its own data dir and the butler folder is a temp `dir` of this test.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { InboxLine, InboxMessage, InboxQuestionRecord } from "@plannotator/core/inbox-types";
import { createBunRequirementRoutes } from "./requirements";
import { butlerTraceOf } from "./inbox-butler-trace";
import {
  applyEventToLedger,
  createButlerEvents,
  expectingEventOf,
  projectInboxLine,
  projectRequirementEvent,
  projectSessionChanges,
  questionBalls,
  type ButlerEvent,
  type ButlerLedger,
  type ButlerSessionNow,
} from "./inbox-butler-events";

let root = "";
let dataDir = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plannotator-butler-events-"));
  dataDir = join(root, "data");
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const at = (ms: number) => new Date(ms).toISOString();

function requirements() {
  return createBunRequirementRoutes({ dataDir });
}

/** The newest history line recorded for a requirement (events are append-ordered). */
function lastEventOf(routes: ReturnType<typeof requirements>, req: string) {
  const events = routes.store.get(req)!.events;
  return events[events.length - 1]!;
}

describe("the semantic projector", () => {
  test("a requirement's facts project to the same event every time (id and dedupe derive from the fact)", () => {
    const routes = requirements();
    const requirement = routes.store.create({ title: "登录页改版" });
    const created = projectRequirementEvent(routes.store.eventsAfter!(null)[0]!, requirement);
    expect(created).toMatchObject({ domain: "requirement", kind: "requirement.created", level: "record", actor: "person" });
    expect(created.summary).toContain("登录页改版");
    expect(created.dedupe).toBe(`req:${routes.store.eventsAfter!(null)[0]!.id}`);
    // The same fact, projected again: the same event (not a fresh one), so a replay can be a no-op.
    expect(projectRequirementEvent(routes.store.eventsAfter!(null)[0]!, requirement).id).toBe(created.id);
    expect(created.source).toBe(routes.store.eventsAfter!(null)[0]!.id);
  });

  test("stage, delivery, verdict and notes read as the person's words, with their levels", () => {
    const routes = requirements();
    const requirement = routes.store.create({ title: "登录页改版" });
    routes.store.patch(requirement.id, { stage: "design-review" });
    const stage = projectRequirementEvent(lastEventOf(routes, requirement.id), routes.store.get(requirement.id)!.requirement);
    expect(stage).toMatchObject({ kind: "requirement.stage", level: "notify" });
    expect(stage.summary).toContain("设计评审");

    const deliverable = routes.store.deliver(requirement.id, { kind: "design-doc", ref: "/tmp/登录页设计.md", title: "登录页设计" });
    const delivered = projectRequirementEvent(lastEventOf(routes, requirement.id), routes.store.get(requirement.id)!.requirement);
    expect(delivered).toMatchObject({ kind: "requirement.delivered", level: "notify" });
    expect(delivered.summary).toContain("登录页设计");
    expect(delivered.ref).toEqual({ kind: "deliverable", id: deliverable.id });

    routes.store.reviewVerdict(requirement.id, deliverable.id, "approved", null);
    const verdict = projectRequirementEvent(lastEventOf(routes, requirement.id), routes.store.get(requirement.id)!.requirement);
    expect(verdict).toMatchObject({ kind: "requirement.verdict", level: "notify", actor: "person" });
    expect(verdict.summary).toContain("已批准");

    routes.store.say(requirement.id, "做完了登录页骨架", "助手", null, deliverable.id);
    const note = projectRequirementEvent(lastEventOf(routes, requirement.id), routes.store.get(requirement.id)!.requirement);
    expect(note).toMatchObject({ kind: "requirement.note", level: "record" });
    expect(note.summary).toContain("登录页骨架");
  });

  test("会话被删除解除关联：投影成 thread_unlinked，不误报成挂上了会话", () => {
    const routes = requirements();
    const requirement = routes.store.create({ title: "登录页改版" });
    routes.store.link(requirement.id, "msg_t1", "主人");
    expect(projectRequirementEvent(lastEventOf(routes, requirement.id), routes.store.get(requirement.id)!.requirement)).toMatchObject({ kind: "requirement.thread_linked" });
    expect(routes.store.unlinkThread("msg_t1")).toEqual([requirement.id]);
    const unlinked = projectRequirementEvent(lastEventOf(routes, requirement.id), routes.store.get(requirement.id)!.requirement);
    expect(unlinked.kind).toBe("requirement.thread_unlinked");
    expect(unlinked.summary).toContain("解除了会话关联");
    expect(unlinked.subject.thread).toBeUndefined();
  });

  test("a message line, a failed turn and a standing question each carry their one event; answers ask nothing", () => {
    const base = { v: 1 as const, seq: 1, at: at(1_000) };
    const person = { id: "msg_1", thread_id: "msg_1", project_id: "p", subject: "登录页", body: "帮我看看", created_at: at(900), author: { kind: "person" }, reply_to: null, resolved_at: null, idempotency_key: null } as unknown as InboxMessage;
    const personEvents = projectInboxLine({ ...base, kind: "message", id: "msg_1", record: person }, () => null, () => "登录页");
    expect(personEvents).toHaveLength(1);
    expect(personEvents[0]).toMatchObject({ kind: "thread.person_message", actor: "person", subject: { thread: "msg_1" } });

    const agent = { ...person, id: "msg_2", thread_id: "msg_1", body: "额度用完了", author: { kind: "agent", host: "opencode", session: "ses_1", name: "助手" }, turn_error: true } as unknown as InboxMessage;
    const failed = projectInboxLine({ ...base, seq: 2, kind: "message", id: "msg_2", record: agent }, () => agent);
    expect(failed[0]).toMatchObject({ kind: "session.failed", level: "notify", subject: { session: "ses_1", thread: "msg_1" } });
    expect(failed[0]!.summary).toContain("额度用完了");

    // 一次正常的执行会话回复：要叫醒管家，不是只落账（现场 2026-11-27 的 08:02）。
    const report = { ...agent, id: "msg_report", turn_error: undefined, body: "方案已经出好了" } as unknown as InboxMessage;
    const reported = projectInboxLine({ ...base, seq: 5, kind: "message", id: report.id, record: report }, () => report);
    expect(reported[0]).toMatchObject({ kind: "thread.agent_message", level: "notify" });
    expect(reported[0]!.summary).toContain("方案已经出好了");

    const question: InboxQuestionRecord = {
      id: "msg_2/q1",
      project_id: "p",
      message_id: "msg_2",
      key: "q1",
      position: 0,
      kind: "single",
      prompt: "用哪个配色？",
      parsed: {} as InboxQuestionRecord["parsed"],
      stopped: null,
      holds_up: [],
      asked_by_agent_id: null,
      answer: null,
      revision: 0,
      sent_revision: 0,
      picked_by: null,
      picked_at: null,
      sent_reply_id: null,
    };
    const asked = projectInboxLine({ ...base, seq: 3, kind: "question", id: question.id, record: question }, () => agent);
    expect(asked[0]).toMatchObject({ kind: "thread.agent_question", level: "notify", subject: { thread: "msg_1", session: "ses_1" } });
    expect(asked[0]!.summary).toContain("用哪个配色？");
    expect(projectInboxLine({ ...base, seq: 4, kind: "question", id: question.id, record: { ...question, answer: { kind: "single", value: "深色" } as never } }, () => agent)).toEqual([]);
  });

  test("live sessions project started/working/ended on their transitions only", () => {
    const idle: ButlerSessionNow = { session: "ses_1", host: "claude-code", busy: false, label: "设计助手", startedAt: 10, root: null };
    const busy = { ...idle, busy: true };
    expect(projectSessionChanges(new Map(), [idle], at(1_000))).toMatchObject([{ kind: "session.started", summary: "设计助手 开始了一个会话" }]);
    expect(projectSessionChanges(new Map([["ses_1", idle]]), [busy], at(2_000))).toMatchObject([{ kind: "session.working", summary: "设计助手 在干活" }]);
    expect(projectSessionChanges(new Map([["ses_1", busy]]), [busy], at(3_000))).toEqual([]);
    expect(projectSessionChanges(new Map([["ses_1", busy]]), [], at(4_000))).toMatchObject([{ kind: "session.ended", summary: "设计助手 结束了" }]);
  });
});

describe("the ledger and the brief", () => {
  test("自愈重挂（独角兽案）：事件带着 req+thread 而卡上没挂线程 → 入账时补挂,孤儿卡绝根", () => {
    const routes = requirements();
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, pollMs: 10 });
    events.start();
    const made = routes.store.create({ title: "独角兽" });
    // 前置：卡上没有线程（归档剥链/重开漏接后的孤儿形状）。
    expect(routes.store.get(made.id)!.requirement.threads).toEqual([]);
    events.record({
      v: 1, at: new Date().toISOString(), dedupe: `heal-${made.id}`, domain: "thread", kind: "thread.agent_message", level: "notify",
      summary: "汇报：v4 出好了", subject: { thread: "msg_orphan", requirement: made.id }, actor: "agent",
    } as never);
    // 线程补挂回卡上——会话在干活,卡看得见。
    expect(routes.store.get(made.id)!.requirement.threads).toContain("msg_orphan");
    // 只挂一次：再来一件同线程事件,不再重复挂。
    events.record({
      v: 1, at: new Date().toISOString(), dedupe: `heal2-${made.id}`, domain: "thread", kind: "thread.agent_message", level: "notify",
      summary: "汇报：v5 出好了", subject: { thread: "msg_orphan", requirement: made.id }, actor: "agent",
    } as never);
    const links = (routes.store.get(made.id)!.events as { field?: string }[]).filter((event) => event.field === "threads");
    expect(links).toHaveLength(1);
    events.stop();
  });

  test("回顾只看进行中的需求（owner 2026-12-05「已完成和已归档的不需要 15 分钟回顾」）", () => {
    const routes = requirements();
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, pollMs: 10 });
    events.start();
    const working = routes.store.create({ title: "进行中" });
    const finished = routes.store.create({ title: "已完成" });
    routes.store.patch(finished.id, { stage: "done" });
    // 推一事件让两张卡的台账都立起来。
    for (const made of [working, finished]) {
      events.record({
        v: 1, at: new Date().toISOString(), dedupe: `board-${made.id}`, domain: "requirement", kind: "requirement.note", level: "record",
        summary: "进展一行", subject: { requirement: made.id },
      } as never);
    }
    const board = events.reviewBoard();
    const titles = board.map((packet) => packet.title);
    expect(titles).toContain("进行中");
    expect(titles).not.toContain("已完成"); // done 不进回顾——没有球,只剩催归档的噪声
    events.stop();
  });

  test("收敛门闸（owner 2026-12-18「只看过需求设计和已完成」）：阶段还在设计段时中间产物的批准不报收敛；走到 dev 后才报", () => {
    const routes = requirements();
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, pollMs: 10 });
    events.start();
    const requirement = routes.store.create({ title: "分篇调研" });
    const spec = routes.store.deliver(requirement.id, { kind: "design-doc", ref: "/tmp/s.md", title: "第一篇调研" });
    routes.store.reviewVerdict(requirement.id, spec.id, "approved", null);
    // 推一事件立台账。
    events.record({
      v: 1, at: new Date().toISOString(), dedupe: `gate-${requirement.id}`, domain: "requirement", kind: "requirement.note", level: "record",
      summary: "进展一行", subject: { requirement: requirement.id },
    } as never);
    // 阶段仍是 design：最新交付已批准 + 无未决变更在机械上"收敛"，但这是中间产物——不报。
    expect(events.reviewBoard().find((packet) => packet.req === requirement.id)?.converged).toBe(false);
    // 阶段补到 dev（管家按滞后提示推进）后：同样的事实现在报收敛，回顾可判断 set-stage done。
    routes.store.patch(requirement.id, { stage: "dev" });
    expect(events.reviewBoard().find((packet) => packet.req === requirement.id)?.converged).toBe(true);
    // 验收清单路线不受阶段门限制：design 阶段批准的 checklist 仍算收敛（批准的就是终局材料）。
    const other = routes.store.create({ title: "功能开发" });
    const list = routes.store.deliver(other.id, { kind: "checklist", ref: "/tmp/c.md", title: "验收清单" });
    routes.store.reviewVerdict(other.id, list.id, "approved", null);
    events.record({
      v: 1, at: new Date().toISOString(), dedupe: `gate-${other.id}`, domain: "requirement", kind: "requirement.note", level: "record",
      summary: "进展一行", subject: { requirement: other.id },
    } as never);
    expect(events.reviewBoard().find((packet) => packet.req === other.id)?.converged).toBe(true);
    events.stop();
  });

  test("自动档检查点进回顾包（owner 2026-12-31「工人干活的标准」）：事件静默时也看得到缺件；交齐后不再报缺", () => {
    const routes = requirements();
    let pending: { kind: string; deliverableRef?: string }[] = [];
    const events = createButlerEvents({
      dir: join(root, "butler-cp"),
      requirements: { store: routes.store, watch: routes.watch },
      pendingAutoReviews: () => pending,
      pollMs: 10,
    });
    events.start();
    const requirement = routes.store.create({ title: "导出报表", mode: "auto", notes: "## 验收标准\n- 十万行不出错" });
    routes.store.patch(requirement.id, { stage: "dev" });
    events.record({
      v: 1, at: new Date().toISOString(), dedupe: `cp-board-${requirement.id}`, domain: "requirement", kind: "requirement.note", level: "record",
      summary: "进展一行", subject: { requirement: requirement.id },
    } as never);
    let packet = events.reviewBoard().find((entry) => entry.req === requirement.id)!;
    expect(packet.checkpoints).toEqual({ due: "spec", missing: ["需求规格"], summary: "需求规格 ✗ 缺｜自测用例 ✗ 缺｜开发规范符合性 ✗ 缺" });
    // 交 spec 后：spec 齐了，但 self-test / standards 还没到期 → missing 空
    routes.store.checkpoint(requirement.id, { kind: "spec", content: "## 目标\n导出十万行\n## 方案\n流式写\n" });
    packet = events.reviewBoard().find((entry) => entry.req === requirement.id)!;
    expect(packet.checkpoints).toEqual({ due: "spec", missing: [], summary: expect.stringContaining("需求规格 ✓") });
    // 挂起终验 → 到期三件，缺自测用例与规范符合性
    const list = routes.store.deliver(requirement.id, { kind: "checklist", ref: "/tmp/list.md", title: "验收清单" });
    pending = [{ kind: "deliverable", deliverableRef: list.id }];
    packet = events.reviewBoard().find((entry) => entry.req === requirement.id)!;
    expect(packet.checkpoints?.due).toBe("all");
    expect(packet.checkpoints?.missing).toEqual(["自测用例", "开发规范符合性"]);
    events.stop();
  });

  test("a delivery lands in 等你; a verdict clears it; short bursts of notes fold into one line", () => {
    const routes = requirements();
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, pollMs: 10 });
    events.start();
    const requirement = routes.store.create({ title: "登录页改版" });
    routes.store.patch(requirement.id, { stage: "design-review" });
    routes.store.deliver(requirement.id, { kind: "design-doc", ref: "/tmp/a.md", title: "登录页设计" });
    let ledger = events.ledger(requirement.id)!;
    // The source is the one truth: a history line recorded before the write still reads the new stage.
    expect(ledger.stage).toBe("design-review");
    expect(ledger.todos.on_person.join("\n")).toContain("审阅");
    expect(ledger.next_action?.level).toBe("notify");
    expect(events.brief().text).toContain("今天等你 1 件");
    expect(events.brief().waiting[0]).toMatchObject({ req: requirement.id, title: "登录页改版" });

    const deliverable = routes.store.get(requirement.id)!.requirement.deliverables[0]!;
    routes.store.reviewVerdict(requirement.id, deliverable.id, "approved", null);
    ledger = events.ledger(requirement.id)!;
    expect(ledger.todos.on_person.join("\n")).not.toContain("审阅");
    expect(ledger.todos.on_session.join("\n")).toContain("继续");

    for (let index = 0; index < 5; index++) routes.store.say(requirement.id, `进度 ${index}`, "助手");
    ledger = events.ledger(requirement.id)!;
    const folded = ledger.timeline.filter((line) => line.summary.includes("进度"));
    expect(folded).toHaveLength(1);
    expect(folded[0]).toMatchObject({ merged: 5 });
    expect(folded[0]!.summary).toContain("进度 4");
    // The md is the butler's view of the same facts.
    expect(events.ledgerMarkdown(requirement.id)).toContain("## 进展");
    expect(events.ledgerMarkdown(requirement.id)).toContain("合并 5 条");
    events.stop();
  });

  test("a session fact finds its requirement through the thread the session owns", async () => {
    const routes = requirements();
    let sessions: ButlerSessionNow[] = [];
    const events = createButlerEvents({
      dir: join(root, "butler"),
      requirements: { store: routes.store, watch: routes.watch },
      sessions: () => sessions,
      pollMs: 10,
      inbox: {
        cursor: () => 0,
        changesSince: () => [],
        subscribe: () => () => {},
        message: () => null,
        threadOfSession: (session) => (session === "ses_1" ? "msg_1" : null),
      },
    });
    events.start();
    const requirement = routes.store.create({ title: "登录页改版" });
    routes.store.link(requirement.id, "msg_1");
    sessions = [{ session: "ses_1", host: "opencode", busy: false, label: "设计助手", startedAt: 10, root: null }];
    await Bun.sleep(60);
    const timeline = events.ledger(requirement.id)!.timeline.map((line) => line.summary);
    expect(timeline.some((summary) => summary.includes("开始了一个会话"))).toBe(true);
    events.stop();
  });

  // 主人 2026-12-04「会话没关联到需求，这个事件管家就忽略掉」：主人和任意 agent 的日常
  // 对话（Claude Code 每开一个会话都自动登记）不再被管家听见——不进动态、不进行为轨迹。
  test("an unlinked session's facts are ignored entirely: no digest, no trace", async () => {
    const routes = requirements();
    let sessions: ButlerSessionNow[] = [];
    const events = createButlerEvents({
      dir: join(root, "butler"),
      requirements: { store: routes.store, watch: routes.watch },
      sessions: () => sessions,
      pollMs: 10,
      inbox: {
        cursor: () => 0,
        changesSince: () => [],
        subscribe: () => () => {},
        message: () => null,
        threadOfSession: (session) => (session === "ses_linked" ? "msg_1" : null),
      },
    });
    events.start();
    const requirement = routes.store.create({ title: "登录页改版" });
    routes.store.link(requirement.id, "msg_1");
    // 一个挂了需求（ses_linked）和一个没挂（ses_loose——主人自己的日常对话）。
    sessions = [
      { session: "ses_loose", host: "claude-code", busy: true, label: "主人的对话", startedAt: 10, root: null },
      { session: "ses_linked", host: "opencode", busy: true, label: "设计助手", startedAt: 11, root: null },
    ];
    await Bun.sleep(60);
    // 挂了需求的：台账里看得见；没挂的：简报和台账都没有它。
    expect(events.ledger(requirement.id)!.timeline.some((line) => line.summary.includes("设计助手"))).toBe(true);
    expect(events.brief().text).not.toContain("主人的对话");
    // 行为轨迹里也没有裸会话事实（这是主人看见「我的对话被管家收到」的地方）。
    const trace = butlerTraceOf(join(root, "butler")).read();
    expect(trace.some((entry) => entry.summary.includes("主人的对话"))).toBe(false);
    expect(trace.some((entry) => entry.summary.includes("设计助手"))).toBe(true);
    events.stop();
  });

  test("a deleted requirement becomes a read-only tombstone that stops asking", () => {
    const routes = requirements();
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, pollMs: 10 });
    events.start();
    const requirement = routes.store.create({ title: "登录页改版" });
    routes.store.deliver(requirement.id, { kind: "design-doc", ref: "/tmp/a.md", title: "登录页设计" });
    expect(events.brief().waiting).toHaveLength(1);
    routes.store.remove(requirement.id);
    const ledger = events.ledger(requirement.id)!;
    expect(ledger.tombstone).toBe(true);
    expect(ledger.todos.on_person).toEqual([]);
    expect(events.brief().waiting).toEqual([]);
    expect(events.ledgerMarkdown(requirement.id)).toContain("已删除");
    events.stop();
  });

  // ── 事件组路由（owner 2026-12-05 spec 管家事件管理）：需求事件的唯一消费路径是组，
  //    不再触发 digest 唤醒；无归属的少数事件维持 digest 路径。──
  test("requirement-affiliated events go to the group (never the digest wake); unaffiliated keep the digest wake", async () => {
    const routes = requirements();
    const grouped: string[] = [];
    const woken: string[] = [];
    const events = createButlerEvents({
      dir: join(root, "butler"),
      requirements: { store: routes.store, watch: routes.watch },
      pollMs: 10,
      wakeDelayMs: 10,
      onGroupEvent: (event) => grouped.push(event.subject.requirement ?? "?"),
      onWake: (digest) => woken.push(digest),
    });
    events.start();
    const requirement = routes.store.create({ title: "登录页改版" });
    routes.store.deliver(requirement.id, { kind: "design-doc", ref: "/tmp/a.md", title: "登录页设计" });
    await Bun.sleep(60);
    // 需求事件：进了组，没有触发 digest 唤醒。
    expect(grouped).toContain(requirement.id);
    expect(woken).toEqual([]);
    // 无归属的 notify 事件（豁免过滤的 session.failed）：digest 唤醒照旧，不进组。
    events.record({
      id: "be_sess_x_failed_1",
      at: new Date().toISOString(),
      domain: "session",
      kind: "session.failed",
      subject: { session: "ses_orphan" },
      actor: "agent",
      summary: "某个会话失败了：超时",
      dedupe: "sess:ses_orphan:failed:1",
      level: "notify",
    });
    await Bun.sleep(60);
    expect(woken.length).toBeGreaterThan(0);
    expect(grouped).not.toContain("?");
    events.stop();
  });

  test("the same fact is handled once even when it arrives twice", () => {
    const routes = requirements();
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, pollMs: 10 });
    events.start();
    const requirement = routes.store.create({ title: "登录页改版" });
    const before = events.ledger(requirement.id)!.timeline.length;
    const created = events.recent().find((event) => event.kind === "requirement.created")!;
    events.record(created);
    expect(events.ledger(requirement.id)!.timeline).toHaveLength(before);
    events.stop();
  });

  test("the brief lists at most five waiting items and says how many more", () => {
    const routes = requirements();
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, pollMs: 10 });
    events.start();
    for (let index = 0; index < 7; index++) {
      const requirement = routes.store.create({ title: `需求 ${index}` });
      routes.store.deliver(requirement.id, { kind: "design-doc", ref: `/tmp/${index}.md`, title: `设计 ${index}` });
    }
    const brief = events.brief();
    expect(brief.waiting).toHaveLength(5);
    expect(brief.more).toBe(2);
    expect(brief.text).toContain("今天等你 7 件");
    events.stop();
  });
});

describe("the cursor", () => {
  test("a restart replays only what it missed, and the ledgers keep what they had", () => {
    const routes = requirements();
    const dir = join(root, "butler");
    const first = createButlerEvents({ dir, requirements: { store: routes.store, watch: routes.watch }, pollMs: 10 });
    first.start();
    const one = routes.store.create({ title: "一" });
    routes.store.deliver(one.id, { kind: "design-doc", ref: "/tmp/one.md", title: "一号设计" });
    const timelineBefore = first.ledger(one.id)!.timeline.length;
    first.stop();

    // While the butler was away: a new requirement and a note on the old one.
    const two = routes.store.create({ title: "二" });
    routes.store.say(one.id, "偷偷摸摸的进展", "助手");

    const second = createButlerEvents({ dir, requirements: { store: routes.store, watch: routes.watch }, pollMs: 10 });
    second.start();
    // The old requirement kept its lines and took only the missed note (dedupe by source id).
    const oneLedger = second.ledger(one.id)!;
    expect(oneLedger.timeline.length).toBe(timelineBefore + 1);
    expect(oneLedger.timeline.at(-1)!.summary).toContain("偷偷摸摸的进展");
    // The requirement made while away is not invisible: its own history replays into a new ledger.
    expect(second.ledger(two.id)?.timeline.some((line) => line.summary.includes("新需求"))).toBe(true);
    second.stop();
  });

  test("the cursor file is written under the butler folder (0600-friendly, JSON)", () => {
    const routes = requirements();
    const dir = join(root, "butler");
    const events = createButlerEvents({ dir, requirements: { store: routes.store, watch: routes.watch }, pollMs: 10 });
    events.start();
    routes.store.create({ title: "登录页改版" });
    expect(existsSync(join(dir, "events.cursor.json"))).toBe(true);
    const cursor = JSON.parse(readFileSync(join(dir, "events.cursor.json"), "utf8")) as { requirement: string; thread: number };
    expect(cursor.requirement).toStartWith("evt_");
    events.stop();
  });
});

describe("the Inbox journal and the digest", () => {
  test("a linked thread's messages and questions land once and reach the group (not the digest)", () => {
    const routes = requirements();
    const lines: InboxLine[] = [];
    const messages = new Map<string, InboxMessage>();
    const listeners = new Set<(line: InboxLine) => void>();
    const grouped: string[] = [];
    let seq = 0;
    const inbox = {
      cursor: () => seq,
      changesSince: (from: number) => lines.filter((line) => line.seq > from),
      subscribe: (listener: (line: InboxLine) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      message: (id: string) => messages.get(id) ?? null,
      threadSubject: (threadId: string) => messages.get(threadId)?.subject ?? null,
    };
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, inbox, pollMs: 10, now: () => 10_000, onGroupEvent: (event) => grouped.push(event.summary) });
    events.start();

    const requirement = routes.store.create({ title: "登录页改版" });
    routes.store.link(requirement.id, "msg_1");
    const rootMessage = { id: "msg_1", thread_id: "msg_1", project_id: "p", subject: "登录页", body: "帮我看看", created_at: at(9_000), author: { kind: "person" }, reply_to: null, resolved_at: null, idempotency_key: null } as unknown as InboxMessage;
    const push = (line: InboxLine) => {
      lines.push(line);
      seq = Math.max(seq, line.seq);
      for (const listener of listeners) listener(line);
    };
    messages.set(rootMessage.id, rootMessage);
    push({ v: 1, seq: 1, at: at(9_100), kind: "message", id: rootMessage.id, record: rootMessage });
    const agent = { ...rootMessage, id: "msg_2", reply_to: "msg_1", body: "遇到一个问题", author: { kind: "agent", host: "opencode", session: "ses_1", name: "助手" } } as unknown as InboxMessage;
    messages.set(agent.id, agent);
    push({ v: 1, seq: 2, at: at(9_200), kind: "message", id: agent.id, record: agent });
    const question = { id: "msg_2/q1", project_id: "p", message_id: "msg_2", key: "q1", position: 0, kind: "single", prompt: "用哪个配色？", parsed: {}, stopped: null, holds_up: [], asked_by_agent_id: null, answer: null, revision: 0, sent_revision: 0, picked_by: null, picked_at: null, sent_reply_id: null } as unknown as InboxQuestionRecord;
    push({ v: 1, seq: 3, at: at(9_300), kind: "question", id: question.id, record: question });

    expect(events.recent().map((event) => event.kind).filter((kind) => kind !== "system.first_attach" && !kind.startsWith("requirement."))).toEqual(["thread.person_message", "thread.agent_message", "thread.agent_question"]);
    // 需求事件的唯一消费路径是组（owner 2026-12-05 spec 管家事件管理）：汇报与问题都进组。
    expect(grouped.join("\n")).toContain("遇到一个问题");
    expect(grouped.join("\n")).toContain("用哪个配色？");
    // digest 不再承载需求事件——它只留无归属事件与标准像（标准像会带待办文本，属台账
    // 状态而非事件行，不算复读）。
    const digest = events.takeDigest();
    expect(digest).not.toContain("汇报了一条消息");
    expect(digest).not.toContain("在等主人回答");
    events.stop();
  });

  test("choreography events reach the group; the directive lives in the ledger's next_action (spec: 动态提示词注入)", async () => {
    const routes = requirements();
    const grouped: string[] = [];
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, pollMs: 10, onGroupEvent: (event) => grouped.push(event.summary) });
    events.start();
    const requirement = routes.store.create({ title: "登录页改版" });
    routes.store.deliver(requirement.id, { kind: "design-doc", ref: "/tmp/a.md", title: "登录页设计" });
    expect(grouped.join("\n")).toContain("交付提案《登录页设计》");
    expect(events.takeDigest()).not.toContain("交付提案《登录页设计》");
    // 台账「下一步」仍带指令（单一来源的读侧文案）。
    expect(events.ledger(requirement.id)!.next_action?.text).toContain("request-review");
    events.stop();
  });

  test("checklist and file deliveries reach the group with their own ledger directives", async () => {
    const routes = requirements();
    const grouped: string[] = [];
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, pollMs: 10, onGroupEvent: (event) => grouped.push(event.summary) });
    events.start();
    const requirement = routes.store.create({ title: "登录页改版" });
    routes.store.deliver(requirement.id, { kind: "checklist", ref: "/tmp/c.md", title: "验收清单" });
    routes.store.deliver(requirement.id, { kind: "file", ref: "/tmp/f.png", title: "效果图" });
    expect(grouped.join("\n")).toContain("验收清单");
    expect(grouped.join("\n")).toContain("效果图");
    // digest 不含交付事件行（标准像的「审阅：…」是台账待办，不是事件复读）。
    expect(events.takeDigest()).not.toContain("交付了");
    events.stop();
  });

  test("an unlinked thread's questions and reports are ignored; a failed session still carries its directive (owner 2026-12-04)", async () => {
    const routes = requirements();
    const lines: InboxLine[] = [];
    const messages = new Map<string, InboxMessage>();
    const listeners = new Set<(line: InboxLine) => void>();
    let seq = 0;
    const inbox = {
      cursor: () => seq,
      changesSince: (from: number) => lines.filter((line) => line.seq > from),
      subscribe: (listener: (line: InboxLine) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      message: (id: string) => messages.get(id) ?? null,
    };
    const events = createButlerEvents({ dir: join(root, "butler"), inbox, pollMs: 10 });
    events.start();
    const push = (line: InboxLine) => {
      lines.push(line);
      seq = Math.max(seq, line.seq);
      for (const listener of listeners) listener(line);
    };
    const rootMessage = { id: "msg_1", thread_id: "msg_1", project_id: "p", subject: "登录页", body: "帮我看看", created_at: at(9_000), author: { kind: "person" }, reply_to: null, resolved_at: null, idempotency_key: null } as unknown as InboxMessage;
    const agent = { ...rootMessage, id: "msg_2", reply_to: "msg_1", body: "卡住了", author: { kind: "agent", host: "opencode", session: "ses_1", name: "助手" } } as unknown as InboxMessage;
    messages.set(rootMessage.id, rootMessage);
    messages.set(agent.id, agent);
    push({ v: 1, seq: 1, at: at(9_100), kind: "message", id: rootMessage.id, record: rootMessage });
    push({ v: 1, seq: 2, at: at(9_200), kind: "message", id: agent.id, record: agent });
    const question = { id: "msg_2/q1", project_id: "p", message_id: "msg_2", key: "q1", position: 0, kind: "single", prompt: "用哪个配色？", parsed: {}, stopped: null, holds_up: [], asked_by_agent_id: null, answer: null, revision: 0, sent_revision: 0, picked_by: null, picked_at: null, sent_reply_id: null } as unknown as InboxQuestionRecord;
    push({ v: 1, seq: 3, at: at(9_300), kind: "question", id: question.id, record: question });
    const failed = { ...agent, id: "msg_4", body: "额度用完", turn_error: true } as unknown as InboxMessage;
    push({ v: 1, seq: 4, at: at(9_400), kind: "message", id: failed.id, record: failed });
    const digest = events.takeDigest();
    // 未挂需求的线程（owner 2026-12-04「没关联到需求就忽略掉」）：提问与汇报都不再进动态
    // ——收件箱的问题球照常可见，只是管家不再转达。
    expect(digest).not.toContain("→ 把问题转达主人（自己能答则先答），等主人答复");
    expect(digest).not.toContain("汇报了一条消息");
    // session.failed 仍然豁免（owner 2026-11-30 启动失败感知）。
    expect(digest).toContain("→ 向主人报告失败原因与重试建议");
    events.stop();
  });

  // 海报线程现场（owner 2026-12-04）：没挂需求的线程汇报进展，管家不该收到；挂了的照常。
  test("a linked thread's report lands in the group; an unlinked one is ignored", async () => {
    const routes = requirements();
    const lines: InboxLine[] = [];
    const messages = new Map<string, InboxMessage>();
    const listeners = new Set<(line: InboxLine) => void>();
    const grouped: string[] = [];
    let seq = 0;
    const inbox = {
      cursor: () => seq,
      changesSince: (from: number) => lines.filter((line) => line.seq > from),
      subscribe: (listener: (line: InboxLine) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      message: (id: string) => messages.get(id) ?? null,
    };
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, inbox, pollMs: 10, onGroupEvent: (event) => grouped.push(event.summary) });
    events.start();
    const requirement = routes.store.create({ title: "PC 横版海报" });
    routes.store.link(requirement.id, "msg_poster");
    const push = (message: InboxMessage) => {
      lines.push({ v: 1, seq: (seq += 1), at: at(Date.now()), kind: "message", id: message.id, record: message });
      for (const listener of listeners) listener(lines[lines.length - 1]!);
    };
    const report = (id: string, threadId: string, body: string) =>
      ({ id, thread_id: threadId, project_id: "p", subject: null, body, created_at: at(Date.now()), author: { kind: "agent", host: "opencode", session: "ses_x", name: "海报助手" }, reply_to: null, resolved_at: null, idempotency_key: null } as unknown as InboxMessage);
    push(report("msg_linked_report", "msg_poster", "海报出了两版，等裁决"));
    push(report("msg_loose_report", "msg_loose", "海报线程自己的进展汇报"));
    expect(grouped.join("\n")).toContain("海报出了两版");
    expect(grouped.join("\n")).not.toContain("海报线程自己的进展汇报");
    events.stop();
  });

  // 需求删除联动（owner 2026-12-04「需求删了实况里还在」）：不管哪条删除路径，被删需求
  // 的台账行要从实况消失，等待清单（标准像）也不再认它。
  test("a deleted requirement's ledger drops out of the live view and the standing line", async () => {
    const routes = requirements();
    const grouped: string[] = [];
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, pollMs: 10, onGroupEvent: (event) => grouped.push(event.summary) });
    events.start();
    const requirement = routes.store.create({ title: "D2C" });
    events.record({ id: "be_del_1", at: at(1_000), domain: "session", kind: "thread.agent_question", subject: { requirement: requirement.id, thread: "thr_d" }, actor: "agent", summary: "D2C 在等主人回答：用哪个配色？", dedupe: "dd1", level: "notify" });
    // 需求事件进组（digest 不再承载它）。
    expect(grouped.join("\n")).toContain("D2C 在等主人回答");
    // 事实消化后的下一拍：标准像报告这件「等你」。
    const standing = events.takeDigest();
    expect(standing).toContain("现在等你 1 件");
    // 需求被删（任何路径都行：store.remove 就是最低层的真相）。
    routes.store.remove(requirement.id);
    const response = await events.route(
      new Request("http://127.0.0.1:53998/api/inbox/butler/ledger", { headers: { "sec-fetch-site": "same-origin" } }),
      new URL("http://127.0.0.1:53998/api/inbox/butler/ledger"),
    );
    const rows = ((await response!.json()) as { ledgers: { req: string }[] }).ledgers;
    expect(rows.some((row) => row.req === requirement.id)).toBe(false);
    // 等待清单也不再为已删需求出标准像。
    const after = events.takeDigest();
    expect(after).not.toContain("D2C");
    expect(after).not.toContain("现在等你");
    events.stop();
  });

  test("approval results and expecting nudges reach their requirement groups (via record)", async () => {
    const grouped: string[] = [];
    const events = createButlerEvents({ dir: join(root, "butler"), pollMs: 10, onGroupEvent: (event) => grouped.push(event.summary) });
    events.start();
    events.record({ id: "be_act_1", at: at(1_000), domain: "requirement", kind: "butler.action.approved", subject: { requirement: "req_1" }, actor: "butler", summary: "主人批准，管家完成了：建需求卡《编曲 skill》", dedupe: "d1", level: "notify" });
    events.record({ id: "be_exp_1", at: at(1_100), domain: "requirement", kind: "requirement.expecting", subject: { requirement: "req_1" }, actor: "system", summary: "《编曲 skill》还在等 spec，已到点（第 1 次）", dedupe: "d2", level: "notify", nag: { no: 1, stalled: false } });
    events.record({ id: "be_exp_2", at: at(1_200), domain: "requirement", kind: "requirement.expecting", subject: { requirement: "req_2" }, actor: "system", summary: "《登录页》可能卡住了（第 3 次）", dedupe: "d3", level: "notify", nag: { no: 3, stalled: true } });
    expect(grouped.join("\n")).toContain("建需求卡《编曲 skill》");
    expect(grouped.join("\n")).toContain("已到点（第 1 次）");
    expect(grouped.join("\n")).toContain("可能卡住了（第 3 次）");
    events.stop();
  });

  test("deliveries of two requirements each land in their own group; the digest carries neither", async () => {
    const routes = requirements();
    const grouped: { req: string; summary: string }[] = [];
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, pollMs: 10, onGroupEvent: (event) => grouped.push({ req: event.subject.requirement ?? "", summary: event.summary }) });
    events.start();
    const one = routes.store.create({ title: "登录页" });
    const two = routes.store.create({ title: "工作台" });
    routes.store.deliver(one.id, { kind: "design-doc", ref: "/tmp/a.md", title: "登录页设计" });
    routes.store.deliver(two.id, { kind: "design-doc", ref: "/tmp/b.md", title: "工作台设计" });
    expect(grouped.some((entry) => entry.req === one.id && entry.summary.includes("登录页设计"))).toBe(true);
    expect(grouped.some((entry) => entry.req === two.id && entry.summary.includes("工作台设计"))).toBe(true);
    const digest = events.takeDigest();
    expect(digest).not.toContain("交付提案");
    events.stop();
  });

  test("a question in a requirement's thread reaches that requirement's 等你", () => {
    const routes = requirements();
    const lines: InboxLine[] = [];
    const messages = new Map<string, InboxMessage>();
    const listeners = new Set<(line: InboxLine) => void>();
    let seq = 0;
    const inbox = {
      cursor: () => seq,
      changesSince: (from: number) => lines.filter((line) => line.seq > from),
      subscribe: (listener: (line: InboxLine) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      message: (id: string) => messages.get(id) ?? null,
      threadSubject: (threadId: string) => messages.get(threadId)?.subject ?? null,
    };
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, inbox, pollMs: 10 });
    events.start();
    const requirement = routes.store.create({ title: "登录页改版" });
    routes.store.link(requirement.id, "msg_1");
    const rootMessage = { id: "msg_1", thread_id: "msg_1", project_id: "p", subject: "登录页", body: "帮我看看", created_at: at(9_000), author: { kind: "person" }, reply_to: null, resolved_at: null, idempotency_key: null } as unknown as InboxMessage;
    messages.set(rootMessage.id, rootMessage);
    const agent = { ...rootMessage, id: "msg_2", reply_to: "msg_1", author: { kind: "agent", host: "opencode", session: "ses_1", name: "助手" } } as unknown as InboxMessage;
    messages.set(agent.id, agent);
    const question = { id: "msg_2/q1", project_id: "p", message_id: "msg_2", key: "q1", position: 0, kind: "single", prompt: "用哪个配色？", parsed: {}, stopped: null, holds_up: [], asked_by_agent_id: null, answer: null, revision: 0, sent_revision: 0, picked_by: null, picked_at: null, sent_reply_id: null } as unknown as InboxQuestionRecord;
    const push = (line: InboxLine) => {
      lines.push(line);
      seq = Math.max(seq, line.seq);
      for (const listener of listeners) listener(line);
    };
    push({ v: 1, seq: 1, at: at(9_100), kind: "message", id: rootMessage.id, record: rootMessage });
    push({ v: 1, seq: 2, at: at(9_200), kind: "message", id: agent.id, record: agent });
    push({ v: 1, seq: 3, at: at(9_300), kind: "question", id: question.id, record: question });
    expect(events.ledger(requirement.id)!.todos.on_person.join("\n")).toContain("用哪个配色");
    expect(events.brief().waiting.some((item) => item.req === requirement.id)).toBe(true);
    // A failed turn's todo names the reason once, not "处理失败的会话：…会话失败：…".
    const failed = { ...agent, id: "msg_3", body: "额度用完", turn_error: true } as unknown as InboxMessage;
    messages.set(failed.id, failed);
    push({ v: 1, seq: 4, at: at(9_400), kind: "message", id: failed.id, record: failed });
    const todos = events.ledger(requirement.id)!.todos.on_person.join("\n");
    expect(todos).toContain("处理失败的会话：额度用完");
    expect(todos).not.toContain("会话失败：额度用完");
    events.stop();
  });

  test("a digest is never more than its line budget and a wake is debounced", async () => {
    const routes = requirements();
    const wakes: string[] = [];
    const dir = join(root, "butler");
    const events = createButlerEvents({
      dir,
      requirements: { store: routes.store, watch: routes.watch },
      pollMs: 10,
      wakeDelayMs: 10,
      now: () => Date.now(),
      onWake: (digest) => wakes.push(digest),
    });
    events.start();
    for (let index = 0; index < 14; index++) {
      const requirement = routes.store.create({ title: `需求 ${index}` });
      routes.store.deliver(requirement.id, { kind: "design-doc", ref: `/tmp/${index}.md`, title: `设计 ${index}` });
    }
    await Bun.sleep(40);
    // 需求事件一条都不唤醒（owner 2026-12-05 spec 管家事件管理：组是它们的消费路径，
    // 14 条交付 = 0 次唤醒，不吵主人）；再补一条无归属事件，才有一条 10ms 合并的唤醒。
    expect(wakes.length).toBe(0);
    for (let index = 0; index < 3; index++) {
      events.record({ id: `be_orphan_${index}`, at: at(1_000 + index), domain: "session", kind: "session.failed", subject: { session: `ses_o_${index}` }, actor: "agent", summary: `孤儿会话失败 ${index}`, dedupe: `orphan:${index}` , level: "notify" });
    }
    await Bun.sleep(40);
    expect(wakes.length).toBe(1);
    expect(wakes[0]!.split("\n").length).toBeLessThanOrEqual(12);
    events.stop();
  });

  test("the brief route answers the window only (same origin)", async () => {
    const routes = requirements();
    const events = createButlerEvents({ dir: join(root, "butler"), requirements: { store: routes.store, watch: routes.watch }, pollMs: 10 });
    events.start();
    const requirement = routes.store.create({ title: "登录页改版" });
    const request = (site: string) => new Request("http://127.0.0.1/api/inbox/butler/brief", { headers: { "sec-fetch-site": site } });
    const url = new URL("http://127.0.0.1/api/inbox/butler/brief");
    expect(await events.route(request("cross-site"), url)).toBeNull();
    const answer = await events.route(request("same-origin"), url);
    expect(answer!.status).toBe(200);
    const body = (await answer!.json()) as { brief: { waiting: unknown[] } };
    expect(Array.isArray(body.brief.waiting)).toBe(true);
    const ledgerAnswer = await events.route(new Request(`http://127.0.0.1/api/inbox/butler/ledger/${requirement.id}`, { headers: { "sec-fetch-site": "same-origin" } }), new URL(`http://127.0.0.1/api/inbox/butler/ledger/${requirement.id}`));
    expect(((await ledgerAnswer!.json()) as { markdown: string }).markdown).toContain("登录页改版");
    events.stop();
  });
});

// A type-level guard: the envelope keeps the fields the design names.
const _shape: ButlerEvent = {
  id: "be_x",
  at: at(0),
  domain: "system",
  kind: "system.first_attach",
  subject: {},
  actor: "system",
  summary: "",
  dedupe: "x",
  level: "record",
};
void _shape;

describe("在跑（on_session）——会话事件驱动", () => {
  const ledger = () =>
    ({
      req: "r1",
      title: "测试需求",
      stage: "dev",
      archived: false,
      tombstone: false,
      timeline: [],
      todos: { on_person: [], on_session: [], on_butler: [] },
      background: { why: null, constraints: [], decisions: [], links: [] },
      next_action: null,
      updated_at: "2026-11-29T00:00:00.000Z",
      handled: [],
      cursor: { lastEventId: "e0" },
    }) as unknown as Parameters<typeof applyEventToLedger>[0];
  const ev = (kind: string) =>
    ({
      id: `e_${kind}`,
      at: "2026-11-29T00:00:00.000Z",
      domain: "session",
      kind,
      subject: { requirement: "r1", thread: "t1", session: "s1" },
      actor: "agent",
      summary: "在干活",
      dedupe: `d_${kind}`,
      level: "record",
    }) as ButlerEvent;

  test("session.working 记上在跑；重复不刷屏；ended/failed 清掉", () => {
    const l = ledger();
    applyEventToLedger(l, ev("session.working"));
    expect(l.todos.on_session).toEqual(["测试需求：会话正在干活"]);
    applyEventToLedger(l, ev("session.working"));
    expect(l.todos.on_session.length).toBe(1);
    applyEventToLedger(l, ev("session.ended"));
    expect(l.todos.on_session).toEqual([]);
    applyEventToLedger(l, ev("session.working"));
    expect(l.todos.on_session.length).toBe(1);
    applyEventToLedger(l, ev("session.failed"));
    expect(l.todos.on_session).toEqual([]);
  });

  test("v2.1：Agent 恢复干活 → 催办次数清零（新回合），stalled 也一并解除", () => {
    const l = ledger();
    l.nags = { sessions: { count: 2, lastNagAt: 1, stalled: true } };
    applyEventToLedger(l, ev("session.working"));
    expect(l.nags).toEqual({});
  });

  test("新回合连 handled 里的 expecting 去重键一起清（现场 2026-11-30：旧键不清，新一轮第 1 次被当重放吞掉）", () => {
    const l = ledgerOf("r1", "编曲");
    l.handled = [`expecting:r1:1`, `expecting:r1:2`, `msg:m9:agent`];
    l.nags = { sessions: { count: 2, lastNagAt: 1, stalled: true } };
    applyEventToLedger(l, ev("session.working"));
    expect(l.handled).toEqual([`msg:m9:agent`]);
    // 交付物到达同理
    l.handled = [`expecting:r1:1`, `msg:m9:agent`];
    applyEventToLedger(l, deliveredEvent("r1", "checklist"));
    expect(l.handled).toEqual([`msg:m9:agent`]);
  });
});

describe("需要你＝球权派生（owner 2026-11-29「只算最新的」；2026-11-30 修正同稿多问全算）", () => {
  const q = (id: string, message_id: string, over: Record<string, unknown> = {}) =>
    ({ id, message_id, key: id, position: 0, kind: "single", prompt: `问 ${id}`, answer: null, superseded_by: null, set_aside: null, ...over });
  const msg = (id: string, thread_id: string, authorKind: string, created_at: string) =>
    ({ id, thread_id, author: { kind: authorKind }, created_at });

  test("同一条最新消息上的多个未答问题 → 全是活球，按题位排序（现场 11-30：5 问只显 1 的修正）", () => {
    const balls = questionBalls(
      [q("q2", "m1", { position: 1 }), q("q1", "m1", { position: 0 }), q("q3", "m1", { position: 2 })],
      () => msg("m1", "t1", "agent", "2026-01-01T00:00:00Z"),
      () => "m1",
      () => "req_a",
    );
    expect(balls.get("req_a")?.map((b) => b.key)).toEqual(["q1", "q2", "q3"]);
  });

  test("跨线程的各自最新稿都算活球", () => {
    const balls = questionBalls(
      [q("q1", "m1"), q("q2", "m2")],
      (id) => (id === "m1" ? msg("m1", "t1", "agent", "2026-01-01T00:00:00Z") : msg("m2", "t2", "agent", "2026-01-02T00:00:00Z")),
      (threadId) => (threadId === "t1" ? "m1" : "m2"),
      () => "req_a",
    );
    expect(balls.get("req_a")?.map((b) => b.key)).toEqual(["q1", "q2"]);
  });

  test("问题被更新的消息盖过去（主人回了 / Agent 又汇报了）→ 历史，无球", () => {
    const balls = questionBalls(
      [q("q1", "m1")],
      (id) => msg(id, "t1", "agent", "2026-01-01T00:00:00Z"),
      () => "m9", // 线程最新一条是别的消息
      () => "req_a",
    );
    expect(balls.size).toBe(0);
  });

  test("已回答 / 做完的 action / 被替换 / 已搁置的不算球；未完的 action 算球（owner 2026-11-30「:::action 也要给到主人」）", () => {
    const balls = questionBalls(
      [q("qa", "m1", { answer: { kind: "single", value: "A" } }), q("qdone", "m2", { kind: "action", action_result: { outcome: "done", note: null, at: "x", by: "person" } }), q("qopen", "m3", { kind: "action" }), q("qsup", "m4", { superseded_by: { id: "x" } }), q("qaside", "m5", { set_aside: true })],
      (id) => msg(id, `t_${id}`, "agent", "2026-01-01T00:00:00Z"),
      (threadId) => threadId.slice(2),
      () => "req_a",
    );
    expect(balls.get("req_a")?.map((b) => b.key)).toEqual(["qopen"]);
  });
});

describe("回答类待办的退场（球权语义的台账侧）", () => {
  test("主人在线程开口 → 「回答：」待办清掉；审阅类不动", () => {
    const l = ledgerOf("r1", "编曲");
    l.todos.on_person = ["回答：眉纹是否到位？", "审阅：提案已交付"];
    applyEventToLedger(
      l,
      {
        id: "be_p1",
        at: "2026-11-29T00:00:00.000Z",
        domain: "thread",
        kind: "thread.person_message",
        subject: { thread: "t1" },
        actor: "person",
        summary: "主人在说话",
        dedupe: "d1",
        level: "record",
      } as ButlerEvent,
    );
    expect(l.todos.on_person).toEqual(["审阅：提案已交付"]);
  });
});

describe("期望未达定时器（owner 2026-11-29 spec §4；v2 会话驱动）——判定是纯函数，只产事件不动作", () => {
  // 阈值显式传（20 分钟口径），不随验证期常量（1 分钟）漂移。
  const base = {
    req: "r1",
    title: "编曲",
    session: { sessions: 1, working: false, idleMs: 25 * 60_000 },
    nags: { count: 0, lastNagAt: 0, stalled: false },
    now: 1_000_000_000,
    thresholds: { idleMs: 20 * 60_000, cooldownMs: 20 * 60_000, maxNags: 2 },
  };
  const nag = (over: Partial<typeof base>) => expectingEventOf({ ...base, ...over } as Parameters<typeof expectingEventOf>[0]);

  test("名下有活会话 + 全部闲置超阈值 → 产出 requirement.expecting（第 1 次）", () => {
    const e = nag({});
    expect(e?.kind).toBe("requirement.expecting");
    expect(e?.level).toBe("notify");
    expect(e?.nag?.no).toBe(1);
    expect(e?.summary).toContain("编曲");
    expect(e?.summary).toContain("闲置");
  });

  test("闲置未超阈值 → 不发", () => {
    expect(nag({ session: { sessions: 1, working: false, idleMs: 5 * 60_000 } })).toBeNull();
  });

  test("v2 会话驱动门：任一会话在出活（working）→ 不发；名下没活会话 → 也不发", () => {
    expect(nag({ session: { sessions: 2, working: true, idleMs: 25 * 60_000 } })).toBeNull();
    expect(nag({ session: { sessions: 0, working: false, idleMs: 25 * 60_000 } })).toBeNull();
    expect(nag({ session: null })).toBeNull();
  });

  test("冷却期内（上次催办不到 20 分钟）→ 不发；过了 → 发第 2 次", () => {
    expect(nag({ nags: { count: 1, lastNagAt: base.now - 10 * 60_000, stalled: false } })).toBeNull();
    const e = nag({ nags: { count: 1, lastNagAt: base.now - 25 * 60_000, stalled: false } });
    expect(e?.nag?.no).toBe(2);
    expect(e?.nag?.stalled).toBeFalsy();
  });

  test("v2.1 阻塞门：球在主人手里（需求在等主人答复）→ 不发——阻塞不是卡住", () => {
    expect(nag({ blocked: true })).toBeNull();
    // 球一交回（问题被盖过），同样的闲置立刻恢复判定
    expect(nag({ blocked: false })?.kind).toBe("requirement.expecting");
  });

  test("取号跳过已用编号（现场 2026-11-30：旧回合的 :1/:2 在 handled 里，新回合撞键被吞）", () => {
    const e = nag({ usedNos: [1, 2] });
    expect(e?.nag?.no).toBe(3);
    expect(e?.dedupe).toBe(`expecting:${base.req}:3`);
    // 干净台账照旧从 1 起
    expect(nag({})?.nag?.no).toBe(1);
  });

  test("已催 2 次仍未达 → 第 3 次带 stalled（升级信号）；stalled 已发过 → 不再发", () => {
    const e = nag({ nags: { count: 2, lastNagAt: base.now - 25 * 60_000, stalled: false } });
    expect(e?.nag?.stalled).toBe(true);
    expect(e?.summary).toContain("卡住");
    expect(nag({ nags: { count: 2, lastNagAt: base.now - 25 * 60_000, stalled: true } })).toBeNull();
  });

  test("规则表：expecting 落台账催办状态；交付物到达 → 状态清零（下一轮从第 1 次重新数）", () => {
    const l = ledgerOf("r1", "编曲");
    const e1 = nag({});
    applyEventToLedger(l, e1!);
    expect(l.nags?.sessions?.count).toBe(1);
    const e2 = nag({ nags: { count: 1, lastNagAt: base.now, stalled: false }, now: base.now + 25 * 60_000 });
    applyEventToLedger(l, e2!);
    // 任何交付物到达（收敛出口）→ 整个清零
    applyEventToLedger(l, deliveredEvent("r1", "design-doc"));
    expect(l.nags?.sessions).toBeUndefined();
    const again = expectingEventOf({ ...base, now: base.now + 2 * 25 * 60_000 } as Parameters<typeof expectingEventOf>[0]);
    expect(again?.nag?.no).toBe(1);
  });

  test("计数回合相对、编号全局递增（现场 2026-11-30：新回合继承旧编号会被立刻判满）", () => {
    const l = ledgerOf("r1", "编曲");
    // 旧回合用过 :1/:2；新回合第一催取号 3，但计数应从 1 起算
    const e3 = nag({ usedNos: [1, 2] });
    applyEventToLedger(l, e3!);
    expect(e3?.nag?.no).toBe(3);
    expect(l.nags?.sessions?.count).toBe(1);
    // 第二催：取号 4，回合计数 2
    const e4 = expectingEventOf({ ...base, usedNos: [1, 2, 3], nags: { count: 1, lastNagAt: base.now + 25 * 60_000, stalled: false }, now: base.now + 50 * 60_000 } as Parameters<typeof expectingEventOf>[0]);
    applyEventToLedger(l, e4!);
    expect(e4?.nag?.no).toBe(4);
    expect(l.nags?.sessions?.count).toBe(2);
    // 第三催：回合满 → stalled
    const e5 = expectingEventOf({ ...base, usedNos: [1, 2, 3, 4], nags: { count: 2, lastNagAt: base.now + 50 * 60_000, stalled: false }, now: base.now + 75 * 60_000 } as Parameters<typeof expectingEventOf>[0]);
    expect(e5?.nag?.stalled).toBe(true);
    applyEventToLedger(l, e5!);
    expect(l.nags?.sessions?.count).toBe(3);
    expect(l.nags?.sessions?.stalled).toBe(true);
  });
});

function ledgerOf(req: string, title: string): ButlerLedger {
  return {
    req,
    title,
    stage: "design-review",
    archived: false,
    tombstone: false,
    timeline: [],
    todos: { on_person: [], on_session: [], on_butler: [] },
    background: { why: null, constraints: [], decisions: [], links: [] },
    next_action: null,
    updated_at: "2026-11-29T00:00:00.000Z",
    handled: [],
    cursor: { lastEventId: "e0" },
    nags: {},
  } as unknown as ButlerLedger;
}

function deliveredEvent(req: string, kind: string): ButlerEvent {
  return {
    id: `be_dlv_${req}_${kind}`,
    at: "2026-11-29T00:00:00.000Z",
    domain: "requirement",
    kind: "requirement.delivered",
    subject: { requirement: req },
    actor: "agent",
    summary: `交付提案《spec》`,
    dedupe: `dlv:${req}:${kind}`,
    level: "notify",
    expectKind: kind,
  } as ButlerEvent;
}
