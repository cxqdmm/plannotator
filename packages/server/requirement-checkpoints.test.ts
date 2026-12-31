/**
 * 自动档检查点的沉淀与读取（owner 2026-12-31「工人干活的标准」）：
 * store.checkpoint（路径/内容两种交法、md 快照进需求目录、同 kind 覆盖、轮次、校验拒收、事件）
 * 与 /api/requirements/:id/checkpoints 读路由。临时目录沙箱，不碰真实 ~/.plannotator。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBunRequirementRoutes } from "./requirements";
import { missingCheckpoints } from "@plannotator/core/requirement-checkpoints";

let dataDir: string;
let projectRoot: string;
let routes: ReturnType<typeof createBunRequirementRoutes>;
let checkpointCallbacks: { requirement: string; kind: string }[] = [];

const SPEC = "## 目标\n十万行导出 5 秒内完成、不报错、文件可用 Excel 打开；旧版在 2 万行时内存溢出。\n\n## 范围\n只做导出，不做导入；不改现有查询接口的返回结构；不加新的第三方依赖。\n\n## 方案\n接口层新增分批游标查询（每次 5000 行），写文件用流式 xlsx writer 逐批落盘，内存占用不随行数增长。\n\n## 验收标准对照\n- 十万行 5 秒内完成\n- 空表导出空文件\n\n## 任务拆分\n1. 接口：分页参数与游标\n2. 写文件：流式 writer 封装\n3. 测试：大数据量用例与内存观测\n";
const SELF_TEST = "## 自测用例\n- [x] 十万行导出：输入 10 万行 → 预期 5 秒内、无报错；实际 3.2 秒；对应验收标准 1\n- [x] 空表导出：预期空文件；实际空文件；对应验收标准 2\n";
const STANDARDS = "## 开发规范符合性\n- [x] lint：`bun run lint` 0 error\n- [x] typecheck：`bun x tsc --noEmit` 干净\n- [x] 测试：`bun test` 全绿\n";

beforeEach(() => {
  dataDir = join(tmpdir(), `plannotator-checkpoints-test-${crypto.randomUUID()}`);
  projectRoot = join(dataDir, "project");
  mkdirSync(join(projectRoot, "docs"), { recursive: true });
  mkdirSync(join(dataDir, "data"), { recursive: true });
  checkpointCallbacks = [];
  routes = createBunRequirementRoutes({
    dataDir: join(dataDir, "data"),
    projectRootOf: () => projectRoot,
    onCheckpoint: (requirement, kind) => checkpointCallbacks.push({ requirement, kind }),
  });
});
afterEach(() => rmSync(dataDir, { recursive: true, force: true }));

const createOne = () => routes.store.create({ title: "导出报表", mode: "auto", notes: "## 验收标准\n- 十万行不出错" });

async function get(path: string): Promise<Response> {
  const answer = await routes.route(new Request(`http://x${path}`, { method: "GET" }), new URL(`http://x${path}`));
  return answer!;
}

describe("store.checkpoint：沉淀进需求", () => {
  test("按路径交（相对项目根）：md 快照进需求目录、记 checkpoints 与 checkpoint 事件、回调通知", () => {
    const req = createOne();
    writeFileSync(join(projectRoot, "docs", "spec.md"), SPEC);
    const made = routes.store.checkpoint(req.id, { kind: "spec", path: "docs/spec.md", title: "导出规格", by: "Claude Code", thread: "msg_t1" });
    const expectedRef = join(dataDir, "data", "requirements", "checkpoints", req.id, "spec.md");
    expect(made.checkpoint.ref).toBe(expectedRef);
    expect(existsSync(expectedRef)).toBe(true);
    expect(readFileSync(expectedRef, "utf8")).toContain("## 方案");
    expect(made.warnings).toEqual([]);
    const found = routes.store.get(req.id)!;
    expect(found.requirement.checkpoints).toHaveLength(1);
    expect(found.requirement.checkpoints![0]).toMatchObject({ kind: "spec", title: "导出规格", source: "docs/spec.md", round: 0, by: "Claude Code", thread: "msg_t1" });
    const event = found.events.at(-1)!;
    expect(event).toMatchObject({ kind: "checkpoint", to: "spec", from: expectedRef, field: "docs/spec.md" });
    expect(event.note).toContain("需求规格《导出规格》");
    expect(checkpointCallbacks).toEqual([{ requirement: req.id, kind: "spec" }]);
  });

  test("直接交 Markdown 内容（content）；结构缺项收下但回警告", () => {
    const req = createOne();
    const made = routes.store.checkpoint(req.id, { kind: "self-test", content: "- 导出一次能成功" });
    expect(made.checkpoint.ref.endsWith(join(req.id, "self-test.md"))).toBe(true);
    expect(made.warnings.length).toBeGreaterThan(0);
    expect(routes.store.get(req.id)!.requirement.checkpoints![0]!.kind).toBe("self-test");
  });

  test("同 kind 再次交付覆盖文件与条目（历史在事件里）；不同 kind 并存", () => {
    const req = createOne();
    routes.store.checkpoint(req.id, { kind: "spec", content: SPEC });
    routes.store.checkpoint(req.id, { kind: "self-test", content: SELF_TEST });
    const again = routes.store.checkpoint(req.id, { kind: "spec", content: `${SPEC}\n## 补充\nv2` });
    const record = routes.store.get(req.id)!.requirement;
    expect(record.checkpoints!.map((entry) => entry.kind).sort()).toEqual(["self-test", "spec"]);
    expect(readFileSync(again.checkpoint.ref, "utf8")).toContain("v2");
    expect(routes.store.get(req.id)!.events.filter((event) => event.kind === "checkpoint")).toHaveLength(3);
  });

  test("轮次：变更登记（R 号）之后交的记本轮；上一轮的 self-test / standards 算缺", () => {
    const req = createOne();
    routes.store.checkpoint(req.id, { kind: "spec", content: SPEC });
    routes.store.checkpoint(req.id, { kind: "self-test", content: SELF_TEST });
    routes.store.checkpoint(req.id, { kind: "standards", content: STANDARDS });
    expect(missingCheckpoints(routes.store.get(req.id)!.requirement, "all")).toEqual([]);
    routes.store.change(req.id, { source: "owner", what: "改成异步导出" });
    expect(missingCheckpoints(routes.store.get(req.id)!.requirement, "all")).toEqual(["self-test", "standards"]);
    const refreshed = routes.store.checkpoint(req.id, { kind: "self-test", content: SELF_TEST });
    expect(refreshed.checkpoint.round).toBe(1);
    expect(missingCheckpoints(routes.store.get(req.id)!.requirement, "all")).toEqual(["standards"]);
  });

  test("校验拒收：非 md / 文件不在 / 空内容 / 没结构 / 缺参数 / 归档需求", () => {
    const req = createOne();
    writeFileSync(join(projectRoot, "docs", "spec.txt"), SPEC);
    expect(() => routes.store.checkpoint(req.id, { kind: "spec", path: "docs/spec.txt" })).toThrow(/Markdown 文件/);
    expect(() => routes.store.checkpoint(req.id, { kind: "spec", path: "docs/missing.md" })).toThrow(/找不到/);
    expect(() => routes.store.checkpoint(req.id, { kind: "spec", content: "   " })).toThrow(/path 或 content/);
    expect(() => routes.store.checkpoint(req.id, { kind: "standards", content: "都符合" })).toThrow(/列表/);
    expect(() => routes.store.checkpoint(req.id, { kind: "bogus" as never, content: SPEC })).toThrow(/kind/);
    routes.store.archive(req.id);
    expect(() => routes.store.checkpoint(req.id, { kind: "spec", content: SPEC })).toThrow(/归档/);
  });
});

describe("检查点读路由（窗口/外部预览）", () => {
  test("GET checkpoints：三个 kind 现状 + 轮次；GET content：md 原文；没交 404", async () => {
    const req = createOne();
    routes.store.checkpoint(req.id, { kind: "spec", content: SPEC });
    routes.store.checkpoint(req.id, { kind: "self-test", content: SELF_TEST });
    const list = await get(`/api/requirements/${req.id}/checkpoints`);
    expect(list.status).toBe(200);
    const body = (await list.json()) as { checkpoints: { kind: string; state: string; label: string }[]; round: number; mode: string };
    expect(body.mode).toBe("auto");
    expect(body.round).toBe(0);
    expect(body.checkpoints.map((entry) => entry.kind)).toEqual(["spec", "self-test", "standards"]);
    expect(body.checkpoints.map((entry) => entry.state)).toEqual(["ok", "ok", "missing"]);
    const content = await get(`/api/requirements/${req.id}/checkpoints/spec/content`);
    expect(content.status).toBe(200);
    expect(await content.text()).toContain("## 方案");
    const absent = await get(`/api/requirements/${req.id}/checkpoints/standards/content`);
    expect(absent.status).toBe(404);
    const noReq = await get(`/api/requirements/req_nope/checkpoints`);
    expect(noReq.status).toBe(404);
  });
});
