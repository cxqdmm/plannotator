import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPhonebook } from "./butler-phonebook";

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
});
