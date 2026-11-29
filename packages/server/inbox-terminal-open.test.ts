import { describe, expect, test } from "bun:test";
import { openTerminalForCommand, terminalOpenArgv } from "./inbox-terminal-open";

describe("终端开窗（owner 2026-11-29「mac 和 windows 的兼容处理」）", () => {
  test("win32：PowerShell 窗口跑命令（-NoExit 留窗看得见报错）", () => {
    const argv = terminalOpenArgv(`Set-Location -LiteralPath 'C:\\w'; if ($?) { claude attach '3a46c915' }`, "win32");
    expect(argv).toEqual({ file: "powershell.exe", args: ["-NoProfile", "-NoExit", "-Command", `Set-Location -LiteralPath 'C:\\w'; if ($?) { claude attach '3a46c915' }`] });
  });

  test("darwin：osascript `on run argv`——命令是最后一个参数，不进脚本正文", () => {
    const argv = terminalOpenArgv("claude --resume 'x'", "darwin")!;
    expect(argv.file).toBe("osascript");
    expect(argv.args.slice(0, -1)).toEqual([
      "-e", "on run argv",
      "-e", 'tell application "Terminal"',
      "-e", "activate",
      "-e", "do script (item 1 of argv)",
      "-e", "end tell",
      "-e", "end run",
    ]);
    expect(argv.args.at(-1)).toBe("claude --resume 'x'");
  });

  test("其余平台：没有开窗命令行（调用方退回复制）", () => {
    expect(terminalOpenArgv("claude --resume 'x'", "linux")).toBeNull();
  });

  test("darwin 执行：注入 runner，非零退出 → failed 带 stderr", async () => {
    const calls: { file: string; args: string[] }[] = [];
    const bad: Parameters<typeof openTerminalForCommand>[1] = {
      platform: "darwin",
      runner: async (file, args) => {
        calls.push({ file, args });
        return { exitCode: 1, stdout: "", stderr: "script error" };
      },
    };
    const outcome = await openTerminalForCommand("claude --resume 'x'", bad);
    expect(outcome).toEqual({ ok: false, reason: "failed", detail: "script error" });
    expect(calls[0]!.file).toBe("osascript");
  });

  test("darwin 执行：零退出 → ok；linux → unsupported（不开进程）", async () => {
    let ran = 0;
    const good = await openTerminalForCommand("c", { platform: "darwin", runner: async () => ({ exitCode: 0, stdout: "", stderr: "" }) });
    expect(good).toEqual({ ok: true });
    const off = await openTerminalForCommand("c", {
      platform: "linux",
      runner: async () => {
        ran += 1;
        return { exitCode: 0, stdout: "", stderr: "" };
      },
    });
    expect(off).toEqual({ ok: false, reason: "unsupported" });
    expect(ran).toBe(0);
  });
});
