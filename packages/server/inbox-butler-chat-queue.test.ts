/**
 * 主人消息排队（owner 2026-12-17）：忙时不并发撞同一个大脑会话，第二条主任消息进队列；
 * 热线上能看到排队列表、被消费就消失；事件唤醒/组处理让路，主任消息优先。
 * 独立模块 + 独立测试（不打 inbox-butler.test.ts 大文件）。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createButlerOwnerChatQueue } from "./inbox-butler-chat-queue";
import { Butler } from "./inbox-butler";
import { butlerTraceOf } from "./inbox-butler-trace";

const tick = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("createButlerOwnerChatQueue", () => {
  test("忙时入队、空闲泵出即消费（view 立刻消失），一轮完事自动续下一条", async () => {
    let canRun = false;
    const ran: string[] = [];
    const releases: (() => void)[] = [];
    const queue = createButlerOwnerChatQueue<{ id: string; at: string; message: string }>({
      canRun: () => canRun,
      run: (item) =>
        new Promise<void>((resolve) => {
          ran.push(item.id);
          releases.push(resolve);
        }),
    });
    queue.enqueue({ id: "a", at: "t1", message: "第一问" });
    queue.enqueue({ id: "b", at: "t2", message: "第二问" });
    expect(queue.hasPending()).toBe(true);
    expect(queue.view((item) => ({ id: item.id, at: item.at, text: item.message })).map((item) => item.id)).toEqual(["a", "b"]);
    expect(ran).toEqual([]);
    canRun = true;
    queue.pump();
    await tick();
    expect(ran).toEqual(["a"]);
    expect(queue.view((item) => ({ id: item.id, at: item.at, text: item.message })).map((item) => item.id)).toEqual(["b"]);
    // 第一条还在跑：再入队也只能排着。
    queue.enqueue({ id: "c", at: "t3", message: "第三问" });
    expect(queue.size()).toBe(2);
    releases.shift()!();
    await tick();
    expect(ran).toEqual(["a", "b"]);
    releases.shift()!();
    await tick();
    expect(ran).toEqual(["a", "b", "c"]);
    releases.shift()!();
    await tick();
    expect(queue.hasPending()).toBe(false);
    expect(queue.size()).toBe(0);
  });

  test("一轮失败不拖死队列，后面照常消费", async () => {
    const ran: string[] = [];
    const queue = createButlerOwnerChatQueue<{ id: string; at: string; message: string }>({
      canRun: () => true,
      run: async (item) => {
        ran.push(item.id);
        if (item.id === "bad") throw new Error("boom");
      },
    });
    queue.enqueue({ id: "bad", at: "t1", message: "坏的" });
    queue.enqueue({ id: "ok", at: "t2", message: "好的" });
    await tick();
    expect(ran).toEqual(["bad", "ok"]);
  });
});

describe("Butler 主任消息排队", () => {
  let home = "";
  interface Gate { started: boolean; promise: Promise<void>; resolve: () => void }
  const waits = new Map<string, Gate>();
  let fakePath = "";

  beforeEach(() => {
    waits.clear();
    home = mkdtempSync(join(tmpdir(), "plannotator-butler-queue-"));
    process.env.PLANNOTATOR_BUTLER_DIR = join(home, "plannotator-butler");
    mkdirSync(join(home, "plannotator-butler"), { recursive: true });
    writeFileSync(join(home, "plannotator-butler", "state.json"), `${JSON.stringify({ sessionId: "ses_queue" })}\n`);
    fakePath = join(home, "fake-opencode");
    writeFileSync(fakePath, "#!/bin/sh\nexit 0\n");
  });
  afterEach(() => {
    delete process.env.PLANNOTATOR_BUTLER_DIR;
    rmSync(home, { recursive: true, force: true });
  });

  function gateFor(prompt: string) {
    for (const [key, gate] of waits) if (prompt.includes(key)) return gate;
    return null;
  }
  function registerGate(key: string) {
    let resolve!: () => void;
    const promise = new Promise<void>((done) => {
      resolve = done;
    });
    waits.set(key, { started: false, promise, resolve });
  }
  async function waitStarted(key: string) {
    const started = () => waits.get(key)?.started === true;
    while (!started()) await tick();
  }
  function releaseGate(key: string) {
    waits.get(key)?.resolve();
  }

  function makeButler() {
    let active = 0;
    const provider = {
      resumeSession: async (id: string) => ({
        id,
        parentSessionId: null,
        get isActive() {
          return active > 0;
        },
        abort() {},
        query: async function* (prompt: string) {
          active += 1;
          try {
            const gate = gateFor(prompt);
            if (gate) {
              gate.started = true;
              yield { type: "text", text: "开头…" };
              await gate.promise;
            }
            yield { type: "text", text: `答：${prompt}` };
          } finally {
            active -= 1;
          }
        },
      }),
    };
    return new Butler({ bootstrapBin: fakePath, model: "glm/glm-5.3-flash", provider: provider as never });
  }

  const post = (butler: Butler, path: string, body?: unknown) =>
    butler.route(
      new Request(`http://127.0.0.1:53998/api/inbox/butler/${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
      new URL(`http://127.0.0.1:53998/api/inbox/butler/${path}`),
    );

  async function busyState(butler: Butler) {
    const response = await post(butler, "busy");
    return (await response!.json()) as { busy: boolean; queue: { id: string; text: string; files?: string[] }[] };
  }

  function historyRows() {
    const path = join(home, "plannotator-butler", "history.jsonl");
    try {
      return readFileSync(path, "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { role: string; text: string });
    } catch {
      return [];
    }
  }

  async function readFrames(response: Response) {
    const text = await response.text();
    return text
      .split("\n\n")
      .filter((frame) => frame.startsWith("data: "))
      .map((frame) => JSON.parse(frame.slice(6)) as Record<string, unknown>);
  }

  test("连续两条主任消息：忙时第二条排队不报错，消费即从队列消失，且事件让路", async () => {
    const butler = makeButler();
    butler.init();
    registerGate("慢一");
    registerGate("第二问");

    const firstResponse = await post(butler, "chat", { message: "慢一" });
    expect(firstResponse).not.toBeNull();
    const firstFrames = readFrames(firstResponse!);
    await waitStarted("慢一");

    const secondResponse = await post(butler, "chat", { message: "第二问" });
    expect(secondResponse).not.toBeNull();
    const secondFrames = readFrames(secondResponse!);

    // 第二条挂在队列里，页面能读到它（热线上展示排队列表）。
    const queued = await busyState(butler);
    expect(queued.busy).toBe(true);
    expect(queued.queue.map((item) => item.text)).toEqual(["第二问"]);

    // 事件唤醒/组处理在此刻让路：主任消息优先。
    await butler.wake("【动态】主人批了别的事");
    expect(await butler.processGroup({ req: "req_x", title: "别的事", events: [{ id: "evt_x", at: new Date().toISOString(), kind: "thread.agent_message", level: "notify", summary: "别动" }] })).toBe(false);
    const trace = butlerTraceOf(join(home, "plannotator-butler")).read();
    expect(trace.some((entry) => entry.type === "wake" && entry.outcome === "deferred" && entry.detail?.includes("主任消息"))).toBe(true);
    expect(trace.some((entry) => entry.type === "group" && entry.outcome === "deferred" && entry.summary.includes("主任消息"))).toBe(true);

    // 第一条收尾 → 第二条被消费（排队列表清空，哪怕它还在回答）。
    releaseGate("慢一");
    const first = await firstFrames;
    expect(first.some((frame) => typeof frame.error === "string")).toBe(false);
    expect(String(first.find((frame) => frame.done === true)?.reply)).toContain("慢一");
    await waitStarted("第二问");
    const whileSecond = await busyState(butler);
    expect(whileSecond.busy).toBe(true);
    expect(whileSecond.queue).toEqual([]);

    releaseGate("第二问");
    const second = await secondFrames;
    expect(second.some((frame) => typeof frame.error === "string")).toBe(false);
    const done = second.find((frame) => frame.done === true);
    expect(String(done?.reply)).toContain("第二问");

    // 历史顺序：问一、答一、问二、答二（顺序不串）；队列与忙碌最终归零。
    const rows = historyRows();
    expect(rows.map((row) => row.role)).toEqual(["you", "butler", "you", "butler"]);
    expect(rows[0]!.text).toBe("慢一");
    expect(rows[2]!.text).toBe("第二问");
    for (let i = 0; i < 30; i++) {
      const end = await busyState(butler);
      if (!end.busy && end.queue.length === 0) break;
      await tick();
    }
    const end = await busyState(butler);
    expect(end).toEqual({ busy: false, queue: [] });
  });
});
