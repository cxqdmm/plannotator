/**
 * 项目的轻量 git 状态（owner 2026-12-23）：解析 porcelain 输出 + 真仓库读一遍 + 缓存 TTL。
 */
import { expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProjectGitStateCache, parseGitStatus, readProjectGitState } from "./inbox-project-git";

test("parseGitStatus：上游 + 领先/落后", () => {
  const out = "## chinese-fork...origin/chinese-fork [ahead 2, behind 1]\n M src/a.ts\nM  src/b.ts\n?? new.txt\n";
  expect(parseGitStatus(out)).toEqual({
    repo: true,
    branch: "chinese-fork",
    upstream: "origin/chinese-fork",
    changed: 3,
    staged: 1,
    unstaged: 1,
    untracked: 1,
    ahead: 2,
    behind: 1,
  });
});

test("parseGitStatus：与上游同步 / 只有领先 / 无上游 / 上游没了", () => {
  expect(parseGitStatus("## main...origin/main\n")).toMatchObject({ branch: "main", upstream: "origin/main", ahead: 0, behind: 0, changed: 0 });
  expect(parseGitStatus("## main...origin/main [ahead 3]\nMM f.md\nR  old -> new\n")).toMatchObject({ ahead: 3, behind: 0, changed: 2, staged: 2, unstaged: 1 });
  expect(parseGitStatus("## feature\n")).toMatchObject({ branch: "feature", upstream: null, ahead: 0, behind: 0 });
  expect(parseGitStatus("## feature...origin/feature [gone]\n")).toMatchObject({ branch: "feature", upstream: "origin/feature", ahead: 0, behind: 0 });
});

test("parseGitStatus：还没提交过 / 分离 HEAD", () => {
  expect(parseGitStatus("## No commits yet on main\n?? a.txt\n")).toMatchObject({ repo: true, branch: "main", upstream: null, untracked: 1, changed: 1 });
  expect(parseGitStatus("## HEAD (no branch)\n")).toMatchObject({ repo: true, branch: null, changed: 0 });
});

test("readProjectGitState：真仓库——未提交改动、暂存、未跟踪都数对；非仓库回 repo:false", async () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "plannotator-project-git-")));
  try {
    const git = (args: string[]) => {
      const proc = Bun.spawnSync(["git", ...args], { cwd: root, env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" }, stdout: "pipe", stderr: "pipe", windowsHide: true });
      if (proc.exitCode !== 0) throw new Error(new TextDecoder().decode(proc.stderr));
    };
    git(["init", "-q"]);
    git(["config", "user.email", "t@example.com"]);
    git(["config", "user.name", "t"]);
    writeFileSync(join(root, "a.txt"), "one\n");
    git(["add", "a.txt"]);
    git(["commit", "-q", "-m", "first"]);
    const clean = await readProjectGitState(root);
    expect(clean.repo).toBe(true);
    expect(clean.branch).toBeTruthy();
    expect(clean).toMatchObject({ changed: 0, ahead: 0, behind: 0 });

    writeFileSync(join(root, "a.txt"), "two\n");
    writeFileSync(join(root, "b.txt"), "new\n");
    const dirty = await readProjectGitState(root);
    expect(dirty).toMatchObject({ repo: true, changed: 2, staged: 0, unstaged: 1, untracked: 1, ahead: 0 });

    git(["add", "a.txt"]);
    const staged = await readProjectGitState(root);
    expect(staged).toMatchObject({ repo: true, changed: 2, staged: 1, unstaged: 0, untracked: 1 });

    const plain = realpathSync(mkdtempSync(join(tmpdir(), "plannotator-project-git-plain-")));
    try {
      const none = await readProjectGitState(plain);
      expect(none.repo).toBe(false);
      expect(none.changed).toBe(0);
      expect(none.branch).toBeNull();
    } finally {
      rmSync(plain, { recursive: true, force: true });
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("readProjectGitState：没有上游的分支用不在远程上的提交数当「未推送」；本地无远程不虚报", async () => {
  const calls: string[][] = [];
  const fake = (status: string, remotes: string, count: string) => async (args: string[]) => {
    calls.push(args);
    if (args.includes("status")) return { stdout: status, exitCode: 0 };
    if (args.includes("remote")) return { stdout: remotes, exitCode: 0 };
    return { stdout: count, exitCode: 0 };
  };
  const withRemote = await readProjectGitState("/x", fake("## feature\n", "origin\n", "4\n"));
  expect(withRemote).toMatchObject({ repo: true, branch: "feature", ahead: 4 });
  expect(calls.some((c) => c.includes("rev-list"))).toBe(true);

  calls.length = 0;
  const noRemote = await readProjectGitState("/x", fake("## feature\n", "", "4\n"));
  expect(noRemote).toMatchObject({ repo: true, branch: "feature", ahead: 0 });
  expect(calls.some((c) => c.includes("rev-list"))).toBe(false);

  // 不是 git 仓库：git status 非零退出
  const bad = await readProjectGitState("/x", async () => ({ stdout: "", exitCode: 128 }));
  expect(bad.repo).toBe(false);
});

test("缓存：TTL 内直接复用、并发合并成一次读、过期后重读", async () => {
  let now = 1_000;
  let reads = 0;
  let release: (() => void) | null = null;
  const cache = createProjectGitStateCache({
    ttlMs: 6_000,
    now: () => now,
    read: async () => {
      reads++;
      if (!release) await new Promise<void>((resolve) => (release = resolve));
      return { repo: true, branch: "main", upstream: null, changed: 0, staged: 0, unstaged: 0, untracked: 0, ahead: 0, behind: 0, checked_at: "x" };
    },
  });
  const p1 = cache.get("/repo");
  const p2 = cache.get("/repo");
  release!();
  const [a, b] = await Promise.all([p1, p2]);
  expect(a).toBe(b);
  expect(reads).toBe(1);
  await cache.get("/repo");
  expect(reads).toBe(1);
  now += 6_001;
  await cache.get("/repo");
  expect(reads).toBe(2);
});
