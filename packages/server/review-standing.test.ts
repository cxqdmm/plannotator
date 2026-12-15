/**
 * 常驻代码评审的 standing 模式（dev 2026-12-15「为什么只有复制反馈」）：工坊/工厂入口
 * 起的常驻评审页过去没有收件人（不传 origin → 页面只给复制反馈）。standing 模式下
 * 每次 /api/feedback 都回调 onFeedback 且**不落「已裁决」锁**——可以反复改了再发；
 * /api/exit 回调 exit 并照常应答。门控评审（缺省）一次性语义不变。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startReviewServer } from "./review";

const MINIMAL_HTML = "<html><body>Plannotator</body></html>";
const PATCH = "diff --git a/src/a.ts b/src/a.ts\n@@ -1 +1 @@\n-a\n+b\n";
const ENV_KEYS = ["PLANNOTATOR_DATA_DIR", "PLANNOTATOR_AI", "PLANNOTATOR_PORT", "PLANNOTATOR_REMOTE", "PLANNOTATOR_FEEDBACK_HISTORY", "PLANNOTATOR_ANNOTATE_HISTORY"] as const;
const saved: Record<string, string | undefined> = {};
let root = "";

beforeEach(() => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  root = mkdtempSync(join(tmpdir(), "plannotator-review-standing-"));
  process.env.PLANNOTATOR_DATA_DIR = root;
  process.env.PLANNOTATOR_AI = "disabled";
  process.env.PLANNOTATOR_REMOTE = "0";
  process.env.PLANNOTATOR_FEEDBACK_HISTORY = "0";
  process.env.PLANNOTATOR_ANNOTATE_HISTORY = "0";
  delete process.env.PLANNOTATOR_PORT;
});
afterEach(() => {
  for (const key of ENV_KEYS) process.env[key] = saved[key];
  rmSync(root, { recursive: true, force: true });
});

const feedback = (url: string, body: Record<string, unknown>) =>
  fetch(`${url}/api/feedback`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("standing 评审：反馈有人收，且可以反复发", () => {
  test("每次 /api/feedback 都回调 onFeedback，不进已裁决锁；/api/exit 回调 exit", async () => {
    const seen: { approved: boolean; feedback: string; annotations: unknown[]; exit?: boolean }[] = [];
    const server = await startReviewServer({
      rawPatch: PATCH,
      gitRef: "HEAD",
      htmlContent: MINIMAL_HTML,
      origin: "claude-code",
      standing: true,
      onFeedback: (decision) => seen.push(decision),
    } as Parameters<typeof startReviewServer>[0]);
    try {
      const first = await feedback(server.url, { approved: false, feedback: "这个函数名不对", annotations: [] });
      expect(first.status).toBe(200);
      expect(await first.json()).toEqual({ ok: true });
      // 第二发不再 409：常驻页改了还能再发。
      const second = await feedback(server.url, { approved: true, feedback: "改好了，通过", annotations: [] });
      expect(second.status).toBe(200);
      expect(seen).toEqual([
        { approved: false, feedback: "这个函数名不对", annotations: [] },
        { approved: true, feedback: "改好了，通过", annotations: [] },
      ]);
      const exit = await fetch(`${server.url}/api/exit`, { method: "POST" });
      expect(exit.status).toBe(200);
      expect(await exit.json()).toEqual({ ok: true });
      expect(seen.at(-1)).toMatchObject({ exit: true });
    } finally {
      server.stop();
    }
  });

  test("缺省（门控评审）一次性语义不变：第一发后已裁决锁生效", async () => {
    const server = await startReviewServer({
      rawPatch: PATCH,
      gitRef: "HEAD",
      htmlContent: MINIMAL_HTML,
      origin: "claude-code",
    } as Parameters<typeof startReviewServer>[0]);
    try {
      const first = await feedback(server.url, { approved: false, feedback: "x", annotations: [] });
      expect(first.status).toBe(200);
      const second = await feedback(server.url, { approved: false, feedback: "y", annotations: [] });
      expect(second.status).toBe(409);
      expect((await second.json()).code).toBe("already_decided");
    } finally {
      server.stop();
    }
  });
});
