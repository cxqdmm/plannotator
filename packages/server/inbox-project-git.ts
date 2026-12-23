/**
 * 项目的轻量 git 状态（owner 2026-12-23「我并不知道一个项目当前的项目情况」）：
 * 给项目名旁的一眼提示用——工作区有没有未提交的改动、有没有没推送的提交（以及落后几个）。
 * 只读、廉价、共享缓存；详细差异留给代码评审（Reviews）。
 *
 * 一次 `git --no-optional-locks status --porcelain=v1 --branch --untracked-files=normal`：
 * 表头 `## branch...upstream [ahead N, behind M]` 给分支/上游/领先落后，其余行按 X/Y 状态位
 * 计数（`??` 未跟踪，X 非空已暂存，Y 非空未暂存）。分支没有上游（或上游 [gone]）时，
 * 「未推送」改数 `git rev-list --count HEAD --not --remotes`（不在任何远程分支上的提交）。
 * 失败（不是 git 仓库、git 不在、超时）一律回 `{ repo: false, … }`，从不让读取失败冒到路由。
 */

import type { InboxProjectGitState } from "@plannotator/core/inbox-types";
import { runtime } from "./git";

/** 一条 git 命令最多跑这么久；超时按失败回 repo:false。 */
export const PROJECT_GIT_TIMEOUT_MS = 4_000;
/** 同一项目根的状态缓存毫秒数：秒级新鲜，又不至于每次开弹框都起 git。 */
export const PROJECT_GIT_TTL_MS = 6_000;

const EMPTY: Omit<InboxProjectGitState, "checked_at"> = {
  repo: false,
  branch: null,
  upstream: null,
  changed: 0,
  staged: 0,
  unstaged: 0,
  untracked: 0,
  ahead: 0,
  behind: 0,
};

/** 解析 `git status --porcelain=v1 --branch` 的 stdout（纯函数，便于测试）。 */
export function parseGitStatus(stdout: string): Omit<InboxProjectGitState, "checked_at"> {
  const state = { ...EMPTY, repo: true };
  let headerSeen = false;
  for (const line of stdout.split(/\r?\n/)) {
    if (!line) continue;
    if (!headerSeen && line.startsWith("## ")) {
      headerSeen = true;
      const head = line.slice(3).trim();
      if (head.startsWith("No commits yet on ")) {
        state.branch = head.slice("No commits yet on ".length).trim() || null;
        continue;
      }
      if (head.startsWith("HEAD (no branch)")) {
        state.branch = null;
        continue;
      }
      const dots = head.indexOf("...");
      if (dots === -1) {
        state.branch = head || null;
        continue;
      }
      state.branch = head.slice(0, dots).trim() || null;
      let rest = head.slice(dots + 3);
      const bracket = rest.lastIndexOf(" [");
      if (bracket !== -1 && rest.endsWith("]")) {
        const note = rest.slice(bracket + 2, -1);
        rest = rest.slice(0, bracket);
        const ahead = /ahead (\d+)/.exec(note);
        const behind = /behind (\d+)/.exec(note);
        if (ahead) state.ahead = Number(ahead[1]);
        if (behind) state.behind = Number(behind[1]);
      }
      state.upstream = rest.trim() || null;
      continue;
    }
    headerSeen = true;
    if (line.startsWith("!! ")) continue;
    if (line.startsWith("?? ")) {
      state.untracked++;
      state.changed++;
      continue;
    }
    const x = line[0] ?? " ";
    const y = line[1] ?? " ";
    if (x !== " ") state.staged++;
    if (y !== " ") state.unstaged++;
    state.changed++;
  }
  return state;
}

type RunGit = (
  args: string[],
  options: { cwd: string; timeoutMs: number; interaction: "forbid" },
) => Promise<{ stdout: string; exitCode: number }>;

const defaultRun: RunGit = (args, options) => runtime.runGit(args, options);

/** 读一个项目根目录的 git 状态；任何失败都回 repo:false（不抛）。 */
export async function readProjectGitState(root: string, run: RunGit = defaultRun): Promise<InboxProjectGitState> {
  const checked_at = new Date().toISOString();
  const none: InboxProjectGitState = { ...EMPTY, checked_at };
  try {
    const status = await run(
      ["--no-optional-locks", "status", "--porcelain=v1", "--branch", "--untracked-files=normal"],
      { cwd: root, timeoutMs: PROJECT_GIT_TIMEOUT_MS, interaction: "forbid" },
    );
    if (status.exitCode !== 0) return none;
    const parsed = parseGitStatus(status.stdout);
    if (!parsed.repo) return none;
    // 没有上游（或上游没了）：仍给「未推送」一个数——数不在任何远程分支上的提交。
    // 先确认有远程：一个本地仓库没有远程时，`--not --remotes` 会把全部提交都算成「未推送」。
    const header = status.stdout.split(/\r?\n/).find((line) => line.startsWith("## ")) ?? "";
    if (!header.includes("...") || /\[gone\]/.test(header)) {
      const remotes = await run(["--no-optional-locks", "remote"], { cwd: root, timeoutMs: PROJECT_GIT_TIMEOUT_MS, interaction: "forbid" });
      if (remotes.exitCode === 0 && remotes.stdout.trim()) {
        const count = await run(
          ["--no-optional-locks", "rev-list", "--count", "HEAD", "--not", "--remotes"],
          { cwd: root, timeoutMs: PROJECT_GIT_TIMEOUT_MS, interaction: "forbid" },
        );
        if (count.exitCode === 0) {
          const n = Number.parseInt(count.stdout.trim(), 10);
          if (Number.isFinite(n) && n > 0) parsed.ahead = n;
        }
      }
    }
    return { ...parsed, checked_at };
  } catch {
    return none;
  }
}

export interface ProjectGitStateCache {
  /** 该根目录的状态（缓存新鲜就直接用；否则现在读，同一根目录的并发读取合并成一次）。 */
  get(root: string): Promise<InboxProjectGitState>;
}

export function createProjectGitStateCache(
  options: {
    ttlMs?: number;
    now?: () => number;
    read?: (root: string) => Promise<InboxProjectGitState>;
    max?: number;
  } = {},
): ProjectGitStateCache {
  const ttlMs = options.ttlMs ?? PROJECT_GIT_TTL_MS;
  const now = options.now ?? Date.now;
  const read = options.read ?? ((root: string) => readProjectGitState(root));
  const max = Math.max(1, options.max ?? 64);
  const entries = new Map<string, { state: InboxProjectGitState; at: number }>();
  const pending = new Map<string, Promise<InboxProjectGitState>>();
  return {
    get(root: string) {
      const hit = entries.get(root);
      if (hit && now() - hit.at < ttlMs) return Promise.resolve(hit.state);
      const inflight = pending.get(root);
      if (inflight) return inflight;
      const p = read(root)
        .then((state) => {
          entries.delete(root);
          entries.set(root, { state, at: now() });
          while (entries.size > max) entries.delete(entries.keys().next().value!);
          return state;
        })
        .finally(() => {
          pending.delete(root);
        });
      pending.set(root, p);
      return p;
    },
  };
}
