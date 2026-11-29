/**
 * 在本机开一个终端窗口跑一条命令（owner 2026-11-29「mac 和 windows 的兼容处理」）：
 * 运行线「在 Terminal 中打开」与工坊会话详情「在终端打开」共用。
 * 平台分叉（跨平台规范：Windows + macOS 都要，带回退）：
 *  - darwin：Terminal.app（osascript `on run argv`——命令是参数，永不拼进脚本正文）。
 *  - win32：直接 spawn 一个 PowerShell 窗口（detached + windowsHide:false；Win11 默认
 *    终端是 Windows Terminal 时落进 WT）。命令串本是 PowerShell 语法（inbox-launch-windows
 *    的产物），cmd/Git Bash 贴不了——开了窗口就不存在这个问题。`-NoExit`：交互会话
 *    退出后窗口留着，看得见报错。窗口进程不归收件箱管（永不退），起好即回报。
 *  - 其余平台：unsupported，调用方退回「复制命令」。
 * 决策与执行分离：argv 是纯函数；进程执行可注入（测试不真开窗口）。
 */
import { execFile, spawn } from "node:child_process";

export type TerminalOpenOutcome = { ok: true } | { ok: false; reason: "unsupported" | "failed"; detail?: string };

/** 等退出码的执行器（darwin 的 osascript 走它；测试注入假件）。 */
export type TerminalRunner = (file: string, args: string[], opts: { timeoutMs?: number }) => Promise<{ exitCode: number; stdout: string; stderr: string }>;

/** 平台 → 开窗命令行。null = 这台机器没有「在终端打开」。 */
export function terminalOpenArgv(command: string, platform: NodeJS.Platform = process.platform): { file: string; args: string[] } | null {
  if (platform === "darwin") {
    const script = ["on run argv", 'tell application "Terminal"', "activate", "do script (item 1 of argv)", "end tell", "end run"];
    return { file: "osascript", args: [...script.flatMap((line) => ["-e", line]), command] };
  }
  if (platform === "win32") {
    return { file: "powershell.exe", args: ["-NoProfile", "-NoExit", "-Command", command] };
  }
  return null;
}

const defaultRunner: TerminalRunner = (file, args, opts) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: opts.timeoutMs ?? 15_000, maxBuffer: 1 << 20, windowsHide: true }, (err, stdout, stderr) => {
      if (err && typeof (err as NodeJS.ErrnoException).code !== "string") return reject(err);
      // 非零退出不是异常：交给调用方按 exitCode 读 stderr。
      resolve({ exitCode: err ? ((err as NodeJS.ErrnoException).code as unknown as number) || 1 : 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
    });
  });

export async function openTerminalForCommand(command: string, opts: { platform?: NodeJS.Platform; runner?: TerminalRunner } = {}): Promise<TerminalOpenOutcome> {
  const platform = opts.platform ?? process.platform;
  const argv = terminalOpenArgv(command, platform);
  if (!argv) return { ok: false, reason: "unsupported" };
  if (platform === "win32" && !opts.runner) {
    // 真开窗：detached + 不收 stdout（交互窗永远不退，等不得）。'error' 之外，
    // 'spawn' 事件 = 进程起好了（Node ≥15.7 / Bun 都有）。
    return await new Promise<TerminalOpenOutcome>((resolve) => {
      try {
        const child = spawn(argv.file, argv.args, { detached: true, stdio: "ignore", windowsHide: false });
        child.once("error", (err) => resolve({ ok: false, reason: "failed", detail: String(err).slice(0, 200) }));
        child.once("spawn", () => {
          child.unref();
          resolve({ ok: true });
        });
      } catch (err) {
        resolve({ ok: false, reason: "failed", detail: String(err).slice(0, 200) });
      }
    });
  }
  const runner = opts.runner ?? defaultRunner;
  const result = await runner(argv.file, argv.args, { timeoutMs: 15_000 });
  if (result.exitCode !== 0) return { ok: false, reason: "failed", detail: (result.stderr || result.stdout).trim().slice(0, 200) || "没有等到退出码 0。" };
  return { ok: true };
}
