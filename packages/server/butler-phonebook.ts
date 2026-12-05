/**
 * 管家电话簿（owner 2026-11-30「项目=人，会话id=号码，管家把人和号码都记下来」）：
 * 项目登记的唯一本体——项目名 + 工作路径（唯一键）+ 运营商 + 当前会话 id。
 * 按路径归一（Windows 现实：大小写/斜杠方向不敏感）；落盘私有文件（0600，同审批记录先例）。
 * 寻址/换运营商的语义在消费方（butler-actions），这里只管登记簿本身。
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type SessionEngine = "claude-code" | "opencode";

export interface PhonebookEntry {
  name: string;
  path: string;
  engine: SessionEngine;
  /** 当前活号码；null = 该项目还没派人（或刚换运营商待重开）。 */
  sessionId: string | null;
  /** 作废的旧号码（换运营商/自愈重建时留档），最新的在后。 */
  history: string[];
}

interface PhonebookFile {
  v: 1;
  entries: PhonebookEntry[];
}

const normalizePath = (path: string): string => path.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

export interface ButlerPhonebookOptions {
  dir: string;
  /** 新登记号码的默认运营商（owner 2026-12-04 spec 管家电话簿 US 6）：全局会话引擎，现读现用。
   *  缺了走 claude-code（与旧默认一致）。 */
  defaultEngine?: () => SessionEngine;
}

export function createPhonebook(options: ButlerPhonebookOptions) {
  const phonePath = join(options.dir, "phonebook.json");

  const load = (): PhonebookFile => {
    try {
      const parsed = JSON.parse(readFileSync(phonePath, "utf8")) as Partial<PhonebookFile>;
      if (Array.isArray(parsed.entries)) return { v: 1, entries: parsed.entries as PhonebookEntry[] };
    } catch {
      // No phonebook yet: a first attach.
    }
    return { v: 1, entries: [] };
  };

  let file = load();

  const save = (): void => {
    try {
      if (!existsSync(options.dir)) mkdirSync(options.dir, { recursive: true, mode: 0o700 });
      writeFileSync(phonePath, `${JSON.stringify({ v: 1 as const, entries: file.entries }, null, 2)}\n`, { mode: 0o600 });
    } catch {
      // 写不掉不抛（登记簿丢了可以重生）；调用方按返回值感知。
    }
  };

  const findByPath = (path: string): PhonebookEntry | null =>
    file.entries.find((entry) => normalizePath(entry.path) === normalizePath(path)) ?? null;

  return {
    /** 登记（upsert by path）：已有同路径项目则只更新名字。 */
    register(input: { name: string; path: string }): PhonebookEntry {
      const name = input.name.trim();
      const path = input.path.trim();
      const existing = findByPath(path);
      if (existing) {
        if (name && name !== existing.name) existing.name = name;
        save();
        return existing;
      }
      const entry: PhonebookEntry = { name: name || path, path, engine: options.defaultEngine?.() ?? "claude-code", sessionId: null, history: [] };
      file.entries.push(entry);
      save();
      return entry;
    },

    /** 按路径查号（路径归一）；null = 该项目没登记或没派人。 */
    resolve(path: string): PhonebookEntry | null {
      return findByPath(path);
    },

    /** 记号码/换运营商：引擎不符时旧号入历史（作废留档），新号覆盖。同值幂等（不重写落盘）。 */
    setSession(
      path: string,
      input: { engine: SessionEngine; sessionId: string },
    ): PhonebookEntry | null {
      const entry = findByPath(path);
      if (!entry) return null;
      if (entry.engine === input.engine && entry.sessionId === input.sessionId) return entry;
      if (entry.engine !== input.engine || entry.sessionId !== input.sessionId) {
        if (entry.sessionId) entry.history.push(entry.sessionId);
        if (entry.history.length > 5) entry.history.splice(0, entry.history.length - 5);
      }
      entry.engine = input.engine;
      entry.sessionId = input.sessionId;
      save();
      return entry;
    },

    list(): PhonebookEntry[] {
      return [...file.entries];
    },
  };
}

/** 号码落账（owner spec 管家电话簿 US 11「号码永远是活的」）：活会话的 root 命中已登记
 *  的户口才记号（engine = 会话的 host）——未登记的 root 不自动开户（登记是主人对话里的
 *  决定，US 2）；host 不在两家运营商之列（codex 等）不动户口。同一户口撞上多个会话时，
 *  按 startedAt 升序逐个记，最新的活号留在簿上。轮询侧反复调用安全（同值幂等不写盘）。 */
export function syncPhonebookSessions(
  phonebook: ButlerPhonebook,
  sessions: readonly { session: string; host: string; root: string | null; startedAt?: number }[],
): void {
  const known: SessionEngine[] = ["claude-code", "opencode"];
  const byRoot = new Map<string, { session: string; host: string; startedAt: number }[]>();
  for (const s of sessions) {
    if (!s.root) continue;
    const bucket = byRoot.get(s.root) ?? [];
    bucket.push({ session: s.session, host: s.host, startedAt: s.startedAt ?? 0 });
    byRoot.set(s.root, bucket);
  }
  for (const [root, bucket] of byRoot) {
    if (!phonebook.resolve(root)) continue;
    const ordered = bucket.sort((a, b) => a.startedAt - b.startedAt);
    const newest = ordered.at(-1)!;
    if (!known.includes(newest.host as SessionEngine)) continue;
    phonebook.setSession(root, { engine: newest.host as SessionEngine, sessionId: newest.session });
  }
}

export type ButlerPhonebook = ReturnType<typeof createPhonebook>;
