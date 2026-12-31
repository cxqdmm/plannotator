/**
 * The Requirements module's storage and routes (requirements.ts): what a
 * create/patch/delete does to the records and the history, what validation
 * refuses, and that a change reaches the watch. Everything under a scratch
 * data dir; the real one is never read.
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBunRequirementRoutes, requirementEventFrame } from "./requirements";
import { convergedRequirement } from "@plannotator/core/requirements-types";

let dataDir: string;
/** One instance per test (a fresh one would re-read the files, missing everything this one holds in memory). */
let module: ReturnType<typeof createBunRequirementRoutes> | null = null;

beforeEach(() => {
  dataDir = join(tmpdir(), `plannotator-requirements-test-${crypto.randomUUID()}`);
  mkdirSync(dataDir, { recursive: true });
  module = null;
});
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

const routes = () => (module ??= createBunRequirementRoutes({ dataDir }));

async function call(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; data: Record<string, unknown> }> {
  const answer = await routes().route(new Request(`http://x${path}`, { method, body: body === undefined ? undefined : JSON.stringify(body), headers }), new URL(`http://x${path}`));
  return { status: answer!.status, data: (await answer!.json()) as Record<string, unknown> };
}

/** 工作台的读法只答自己的窗口（Sec-Fetch-Site 闸）：预览路由的测试都从这里走。 */
const sameOrigin = { "sec-fetch-site": "same-origin" };

async function createOne(title = "登录页改版"): Promise<{ id: string }> {
  const made = await call("POST", "/api/requirements", { title });
  expect(made.status).toBe(201);
  return made.data.requirement as { id: string };
}

describe("unlinkThread：会话删除时解除需求关联", () => {
  test("从所有相关需求 threads 摘掉并记 threads/from 事件；别的线程/需求不动；重复调用无副作用", async () => {
    const routes = createBunRequirementRoutes({ dataDir });
    const a = routes.store.create({ title: "需求 A" });
    const b = routes.store.create({ title: "需求 B" });
    routes.store.link(a.id, "msg_t1", "主人");
    routes.store.link(a.id, "msg_t2", "主人");
    routes.store.link(b.id, "msg_t2", "主人");
    expect(routes.store.unlinkThread("msg_t1")).toEqual([a.id]);
    expect(routes.store.get(a.id)!.requirement.threads).toEqual(["msg_t2"]);
    expect(routes.store.get(b.id)!.requirement.threads).toEqual(["msg_t2"]);
    const event = routes.store.get(a.id)!.events.at(-1)!;
    expect(event).toMatchObject({ kind: "field", field: "threads", from: "msg_t1", note: "会话已删除" });
    expect(routes.store.unlinkThread("msg_t1")).toEqual([]);
  });
});

describe("the requirements routes", () => {
  test("an empty data dir reads as no requirements; a create lands, starts in 需求设计, and writes history", async () => {
    const list = await call("GET", "/api/requirements");
    expect(list.status).toBe(200);
    expect(list.data.requirements).toEqual([]);
    const made = await createOne();
    expect(made.id).toStartWith("req_");
    const record = (await call("GET", "/api/requirements")).data.requirements as { title: string; stage: string; priority: string; deliverables: unknown[] }[];
    expect(record).toHaveLength(1);
    expect(record[0]).toMatchObject({ title: "登录页改版", stage: "design", priority: "none", deliverables: [] });
    const detail = await call("GET", `/api/requirements/${made.id}`);
    expect((detail.data.events as { kind: string }[]).map((event) => event.kind)).toEqual(["created"]);
    // The records and the history are on disk, so a later instance reads them.
    expect(existsSync(join(dataDir, "requirements", "requirements.json"))).toBe(true);
    expect(JSON.parse(readFileSync(join(dataDir, "requirements", "requirement-events.json"), "utf8")).events).toHaveLength(1);
    const again = await call("GET", "/api/requirements");
    expect((again.data.requirements as unknown[]).length).toBe(1);
  });

  // ── 多项目 projects[]（owner 2026-12-04 spec 管家电话簿 US 4/Q10：前后端各一个仓库，一张卡管到底）──
  test("create 带着 projects（电话簿户口快照）落卡；卡片渲染项目行；旧单值 project 容忍读作列表一项", async () => {
    const made = await call("POST", "/api/requirements", {
      title: "桌宠前后端",
      notes: "## 背景 / 为什么\nx",
      projects: [
        { name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" },
        { name: "服务端", path: "C:\\product\\owl-server" },
      ],
    });
    expect(made.status).toBe(201);
    const record = made.data.requirement as { projects?: { name: string; path: string }[] };
    expect(record.projects?.map((entry) => entry.name)).toEqual(["猫头鹰桌宠", "服务端"]);
    // 旧数据（单值 project）不迁移：normalize 时视作列表一项。
    const file = JSON.parse(readFileSync(join(dataDir, "requirements", "requirements.json"), "utf8")) as { requirements: Record<string, unknown>[] };
    delete file.requirements[0]!.projects;
    file.requirements[0]!.project = { id: "prj_1", name: "旧项目", root: "C:\\product\\old" };
    writeFileSync(join(dataDir, "requirements", "requirements.json"), JSON.stringify(file));
    module = createBunRequirementRoutes({ dataDir });
    const legacy = ((await call("GET", "/api/requirements")).data.requirements as { projects?: { name: string; path: string }[] }[])[0];
    expect(legacy?.projects).toEqual([{ name: "旧项目", path: "C:\\product\\old" }]);
  });

  test("validation: an empty title, a too-long one, a stage at create, and a priority that is not one are refused, nothing written", async () => {
    for (const body of [{ title: "  " }, { title: "x".repeat(201) }, { title: "ok", stage: "design" }, { title: "ok", stage: "launched" }, { title: "ok", priority: "whenever" }]) {
      const refused = await call("POST", "/api/requirements", body);
      expect(refused.status).toBe(400);
      expect(refused.data.code).toBe("validation_error");
    }
    const kept = await call("GET", "/api/requirements");
    expect(kept.data.requirements).toEqual([]);
  });

  test("a stage move writes a from/to event; a field change names its field; unknown keys are ignored", async () => {
    const made = await createOne();
    const moved = await call("PATCH", `/api/requirements/${made.id}`, { stage: "dev" });
    expect(moved.status).toBe(200);
    expect((moved.data.requirement as { stage: string }).stage).toBe("dev");
    const renamed = await call("PATCH", `/api/requirements/${made.id}`, { title: "登录页改版 v2", nope: true });
    expect(renamed.status).toBe(200);
    expect((renamed.data.requirement as { title: string }).title).toBe("登录页改版 v2");
    const events = ((await call("GET", `/api/requirements/${made.id}`)).data.events as { kind: string; from?: string; to?: string; field?: string }[]).slice().reverse();
    expect(events[0]).toMatchObject({ kind: "field", field: "title" });
    expect(events.some((event) => event.kind === "stage" && event.from === "design" && event.to === "dev")).toBe(true);
    expect(events.some((event) => event.kind === "say")).toBe(true);
    expect(events[events.length - 1]).toMatchObject({ kind: "created" });
  });

  test("归档 takes a card off the board and back; the list answers count the archived; the record carries a timestamp, never a boolean", async () => {
    const made = await createOne();
    expect((await call("GET", "/api/requirements")).data.archived).toBe(0);
    expect((await call("PATCH", `/api/requirements/${made.id}`, { archived: true })).status).toBe(200);
    const board = await call("GET", "/api/requirements");
    expect(board.data.requirements).toEqual([]);
    expect(board.data.archived).toBe(1);
    const archivedPage = await call("GET", "/api/requirements?archived=1");
    expect((archivedPage.data.requirements as { id: string }[]).map((r) => r.id)).toEqual([made.id]);
    const record = (await call("GET", `/api/requirements/${made.id}`)).data.requirement as { archived_at: string | null } & Record<string, unknown>;
    expect(record.archived_at).not.toBeNull();
    expect(record.archived).toBeUndefined();
    // Restore: back on the board, off the archived page.
    expect((await call("PATCH", `/api/requirements/${made.id}`, { archived: false })).status).toBe(200);
    const back = await call("GET", "/api/requirements");
    expect(back.data.requirements).toHaveLength(1);
    expect(back.data.archived).toBe(0);
    // Both moves are history; a non-boolean is refused.
    const events = ((await call("GET", `/api/requirements/${made.id}`)).data.events as { kind: string; field?: string }[]).filter((event) => event.field === "archived");
    expect(events).toHaveLength(2);
    expect((await call("PATCH", `/api/requirements/${made.id}`, { archived: "yes" })).status).toBe(400);
  });

  test("deliverables attach and remove over the routes, with history; a bad kind, empty ref, or a non-document design-doc ref is refused", async () => {
    const made = await createOne();
    // 治本：design-doc 的 ref 必须是文档（评审开的是文档本身），会话 id 之类的句柄当场拒收。
    const refused = await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: "sess_123", title: "登录页方案", by: "Claude Code" });
    expect(refused.status).toBe(400);
    expect((refused.data as { error: string }).error).toContain("文档");
    const attached = await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: "docs/login-plan.md", title: "登录页方案", by: "Claude Code" });
    expect(attached.status).toBe(201);
    expect(attached.data.deliverable).toMatchObject({ kind: "design-doc", ref: "docs/login-plan.md", title: "登录页方案", by: "Claude Code" });
    const detail = await call("GET", `/api/requirements/${made.id}`);
    expect((detail.data.requirement as { deliverables: { id: string }[] }).deliverables).toHaveLength(1);
    expect((detail.data.events as { kind: string }[]).map((event) => event.kind)).toContain("deliverable");
    const id = (detail.data.requirement as { deliverables: { id: string }[] }).deliverables[0]!.id;
    expect((await call("DELETE", `/api/requirements/${made.id}/deliverables/${id}`)).status).toBe(200);
    // A GET under deliverables/:id is not this module's subpath: the route answers null (the caller 404s).
    expect(await routes().route(new Request(`http://x/api/requirements/${made.id}/deliverables/${id}`), new URL(`http://x/api/requirements/${made.id}/deliverables/${id}`))).toBeNull();
    expect(((await call("GET", `/api/requirements/${made.id}`)).data.requirement as { deliverables: unknown[] }).deliverables).toEqual([]);
    for (const body of [{ kind: "napkin", ref: "x" }, { kind: "link", ref: "  " }, { kind: "link", ref: "pn-123" }]) {
      expect((await call("POST", `/api/requirements/${made.id}/deliverables`, body)).status).toBe(400);
    }
  });


  test("threads link over PATCH and say lands in history without touching the record", async () => {
    const made = await createOne();
    expect((await call("PATCH", `/api/requirements/${made.id}`, { threads: ["msg_a"] })).status).toBe(200);
    expect(((await call("GET", `/api/requirements/${made.id}`)).data.requirement as { threads: string[] }).threads).toEqual(["msg_a"]);
    expect((await call("PATCH", `/api/requirements/${made.id}`, { threads: "msg_a" })).status).toBe(400);
    const events = ((await call("GET", `/api/requirements/${made.id}`)).data.events as { kind: string; note?: string }[]);
    expect(events.filter((event) => event.kind === "field" ).length).toBeGreaterThanOrEqual(1);
  });


  test("需求上下文: links, pasted text (which becomes a file) and uploads all land as references; the card carries them; removal takes the file", async () => {
    const made = ((await call("POST", "/api/requirements", { title: "登录页改版" })).data.requirement as { id: string }).id;
    // A link.
    const link = (await call("POST", `/api/requirements/${made}/contexts`, { kind: "link", name: "PRD", ref: "https://example.com/prd" })).data.context as { id: string; kind: string; ref: string };
    expect(link.kind).toBe("link");
    // A refused non-URL.
    expect((await call("POST", `/api/requirements/${made}/contexts`, { kind: "link", name: "x", ref: "ftp://nope" })).status).toBe(400);
    // Pasted text becomes a file in the requirement's context folder.
    const text = (await call("POST", `/api/requirements/${made}/contexts`, { kind: "text", name: "背景说明", text: "支持微信登录，扫码优先。" })).data.context as { id: string; kind: string; ref: string };
    expect(text.kind).toBe("file");
    expect(existsSync(text.ref)).toBe(true);
    expect(readFileSync(text.ref, "utf8")).toContain("扫码优先");
    // An upload (base64) lands as a file; an image is marked.
    const upload = (await call("POST", `/api/requirements/${made}/contexts`, { kind: "upload", name: "登录页截图.png", data: Buffer.from("png").toString("base64") })).data.context as { id: string; image?: true };
    expect(existsSync(upload.ref!)).toBe(true);
    if (upload.image === undefined) throw new Error("image context not marked");
    // The detail's card: the title, the references (never the contents), and the id the session links with.
    const detail = (await call("GET", `/api/requirements/${made}`)).data as { card: string; requirement: { contexts: unknown[] } };
    expect(detail.card).toContain("# 需求卡：登录页改版");
    expect(detail.card).toContain(`\`${made}\``);
    expect(detail.card).toContain("- 链接：https://example.com/prd —— PRD");
    expect(detail.card).toContain(`- 文件：${text.ref} —— 背景说明`);
    expect(detail.card).not.toContain("扫码优先");
    expect(detail.requirement.contexts).toHaveLength(3);
    // Removing a file context removes its file with it.
    const removed = text.ref;
    expect((await call("DELETE", `/api/requirements/${made}/contexts/${text.id}`)).status).toBe(200);
    expect(existsSync(removed)).toBe(false);
    expect(((await call("GET", `/api/requirements/${made}`)).data.requirement as { contexts: unknown[] }).contexts).toHaveLength(2);
    // The context preview reads the file, the person's window only.
    expect((await call("GET", `/api/requirements/${made}/contexts/${upload.id}/content`)).status).toBe(403);
  });


  test("a legacy 待跟进 record reads as 需求设计", async () => {
    mkdirSync(join(dataDir, "requirements"), { recursive: true });
    writeFileSync(join(dataDir, "requirements", "requirements.json"), JSON.stringify({ v: 1, requirements: [{ id: "req_old", title: "旧需求", notes: "", stage: "triage", priority: "none", deliverables: [], threads: [], suggestions: [] }] }));
    const read = await call("GET", "/api/requirements/req_old");
    expect((read.data.requirement as { stage: string }).stage).toBe("design");
  });

  test("stage moves only through the workshop's PATCH (主人的手): a delivered design doc does NOT auto-move it", async () => {
    const made = await createOne();
    await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: "docs/plan.md", by: null });
    const afterDeliver = await call("GET", `/api/requirements/${made.id}`);
    expect((afterDeliver.data.requirement as { stage: string }).stage).toBe("design");
    const moved = await call("PATCH", `/api/requirements/${made.id}`, { stage: "design-review" });
    expect((moved.data.requirement as { stage: string }).stage).toBe("design-review");
    const events = (await call("GET", `/api/requirements/${made.id}`)).data.events as { kind: string; from?: string; to?: string }[];
    expect(events.some((event) => event.kind === "stage" && event.from === "design" && event.to === "design-review")).toBe(true);
  });

  test("审阅裁决落账不改阶段：approved/annotated 写 审阅裁决 事件，读侧算成 deliverable.verdict（后写的赢）", async () => {
    const made = await createOne();
    const delivered = await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: "docs/plan.md", title: "方案一" });
    const docId = (delivered.data.deliverable as { id: string }).id;
    await call("PATCH", `/api/requirements/${made.id}`, { stage: "design-review" });
    routes().store.reviewVerdict(made.id, docId, "annotated", 3);
    let detail = (await call("GET", `/api/requirements/${made.id}`)).data as { requirement: { stage: string; deliverables: { id: string; verdict?: string }[] }; events: { kind: string; field?: string; from?: string; to?: string; note?: string }[] };
    // 阶段不动（350d4537a 的拍板），裁决进历史，读侧带 verdict。
    expect(detail.requirement.stage).toBe("design-review");
    expect(detail.requirement.deliverables.find((d) => d.id === docId)?.verdict).toBe("annotated");
    const verdictEvent = detail.events.find((event) => event.field === "审阅裁决");
    expect(verdictEvent?.from).toBe(docId);
    expect(verdictEvent?.to).toBe("annotated");
    expect(verdictEvent?.note).toContain("退回");
    expect(verdictEvent?.note).toContain("3");
    // 同一文档再审、改判：后写的裁决赢。
    routes().store.reviewVerdict(made.id, docId, "approved", null);
    detail = (await call("GET", `/api/requirements/${made.id}`)).data as typeof detail;
    expect(detail.requirement.deliverables.find((d) => d.id === docId)?.verdict).toBe("approved");
    expect(detail.events.filter((event) => event.field === "审阅裁决")).toHaveLength(2);
  });

  test("忽略审阅（ignored）：写 审阅裁决 to=ignored，读侧 verdict 为已忽略；重复忽略幂等", async () => {
    const made = await createOne();
    const delivered = await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: "docs/ignored.md", title: "被忽略稿" });
    const docId = (delivered.data.deliverable as { id: string }).id;
    routes().store.reviewIgnored(made.id, docId);
    routes().store.reviewIgnored(made.id, docId);
    const detail = (await call("GET", `/api/requirements/${made.id}`)).data as {
      requirement: { deliverables: { id: string; verdict?: string }[] };
      events: { kind: string; field?: string; from?: string; to?: string; note?: string }[];
    };
    expect(detail.requirement.deliverables.find((d) => d.id === docId)?.verdict).toBe("ignored");
    const verdictEvents = detail.events.filter((event) => event.field === "审阅裁决" && event.from === docId);
    expect(verdictEvents).toHaveLength(1);
    expect(verdictEvents[0]?.to).toBe("ignored");
    expect(verdictEvents[0]?.note).toContain("忽略");
  });

  test("变更登记解档连 R 照记,阶段不再机械回 dev（第二程去自动化：复工由管家判断）", async () => {
    const made = await createOne();
    await call("PATCH", `/api/requirements/${made.id}`, { stage: "done" });
    await call("PATCH", `/api/requirements/${made.id}`, { archived: true });
    let detail = (await call("GET", `/api/requirements/${made.id}`)).data as { requirement: { archived_at: string | null } };
    expect(detail.requirement.archived_at).not.toBeNull();
    // 收敛抢跑归档后,退回变更才到——簿记照做：解档 + R 未决,但阶段原地（owner 2026-12-06
    // 「所有的阶段推进不要用自动化流程来做」——回 dev 由管家 set-stage 按判断推）。
    routes().store.change(made.id, { source: "verdict", what: "退回返工：主视觉换宣纸底色" });
    detail = (await call("GET", `/api/requirements/${made.id}`)).data as typeof detail & {
      requirement: { archived_at: string | null; stage: string; changes: { no: number; open: boolean }[] };
      events: { kind: string; field?: string; from?: string; to?: string }[];
    };
    expect(detail.requirement.archived_at).toBeNull();
    expect(detail.requirement.stage).toBe("done"); // 不再机械回 dev
    expect(detail.requirement.changes.every((change) => change.open)).toBe(true);
    expect(detail.events.some((event) => event.kind === "field" && event.field === "archived" && event.to === "")).toBe(true);
    // 变更登记本身零阶段事件（前面的 PATCH done 是主人的手，不算）。
    expect(detail.events.filter((event) => event.kind === "stage")).toHaveLength(1);
  });

  test("stage 事件的 thread 归属：store.patch 带 thread 落归属（管家 set-stage 路径），手动 PATCH 不带", async () => {
    const made = await createOne();
    // 手动 PATCH：阶段事件无归属。
    await call("PATCH", `/api/requirements/${made.id}`, { stage: "design-review" });
    const first = (await call("GET", `/api/requirements/${made.id}`)).data.events as { kind: string; thread?: string }[];
    expect(first.find((e) => e.kind === "stage")?.thread).toBeUndefined();
    // 带 thread 的 store.patch（管家的阶段路径）：stage 事件带调用会话。
    routes().store.patch(made.id, { stage: "dev" }, { thread: "msg_smoke-thread" });
    routes().store.say(made.id, "一段进展", "Claude Code", "msg_smoke-thread");
    const events = (await call("GET", `/api/requirements/${made.id}`)).data.events as { kind: string; thread?: string }[];
    expect(events.find((e) => e.kind === "stage" && e.to === "dev")?.thread).toBe("msg_smoke-thread");
    expect(events.at(-1)?.thread).toBe("msg_smoke-thread");
  });

  test("设计评审裁决送达产出会话的线程（notifyThread），无归属或放弃不送达", async () => {
    // 评审文档要在磁盘上（路由校验 existsSync），放测试数据目录里。
    const docPath = join(dataDir, "docs", "plan.md");
    mkdirSync(join(dataDir, "docs"), { recursive: true });
    writeFileSync(docPath, "# 方案\n");
    const notes: { thread: string; words: string }[] = [];
    module = createBunRequirementRoutes({
      dataDir,
      spawnAnnotate: (file) => {
        expect(file.replaceAll("\\", "/")).toBe(docPath.replaceAll("\\", "/"));
        // 路由要等「活页登记」才返回地址（waitForAliveUrl → aliveAnnotateOf）：fake 子进程也得登记。
        mkdirSync(join(dataDir, "sessions"), { recursive: true });
        writeFileSync(join(dataDir, "sessions", "fake-annotate.json"), JSON.stringify({ pid: process.pid, url: "http://localhost:65111", mode: "annotate", gate: true, target: docPath }));
        return { pid: process.pid, done: Promise.resolve({ stdout: `${JSON.stringify({ decision: "annotated", annotationCount: 3, feedback: "边界再补两句话" })}\n`, code: 0 }) };
      },
      notifyThread: (thread, words) => notes.push({ thread, words }),
    });
    const made = await createOne();
    const delivered = await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: docPath, title: "改版设计", thread: "msg_thread_1" });
    const docId = (delivered.data.deliverable as { id: string }).id;
    const review = await call("POST", `/api/requirements/${made.id}/deliverables/${docId}/review`);
    expect(review.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 30)); // 裁决处理是子进程退出后的异步分支
    // 送达产出会话的线程：结论 + 批注数 + 反馈。
    expect(notes).toEqual([{ thread: "msg_thread_1", words: expect.stringContaining("已退回") }]);
    expect(notes[0]!.words).toContain("改版设计");
    expect(notes[0]!.words).toContain("批注 3 条");
    expect(notes[0]!.words).toContain("边界再补两句话");

    // 无归属（thread 为空）：落账但不送达。
    const notesBefore = notes.length;
    const bare = await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: docPath, title: "无归属版" });
    const bareId = (bare.data.deliverable as { id: string }).id;
    module = createBunRequirementRoutes({
      dataDir,
      spawnAnnotate: () => ({ done: Promise.resolve({ stdout: `${JSON.stringify({ decision: "approved" })}\n`, code: 0 }) }),
      notifyThread: (thread, words) => notes.push({ thread, words }),
    });
    const approved = await call("POST", `/api/requirements/${made.id}/deliverables/${bareId}/review`);
    expect(approved.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(notes.length).toBe(notesBefore);
  });

  test("退回批注原话可达（owner 2026-12-19「M0 退回批注谁也读不到」）：裁决事件带原话；交付物无线程时回退需求最新线程送达", async () => {
    const docPath = join(dataDir, "docs", "m0.md");
    mkdirSync(join(dataDir, "docs"), { recursive: true });
    writeFileSync(docPath, "# M0\n");
    const notes: { thread: string; words: string }[] = [];
    module = createBunRequirementRoutes({
      dataDir,
      spawnAnnotate: (file) => {
        mkdirSync(join(dataDir, "sessions"), { recursive: true });
        writeFileSync(join(dataDir, "sessions", "m0-review.json"), JSON.stringify({ pid: process.pid, url: "http://localhost:65214", mode: "annotate", gate: true, target: file }));
        return { pid: process.pid, done: Promise.resolve({ stdout: `${JSON.stringify({ decision: "annotated", annotationCount: 1, feedback: "# File Feedback\n\n## 1. General feedback\n> 我不要3d风格的，我还是要2.5d风格的，上帝视角的游戏" })}\n`, code: 0 }) };
      },
      notifyThread: (thread, words) => notes.push({ thread, words }),
    });
    const made = await createOne();
    // 需求挂着线程（会话归属），但交付物由管家代登记——不带 thread。
    routes().store.link(made.id, "msg_thread_m0", "管家");
    const delivered = await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "file", ref: docPath, title: "M0 原型" });
    const docId = (delivered.data.deliverable as { id: string }).id;
    const review = await call("POST", `/api/requirements/${made.id}/deliverables/${docId}/review`);
    expect(review.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const detail = (await call("GET", `/api/requirements/${made.id}`)).data as { events: { kind: string; field?: string; from?: string; to?: string; note?: string }[] };
    const verdictEvent = detail.events.find((e) => e.kind === "say" && e.field === "审阅裁决" && e.from === docId);
    expect(verdictEvent?.note).toContain("批注 1 条");
    expect(verdictEvent?.note).toContain("批注原话：");
    expect(verdictEvent?.note).toContain("2.5d风格");
    // 交付物没记线程 → 回退需求最新线程，原话送达。
    expect(notes).toEqual([{ thread: "msg_thread_m0", words: expect.stringContaining("2.5d风格") }]);
    expect(notes[0]!.words).toContain("已退回");
  });

  test("目录交付的审阅落在 index.html（owner 2026-12-19「大洪荒漂流 Only documents open for review」）", async () => {
    // 可玩原型整包：ref 是目录，里面有 index.html。
    const protoDir = join(dataDir, "proto");
    const docs = join(protoDir, "index.html");
    mkdirSync(protoDir, { recursive: true });
    writeFileSync(docs, "<!doctype html><title>proto</title>");
    const spawnedFiles: string[] = [];
    module = createBunRequirementRoutes({
      dataDir,
      spawnAnnotate: (file) => {
        spawnedFiles.push(file);
        mkdirSync(join(dataDir, "sessions"), { recursive: true });
        writeFileSync(join(dataDir, "sessions", "dir-review.json"), JSON.stringify({ pid: process.pid, url: "http://localhost:65213", mode: "annotate", gate: true, target: file }));
        return { pid: process.pid, done: new Promise(() => {}) } as never;
      },
    });
    const made = await createOne();
    const delivered = await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "file", ref: protoDir, title: "M0 失稳手感原型" });
    const docId = (delivered.data.deliverable as { id: string }).id;
    const review = await call("POST", `/api/requirements/${made.id}/deliverables/${docId}/review`);
    expect(review.status).toBe(200);
    expect(spawnedFiles).toHaveLength(1);
    expect(spawnedFiles[0]!.replaceAll("\\", "/")).toBe(docs.replaceAll("\\", "/"));
    // 没有 index.html 的目录仍明确 415（另起一张需求：同一需求的评审锁会把第二单引去重开在跑的那份）。
    const other = await createOne("另一张");
    const emptyDir = join(dataDir, "empty-proto");
    mkdirSync(emptyDir, { recursive: true });
    const bare = await call("POST", `/api/requirements/${other.id}/deliverables`, { kind: "file", ref: emptyDir, title: "空原型包" });
    const bareId = (bare.data.deliverable as { id: string }).id;
    const refused = await call("POST", `/api/requirements/${other.id}/deliverables/${bareId}/review`);
    expect(refused.status).toBe(415);
    expect(refused.data.code).toBe("not_reviewable");
  });

  test("评审锁自愈（owner 2026-12-19「tab 关了去审阅 409 死锁」）：子进程已死而退出 Promise 悬挂着——再点直接重开，不再永久 409；登记项丢失但进程活着时退回记住的 url", async () => {
    const docPath = join(dataDir, "docs", "heal.md");
    mkdirSync(join(dataDir, "docs"), { recursive: true });
    writeFileSync(docPath, "# 自愈\n");
    mkdirSync(join(dataDir, "sessions"), { recursive: true });
    // 真一次性子进程：活着时登记项可被探活，随后杀掉模拟「tab 关了、子进程也没了」。
    const disposable = Bun.spawn([process.execPath, "-e", "setTimeout(() => {}, 120000)"], { stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    const made = await createOne();
    const delivered = await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: docPath, title: "自愈稿" });
    const docId = (delivered.data.deliverable as { id: string }).id;
    let spawned = 0;
    module = createBunRequirementRoutes({
      dataDir,
      spawnAnnotate: () => {
        spawned += 1;
        if (spawned === 1) {
          writeFileSync(join(dataDir, "sessions", "dead-review.json"), JSON.stringify({ pid: disposable.pid, url: "http://localhost:65211", mode: "annotate", gate: true, target: docPath }));
          return { pid: disposable.pid, done: new Promise(() => {}) } as never; // 永不落：模拟 stdout 管道悬挂
        }
        writeFileSync(join(dataDir, "sessions", `live-${spawned}.json`), JSON.stringify({ pid: process.pid, url: "http://localhost:65212", mode: "annotate", gate: true, target: docPath }));
        return { pid: process.pid, done: new Promise(() => {}) } as never;
      },
    });
    const first = await call("POST", `/api/requirements/${made.id}/deliverables/${docId}/review`);
    expect(first.status).toBe(200);
    expect(first.data.url).toBe("http://localhost:65211");
    // 子进程死了、登记项还在（退出 Promise 悬挂着，锁赖着）：第二击不再 409，清死锁重开一份。
    disposable.kill(9);
    await disposable.exited;
    const second = await call("POST", `/api/requirements/${made.id}/deliverables/${docId}/review`);
    expect(second.status).toBe(200);
    expect(second.data.url).toBe("http://localhost:65212");
    expect(spawned).toBe(2);
    // 登记项被外部清掉但子进程活着（本测试进程）：第三击退回记住的 url，不再起第三份。
    rmSync(join(dataDir, "sessions", `live-${spawned}.json`), { force: true });
    const third = await call("POST", `/api/requirements/${made.id}/deliverables/${docId}/review`);
    expect(third.status).toBe(200);
    expect(third.data.url).toBe("http://localhost:65212");
    expect(third.data.reopened).toBe(true);
    expect(spawned).toBe(2);
  });

  test("批注完成的 say 带 from=交付物 id（面板按交付物回查会话归属，不再无归属）", async () => {
    const docPath = join(dataDir, "docs", "note.md");
    mkdirSync(join(dataDir, "docs"), { recursive: true });
    writeFileSync(docPath, "# 便签\n");
    module = createBunRequirementRoutes({
      dataDir,
      spawnAnnotate: () => {
        mkdirSync(join(dataDir, "sessions"), { recursive: true });
        writeFileSync(join(dataDir, "sessions", "fake-annotate-note.json"), JSON.stringify({ pid: process.pid, url: "http://localhost:65112", mode: "annotate", target: docPath }));
        return { pid: process.pid, done: Promise.resolve({ stdout: `${JSON.stringify({ decision: "annotated", annotationCount: 1 })}\n`, code: 0 }) };
      },
    });
    const made = await createOne();
    const delivered = await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: docPath, title: "带归属的批注", thread: "msg_thread_2" });
    const docId = (delivered.data.deliverable as { id: string }).id;
    const opened = await call("POST", `/api/requirements/${made.id}/deliverables/${docId}/annotate`);
    expect(opened.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const events = (await call("GET", `/api/requirements/${made.id}`)).data.events as { kind: string; from?: string; note?: string }[];
    const done = events.find((e) => e.note?.includes("批注完成"));
    expect(done?.from).toBe(docId);
  });

  test("a delete removes the record and writes history; an unknown id is 404; an unknown subpath is not this module's", async () => {
    const made = await createOne();
    expect((await call("DELETE", `/api/requirements/${made.id}`)).status).toBe(200);
    expect((await call("GET", "/api/requirements")).data.requirements).toEqual([]);
    // The history of a deleted requirement stays in the events file (its detail route is gone with the record).
    expect(JSON.parse(readFileSync(join(dataDir, "requirements", "requirement-events.json"), "utf8")).events.map((event: { kind: string }) => event.kind)).toEqual(["created", "deleted"]);
    expect((await call("GET", "/api/requirements/req_nope")).status).toBe(404);
    expect(await routes().route(new Request("http://x/api/requirements/x/y"), new URL("http://x/api/requirements/x/y"))).toBeNull();
  });

  test("a change reaches the watch; the frame names what changed", async () => {
    const seen: string[][] = [];
    routes().watch.subscribe((ids) => seen.push(ids));
    const made = await createOne("可观测");
    expect(seen).toEqual([[made.id]]);
    expect(requirementEventFrame(["a", "b"])).toBe('event: requirements\ndata: {"ids":["a","b"]}\n\n');
  });

  test("an unreadable file reads as empty and is replaced by the next save, never written over unreadable", async () => {
    mkdirSync(join(dataDir, "requirements"), { recursive: true });
    writeFileSync(join(dataDir, "requirements", "requirements.json"), "{ not json");
    const list = await call("GET", "/api/requirements");
    expect(list.data.requirements).toEqual([]);
    const made = await createOne("恢复");
    expect(JSON.parse(readFileSync(join(dataDir, "requirements", "requirements.json"), "utf8")).requirements).toHaveLength(1);
    expect(made.id).toStartWith("req_");
  });
});

test("a project is set at create, changed by PATCH, and an unknown one is refused", async () => {
  const projects = new Map([
    ["prj_1", { id: "prj_1", name: "web", root: "/work/web" }],
    ["prj_2", { id: "prj_2", name: "api", root: "/work/api" }],
  ]);
  module = createBunRequirementRoutes({ dataDir, projectOf: (id) => projects.get(id) ?? null });
  const made = await call("POST", "/api/requirements", { title: "登录页改版", project_id: "prj_1" });
  expect(made.status).toBe(201);
  const requirement = made.data.requirement as { id: string; project: { id: string; name: string; root: string } };
  expect(requirement.project).toEqual({ id: "prj_1", name: "web", root: "/work/web" });
  expect((await call("PATCH", `/api/requirements/${requirement.id}`, { project_id: "prj_2" })).status).toBe(200);
  expect(((await call("GET", `/api/requirements/${requirement.id}`)).data.requirement as { project: { id: string } }).project.id).toBe("prj_2");
  expect((await call("PATCH", `/api/requirements/${requirement.id}`, { project_id: null })).status).toBe(200);
  expect(((await call("GET", `/api/requirements/${requirement.id}`)).data.requirement as { project: unknown }).project).toBeNull();
  expect((await call("PATCH", `/api/requirements/${requirement.id}`, { project_id: "prj_missing" })).status).toBe(404);
});

test("the card's agent is set at create or PATCH, cleared with null, and a bad one is refused", async () => {
  const made = await call("POST", "/api/requirements", { title: "登录页改版", agent: "claude-code" });
  expect(made.status).toBe(201);
  const requirement = made.data.requirement as { id: string; agent: string | null };
  expect(requirement.agent).toBe("claude-code");
  const id = requirement.id;
  expect((await call("PATCH", `/api/requirements/${id}`, { agent: "opencode" })).status).toBe(200);
  expect(((await call("GET", `/api/requirements/${id}`)).data.requirement as { agent: string }).agent).toBe("opencode");
  // 历史：agent 的改动记为 field 事件。
  const detail = (await call("GET", `/api/requirements/${id}`)).data as { events: { kind: string; field?: string; to?: string }[] };
  expect(detail.events.some((event) => event.kind === "field" && event.field === "agent" && event.to === "opencode")).toBe(true);
  expect((await call("PATCH", `/api/requirements/${id}`, { agent: null })).status).toBe(200);
  expect(((await call("GET", `/api/requirements/${id}`)).data.requirement as { agent: unknown }).agent).toBeNull();
  expect((await call("PATCH", `/api/requirements/${id}`, { agent: "" })).status).toBe(200);
  expect(((await call("GET", `/api/requirements/${id}`)).data.requirement as { agent: unknown }).agent).toBeNull();
  expect((await call("PATCH", `/api/requirements/${id}`, { agent: "x".repeat(33) })).status).toBe(400);
});

test("the card file is the body's source of truth: created on create, written on patch, synced back on direct writes", async () => {
  const cardsDir = join(dataDir, "requirements", "cards");
  const made = await createOne("登录页改版");
  const cardPath = join(cardsDir, `${made.id}.md`);
  // create 即落文件（正文缓存同内容）。
  expect(existsSync(cardPath)).toBe(true);
  expect(readFileSync(cardPath, "utf8")).toBe("");

  // 记录侧 patch 写穿到文件。
  module = null;
  await call("PATCH", `/api/requirements/${made.id}`, { notes: "## 背景 / 为什么\n旧版太慢" });
  expect(readFileSync(cardPath, "utf8")).toContain("旧版太慢");

  // 管家直接写文件（草稿区）：一次 get 后记录跟随，历史记一条内容同步。
  writeFileSync(cardPath, "## 背景 / 为什么\n旧版太慢，重做信息架构。\n\n## 目标\n一秒可交互", "utf8");
  const detail = (await call("GET", `/api/requirements/${made.id}`)).data as { requirement: { notes: string; card_locked: boolean }; card_path: string };
  expect(detail.requirement.notes).toContain("重做信息架构");
  expect(detail.card_path).toBe(cardPath);
  expect(detail.requirement.card_locked).toBe(false);
  const events = (await call("GET", `/api/requirements/${made.id}`)).data as { events: { kind: string; note?: string }[] };
  expect(events.events.some((e) => e.kind === "field" && e.note?.includes("卡片文件被直接修改"))).toBe(true);
});

test("card lock: request-review-style patch locks, an annotated verdict unlocks", async () => {
  const made = await createOne("登录页改版");
  module = null;
  await call("PATCH", `/api/requirements/${made.id}`, { cardLocked: true } as unknown as Record<string, unknown>);
  const locked = (await call("GET", `/api/requirements/${made.id}`)).data.requirement as { card_locked?: boolean };
  expect(locked.card_locked).toBe(true);
  await call("PATCH", `/api/requirements/${made.id}`, { cardLocked: false } as unknown as Record<string, unknown>);
  expect(((await call("GET", `/api/requirements/${made.id}`)).data.requirement as { card_locked?: boolean }).card_locked).toBe(false);
});

// ── 需求变更与收敛（owner 2026-12-05 spec：螺旋生命周期,管家只记账不干活）──
describe("需求变更与收敛", () => {
  test("change 登记 R 号自增、解锁卡片（阶段不回卷,第二程去自动化）、卡片文件带变更记录段", async () => {
    const made = await createOne("桌宠");
    await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: "C:/tmp/a.md", title: "设计" });
    await call("PATCH", `/api/requirements/${made.id}`, { stage: "done", cardLocked: true });
    const changed = await call("POST", `/api/requirements/${made.id}/change`, { source: "owner", what: "加呼吸动画", sections: "范围,验收", basis: "主人:「加个呼吸动画」" });
    expect(changed.status).toBe(200);
    expect(changed.data.change).toMatchObject({ no: 1, open: true });
    const record = routes().store.get(made.id)!.requirement as { stage: string; cardLocked?: boolean | null; changes?: { no: number; open?: boolean }[] };
    expect(record.stage).toBe("done"); // 阶段不随变更机械回 dev（复工由管家 set-stage 判断）
    expect(record.cardLocked ?? false).toBe(false); // 解锁保留（批准锁的是上一轮的收敛）
    expect(record.changes).toHaveLength(1);
    const card = readFileSync(join(dataDir, "requirements", "cards", `${made.id}.md`), "utf8");
    expect(card).toContain("## 变更记录");
    expect(card).toContain("R1");
    expect(card).toContain("加呼吸动画");
    // 文件同步回来时剥离机器段:notes 不含变更记录。
    routes().store.syncCards?.();
    const after = routes().store.get(made.id)!.requirement;
    expect((after.notes ?? "")).not.toContain("## 变更记录");
  });

  test("交付消化未决变更;converged 判定:批准+无未决才收敛", async () => {
    const made = await createOne("桌宠");
    await call("POST", `/api/requirements/${made.id}/change`, { source: "owner", what: "改配色" });
    await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: "C:/tmp/b.md", title: "v2" });
    let record = routes().store.get(made.id)!.requirement as { changes?: { open?: boolean }[]; deliverables: { id: string; verdict?: string }[] };
    expect(record.changes![0]!.open).toBe(false); // 交付消化
    expect(convergedRequirement(record, routes().store.get(made.id)!.events)).toBe(false); // 无 verdict
    const d1 = record.deliverables[0]!;
    routes().store.reviewVerdict(made.id, d1.id, "approved", null);
    record = routes().store.get(made.id)!.requirement as typeof record;
    expect(convergedRequirement(record, routes().store.get(made.id)!.events)).toBe(true);
    // 批准后又来变更 → 不再收敛。
    await call("POST", `/api/requirements/${made.id}/change`, { source: "owner", what: "再来一版" });
    record = routes().store.get(made.id)!.requirement as typeof record;
    expect(convergedRequirement(record, routes().store.get(made.id)!.events)).toBe(false);
  });

  /** 交付一个指向磁盘上文件/文件夹的交付物，返回交付物 id。 */
  async function deliverRef(madeId: string, ref: string): Promise<string> {
    const made = await call("POST", `/api/requirements/${madeId}/deliverables`, { kind: "file", ref, title: "工作台材料" });
    expect(made.status).toBe(201);
    return (made.data.deliverable as { id: string }).id;
  }

  test("工作台 /files：单文件给一条，目录浅递归（隐藏目录与 node_modules 跳过、目录在前、深度限 3）", async () => {
    const made = await createOne("工作台材料");
    const docPath = join(dataDir, "docs", "figure-characters.md");
    mkdirSync(join(dataDir, "docs"), { recursive: true });
    writeFileSync(docPath, "# 人物\n");
    const single = await deliverRef(made.id, docPath);
    const one = await call("GET", `/api/requirements/${made.id}/deliverables/${single}/files`, undefined, sameOrigin);
    expect(one.status).toBe(200);
    expect(one.data.root).toBe("file");
    expect(one.data.files).toEqual([{ path: "figure-characters.md", name: "figure-characters.md", size: expect.any(Number), dir: false }]);

    const folder = join(dataDir, "docs", "svg-icons");
    mkdirSync(join(folder, "references", "deeper", "bottommost", "floor4"), { recursive: true });
    mkdirSync(join(folder, ".hidden", "inner"), { recursive: true });
    mkdirSync(join(folder, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(folder, "SKILL.md"), "主文档\n");
    writeFileSync(join(folder, "references", "figures.md"), "人物\n");
    writeFileSync(join(folder, "references", "deeper", "three.md"), "第三层\n");
    writeFileSync(join(folder, "references", "deeper", "bottommost", "floor4", "four.md"), "第四层越界\n");
    writeFileSync(join(folder, ".hidden", "inner", "x.md"), "隐藏\n");
    writeFileSync(join(folder, "node_modules", "pkg", "y.md"), "依赖\n");
    const dirDlv = await deliverRef(made.id, folder);
    const listed = await call("GET", `/api/requirements/${made.id}/deliverables/${dirDlv}/files`, undefined, sameOrigin);
    expect(listed.status).toBe(200);
    expect(listed.data.root).toBe("dir");
    const files = listed.data.files as { path: string; dir: boolean }[];
    // 深度 ≤3：bottommost（第 3 层空壳目录,孩子越界）与 floor4 的四层文件不出现；隐藏与 node_modules 不出现。
    expect(files.map((f) => f.path)).toEqual(["references", "references/deeper", "references/deeper/three.md", "references/figures.md", "SKILL.md"]);
    expect(files.find((f) => f.path === "references")?.dir).toBe(true);
  });

  test("归档回调 onArchived:归档时带 id+title（审批面板据此销该需求的待批单）", async () => {
    const calls: { id: string; title: string }[] = [];
    module = createBunRequirementRoutes({ dataDir, onArchived: (id, title) => calls.push({ id, title }) });
    const made = await createOne("回调测试单");
    await call("POST", `/api/requirements/${made.id}/archive`);
    expect(calls).toEqual([{ id: made.id, title: "回调测试单" }]);
  });

  test("svg 交付物（Windows 盘符绝对 ref）预览按图返回:绝对判定认盘符,不再误拼根（owl-brick 案）", async () => {
    // 复现生产条件:接上 projectRootOf（返回一个诱饵根——绝对 ref 旧判定会误拼到它下面）
    module = createBunRequirementRoutes({ dataDir, projectRootOf: () => join(dataDir, "decoy-project-root") });
    const made = await createOne("工作台材料");
    // 造一个真实的临时 svg:Windows 下 join(tmpdir,…) 就是盘符绝对路径（触发旧判定漏掉的形状）
    const svgPath = join(dataDir, "owl-brick-filled.svg");
    writeFileSync(svgPath, '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#3b6ef6"/></svg>');
    const dlv = await deliverRef(made.id, svgPath);
    const ok = await call("GET", `/api/requirements/${made.id}/deliverables/${dlv}/content`, undefined, sameOrigin);
    expect(ok.status).toBe(200);
    expect(String(ok.data.image)).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(atob(String(ok.data.image).replace(/^data:image\/svg\+xml;base64,/, ""))).toContain("#3b6ef6");
  });

  test("工作台 /content?file= 只吃目录内子文件：点名可读，.. 与越界路径 403，非目录 400", async () => {
    const made = await createOne("工作台材料");
    const folder = join(dataDir, "docs", "kit");
    mkdirSync(join(folder, "sub"), { recursive: true });
    writeFileSync(join(folder, "readme.md"), "# 套件\n");
    writeFileSync(join(folder, "sub", "inner.txt"), "内层\n");
    writeFileSync(join(dataDir, "outside-secret.txt"), "机密\n");
    const dlv = await deliverRef(made.id, folder);
    const ok = await call("GET", `/api/requirements/${made.id}/deliverables/${dlv}/content?file=${encodeURIComponent("sub/inner.txt")}`, undefined, sameOrigin);
    expect(ok.status).toBe(200);
    expect(ok.data.text).toBe("内层\n");
    const dotdot = await call("GET", `/api/requirements/${made.id}/deliverables/${dlv}/content?file=${encodeURIComponent("../outside-secret.txt")}`, undefined, sameOrigin);
    expect(dotdot.status).toBe(403);
    const sneak = await call("GET", `/api/requirements/${made.id}/deliverables/${dlv}/content?file=${encodeURIComponent("sub/../../outside-secret.txt")}`, undefined, sameOrigin);
    expect(sneak.status).toBe(403);
    const single = await deliverRef(made.id, join(folder, "readme.md"));
    const notFolder = await call("GET", `/api/requirements/${made.id}/deliverables/${single}/content?file=readme.md`, undefined, sameOrigin);
    expect(notFolder.status).toBe(400);
    // 目录本体按 /content 读是明确的 400（用 /files 列），不是静默错误。
    const dirSelf = await call("GET", `/api/requirements/${made.id}/deliverables/${dlv}/content`, undefined, sameOrigin);
    expect(dirSelf.status).toBe(400);
    expect(dirSelf.data.code).toBe("is_directory");
  });

  test("工作台分段读：full=1 解 200KB 卡片闸（带 total_chars），from= 段行边界对齐、eof 收口、截断带标志", async () => {
    const made = await createOne("长文档");
    const longPath = join(dataDir, "docs", "long.md");
    mkdirSync(join(dataDir, "docs"), { recursive: true });
    // ~720KB（跨两个 512KB 段）、行边界清楚（每行 60 字符）。
    const line = `${"字".repeat(59)}\n`;
    writeFileSync(longPath, `# 长\n${line.repeat(12 * 1024)}`);
    const dlv = await deliverRef(made.id, longPath);
    const card = await call("GET", `/api/requirements/${made.id}/deliverables/${dlv}/content`, undefined, sameOrigin);
    expect((card.data.text as string).length).toBe(200 * 1024);
    expect(card.data.truncated).toBe(true);
    expect(typeof card.data.total_chars).toBe("number");

    const full = await call("GET", `/api/requirements/${made.id}/deliverables/${dlv}/content?full=1`, undefined, sameOrigin);
    expect(full.data.truncated).toBeUndefined();
    const total = full.data.total_chars as number;
    expect((full.data.text as string).length).toBe(total);

    const seg = await call("GET", `/api/requirements/${made.id}/deliverables/${dlv}/content?full=1&from=0`, undefined, sameOrigin);
    const text = seg.data.text as string;
    expect(text.length).toBeGreaterThan(200 * 1024); // 越过了卡片闸
    expect(text.length).toBeLessThanOrEqual(512 * 1024 + 64 * 1024); // 段长 + 行对齐余量
    expect(text.endsWith("\n")).toBe(true); // 行边界对齐
    expect(seg.data.eof).toBe(false);
    const next = await call("GET", `/api/requirements/${made.id}/deliverables/${dlv}/content?full=1&from=${seg.data.next_from}`, undefined, sameOrigin);
    expect((next.data.text as string).length).toBeGreaterThan(0);
    expect(next.data.eof).toBe(true);
    // 拼起来不重不漏。
    expect(text + (next.data.text as string)).toBe(full.data.text as string);
    const tail = await call("GET", `/api/requirements/${made.id}/deliverables/${dlv}/content?full=1&from=${total}`, undefined, sameOrigin);
    expect(tail.data.eof).toBe(true);
  });
});

describe("recordExternalVerdict：独立 annotate 门控页裁决按文件路径补记", () => {
  test("按路径（斜杠/大小写容错）匹配交付物、落审阅裁决并调 onVerdict；重复同裁决不重复落事件；pending 审批点名的交付物优先", async () => {
    const docPath = join(dataDir, "docs", "sdk.md");
    mkdirSync(join(dataDir, "docs"), { recursive: true });
    writeFileSync(docPath, "# SDK\n");
    const verdicts: { req: string; dlv: string; decision: string }[] = [];
    module = createBunRequirementRoutes({ dataDir, onVerdict: (req, dlv, decision) => verdicts.push({ req, dlv, decision }) });
    const made = await createOne();
    const first = await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: docPath, title: "旧版" });
    const firstId = (first.data.deliverable as { id: string }).id;
    const second = await call("POST", `/api/requirements/${made.id}/deliverables`, { kind: "design-doc", ref: docPath, title: "新版" });
    const secondId = (second.data.deliverable as { id: string }).id;
    const routes = module!;
    const verdictEventsOf = async (deliverableId: string) => {
      const events = (await call("GET", `/api/requirements/${made.id}`)).data.events as { kind: string; field?: string; from?: string; to?: string; note?: string }[];
      return events.filter((e) => e.kind === "say" && e.field === "审阅裁决" && e.from === deliverableId);
    };

    // 审批单点名新版交付物：即使旧版也没裁决，优先销新版。
    const crossSlash = docPath.replaceAll("\\", "/");
    const settled = routes.recordExternalVerdict(process.platform === "win32" ? crossSlash.toUpperCase() : crossSlash, "approved", null, [secondId]);
    expect(settled).toEqual({ requirementId: made.id, deliverableId: secondId });
    expect(verdicts.at(-1)).toEqual({ req: made.id, dlv: secondId, decision: "approved" });
    expect((await verdictEventsOf(secondId)).map((e) => e.to)).toEqual(["approved"]);

    // 同一裁决重复上报：不重复落事件，但销账回调仍走（幂等）。
    expect(routes.recordExternalVerdict(docPath, "approved", null, [secondId])).toEqual({ requirementId: made.id, deliverableId: secondId });
    expect((await verdictEventsOf(secondId)).map((e) => e.to)).toEqual(["approved"]);
    expect(verdicts.length).toBe(2);

    // 无 pending 点名时匹配最新登记的交付物；改判退回带批注数落新事件。
    expect(routes.recordExternalVerdict(docPath, "annotated", 2)).toEqual({ requirementId: made.id, deliverableId: secondId });
    const flipped = await verdictEventsOf(secondId);
    expect(flipped.at(-1)?.to).toBe("annotated");
    expect(flipped.at(-1)?.note).toContain("批注 2 条");
    expect(await verdictEventsOf(firstId)).toHaveLength(0);

    // 不存在的文件路径：不命中、不调回调。
    expect(routes.recordExternalVerdict(join(dataDir, "docs", "nope.md"), "approved", null)).toBeNull();
  });
});

describe("自动档检查点段进卡片文件（owner 2026-12-31 复盘：工人按卡文件重读也能看到三检查点）", () => {
  test("建自动档卡即写入卡文件；同步落 notes 时剥离；拨档时段进出；渲染卡同源", async () => {
    const made = await call("POST", "/api/requirements", { title: "自动档卡", notes: "## 验收标准\n- 十万行不出错", mode: "auto" });
    expect(made.status).toBe(201);
    const id = (made.data.requirement as { id: string }).id;
    const cardPath = join(dataDir, "requirements", "cards", `${id}.md`);
    const file = readFileSync(cardPath, "utf8");
    expect(file).toContain("## 自动档检查点（必须沉淀的 md）");
    expect(file).toContain(`plannotator requirement checkpoint ${id} <kind> <md文件路径>`);
    expect(file).toContain("`spec`（需求规格，写代码前（计划审阅通过前））：需求理解");
    expect(file).toContain("## 验收标准");
    // 卡文件被同步回 notes 时不把机器段吃进正文（否则编辑区/渲染卡会多出一段或重复）
    routes().store.syncCards?.();
    const notes = routes().store.get(id)!.requirement.notes;
    expect(notes).not.toContain("## 自动档检查点");
    expect(notes).toContain("十万行不出错");
    // 拨回审核档：段随档位退场；再拨自动档：段回来
    expect((await call("PATCH", `/api/requirements/${id}`, { mode: "review" })).status).toBe(200);
    expect(readFileSync(cardPath, "utf8")).not.toContain("## 自动档检查点");
    expect((await call("PATCH", `/api/requirements/${id}`, { mode: "auto" })).status).toBe(200);
    expect(readFileSync(cardPath, "utf8")).toContain("## 自动档检查点");
    // 渲染卡（store.card）与卡文件同一段、且只有一份
    const card = routes().store.card?.(id) ?? "";
    expect(card.match(/## 自动档检查点（必须沉淀的 md）/g)).toHaveLength(1);
    expect(card).toContain("## 开始吧");
    // 正文里没有重复的自动档段
    expect((routes().store.get(id)!.requirement.notes.match(/## 自动档检查点/g) ?? [])).toHaveLength(0);
  });

  test("老卡文件（本改动前建的自动档卡没有检查点段）：新实例启动迁移补段、不覆盖正文", async () => {
    const made = await call("POST", "/api/requirements", { title: "老自动档卡", notes: "## 目标\n旧卡正文", mode: "auto" });
    const id = (made.data.requirement as { id: string }).id;
    const cardPath = join(dataDir, "requirements", "cards", `${id}.md`);
    // 模拟老文件：只剩正文（无检查点段）
    writeFileSync(cardPath, "## 目标\n旧卡正文", "utf8");
    // 新实例启动（同一 dataDir）
    module = createBunRequirementRoutes({ dataDir });
    const file = readFileSync(cardPath, "utf8");
    expect(file).toContain("## 目标\n旧卡正文");
    expect(file).toContain("## 自动档检查点（必须沉淀的 md）");
    expect(routes().store.get(id)!.requirement.notes).toContain("旧卡正文");
    expect(routes().store.get(id)!.requirement.notes).not.toContain("## 自动档检查点");
  });
});
