/**
 * 需求个性化面板（纯 HTML 方案）的存储与路由契约：
 * 注册/校验/版本历史/移除/惰性回收/路由（面板薄壳、动作桥、清单、旧版 A2UI 升级提示）。
 * 模块级测试（不打大文件）；临时目录沙箱，不碰真实 ~/.plannotator。
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRequirementPanels, validatePanelDocument } from "./requirement-panels";

let root = "";
let existing = new Set<string>();
const said: { id: string; note: string }[] = [];
let panels: ReturnType<typeof createRequirementPanels> | null = null;

/** 合法面板：一段自包含 HTML（内联样式 + 数据字面量 + 动作按钮）。 */
const goodHtml = (title: string): string =>
  `<style>.kpi{font-size:20px;font-weight:600}</style><h2>${title}</h2><p class="kpi">直辖达成：**76.2%**</p>` +
  `<button data-action="mark_done" data-message="标记已处理">标记已处理</button>`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plannotator-panels-"));
  existing = new Set(["req_a"]);
  said.length = 0;
  panels = createRequirementPanels({
    dir: join(root, "requirements"),
    exists: (id) => existing.has(id),
    say: (id, note) => said.push({ id, note }),
  });
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("validatePanelDocument", () => {
  test("合法 HTML 过：片段原样保留，summary 去空白", () => {
    const out = validatePanelDocument({ requirement: "req_a", html: goodHtml("客户看板"), summary: "  客户看板 " });
    expect(out.html).toBe(goodHtml("客户看板"));
    expect(out.summary).toBe("客户看板");
  });
  test("非字符串 / 空片段 / 超上限：各拒一回", () => {
    const bad = (html: unknown): string => {
      try {
        validatePanelDocument({ requirement: "req_a", html, summary: "" });
        return "passed";
      } catch (error) {
        return (error as { message: string }).message;
      }
    };
    expect(bad(undefined)).toContain("non-empty HTML fragment");
    expect(bad("   ")).toContain("non-empty HTML fragment");
    expect(bad("x".repeat(256 * 1024 + 1))).toContain("at most");
  });
});

describe("存储生命周期", () => {
  test("注册 → 文件落地 + say 一行；重复注册升版本、旧版进历史", () => {
    const first = panels!.register({ requirement: "req_a", html: goodHtml("v1"), summary: "第一版" });
    expect(first.version).toBe(1);
    expect(first.html).toContain("v1");
    const second = panels!.register({ requirement: "req_a", html: goodHtml("v2"), summary: "第二版" });
    expect(second.version).toBe(2);
    const files = readdirSync(join(root, "requirements", "panels"));
    expect(files).toContain("req_a.json");
    expect(files).toContain("req_a.v1.json");
    expect(panels!.current("req_a")?.summary).toBe("第二版");
    expect(said.length).toBe(2);
    expect(said[1]!.note).toContain("v2");
  });
  test("需求不存在拒注册；移除摘当前文件（历史保留）", () => {
    try {
      panels!.register({ requirement: "req_gone", html: goodHtml("t") });
      throw new Error("passed");
    } catch (error) {
      expect((error as { message: string }).message).toContain("no requirement");
    }
    panels!.register({ requirement: "req_a", html: goodHtml("v1") });
    panels!.register({ requirement: "req_a", html: goodHtml("v2") });
    panels!.remove("req_a");
    expect(panels!.current("req_a")).toBeNull();
    expect(existsSync(join(root, "requirements", "panels", "req_a.v1.json"))).toBe(true);
    expect(existsSync(join(root, "requirements", "panels", "req_a.json"))).toBe(false);
  });
  test("清单 + 惰性回收：需求没了文件顺手清", () => {
    panels!.register({ requirement: "req_a", html: goodHtml("t") });
    expect(Object.keys(panels!.list())).toEqual(["req_a"]);
    existing.delete("req_a");
    expect(panels!.list()).toEqual({});
    expect(existsSync(join(root, "requirements", "panels", "req_a.json"))).toBe(false);
  });
  test("版本历史上限 10：第 12 版注册后最老的被剪（11 版时恰好 10 份不剪）", () => {
    for (let index = 1; index <= 11; index += 1) panels!.register({ requirement: "req_a", html: goodHtml(`v${index}`) });
    expect(readdirSync(join(root, "requirements", "panels")).filter((name) => name.includes(".v")).length).toBe(10);
    panels!.register({ requirement: "req_a", html: goodHtml("v12") });
    const history = readdirSync(join(root, "requirements", "panels")).filter((name) => name.includes(".v"));
    expect(history.length).toBe(10);
    expect(history).not.toContain("req_a.v1.json");
    expect(history).toContain("req_a.v11.json");
  });
});

describe("路由", () => {
  const get = async (path: string): Promise<Response | null> =>
    panels!.route(new Request(`http://127.0.0.1${path}`, { method: "GET" }), new URL(`http://127.0.0.1${path}`));

  test("无面板 404；有面板：薄壳包住 HTML、动作桥注入、CSP 关外联", async () => {
    const missing = await get("/api/requirements/req_a/panel");
    expect(missing?.status).toBe(404);
    panels!.register({ requirement: "req_a", html: goodHtml("客户看板"), summary: "看板" });

    const page = await get("/api/requirements/req_a/panel");
    const html = await page?.text();
    expect(page?.headers.get("content-security-policy")).toContain("connect-src 'none'");
    // 厂长的 HTML 原样在页面里；动作桥就位且需求 id 已注入。
    expect(html).toContain("客户看板");
    expect(html).toContain('data-action="mark_done"');
    expect(html).toContain("panel-action");
    // 回归（owner 2026-12-31「面板按钮点了没反应」）：需求 id 必须是裸 JS 字面量
    // `requirement: "req_a"`——曾被单引号包着 JSON.stringify 注入成 '"req_a"'，
    // 父窗按 ^req_[A-Za-z0-9]+$ 校验不过，消息静默丢弃。
    expect(html).toContain('requirement: "req_a"');
    expect(html).not.toContain("requirement: '\"req_a\"'");

    const list = await get("/api/requirements/panels");
    const body = (await list?.json()) as { panels: Record<string, { version: number }> };
    expect(body.panels["req_a"]?.version).toBe(1);
  });
  test("旧版 A2UI 文档：panel 页渲染升级提示（含重做指引），不是崩", async () => {
    const dir = join(root, "requirements", "panels");
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    const legacy = { v: 1, requirement: "req_a", version: 2, generatedAt: "", generatedBy: "管家", summary: "旧看板", schema: [], contract: { sources: [] } };
    writeFileSync(join(dir, "req_a.json"), JSON.stringify(legacy, null, 1));
    expect(panels!.current("req_a")?.version).toBe(2);
    const page = await get("/api/requirements/req_a/panel");
    const html = await page?.text();
    expect(page?.status).toBe(200);
    expect(html).toContain("旧版");
    expect(html).toContain("重做面板");
  });
});
