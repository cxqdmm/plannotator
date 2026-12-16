/**
 * 常驻评审页快照刷新（dev 2026-12-16）：复用同一个常驻 review server 前，
 * 必须按当前视图重算 diff，否则仓库的新改动/提交看不到（要手动切分支再切回来）。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startReviewServer } from "./review";
import { refreshStandingReview } from "./review-standing-refresh";
import { prepareLocalReviewDiff } from "./vcs";

const MINIMAL_HTML = "<html><body>Plannotator</body></html>";
const ENV_KEYS = ["PLANNOTATOR_DATA_DIR", "PLANNOTATOR_AI", "PLANNOTATOR_PORT", "PLANNOTATOR_REMOTE", "PLANNOTATOR_FEEDBACK_HISTORY", "PLANNOTATOR_ANNOTATE_HISTORY"] as const;
const saved: Record<string, string | undefined> = {};
let root = "";
let repo = "";

const git = (args: string[]) => {
  const out = Bun.spawnSync(["git", ...args], { cwd: repo, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });
  if (out.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${out.stderr.toString()}`);
};

beforeEach(() => {
  for (const key of ENV_KEYS) saved[key] = process.env[key];
  root = mkdtempSync(join(tmpdir(), "plannotator-review-refresh-"));
  repo = join(root, "repo");
  process.env.PLANNOTATOR_DATA_DIR = join(root, "data");
  process.env.PLANNOTATOR_AI = "disabled";
  process.env.PLANNOTATOR_REMOTE = "0";
  process.env.PLANNOTATOR_FEEDBACK_HISTORY = "0";
  process.env.PLANNOTATOR_ANNOTATE_HISTORY = "0";
  delete process.env.PLANNOTATOR_PORT;
  Bun.spawnSync(["mkdir", "-p", repo]);
  git(["init", "-q"]);
  writeFileSync(join(repo, "a.txt"), "v1\n");
  git(["add", "a.txt"]);
  git(["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "v1"]);
});
afterEach(() => {
  for (const key of ENV_KEYS) process.env[key] = saved[key];
  rmSync(root, { recursive: true, force: true });
});

describe("refreshStandingReview：复用常驻评审前重算快照", () => {
  test("仓库新改动无需手动切分支即可出现在下一次 /api/diff", async () => {
    writeFileSync(join(repo, "a.txt"), "v2\n");
    const prepared = await prepareLocalReviewDiff({ cwd: repo, configuredDiffType: "uncommitted", requestedDiffType: "uncommitted" });
    const server = await startReviewServer({
      rawPatch: prepared.rawPatch,
      gitRef: prepared.gitRef,
      error: prepared.error,
      gitContext: prepared.gitContext,
      diffType: prepared.diffType,
      htmlContent: MINIMAL_HTML,
      portEphemeral: true,
    } as Parameters<typeof startReviewServer>[0]);
    try {
      const first = (await (await fetch(`${server.url}/api/diff`)).json()) as { rawPatch: string; diffType: string };
      expect(first.rawPatch).toContain("+v2");
      expect(first.diffType).toBe("uncommitted");

      // 仓库又改了——常驻 server 的快照还是旧的（复现用户看到的旧 diff）。
      writeFileSync(join(repo, "a.txt"), "v3-latest\n");
      const stale = (await (await fetch(`${server.url}/api/diff`)).json()) as { rawPatch: string };
      expect(stale.rawPatch).not.toContain("v3-latest");

      // 复用前刷新：同一个服务、同一个地址，视图不变，内容变成最新。
      expect(await refreshStandingReview(server.url)).toBe(true);
      const refreshed = (await (await fetch(`${server.url}/api/diff`)).json()) as { rawPatch: string; diffType: string };
      expect(refreshed.rawPatch).toContain("+v3-latest");
      expect(refreshed.diffType).toBe("uncommitted");
    } finally {
      server.stop();
    }
  });
});
