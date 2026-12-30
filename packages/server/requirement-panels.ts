/**
 * 需求个性化面板（pluginize/factory-2026-12 分支，owner 2026-12-31 拍板纯 HTML）：
 * 管家按技能为每张需求卡生成一段自包含 HTML——表现力不受组件目录限制，数据烤成
 * 字面量。早期试过 A2UI 协议（basic catalog 18 组件），owner 实测表现力不足退役
 * （「A2UI 的表现力不足……改成纯 html 方案来生成」，2026-12-31）。
 *
 * 分工（文件 = 内容、事件 = 索引）：
 *   <dataDir>/requirements/panels/<req>.json + .v<N>.json 历史留 10 版；
 *   注册/移除经 store.say 落一行进展（不把几十 KB HTML 灌进事件流）。
 *
 * 页面（panelPage）：服务端薄壳包住厂长的 HTML——meta charset/viewport + 极简默认样式 +
 * 动作桥脚本（点击 [data-action] → postMessage 给工厂弹框 → 热线消息让厂长重做）。
 * 沙箱：iframe 无 allow-same-origin（opaque origin）+ CSP default-src 'none'
 * （只放内联脚本/样式、外链图片），面板是快照，不 fetch 不外联脚本。
 *
 * 本模块只答路由（GET panel 页 / 面板清单），与 requirements.ts 的存储互不侵入；
 * 管家动作 register-panel / remove-panel（inbox-butler-actions.ts）调 register()/remove()。
 * 归档不删（砖块随卡进仓库自然没了入口）；需求删除靠 list() 的惰性回收。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export interface PanelDocument {
  /** v2 = 纯 HTML 面板；v1 是已退役的 A2UI schema 文档（只在旧文件里，读取时给升级提示）。 */
  v: 2;
  requirement: string;
  version: number;
  generatedAt: string;
  generatedBy: string;
  summary: string;
  html: string;
}

/** 面板清单里每张卡的引用（工厂砖块判断「面板」胶囊亮不亮）。 */
export interface PanelRef {
  requirement: string;
  version: number;
  summary: string;
  generatedAt: string;
}

/** 保留的历史版本数；超出剪最老（面板可再生，不需要无限历史）。 */
const PANEL_VERSIONS_KEEP = 10;
/** HTML 大小上限：防管家把整本书塞进一段面板。 */
const PANEL_HTML_MAX_BYTES = 256 * 1024;
/** 面板页 CSP：内联脚本/样式放行（厂长的界面与动作桥都内联），其余全关——快照不外联。 */
const PANEL_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: https: http:; font-src data: https: http:; connect-src 'none'; base-uri 'none'; form-action 'none'";

export class RequirementPanelError extends Error {
  constructor(public code: "not_found" | "validation_error" | "not_saved", message: string, public field?: string) {
    super(message);
  }
}

/**
 * 校验一份面板文档（register 前调）。HTML 面板没有协议 schema 可查——能查的只有
 * 形状：非空字符串、不超上限。内容交浏览器（容错渲染）与沙箱/CSP 兜底。
 */
export function validatePanelDocument(input: { requirement: string; html: unknown; summary: unknown }): { html: string; summary: string } {
  const fail = (message: string, field: string): RequirementPanelError => new RequirementPanelError("validation_error", message, field);
  if (typeof input.html !== "string" || !input.html.trim()) {
    throw fail("html: a non-empty HTML fragment (inline <style> allowed, data baked in as literal values).", "html");
  }
  if (input.html.length > PANEL_HTML_MAX_BYTES) throw fail(`html: at most ${PANEL_HTML_MAX_BYTES / 1024} KB (got ~${Math.round(input.html.length / 1024)} KB).`, "html");
  const summary = typeof input.summary === "string" ? input.summary.trim().slice(0, 120) : "";
  return { html: input.html, summary };
}

export interface RequirementPanelsOptions {
  /** 面板文件根：<dataDir>/requirements（面板落在其下 panels/）。 */
  dir: string;
  /** 需求存在性（list() 的惰性回收用）。 */
  exists: (id: string) => boolean;
  /** 进展一行（面板生成/移除进档案时间线；缺省不记）。 */
  say?: (id: string, note: string, by?: string | null) => void;
}

export interface RequirementPanels {
  /** 管家动作 register-panel 的落点：校验 → 写文件（旧版进历史）→ 进展一行。 */
  register(input: { requirement: string; html: unknown; summary?: unknown; generatedBy?: string }): PanelDocument;
  /** 主人/管家移除：摘当前文件（历史保留，可再生）。 */
  remove(requirement: string): void;
  current(requirement: string): PanelDocument | null;
  /** 全部面板引用（工厂一次取全；顺带做惰性回收）。 */
  list(): Record<string, PanelRef>;
  /** 本模块的路由（挂在 /api/requirements/* 之下，requirements.route 未答时再问这里）。 */
  route(req: Request, url: URL): Promise<Response | null>;
}

/** 动作桥：厂长的 HTML 里 <button data-action="名" data-message="带给厂长的话">，
 *  点击 → postMessage 给父窗（工厂弹框）。REQ 替换为需求 id 的 JSON 字面量。 */
const ACTION_BRIDGE = `<script>
(function () {
  document.addEventListener('click', function (ev) {
    var el = ev.target && ev.target.closest ? ev.target.closest('[data-action]') : null;
    if (!el) return;
    ev.preventDefault();
    var name = el.getAttribute('data-action');
    if (!name) return;
    try {
      window.parent.postMessage({ type: 'panel-action', requirement: '__REQ__', action: { event: { name: name, userMessage: el.getAttribute('data-message') || name } } }, '*');
    } catch (e) { /* 独立打开（无父窗）时点击只在页内，无动作回路。 */ }
  }, true);
})();
</script>`;

/** 面板薄壳：厂长的 HTML 片段包在里面（charset/viewport + 极简默认排版），桥附在尾部。 */
const PANEL_SHELL = (requirement: string, body: string): string =>
  `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">` +
  // 兜底排版 = 工厂主题（奶油纸 + 墨蓝灰，与 butler-panel 技能的 token 同源）：
  // 厂长贴了 token 块时由 .p-root 接管，裸片段也不至于冷灰色跳戏。
  `<style>body{font:14px/1.7 -apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;margin:0;padding:16px;color:#2b3440;background:#fffdf5}*{box-sizing:border-box}</style>` +
  `</head><body>${body}${ACTION_BRIDGE.replace("__REQ__", JSON.stringify(requirement))}</body></html>`;

/** 旧版 A2UI 面板（v1 schema 文档）：协议已退役，页面给可操作的升级提示。 */
const LEGACY_PAGE = (document: PanelDocument): string =>
  `<!doctype html><meta charset="utf-8"><body style="font:14px/1.7 -apple-system,'PingFang SC',sans-serif;padding:32px;color:#333">` +
  `<h3>这是一份旧版（A2UI）面板</h3><p>面板已升级为纯 HTML 方案，这份 v${document.version}` +
  `${document.summary ? `（${document.summary}）` : ""}不再渲染。在厂长热线里说一句「给这张卡重做面板」即可按新方案重新生成。</p>`;

export function createRequirementPanels(options: RequirementPanelsOptions): RequirementPanels {
  const panelsDir = join(options.dir, "panels");

  const fileOf = (requirement: string): string => join(panelsDir, `${requirement}.json`);
  const readCurrent = (requirement: string): PanelDocument | null => {
    try {
      return JSON.parse(readFileSync(fileOf(requirement), "utf8")) as PanelDocument;
    } catch {
      return null;
    }
  };
  const writeJson = (path: string, value: unknown): void => {
    writeFileSync(path, `${JSON.stringify(value, null, 1)}\n`, { mode: 0o600 });
  };

  const register: RequirementPanels["register"] = (input) => {
    if (typeof input.requirement !== "string" || !input.requirement.trim()) {
      throw new RequirementPanelError("validation_error", "requirement: a requirement id.", "requirement");
    }
    const requirement = input.requirement.trim();
    if (!options.exists(requirement)) {
      throw new RequirementPanelError("not_found", `requirement: no requirement ${requirement}.`, "requirement");
    }
    const checked = validatePanelDocument({ requirement, html: input.html, summary: input.summary });
    const previous = readCurrent(requirement);
    const version = (previous?.version ?? 0) + 1;
    const document: PanelDocument = {
      v: 2,
      requirement,
      version,
      generatedAt: new Date().toISOString(),
      generatedBy: typeof input.generatedBy === "string" && input.generatedBy.trim() ? input.generatedBy.trim() : "管家",
      summary: checked.summary,
      html: checked.html,
    };
    try {
      if (!existsSync(panelsDir)) mkdirSync(panelsDir, { recursive: true, mode: 0o700 });
      if (previous) writeJson(join(panelsDir, `${requirement}.v${previous.version}.json`), previous);
      writeJson(fileOf(requirement), document);
      // 历史上限：只留最近 N 版，超出剪最老。
      const history = readdirSync(panelsDir)
        .filter((name) => name.startsWith(`${requirement}.v`) && name.endsWith(".json"))
        .map((name) => Number(/\.v(\d+)\.json$/.exec(name)?.[1] ?? Number.NaN))
        .filter((number) => Number.isFinite(number))
        .sort((a, b) => b - a);
      for (const stale of history.slice(PANEL_VERSIONS_KEEP)) rmSync(join(panelsDir, `${requirement}.v${stale}.json`), { force: true });
    } catch {
      throw new RequirementPanelError("not_saved", "The data folder could not be written; nothing changed.");
    }
    options.say?.(requirement, `个性化面板已生成 v${version}${checked.summary ? `：${checked.summary}` : ""}`, document.generatedBy);
    return document;
  };

  const remove: RequirementPanels["remove"] = (requirement) => {
    if (!readCurrent(requirement)) throw new RequirementPanelError("not_found", `requirement: no panel for ${requirement}.`);
    rmSync(fileOf(requirement), { force: true });
    options.say?.(requirement, "个性化面板已移除（历史版本仍在，可重新生成）", "主人");
  };

  const list: RequirementPanels["list"] = () => {
    const out: Record<string, PanelRef> = {};
    if (!existsSync(panelsDir)) return out;
    for (const name of readdirSync(panelsDir)) {
      if (!name.endsWith(".json") || name.includes(".v")) continue;
      const requirement = name.replace(/\.json$/, "");
      if (!options.exists(requirement)) {
        // 惰性回收：需求没了（删除路径清掉记录），面板文件顺手清掉。
        rmSync(join(panelsDir, name), { force: true });
        continue;
      }
      const document = readCurrent(requirement);
      if (document) out[requirement] = { requirement, version: document.version, summary: document.summary, generatedAt: document.generatedAt };
    }
    return out;
  };

  const json = (body: unknown, status = 200): Response => Response.json(body, { status });

  const panelPage = (requirement: string, document: PanelDocument): Response =>
    new Response(PANEL_SHELL(requirement, typeof document.html === "string" ? document.html : LEGACY_PAGE(document)), {
      status: 200,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        // 厂长的 HTML 与动作桥都是内联的：script/style 放 'unsafe-inline'，其余全关
        // （图片可外链——快照里嵌截图；fetch/表单/外链脚本都被拦）。
        "content-security-policy": PANEL_CSP,
      },
    });

  const route: RequirementPanels["route"] = async (req, url) => {
    const path = url.pathname;
    if (req.method !== "GET") return null;
    // 面板清单（工厂一次取全）。
    if (path === "/api/requirements/panels") {
      return json({ panels: list() });
    }
    const match = /^\/api\/requirements\/([^/]+)\/panel$/.exec(path);
    if (!match) return null;
    const requirement = decodeURIComponent(match[1] ?? "");
    const document = readCurrent(requirement);
    if (!document) return json({ error: `该需求还没有面板。`, code: "not_found" }, 404);
    return panelPage(requirement, document);
  };

  const current: RequirementPanels["current"] = (requirement) => readCurrent(requirement);

  return { register, remove, current, list, route };
}
