/**
 * 工坊/工厂的代码评审入口路由（POST /api/requirements/:id/code-review）：
 * 无 thread_id → 手动常驻评审，项目根与**需求 id**一并交给实现方
 * （dev 2026-12-15「为什么只有复制反馈」：常驻页的一键反馈要靠需求 id 路由到历史与会话）；
 * 带 thread_id → 门控评审，走 startGatedCodeReview（原样）。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBunRequirementRoutes } from "./requirements";

let root = "";
let routes: ReturnType<typeof createBunRequirementRoutes>;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "requirements-code-review-"));
  routes = createBunRequirementRoutes({ dataDir: join(root, "data") });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("code-review 路由", () => {
  test("手动常驻评审：项目根 + 需求 id 一并交给 startCodeReview", async () => {
    const calls: { root: string; requirementId?: string }[] = [];
    const made = routes.store.create({ title: "评审路由" });
    const routesWithReview = createBunRequirementRoutes({
      dataDir: join(root, "data"),
      projectRootOf: (id) => `/repo/${id}`,
      startCodeReview: async (projectRoot, requirementId) => {
        calls.push({ root: projectRoot, requirementId });
        return { url: "http://127.0.0.1:1/review" };
      },
    });
    const url = new URL(`http://127.0.0.1:53998/api/requirements/${encodeURIComponent(made.id)}/code-review`);
    const res = await routesWithReview.route(
      new Request(url, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: "{}" }),
      url,
    );
    expect(res?.status).toBe(200);
    expect(await res!.json()).toEqual({ url: "http://127.0.0.1:1/review" });
    expect(calls).toEqual([{ root: `/repo/${made.id}`, requirementId: made.id }]);
  });

  test("带 thread_id：走门控评审，需求 id 与线程 id 原样传入", async () => {
    const calls: { root: string; requirementId: string; threadId: string }[] = [];
    const made = routes.store.create({ title: "门控评审" });
    const routesWithGated = createBunRequirementRoutes({
      dataDir: join(root, "data"),
      threadProjectRootOf: (threadId) => `/repo/${threadId}`,
      startGatedCodeReview: (projectRoot, requirementId, threadId) => {
        calls.push({ root: projectRoot, requirementId, threadId });
        return { state: "started" as const, url: null };
      },
    });
    const url = new URL(`http://127.0.0.1:53998/api/requirements/${encodeURIComponent(made.id)}/code-review`);
    const res = await routesWithGated.route(
      new Request(url, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify({ thread_id: "msg_t1" }) }),
      url,
    );
    expect(res?.status).toBe(200);
    expect(await res!.json()).toEqual({ ok: true, state: "started", url: null });
    expect(calls).toEqual([{ root: "/repo/msg_t1", requirementId: made.id, threadId: "msg_t1" }]);
  });
});
