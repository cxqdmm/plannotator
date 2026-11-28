/**
 * Windows 终端的命令拼装（owner 2026-11-28「复制的命令 Windows 终端打不开」）：
 * 「在终端打开/复制 attach 命令」给出的命令要在**守护进程同机**的终端里跑——
 * win32 出 cmd / PowerShell 语法（cd /d、set "NAME=value"、双引号），其余平台
 * 维持原来的 POSIX sh 语法。POSIX 侧的引号/拼装仍在各 launch 模块里。
 */

/** cmd 的双引号包裹（cmd 没有转义内层双引号的正道，翻倍是惯例写法）。 */
export function cmdQuote(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/** cmd 的顺序链（每段独立成句，&& 只在前一段成功时继续）。 */
export function cmdChain(...parts: string[]): string {
  return parts.filter(Boolean).join(" && ");
}

/** cmd 的环境变量赋值（set "NAME=value"：引号住整段，值里的空格与 & 才安全）。 */
export function cmdSet(name: string, value: string): string {
  return `set "${name}=${value}"`;
}

/**
 * 「等收件箱进程结束再接管」的 Windows 版（POSIX 版是 `while kill -0 …`）：
 * 一段 PowerShell——等待 pid 消失，设好环境，再跑会话命令。外层双引号给 cmd，
 * 内层单引号给 PowerShell（sets 里的值由本函数转义；`run` 由调用方给 PowerShell
 * 语法，本函数不再加工）。
 */
export function psHandoffCommand(folder: string, pid: number, sets: readonly (readonly [string, string])[], run: string): string {
  const psSets = sets.map(([name, value]) => `$env:${name}='${value.replace(/'/g, "''")}'`).join("; ");
  const psFolder = folder.replace(/'/g, "''");
  return `powershell -NoProfile -Command "Set-Location -Path '${psFolder}'; while (Get-Process -Id ${pid} -ErrorAction SilentlyContinue) { Start-Sleep -Milliseconds 200 }; ${psSets}${psSets ? "; " : ""}${run}"`;
}
