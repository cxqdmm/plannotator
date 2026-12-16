/**
 * 门控评审页 vs 普通批注页的会话归属（dev 2026-12-16）：
 * 旧版两个入口共用一个「永远 --gate --json」的 spawn，且按文件复用任何活着的 annotate 会话——
 * 签字台「门控评审页」可能把用户送到早先打开的普通批注页上；那页的「通过」走 /annotate
 * 路由，裁决被丢弃：审批单一直挂着、鹰管家感知不到。修法：
 *  - /review 只认自己 spawn 的子进程（pid / gate=true 会话），绝不返回同文件上别的 annotate；
 *  - /annotate 起普通 annotate（gate=false，无「通过」按钮），只复用普通批注页；
 *  - 裁决落账同一步回调 onVerdict，审批销账不再只靠事件投影器。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBunRequirementRoutes } from "./requirements";

let root = "";
let dataDir = "";
let routes: ReturnType<typeof createBunRequirementRoutes>;
let sleeper: ReturnType<typeof Bun.spawn> | null = null;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "requirements-annotate-binding-"));
  dataDir = join(root, "data");
  routes = createBunRequirementRoutes({ dataDir });
});
afterEach(() => {
  try {
    sleeper?.kill();
  } catch {
    // already gone
  }
  sleeper = null;
  rmSync(root, { recursive: true, force: true });
});

function livePid(): number {
  sleeper = Bun.spawn([process.execPath, "-e", "await Bun.sleep(8000)"]);
  return sleeper.pid;
}

function sessionFile(name: string, entry: { pid: number; url: string; target: string; gate?: boolean }): void {
  mkdirSync(join(dataDir, "sessions"), { recursive: true });
  writeFileSync(join(dataDir, "sessions", `${name}.json`), JSON.stringify({ ...entry, mode: "annotate" }));
}

function post(urlPath: string, body: Record<string, unknown> = {}) {
  const url = new URL(`http://127.0.0.1:53998${urlPath}`);
  return routes.route(
    new Request(url, { method: "POST", headers: { "content-type": "application/json", "sec-fetch-site": "same-origin" }, body: JSON.stringify(body) }),
    url,
  );
}

function makeRequirement() {
  const made = routes.store.create({ title: "交付" });
  const docPath = join(dataDir, "doc.md");
  writeFileSync(docPath, "# Doc\n");
  const deliverable = routes.store.deliver(made.id, { kind: "design-doc", ref: docPath, title: "文档" });
  return { req: made.id, dlv: deliverable.id, docPath };
}

describe("门控评审页 / 普通批注页的会话归属", () => {
  test("同文件上活着的普通批注页不会被门控评审复用（只认自己 spawn 的子进程）", async () => {
    const reviewPid = livePid();
    let gateSeen: boolean | undefined;
    routes = createBunRequirementRoutes({
      dataDir,
      spawnAnnotate: (_file, options) => {
        gateSeen = options?.gate;
        sessionFile("new-review", { pid: reviewPid, url: "http://localhost:60002", target: join(dataDir, "doc.md"), gate: true });
        return { pid: reviewPid, done: Promise.resolve({ stdout: `${JSON.stringify({ decision: "approved" })}\n`, code: 0 }) };
      },
    });
    const { req, dlv, docPath } = makeRequirement();
    // 早先普通批注页还活着（无 gate 标记）——旧版会被 waitForAliveUrl 误认成评审页。
    sessionFile("old-plain", { pid: process.pid, url: "http://localhost:60001", target: docPath });
    const res = await post(`/api/requirements/${req}/deliverables/${dlv}/review`);
    expect(res?.status).toBe(200);
    expect(await res!.json()).toMatchObject({ ok: true, url: "http://localhost:60002" });
    expect(gateSeen).toBe(true);
    await Bun.sleep(20);
  });

  test("普通批注页起的是非门控 annotate（gate=false），且不复用活着的门控评审页", async () => {
    const plainPid = livePid();
    let gateSeen: boolean | undefined;
    routes = createBunRequirementRoutes({
      dataDir,
      spawnAnnotate: (_file, options) => {
        gateSeen = options?.gate;
        sessionFile("new-plain", { pid: plainPid, url: "http://localhost:60004", target: join(dataDir, "doc.md") });
        return { pid: plainPid, done: Promise.resolve({ stdout: "", code: 0 }) };
      },
    });
    const { req, dlv, docPath } = makeRequirement();
    sessionFile("alive-review", { pid: process.pid, url: "http://localhost:60003", target: docPath, gate: true });
    const res = await post(`/api/requirements/${req}/deliverables/${dlv}/annotate`);
    expect(res?.status).toBe(200);
    expect(await res!.json()).toMatchObject({ ok: true, url: "http://localhost:60004" });
    expect(gateSeen).toBe(false);
    await Bun.sleep(20);
  });

  test("裁决落账同一步回调 onVerdict（审批销账不等事件投影器）", async () => {
    const verdicts: [string, string, string][] = [];
    const pid = livePid();
    routes = createBunRequirementRoutes({
      dataDir,
      spawnAnnotate: () => {
        sessionFile("new-review-v", { pid, url: "http://localhost:60005", target: join(dataDir, "doc.md"), gate: true });
        return { pid, done: Promise.resolve({ stdout: `${JSON.stringify({ decision: "approved" })}\n`, code: 0 }) };
      },
      onVerdict: (requirementId, deliverableId, decision) => verdicts.push([requirementId, deliverableId, decision]),
    });
    const { req, dlv } = makeRequirement();
    const res = await post(`/api/requirements/${req}/deliverables/${dlv}/review`);
    expect(res?.status).toBe(200);
    await Bun.sleep(40);
    expect(verdicts).toEqual([[req, dlv, "approved"]]);
  });
});
