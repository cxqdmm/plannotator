import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPhonebook, syncPhonebookSessions } from "./butler-phonebook";

let dir = "";

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "butler-phonebook-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("管家电话簿（owner 2026-11-30：项目=人，会话id=号码）", () => {
  test("登记新项目：同名同路径 upsert，不产生重复户口", () => {
    const pb = createPhonebook({ dir });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    expect(pb.list()).toHaveLength(1);
    expect(pb.list()[0]).toMatchObject({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
  });

  test("按路径查号：路径归一（大小写/斜杠方向不敏感，Windows 路径现实）", () => {
    const pb = createPhonebook({ dir });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    const found = pb.resolve("c:/product/owl-pet");
    expect(found?.name).toBe("猫头鹰桌宠");
    expect(pb.resolve("C:\\product\\不存在")).toBeNull();
  });

  test("新登记的默认运营商取全局引擎（owner 2026-12-04 US 6 注入），未注入走 claude-code", () => {
    const pb = createPhonebook({ dir, defaultEngine: () => "opencode" });
    const entry = pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    expect(entry.engine).toBe("opencode");
    const plain = createPhonebook({ dir: dir + "-plain" });
    expect(plain.register({ name: "另一家", path: "C:\\product\\other" }).engine).toBe("claude-code");
  });

  test("记号码：setSession 写运营商+会话id，读回一致", () => {
    const pb = createPhonebook({ dir });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    pb.setSession("C:\\product\\owl-pet", { engine: "claude-code", sessionId: "ses_abc" });
    const entry = pb.resolve("C:\\product\\owl-pet");
    expect(entry?.engine).toBe("claude-code");
    expect(entry?.sessionId).toBe("ses_abc");
  });

  test("换运营商=换号：旧号作废入历史，新运营商重开", () => {
    const pb = createPhonebook({ dir });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    pb.setSession("C:\\product\\owl-pet", { engine: "claude-code", sessionId: "ses_claude_1" });
    pb.setSession("C:\\product\\owl-pet", { engine: "opencode", sessionId: "ses_oc_1" });
    const entry = pb.resolve("C:\\product\\owl-pet");
    expect(entry?.engine).toBe("opencode");
    expect(entry?.sessionId).toBe("ses_oc_1");
    expect(entry?.history).toContain("ses_claude_1");
  });

  test("跨重启持久：重新打开电话簿，号码还在", () => {
    const first = createPhonebook({ dir });
    first.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    first.setSession("C:\\product\\owl-pet", { engine: "claude-code", sessionId: "ses_abc" });
    const second = createPhonebook({ dir });
    const entry = second.resolve("C:\\product\\owl-pet");
    expect(entry?.sessionId).toBe("ses_abc");
  });

  test("未登记的项目查号 = null（管家该派人）", () => {
    const pb = createPhonebook({ dir });
    expect(pb.resolve("C:\\product\\无人")).toBeNull();
  });

  test("电话簿落盘为 JSON（可读、结构化）", () => {
    const pb = createPhonebook({ dir });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    expect(readFileSync(join(dir, "phonebook.json"), "utf8")).toContain("猫头鹰桌宠");
  });

  test("号码落账幂等：同号同步两次不重写文件（mtime 不动）", () => {
    const pb = createPhonebook({ dir });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    syncPhonebookSessions(pb, [{ session: "ses_owl", host: "claude-code", root: "C:/product/owl-pet" }]);
    const before = statSync(join(dir, "phonebook.json")).mtimeMs;
    const entries = pb.list();
    syncPhonebookSessions(pb, [{ session: "ses_owl", host: "claude-code", root: "C:/product/owl-pet" }]);
    expect(pb.list()).toEqual(entries);
    expect(statSync(join(dir, "phonebook.json")).mtimeMs).toBe(before);
  });
});

describe("号码落账（owner spec 管家电话簿 US 11「号码永远是活的」）", () => {
  test("活会话 root 命中户口才记号；未登记的 root 不自动开户", () => {
    const pb = createPhonebook({ dir });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    syncPhonebookSessions(pb, [
      { session: "ses_owl", host: "opencode", root: "C:/product/owl-pet" },
      { session: "ses_stranger", host: "claude-code", root: "C:/product/unknown" },
    ]);
    const entry = pb.resolve("C:\\product\\owl-pet");
    expect(entry?.sessionId).toBe("ses_owl");
    expect(entry?.engine).toBe("opencode");
    expect(pb.resolve("C:/product/unknown")).toBeNull();
  });

  test("同户口换号：旧号入历史；同 root 多会话取最新起的那个", () => {
    const pb = createPhonebook({ dir });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    syncPhonebookSessions(pb, [{ session: "ses_old", host: "claude-code", root: "C:/product/owl-pet", startedAt: 100 }]);
    syncPhonebookSessions(pb, [
      { session: "ses_a", host: "claude-code", root: "C:/product/owl-pet", startedAt: 200 },
      { session: "ses_b", host: "claude-code", root: "C:/product/owl-pet", startedAt: 300 },
    ]);
    const entry = pb.resolve("C:\\product\\owl-pet");
    expect(entry?.sessionId).toBe("ses_b");
    expect(entry?.history).toContain("ses_old");
    expect(entry?.history).not.toContain("ses_a");
  });

  test("不认识的 host（codex 等）不动户口", () => {
    const pb = createPhonebook({ dir });
    pb.register({ name: "猫头鹰桌宠", path: "C:\\product\\owl-pet" });
    syncPhonebookSessions(pb, [{ session: "ses_cx", host: "codex", root: "C:/product/owl-pet" }]);
    expect(pb.resolve("C:\\product\\owl-pet")?.sessionId).toBeNull();
  });
});
