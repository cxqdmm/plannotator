# 自动化 UI 验收方案调研——2026 年末业界全景与 Plannotator 落地路线

> 2026-12-31 · 纯桌面调研（未改代码、未改数据）。证据主源：官方文档（playwright.dev、docs.claude.com、developers.openai.com、blog.google）、官方源码仓库 README（github.com 上的 microsoft/playwright-mcp、ChromeDevTools/chrome-devtools-mcp、browser-use、browserbase/stagehand、Skyvern-AI/skyvern、web-infra-dev/midscene、lost-pixel、argos-ci）、官方发布博客；正文每个小节末附来源 URL。
> 版本核对（2026-12-17 发布，npm registry 实查）：`@playwright/test` 1.66.1、`@playwright/mcp` 0.0.88、`chrome-devtools-mcp` 1.17.0、`browser-use`（PyPI）1.0.12。
> 无法从一手来源证实的说法，正文明确标注「未证实/仅二手」。
> **2026-12-31 方向校准（owner）**：owner 不要像素/浏览器驱动路线，判断「未来交互验收不需要界面」——浏览器只是渲染器。本次追加调研轴「无界面代码级模拟」并升为主轴（§6 专章），原浏览器 / computer-use / 视觉回归各章保留，降为对照与边界兜底；推荐章（§8）已按主轴重写。

---

## 0. 结论先行

1. **方向判断（owner，2026-12-31）：无界面代码级模拟为主轴、真浏览器只做边界冒烟、VLM 只当裁判——经查证该方向成立，且组件全部现成**：纯函数状态层用 fast-check 5.0.1（2026-12-17 仍在发版）做不变量与轨迹模拟；状态机层用 XState 官方模型基测试（v5 稳定线 `xstate/graph`，v6 beta `@xstate/test@beta` 的 `testPaths`/`cover`/`checkUnhandled`）；组件层用 happy-dom（官方自述「A JavaScript implementation of a web browser **without its graphical user interface**」，Works With 明确列 **Vitest、Bun、Testing Library**；本仓库 `bun test` + `@happy-dom/global-registrator` 已在用，属延长现有基建而非新增）+ Testing Library 驱动。Stately 官方 MBT 指南明说「**generating most paths against a fast API or component and running a smaller set through the browser**」，并给出「**A coding agent can draft the first model from your tests and requirements**」的官方 agent 指引。确定性模拟测试（FoundationDB → Antithesis → Turso）是成熟的后端方法论，但**尚未有人成体系搬到前端交互层**（无公开先例，这本身是结论）；「无界面验收」作为产品或标准不存在——需要自己组装。详见 §6（专章）与 §8（落地路线）。
2. **模拟层有定义性盲区，必须保留极薄真浏览器冒烟层**：jsdom/happy-dom 官方不实现 layout（`getBoundingClientRect` 恒返 0，jsdom 官方把 Navigation 与 Layout 列为「outside the scope」）；CSP、iframe sandbox、跨源 postMessage origin 校验这类**浏览器强制安全边界**、真实绘制/字体、真实时序竞争都排不掉。正确形态 =「模拟层排绝大部分交互 bug（postMessage 回路的协议断言也下沉到模拟 DOM）+ 真浏览器只留冒烟（每入口 1 条 + 工厂页昼夜视觉基线 + 面板 iframe 真实加载）」。「95%」是经验估计、无权威统计，需以本仓库实测校准。
3. **「确定性像素 diff 打底 + VLM 当裁判」的双层结构保留为冒烟层与交付验收的裁决器**，业界已有官方级先例：Argos 官方文档直接写了「AI agent 读 build 数据、总结视觉变化、按 PR 意图判定 approve/request changes」，且明言 AI 不取代确定性对比；Playwright 官方在 1.59 给了 screencast「Agentic video receipts」（agent 产出带注解的验收视频作为交付凭据）；Skyvern 把 `page.validate(prompt)` 做成 SDK 一等命令。「agent 产出 → agent 自验收」不是空想，但**「把自验收嵌进 plan 审阅门禁」没有现成成品，这是 Plannotator 的卡位空间**。
4. **真浏览器冒烟层，一套 Bun 兼容的 Playwright 就够了**：Playwright 1.65 起官方支持在 Bun 下跑测试（`bunx --bun playwright test`），1.56 起 Test Agents（planner/generator/healer）官方支持 `--loop=claude` 和 `--loop=opencode`，1.59 起 trace 可以用 CLI 给 agent 归因。冒烟断言 + `toHaveScreenshot` 基线 + 失败截图喂 VLM + hooks 串联，全部是一手文档支持的能力，零新增 SaaS 依赖。
5. **Anthropic computer use 官方文档明确把「automated software testing」列为推荐场景**，但同时列了延迟慢、坐标幻觉两大限制——所以它的正确用法是「兜底操作」而不是「验收断言」。模拟主轴下它进一步边缘化：验收链路里每一步断言都必须可复现，坐标级工具不进链路。
6. **近半年值得注意的变动**：Playwright MCP 官方表态 coding agent 场景下 CLI+SKILLS 比 MCP 更省 token；Lost Pixel 宣布并入 Figma、产品正在 sunset（不要再选它）；Project Mariner 于 2026-05 关停（据 PCMag 报道）；OpenAI 的 computer-use-preview 模型进入迁移期，新路径是 Responses API 的 computer 工具 + 代码执行；**@xstate/test 的 stable 线自 2022-01-27（0.5.1，仅支持 XState v4）起零更新**，但近 12 个月发布全是 2.0.0-beta（2026-12 密集发版：beta.5 12-02 → beta.10 12-24，npm registry 实查）——stable 停更、项目为 XState v6 活跃重写中；v5 用 `xstate/graph`、v6 beta 用 `@xstate/test@beta`。

---

## 1. 脚本化 E2E 基线：Playwright 生态与两个浏览器官方 MCP

### 1.1 Playwright Test（事实标准的脚本化 E2E）

- 当前版本 1.66.1（2026-12-17，npm registry）。核心能力与本调研相关的：
  - **视觉对比**：`expect(page).toHaveScreenshot()`，首次运行生成基线，之后对比；基线按「测试名-浏览器-平台」存 PNG（可改 WebP，1.62/1.64），`--update-snapshots` 更新。参数：`threshold`（默认 0.2，感知色差容差）、`maxDiffPixels`（默认未设）、`maxDiffPixelRatio`、`mask`（遮罩元素）、`maskColor`（1.35）、`stylePath`（注入 CSS 隐藏动态元素）、`animations: "disabled"`（默认关闭动画）、`caret: "hide"`。官方明确警告：**渲染因 OS/硬件/无头模式而异，基线必须在同环境生成**。1.66 给 HTML 报告与 Trace Viewer 加了 **Blink 模式**（期望/实际图像交替闪烁，专查截图差异）。（https://playwright.dev/docs/test-snapshots 、https://playwright.dev/docs/release-notes#version-1-66）
  - **结构断言**：`expect(locator).toMatchAriaSnapshot()`（1.49）把 a11y 树 YAML 作为快照断言——比像素 diff 更稳定的「布局回归」中间层。1.60 给 `ariaSnapshot()` 加 `boxes` 选项（输出每个元素包围盒，「useful for AI consumption」）。（https://playwright.dev/docs/release-notes#version-1-49 、#version-1-60）
  - **webServer 复用**：`testConfig.webServer` 启动/等待/复用（`reuseExistingServer: !process.env.CI`），1.57 支持 `wait: { stdout: /regex }` 等日志就绪并把捕获组注入环境变量，1.66 支持按 project 启停 webServer。（https://playwright.dev/docs/test-web-server 、release-notes 1.57/1.66）
  - **trace 与失败归因**：`trace: 'retain-on-failure'` 记录每步截图+DOM 快照+网络+console；Trace Viewer 打开复查。1.59 起官方给 coding agent 提供 **`npx playwright trace` CLI**（`trace actions`/`trace action 9`/`trace snapshot`），agent 不开 GUI 就能读失败归因；1.63 起 trace 可同时记录 aria+screen 快照并在 viewer 里对照高亮；HTML 报告 1.51 起有「Copy prompt」按钮直接产出修错 prompt。（release-notes 1.51/1.59/1.63；https://playwright.dev/docs/trace-viewer）
  - **Bun 兼容**：1.65 起测试运行器官方支持 Bun（`bunx --bun playwright test`，Bun 自行转译 TS；限制：无 watch mode、console 输出不进 trace/UI mode、不支持自定义 ESM loader）。对本仓库（Bun 单仓）这意味着**不需要为 Playwright 引入 Node 工具链**。（release-notes #version-1-65）
  - **Test Agents**（1.56 引入）：三个官方 agent 定义——🎭 planner（探索应用产出 Markdown 测试计划到 `specs/`）、🎭 generator（把计划转成 `tests/` 下的 Playwright 测试，边生成边验证选择器）、🎭 healer（重放失败步骤→检查当前 UI 找等价元素→出补丁→重跑，直到通过或护栏停）。`npx playwright init-agents --loop=vscode|claude|codex|opencode` 生成定义，Playwright 升级后需重新生成。healer 的输出是「通过测试，或它认为功能坏了则跳过」——**这是官方承认的「测试自己会坏、让 agent 修」形态**。（https://playwright.dev/docs/test-agents 、release-notes #version-1-56）
  - **CI**：官方 GitHub Actions 模板（install --with-deps + test + blob reporter 分片合并）。（https://playwright.dev/docs/ci）

### 1.2 Playwright MCP（微软官方）与「MCP vs CLI+SKILLS」的 2026 定位

- `microsoft/playwright-mcp`（41.6k stars，Apache-2.0，npm `@playwright/mcp` 0.0.88；1.62 起官方仓库直接捆绑 `npx playwright mcp` / `npx playwright cli`）。原理：**给 LLM 的是结构化无障碍快照（accessibility snapshot），不是截图**，README 原话：「bypassing the need for screenshots or visually-tuned models」「Fast and lightweight. Uses Playwright's accessibility tree, not pixel-based input」「**Deterministic tool application. Avoids ambiguity common with screenshot-based approaches**」。动作工具（browser_click 等）以快照里的 ref 精确定位，配合 `--timeout-settle`（默认 500ms 动作后等待）降低竞态。（https://github.com/microsoft/playwright-mcp 、https://playwright.dev/mcp/introduction）
- 像素能力是**可选插拔**（`--caps=vision`）：开启后才有 `browser_mouse_click_xy` 等坐标工具，`browser_take_screenshot` 的说明写明「默认用 snapshot 做动作，vision 能力下才用截图坐标」。另有 `--caps=testing` 提供 `browser_verify_element_visible / verify_text_visible / verify_value / verify_list_visible`——**agent 在对话里就能做断言，不必写成测试文件**。`--snapshot-boxes` 可在快照里附包围盒坐标。（同上 README 工具清单）
- **2026 年官方定位变化（重要）**：README 新增「Playwright MCP vs Playwright CLI」一节，原话大意：**coding agent 越来越偏好 CLI+SKILLS**——CLI 调用不用把大工具 schema 和冗长 a11y 树塞进上下文，token 更省；MCP 仍适合需要持续浏览器状态、反复内省页面结构的循环（探索式自动化、自愈测试、长时自治流）。（https://github.com/microsoft/playwright-mcp#playwright-mcp-vs-playwright-cli）
- 配套：`--isolated`（内存 profile）、`--storage-state`、`--test-id-attribute`、`--image-responses=omit`（纯文本输出）等配置齐全，Docker 镜像只支持无头 Chromium。（同上）

### 1.3 Chrome DevTools MCP（Google Chrome 团队官方）

- `ChromeDevTools/chrome-devtools-mcp`（npm `chrome-devtools-mcp` 1.17.0，2026-12-17）：让 coding agent 控制与检查真实 Chrome，基于 **Puppeteer + CDP**，「reliable automation. Uses puppeteer to automate actions in Chrome and **automatically wait for action results**」。特点不在驱动（a11y 快照它也有），而在**调试与性能**：网络请求分析、带 source-map 栈的 console、性能 trace 与洞察（LCP 调试等技能）。同时提供 **CLI**（`chrome-devtools navigate_page ...`）与 8 个官方 skills；还有 `--slim` 精简工具集。官方明确建议「开发浏览器子代理的产品」基于它构建（给出 Gemini CLI browser agent 作参考实现）。注意：默认开启 Google 用量统计（`--no-usage-statistics` 或 CI 环境变量关闭）。（https://github.com/ChromeDevTools/chrome-devtools-mcp 、https://developer.chrome.com/docs/devtools/agents/get-started）
- 与 Playwright MCP 的关系：两者都走结构化数据而非纯视觉；DevTools MCP 强在「真 Chrome + 性能/调试面」，Playwright MCP 强在「a11y 快照驱动 + 测试断言族」。对「验收」场景，Playwright 一家即可；性能验收（加载时长）才需要 DevTools MCP。

**本节来源**：https://playwright.dev/docs/test-snapshots · https://playwright.dev/docs/test-agents · https://playwright.dev/docs/release-notes · https://playwright.dev/docs/trace-viewer · https://playwright.dev/docs/test-web-server · https://playwright.dev/docs/ci · https://github.com/microsoft/playwright-mcp · https://playwright.dev/mcp/introduction · https://github.com/ChromeDevTools/chrome-devtools-mcp · https://developer.chrome.com/docs/devtools/agents/get-started

---

## 2. 像素级 computer-use：Anthropic / OpenAI / Google

三家共同原理：模型每步收到**截图**，输出**坐标级动作**（click/type/scroll/key），执行方回传新截图，循环至任务完成。区别在 API 形态与工程化程度。

### 2.1 Anthropic computer use

- 仍是 beta。工具版本 `computer_20250124`（Claude 4 系列），beta 头 `computer-use-2025-01-24`。基础动作：`screenshot / left_click / type / key / mouse_move`；增强动作（Claude 4/3.7）：`scroll / left_click_drag / right_click / middle_click / double_click / triple_click / left_mouse_down / left_mouse_up / hold_key / wait`。工具参数是 `display_width_px / display_height_px`（schema 内建于模型，不可改）。（https://docs.claude.com/en/docs/agents-and-tools/tool-use/computer-use-tool）
- **官方自认的限制（原文要点）**：① 延迟——「对人类交互节奏来说可能太慢，建议用在速度不敏感的场景（如**后台信息收集、自动化软件测试**）」；② 视觉精度——「输出坐标时可能犯错或幻觉」；③ 工具选择精度与多应用场景可靠性更低。缓解手段是提示工程（每步截图自证）+ thinking。参考实现是 Xvfb + Mutter + Docker 的 Linux 桌面。（同上「Understand computer use limitations」）
- 成本：标准 tool-use 计价 + 系统提示开销 466–499 token + 工具定义 735 token/模型 + 截图按视觉输入计费。（同上「Pricing」）
- 发布时公开基准 OSWorld 14.9%（2024-10 官方发布页数字；本调研未重抓该页，标注为官方历史公告）：https://www.anthropic.com/news/claude-computer-use

### 2.2 OpenAI CUA / Operator

- 文档已迁至 developers.openai.com（platform.openai.com 旧路径 404，本次实查）。**2026 年末的官方形态有三条路**（同一页给出选型表）：
  1. **computer 工具**（Responses API，`tools=[{"type":"computer"}]`）：模型返回结构化 `computer_call`，动作数组 `click / double_click / drag / move / scroll / keypress / type / wait / screenshot`（支持一次多动作批量），执行方回传 `computer_screenshot`（`detail: "original"` 保分辨率）。
  2. **代码执行**（官方现在首推：「For GPT-6 Astra, we recommend code execution」）：模型写 PyAutoGUI（桌面）或 Playwright（浏览器）代码，你的沙箱执行并回传截图/输出——一次调用可含循环与条件。
  3. **`BrowserToolset`**（浏览器函数工具）：暴露 `read_page`（页面文本 + elements ref 表）/ type / click 等，本质是 DOM 语义接口，且带 `confirm` 审批回调。
  - 驱动接口抽象为 `ComputerToolset`/driver，官方集成列表含 Browserbase(Stagehand driver)、Browser Use、Daytona、E2B。模型：`gpt-6-astra / gpt-6.2-sol / gpt-6.3-astra`；旧 `computer-use-preview` 模型已进入「Migration from computer-use-preview」迁移期。（https://developers.openai.com/api/docs/guides/tools-computer-use）
- **安全与验收相关原话**：「Bound and verify the run — set step, time, or cost limits… **and check the actual outcome instead of relying only on the model's final answer**」——官方自己要求验收不要信模型的最终回答，要查实际结果。（同上「Run safely」）
- Operator（2025-01 发布的 ChatGPT 内 CUA 产品）后续并入 ChatGPT 的 agent 能力；CUA 模型「powers Operator in ChatGPT」的说法见 OpenAI 社区论坛与 Azure 模型目录（https://community.openai.com/t/access-to-computer-use-model/1157676 、https://ai.azure.com/catalog/models/computer-use-preview ，均二手佐证）。CUA 发布时 OSWorld 38.1%、WebArena 58.1%（2025-01/02 官方发布页数字，本调研未重抓，标注为官方历史公告）：https://openai.com/index/computer-using-agent/
- 集成操作细节（动作映射、截图分辨率、审批回调）官方另有专门页：https://developers.openai.com/api/docs/guides/tools-computer-use-integration

### 2.3 Google：Gemini Computer Use 与 Project Mariner

- **Gemini 2.5 Computer Use**（官方博客 2025-10-07）：基于 Gemini 2.5 Pro 的专用模型，经 Gemini API 的 `computer_use` 工具暴露；循环 = 用户请求 + 截图 + 近期动作历史 → 模型出 UI 动作 function call → 客户端执行 → 回传**新截图 + 当前 URL**。官方定位「主要为浏览器优化，移动端有潜力，**尚未针对桌面 OS 级控制优化**」。官方基准：Online-Mind2Web / WebVoyager / AndroidWorld 领先（Browserbase 评测 harness），「70%+ 准确率、~225 秒延迟」为自报+Browserbase 数字。安全：模型内置 + 每步 out-of-model 安全服务。**官方点名「Google 团队已把它用于生产场景，包括 UI testing」，并驱动了 Project Mariner、Firebase Testing Agent**。（https://blog.google/innovation-and-ai/models-and-research/google-deepmind/gemini-computer-use-model）
- **Project Mariner**（2024-12 发布的浏览代理实验品）已**于 2026-05 初关停**，能力并入 Gemini Agent / AI Mode（据 PCMag 报道与第三方聚合，非 Google 官方公告原文）：https://www.pcmag.com/news/google-closes-project-mariner-web-browsing-ai-shut-down-earlier-this-week 。另有「Gemini 3.5 Flash 已内建 computer use（2026-06 预览）」的说法仅见第三方博客（https://www.digitalapplied.com/blog/gemini-3-5-flash-computer-use-agent-automation-2026 ，**未证实/仅二手**）。

### 2.4 判定：适合「验收」还是只适合「操作」

- 三家官方文档都不建议把坐标级 computer-use 当确定性断言用：Anthropic 列坐标幻觉，OpenAI 要求「别信模型最终回答、要查实际结果」，Google 未给准确率承诺只有基准分数。**结论：验收链路里它只适合两类边缘活**——① 驱动「无 DOM/无 API 的桌面应用」走一遍流程；② 作为 VLM 裁判的截图采集器。真正的断言必须落回 Playwright/DOM 或像素 diff。Anthropic 文档把「自动化软件测试」列为推荐场景，指的是用它**跑流程**，配合自检提示，而不是把它当断言引擎。

**本节来源**：https://docs.claude.com/en/docs/agents-and-tools/tool-use/computer-use-tool · https://developers.openai.com/api/docs/guides/tools-computer-use · https://developers.openai.com/api/docs/guides/tools-computer-use-integration · https://blog.google/innovation-and-ai/models-and-research/google-deepmind/gemini-computer-use-model · https://www.pcmag.com/news/google-closes-project-mariner-web-browsing-ai-shut-down-earlier-this-week

---

## 3. DOM / 语义层 agentic 驱动：browser-use、Stagehand、Skyvern（附 Midscene 视觉派参照）

### 3.1 browser-use（MIT，Python/TS）

- 2026 年的 1.0 是一次架构转向：**「模型 + 持久 REPL + 原生 CDP」——模型直接写 Python 操作 CDP**（README 原话：「The model, a REPL and CDP. That's the whole agent.」），基于 Pydantic AI，可接任意模型（默认走自家网关 `bu-fast`）。PyPI 最新 1.0.12。云浏览器 $0.02/浏览器小时（README/llms.txt 自述）。README 强硬要求精确 pin 版本（`==`，不许 `>=`），自承「releases move fast and can break APIs」——**工程稳定性是其公开的短板**。（https://github.com/browser-use/browser-use）
- 驱动范式是**混合**：默认模式（视觉+DOM），`mode='ultrafast'` 则「acts on **accessibility-tree ids**」（纯 a11y 语义定位）。官方基准 BU Bench v2（60 题子集按模型×成本图），自家维护。（https://github.com/browser-use/browser-use 、https://github.com/browser-use/benchmark）

### 3.2 Browserbase Stagehand（MIT，TS/Python/Go，当前 v4）

- 原语三个：`act`（自然语言动作，**站点改版时自愈**）、`observe`（返回**真实 Playwright 选择器**，「so credentials never reach the model」——观与做分离）、`extract`（schema 校验的结构化抽取）。定位中间层：**「Hybrid accessibility-tree trimming gives agents exactly the page context they need and nothing more」**（a11y 树裁剪喂模型，执行仍走 Playwright locator）。给 coding agent 的入口是 `browse` CLI + skill（本地用不需要 LLM key），另有 hosted MCP（navigate/act/observe/extract 四工具）。（https://github.com/browserbase/stagehand）
- 与 OpenAI 官方互通：OpenAI computer-use 文档把 Stagehand 列为官方 browser driver 集成之一。（https://developers.openai.com/api/docs/guides/tools-computer-use）
- 可靠性证据：README 无第三方基准数字；Browserbase 曾运营 Online-Mind2Web 评测 harness（Google CTU 博客引用），属生态位而非 Stagehand 专属基准。

### 3.3 Skyvern（AGPL-3.0，Python）

- 原理：**视觉 LLM + Playwright**——「Instead of only relying on code-defined XPath interactions, Skyvern relies on Vision LLMs to learn and interact with the websites」，agent 集群理解页面→规划→执行。2026 年形态是 **Playwright 扩展 SDK**：四条 AI 命令挂上 page 对象——`page.act(prompt)` / `page.extract(prompt, schema)` / **`page.validate(prompt)`（校验页面状态，返回 bool）** / `page.prompt(prompt, schema)`；所有标准 Playwright 动作支持 `prompt` 参数（AI 定位），还有「选择器优先、失败落 AI」的混合模式。核心逻辑开源（AGPL），反爬在托管云。（https://github.com/Skyvern-AI/skyvern）
- 自报基准：WebVoyager 85.8%（2.0 技术报告博客：https://www.skyvern.com/blog/skyvern-2-0-state-of-the-art-web-navigation-with-85-8-on-webvoyager-eval/ ）；WebBench 64.4%（自称 SOTA，WRITE 类任务最强：https://www.skyvern.com/blog/web-bench-a-new-way-to-compare-ai-browser-agents/ ）。
- **`page.validate()` 是「agent 自验收」最直接的一手先例**：验收标准写成自然语言，SDK 返回布尔值，可直接当断言。

### 3.4 像素派 vs DOM/a11y 派的可靠性之争（无统一裁判）

- **DOM/a11y 派的官方论据**（Playwright MCP README）：确定性、省 token、无需视觉模型、无截图歧义。
- **视觉派的官方反驳**（Midscene.js，字节 web-infra，MIT）：「Real users interact with what's on the screen, not your DOM… most AI testing tools and Playwright MCP still translate intent into selector scripts, **stuck in DOM replay**」——它用视觉模型看屏幕、动作、**并用自然语言断言验证渲染结果**（`assert / waitFor / query` API，YAML 或 JS），支持 web/Android/iOS/桌面，模型无关（Qwen/GPT/Gemini/豆包等），并公开了按截图像素数估算的每步成本表（如 qwen4-35b ≈10,417 步/$1）与 35 模型对比报告。（https://github.com/web-infra-dev/midscene）
- **折中已是主流**：browser-use 双模式、Stagehand 混合裁剪、Skyvern「选择器优先+AI 兜底」、Playwright MCP「快照为主+vision 可选」。**没有权威第三方横评**；各家基准（BU Bench、WebVoyager、WebBench、Online-Mind2Web、OSWorld）任务集与评分法不同，分数不可直接互比——本报告只引用不排名。

**本节来源**：https://github.com/browser-use/browser-use · https://github.com/browserbase/stagehand · https://github.com/Skyvern-AI/skyvern · https://www.skyvern.com/blog/skyvern-2-0-state-of-the-art-web-navigation-with-85-8-on-webvoyager-eval/ · https://www.skyvern.com/blog/web-bench-a-new-way-to-compare-ai-browser-agents/ · https://github.com/web-infra-dev/midscene

---

## 4. 视觉验收 / 视觉回归

### 4.1 Playwright 内建（零依赖方案）

见 §1.1：`toHaveScreenshot`（threshold/maxDiffPixels/mask/stylePath/WebP）+ `toMatchAriaSnapshot`（结构基线）+ Blink 模式人工复核。基线随 git 提交、diff 随 PR 审阅，`--update-snapshots=changed --update-source-method=3way`（1.50）让更新以三方补丁呈现。适合本仓库的第一阶段。

### 4.2 SaaS / OSS 视觉回归平台（基线管理与 diff 审阅流）

| 平台 | 形态 | 基线/diff 审阅 | 2026 状态 |
|---|---|---|---|
| **Percy**（BrowserStack） | SaaS | 每次 CI 构建=一个 build，快照与基线对比，人在 web 上 approve/discard；baseline management 控制对比基准选哪个 build | 活跃（https://www.browserstack.com/docs/percy/visual-testing-workflows 、…/baseline-management/overview 、…/build-lifecycle ） |
| **Chromatic**（Storybook 维护方） | SaaS | Storybook 生态视觉测试 + UI Review；TurboSnap 只测受影响 story；2026 年已把 AI 编码代理列为一等公民：**「UI Context for agents」功能页 + 「Frontend workflow for AI」指南**，PR review 反馈可直接给 agent 接手 | 活跃（https://www.chromatic.com/docs/visual 、https://www.chromatic.com/features/context ） |
| **Lost Pixel** | OSS 引擎 + SaaS 平台 | storybook/ladle/histoire/pages/自定义截图五种模式；OSS 模式 `generateOnly + failOnDifference` 即纯 CI 比对 | **并入 Figma，产品 sunsetting**（README 顶部公告；不建议新项目采用）（https://github.com/lost-pixel/lost-pixel 、https://lost-pixel.com/blog/lost-pixel-team-is-joining-figma ） |
| **Argos** | OSS 平台（repo 开源）+ 云 | Playwright/Storybook/Vitest/Cypress 截图上云对比基线；**官方 MCP server + CLI + skills + REST API 面向 AI agent**（「open source visual testing platform for teams and AI agents」） | 活跃（https://github.com/argos-ci/argos 、https://argos-ci.com/ai-agents ） |

### 4.3 「VLM 当验收裁判」的公开实践

把「截图 + 验收标准」交给视觉模型判定的做法，**没有一份独立的一手「标准」文档**，但有一手先例成型：

1. **Argos 官方工作流「Review builds with AI agents」**（最完整的官方规范）：agent 拿 PR → 找到 Argos build → 用 `build get` / `build snapshots` 读确定性 diff 数据 → **先总结视觉变化，再对照 PR 意图判断**，匹配则建议 approve、发现回归则 request changes 并指出受影响快照；可创建正式 build review（需用户 token 归责到人）。官方边界声明（原话）：「**Argos still performs deterministic visual comparison. AI agents use Argos build data as review evidence; they do not replace your team's ownership of review decisions.**」——即：像素 diff 是证据，VLM 是裁判，人是.owner。（https://argos-ci.com/docs/learn/review-workflow/review-builds-with-ai-agents）
2. **Playwright screencast「Agentic video receipts」**（1.59 官方特性）：agent 完成任务后录一段带章节标题、动作注解、光标动画的**验收走查视频**作为「receipt」给人审——官方示例代码就是 `screencast.start({ path: 'receipt.webm' }) → showActions → showChapter('Verifying checkout flow') → 断言 → stop`。（https://playwright.dev/docs/release-notes#version-1-59）
3. **Skyvern `page.validate(prompt)`**：页面状态校验做成 SDK 命令，返回 bool（https://github.com/Skyvern-AI/skyvern）。
4. **Midscene `assert/waitFor`**：自然语言断言由视觉模型判定，是「VLM-as-assertion」的成品实现（https://github.com/web-infra-dev/midscene）。
5. **OpenAI computer-use 循环本身**就是「每步截图给模型自检」的最大规模公开实践，且官方要求最后以**程序化检查实际结果**收尾（https://developers.openai.com/api/docs/guides/tools-computer-use）。

**可提炼的公共模式**：确定性 diff/断言打底 → VLM 只做「语义判定」（意图匹配、明显视觉缺陷、文案错误）→ 判定结论 + 证据（截图/视频/可复现命令）交人裁决。Argos 的「AI 不取代人对 review 的 ownership」与 Plannotator 的「人只看结论」完全同构。

**本节来源**：https://argos-ci.com/docs/learn/review-workflow/review-builds-with-ai-agents · https://argos-ci.com/ai-agents · https://github.com/argos-ci/argos · https://www.browserstack.com/docs/percy/visual-testing-workflows · https://www.chromatic.com/docs/visual · https://www.chromatic.com/features/context · https://github.com/lost-pixel/lost-pixel · https://playwright.dev/docs/release-notes#version-1-59 · https://github.com/web-infra-dev/midscene · https://github.com/Skyvern-AI/skyvern

---

## 5. 自愈 / 低代码测试（简要）

| 方案 | 自愈原理 | 开源可用性 |
|---|---|---|
| **Healenium** | Selenium 侧开源库（Apache-2.0）：保存通过运行时的参考选择器，locator 失效时在当前 DOM 里**按相似度打分重识别**，取最高分执行并在报告里给出 healed locator + 截图 + 反馈按钮 | 完全开源（https://healenium.io/docs/how_healenium_works ） |
| **Testim**（Tricentis 旗下） | Smart Locators：录制时多属性定位，运行时失败自动改写 locator 并验证；官方博客描述「识别低于质量阈值的 locator → 自动改进 → 测试新 locator → 自动落地」 | 闭源 SaaS（https://www.testim.io/blog/announcing-auto-improving-smart-locators-dare-we-say-genius-locators 、https://www.tricentis.com/blog/testim-locator-technologies ）。「2024 年被 Salt Security 收购」一事本次检索未从一手来源证实，标注**未证实**；官方现属 Tricentis |
| **mabl** | 云端录制时收集元素多属性，失败时按置信度匹配新元素，auto-healed 步骤带「Find summary」置信度面板；可逐条 review/接受/回滚 auto-heal，可按工作区关闭 | 闭源 SaaS（https://help.mabl.com/hc/en-us/articles/19078583792404-How-auto-heal-works 、https://help.mabl.com/hc/en-us/articles/19078598947092-Reviewing-auto-heals ） |

**共同教训**（对 Plannotator 有用）：所有自愈方案都把「自动修复」变成了**待审阅事件**（Healenium 报告、mabl review 队列、Playwright healer 的 patch），而不是静默改——与 Plannotator「验收结论交人裁决」的哲学一致。

---

## 6. 无界面代码级模拟测试（owner 主轴）

核心命题：浏览器只是渲染器，应用的运行轨迹（状态机 + 事件流）理论上可以在代码里全模拟——不需要界面就能排出绝大部分交互问题。本章回答：这个命题在业界落地到什么程度、谁是产品谁是库、边界在哪。**结论先行：命题成立且组件齐全，但「无界面验收」没有现成产品/标准，需要自己组装；且有一块定义性盲区（布局/绘制/浏览器强制安全边界）必须留给真浏览器冒烟层。**

### 6.1 纯状态转移测试的传统（Elm / Redux）

- **Elm**：官方测试包 `elm-explorations/test` 2.2.1（Elm 官方包仓库 package.elm-lang.org；注意：Elm 官方 guide 本身没有独立 testing 章节，测试能力的「官方」出处就是这个包的文档），`Test.fuzz` = 「running a function that produces a test several times with randomly-generated inputs」，`Fuzz` 模块提供 fuzzer 库——fuzz 测试是 Elm 官方一等公民。Elm 架构（guide.elm-lang.org/architecture）中 `update : Msg → Model → Model` 是纯函数，没有副作用，因此「测 update 不需要界面」在 Elm 是默认实践，不需要任何框架支持。社区对「直接 fuzz update 函数」的公开讨论见 elm-community/elm-test#154——因没有一等 API，惯用做法是 fuzz `(Model, Msg)` 对、断言产出的 Model。（https://package.elm-lang.org/packages/elm-explorations/test/latest 、https://package.elm-lang.org/packages/elm-explorations/test/latest/Fuzz 、https://github.com/elm-community/elm-test/issues/154 、https://guide.elm-lang.org/architecture/）
- **Redux**：reducer 纯函数单测是生态默认实践（官方「Writing Tests」文档将 reducer 测试列为标准做法）。（https://redux.js.org/usage/writing-tests ）
- 这条传统证明了命题的「纯函数半边」：**只要状态转移不碰 DOM，界面无关测试不需要任何新发明**。前端 UI 的难点只剩两块：组件渲染与副作用编排——分别对应 §6.3 与 §6.2。

### 6.2 模型基测试（model-based testing）：「自动模拟运行轨迹」的现成工具

- **@xstate/test 维护状态（如实）**：npm `latest` 标签停在 0.5.1（2022-01-27，仅支持 XState v4），**stable 线近 12 个月零发布**；但项目未死——近 12 个月的发布全部是 **2.0.0-beta**（与 XState v6 beta 同步，2026-12 密集发版：beta.5 12-02 → beta.10 12-24，npm registry 实查）。Stately 官方文档将 0.5.x 标注 legacy、新用法只对 v6 beta 给出。（https://stately.ai/docs/xstate-test ）
- **现役形态（Stately 官方 MBT 指南，一手）**：
  - XState **v5 稳定线**：用 `xstate/graph` 直接从 statechart 生成可达路径；
  - XState **v6 beta**：`@xstate/test@beta`，官方 checkout 全流程示例：`createMachine` 写模型 → `testPaths(model, { cover: { requirements: {...} }, sut })` 驱动被测系统 → `assertTestCoverage(coverage, { transitions: 1 })` 断言转移覆盖；`checkUnhandled` 自动生成「模型拒绝的事件」路径，验证实现幂等（如「支付中再点支付必须无效」）；`cases` 对同一事件喂不同 payload；`propertyTest()` 生成输入+事件序列并 **shrink 失败到最小例**。
  - `sut` 抽象把「驱动实现」与「读状态」接进模型；**官方还提供 `createPlaywrightSut()` 把同一个模型接到真浏览器**——模拟层与冒烟层共用一个模型的官方形态。
  - **两层策略官方原话**：「You can spend less time writing scenarios and still test more behavior by generating most paths against a fast API or component and running a smaller set through the browser」——与 owner 方向完全同构，只是官方把它当 MBT 的成本优化技巧，而本仓库把它升格为架构原则。
  - **agent 相关官方原话**：「A coding agent can draft the first model from your tests and requirements. Review the diagram with someone who knows the intended behavior. **If the agent only reads the implementation, it can copy a bug into the model and make the two agree.**」——agent 起草模型可行，但模型必须从需求/验收标准起草并人审，不能从实现反推。
  - 诚实成本（官方原话）：「Writing and maintaining the model is the main upfront cost」；「Transition coverage tells you which modeled transitions the tests took. **It cannot tell you whether a rule is missing** or whether every event order or input value works.」
  （https://stately.ai/docs/model-based-testing ）
- **fast-check 5.0.1**（2026-12-17，活跃）：property-based testing 框架，官方 model-based/stateful 页：定义一组 `commands`（对系统的潜在动作 + 对模型的预期），`fc.commands` / `fc.modelRun` 生成随机命令序列跑「实现 vs 模型」对照，失败自动 shrink；另有 `fc.scheduler` 在逻辑层模拟异步调度以暴露竞态。（https://fast-check.dev/docs/advanced/model-based-testing ）

### 6.3 无真实浏览器的组件级测试

- **jsdom 31.3.0**（2026-12-13 发版，活跃）：自述「emulate enough of a subset of a web browser to be useful for testing and scraping real-world web applications」。官方明确两大「outside the scope」（原话）：**Navigation**（改 `location.href` 只发 not-implemented jsdomError，不产生新 Window）与 **Layout**（「the ability to calculate where elements will be visually laid out as a result of CSS, which impacts methods like `getBoundingClientRects()` or properties like `offsetTop`… **returning zeros for many layout-related properties**」）。（https://github.com/jsdom/jsdom ）
- **happy-dom 21.0.4**（2026-10-20 发版）：README 自述「A JavaScript implementation of a web browser **without its graphical user interface**」——这是官方对自己与真实浏览器差异的总声明：**实现的是浏览器无图形界面的那一半**。特性列表：Custom Elements、Declarative Shadow DOM、Mutation Observer、TreeWalker、Fetch API；**官方 Works With 列表明确包含 Vitest、Bun、Jest、Testing Library**（对本仓库关键：Bun 官方在列）。layout 限制有维护者确认：`getBoundingClientRect()` 恒返 0，「Happy DOM is not intended to be a full browser」（issue #1416；#2222：styled width/height 不进 client DOMRect）。（https://github.com/capricorn86/happy-dom 、https://github.com/capricorn86/happy-dom/issues/1416 ）
- **Testing Library**：官方哲学「The more your tests resemble the way your software is used, the more confidence they can give you」——按用户行为（render + 事件 + 可见文案）而非实现细节断言；`@testing-library/react` 16.3.3。（https://testing-library.com/docs/guides/principles ）
- **业界用到什么程度**：工具链默认即如此——Vitest/Jest 默认跑在 node 环境 + jsdom/happy-dom（Vitest 官方 environment 文档），RTL 测试全部不碰真浏览器；这是行业默认配置而非特例。**「大部分 UI 测试不跑真浏览器」的团队级量化声明没有权威普查**（标注：未找到一手统计）。（https://vitest.dev/guide/environment.html ）

### 6.4 确定性模拟测试运动（FoundationDB 传统）与它的前端迁移

- **FoundationDB（方法论源头）**：官方 testing 文档描述其 simulation testing——把时间/随机/网络/磁盘等非确定组件全部抽象成可插拔确定性接口，单线程全速模拟、可逐步精确复现；同一方法见官方论文《FoundationDB: A Distributed Unbundled Transactional Key Value Store》（SIGMOD 2021，论文存在为公开事实，本调研未重抓原文）。（https://apple.github.io/foundationdb/testing.html ；Antithesis（FDB 老兵创办）的一手综述：https://antithesis.com/docs/resources/deterministic_simulation_testing ）
- **Antithesis**：**产品**——把 FDB 式确定性模拟 + 故障注入卖给「未按 FDB 方式改造」的系统（容器 + SDK 断言 + CI 集成）。实际采用案例：WarpStream 用它对自己的整个 SaaS 跑 DST（一手博客）。（https://antithesis.com 、https://www.warpstream.com/blog/deterministic-simulation-testing-for-our-entire-saas ）
- **Turso / Limbo**：**开源项目内建 DST**——「Deterministic Simulation Testing built-in from the get-go」，与 Antithesis 合作；simulator README：每轮从随机但种子化的配置起步、可复现。（https://turso.tech/blog/introducing-limbo-a-complete-rewrite-of-sqlite-in-rust 、https://github.com/tursodatabase/turso/blob/main/testing/simulator/README.md ）
- **搬到前端/交互层的公开案例：无公开先例**（多轮检索未命中一手来源，这本身是有价值的结论：后端 DST 已产品化成运动，前端/交互层尚无人成体系搬运）。最近似的两个苗子，均小众：① Zig UI 框架 **Gooey** 内建 `gooey.testing.simulate`，**无渲染跑 UI 逻辑**——框架级「headless UI simulation」的孤例（https://github.com/duanebester/gooey ）；② GitHub topic `simulation-testing` 下的 TS/Node 工具链（按种子在 Vitest 里重放竞态与网络故障）（https://github.com/topics/simulation-testing ）。前端「模拟」的缺位原因可以推断：浏览器本身启动已足够快、DOM 模拟器已覆盖逻辑层，DST 的价值（确定性复现分布式/并发故障）在单线程前端场景弱化——此为调研推断，非一手结论。

### 6.5 「无界面验收」有没有人明确提出

- **没有**：以「无界面验收 / no-UI acceptance / simulation-level UI acceptance」为名的标准、产品或方法论宣言，多轮检索（simulation testing frontend、headless UI testing、model-based UI acceptance 等）均未命中一手来源。
- 最接近的官方立场（均止步于「测试」层，未推进到「验收/交付门禁」层）：
  1. Stately MBT 指南的「多数路径无浏览器、少量过浏览器」两层策略（§6.2）；
  2. Testing Library 哲学 + jsdom/happy-dom 默认环境（§6.3）——业界实践上已经是「大部分 UI 测试无真浏览器」，只是没人把它叫做「验收」；
  3. Gooey 的框架级 headless simulate（§6.4，孤例）。
- **分类归档**：产品 = Antithesis（后端 DST）；库 = `@xstate/test`（stable 停更 / 2.0.0-beta 活跃）、`xstate/graph`、fast-check、jsdom、happy-dom、`@testing-library/react`；方法论 = DST（FoundationDB 传统）、model-based testing、property-based testing、Elm/Redux 纯函数测试传统。

### 6.6 边界诚实清单：模拟层天然排不掉什么

| 盲区 | 一手依据 | 兜底层 |
|---|---|---|
| **布局 / 绘制 / 字体**（`getBoundingClientRect`、`offsetTop`、换行、溢出、字体回退） | jsdom README「outside the scope: Layout」；happy-dom issue #1416 恒返 0 | Playwright `toHaveScreenshot` 视觉基线（§4.1） |
| **浏览器强制安全边界**：CSP、iframe `sandbox` 属性、跨源 postMessage origin 校验、cookie/storage 分区 | 由浏览器引擎执行，DOM 模拟器不实现或行为不等价（jsdom 官方列 Navigation 为范围外；模拟器对 postMessage 逐项支持度本调研未核实，落地前实测） | 面板 iframe 真实加载冒烟（§8.1 第 4 步） |
| **真实时序竞争**：定时器/动画帧/网络竞态在模拟层是假时钟单线程 | 模拟器架构使然；逻辑层竞态可用 `fc.scheduler` 类工具模拟，但与真实渲染管线/网络时序不等价 | fast-check scheduler（逻辑层）+ 冒烟层真时序 |
| **导航与页面生命周期**：真实跳转、bfcache、unload | jsdom 官方「outside the scope: Navigation」 | 冒烟层 |

- **分层结论**：「模拟层排绝大部分交互 bug（~95%，经验估计）+ 极薄真浏览器冒烟排剩余（CSP/iframe/postMessage/真实绘制）」**架构上成立**——Stately 官方的两层建议是同构表述，工具链全部有一手文档支撑；但「95%」没有权威统计（标注：未证实），且冒烟层的视觉基线与安全边界冒烟不是「剩余杂项」，是模拟层**定义上给不了**的东西，不可再砍。

---

## 7. 综合对比表

| 方案 | 驱动方式 | 可靠性证据（一手） | 成本 | 维护负担 | 适合开发环自动验收 | 适合做成产品能力 |
|---|---|---|---|---|---|---|
| **无界面代码级模拟（主轴）** | 无浏览器：纯函数 fuzz + 状态机轨迹生成 + 模拟 DOM 组件驱动 | Elm/Redux 传统 + Stately 官方两层策略 + jsdom/happy-dom 官方边界声明（§6 全章） | 免费（fast-check/XState/happy-dom 全 OSS）；本机 CPU | 状态机抽取重构 + 模型维护（Stately 官方承认是主要前期成本） | **★★★ 主力**（排 ~95% 交互 bug；本仓库 `bun test` + happy-dom 基建已在） | **面板协议测试包**可做交付验收内核 |
| **Playwright Test 1.66** | 脚本（DOM/a11y 定位） | 行业事实标准；断言确定性；官方 Bun 支持 | 免费；本机 CPU | 人写/改脚本（healer agent 可代修） | **★★★ 冒烟层**（真浏览器部分） | 可作为能力内核 |
| **Playwright MCP / CLI+Skills** | a11y 快照（vision 可选） | 官方声明确定性优于截图法 | 免费；token 消耗 | 低 | ★★ 对话内断言（--caps=testing） | agent 交互态验收 |
| **Chrome DevTools MCP** | CDP + Puppeteer + 快照 | Chrome 官方维护 | 免费（默认上报用量统计） | 低 | 性能验收补充 | 调试类产品能力 |
| **Playwright Test Agents** | 脚本 + LLM 维护 | 官方 planner/generator/healer 定义 | 免费 + LLM 调用 | 测试资产自生长 | ★★ healer 接 CI 失败 | 「测试计划→测试」生成 |
| **Anthropic computer use** | 像素 + 坐标 | 官方自认坐标幻觉/延迟高 | 按视觉 token 计费 | 高（环境+循环自建） | ★ 兜底操作 | 桌面级操作类产品 |
| **OpenAI CUA（computer 工具/代码执行/BrowserToolset）** | 像素 / 生成代码 / DOM 函数 | 官方要求程序化验证实际结果 | Responses API + 截图视觉输入 | 中（driver 抽象较成熟） | ★ | 桌面/跨应用操作类 |
| **Gemini 2.5 Computer Use** | 像素（浏览器为主） | 官方基准自报领先、低延迟；已用于 Google 内部 UI testing | Gemini API | 中 | ★ | 浏览器操作类 |
| **browser-use 1.0** | REPL+CDP（模型写代码），ultrafast 走 a11y id | 自家 BU Bench v2；API 易碎（官方要求精确 pin） | OSS 免费；云 $0.02/浏览器小时+模型 | 中高 | ★ | RPA 类任务 |
| **Stagehand v4** | a11y 裁剪 + Playwright locator（act/observe/extract） | observe 返回真选择器；act 自愈；OpenAI 官方集成 | OSS 免费；Browserbase 云另计 | 低中 | ★★ 面板交互探测 | 面板自验收内核 |
| **Skyvern** | 视觉 LLM + Playwright | 自报 WebVoyager 85.8% / WebBench 64.4% | OSS 免费；云另计 | 中 | ★ | `page.validate` 可嵌入交付验收 |
| **Midscene.js** | 视觉优先 + 自然语言断言 | 自家 35 模型对比报告 + 成本表 | OSS 免费；视觉模型按量 | 中 | ★★ 无障碍树缺失的页面 | 「自然语言验收标准」引擎 |
| **Percy / Chromatic** | 像素 diff SaaS | 商用级基线管理+审阅流 | SaaS 订阅/按快照 | 低 | ★（需外网/账号） | 视觉审阅可借其交互范式 |
| **Argos** | 像素 diff（OSS+云） | **官方「AI agent 审阅 build」工作流** | OSS 自托管免费/云 | 低中 | ★★ 若接受云/自托管 | **B 线直接参照** |
| **Lost Pixel** | 像素 diff | — | — | **产品 sunset 中** | ✗ 不建议新用 | ✗ |
| **Healenium / Testim / mabl** | 选择器自愈 | 各家报告/置信度面板 | OSS / SaaS / SaaS | Selenium 生态为主 | ✗（非 Playwright 生态） | 「自愈=待审事件」范式可借鉴 |

> 浏览器路线本章仅作对照保留；模拟层工具的逐项盘点见 §6.2–§6.5，可排/不可排的 bug 类别见 §6.6 边界清单。

---

## 8. 推荐路线（主轴：无界面模拟 + 极薄真浏览器冒烟）

### 8.1 A 线：本仓库开发环——「改完 UI → 模拟层自动验收 → 极薄冒烟 → 人看结论」

**总原则（A 线骨架）**：**模拟层排 ~95% 交互 bug + 极薄真浏览器冒烟层排边界**（CSP / iframe / postMessage 跨源 / 真实绘制——§6.6 清单）。交互问题尽量在无界面层排出（秒级、确定性、无浏览器依赖）；失败归因先查模拟层（逻辑 bug → 直接定位到模块），复现不了才下探渲染/浏览器层。**仓库现状**：测试基建已是 `bun test`（根 package.json `"test": "bun test"`）+ `@happy-dom/global-registrator`（packages/ui），多个测试 `import bun:test`——模拟层是延长现有基建，不是新工具链；但**状态机尚未抽出**（交互逻辑还在 React 组件里），且**面板动作回路全是 iframe+postMessage 边界**（这决定了第 1 步的切入点与第 4 步冒烟层必须保留的内容）。

**第 1 步：把交互逻辑抽成纯模块（状态机化，纯重构、零新依赖——本仓库现状的最大缺口就在这步）**
- 把 Inbox 窗口 / 数字化工厂卡片墙（选中、昼夜切换、机器人卡状态机）/ review 页的状态与动作从 React 组件里抽成纯 TS 模块：`(state, event) → state` 的 reducer 或显式状态机，不 import 任何 DOM API；组件只做「状态 → 渲染」与「事件 → dispatch」。
- 这是 Elm/Redux 传统的直接套用：update 是纯函数，才能脱离界面被 fuzz（§6.1）。落在 `packages/ui` 现有 seam（`configurePlannotatorUI()`）内做，不重建包。

**第 2 步：纯函数层 fuzz + 轨迹模拟（bun test / Vitest node 模式，无 DOM）**
- 不变量先行（成本最低）：`fc.property(arbState, arbEvent, …)` 断言不变量——如「重复 dispatch 同一审批事件不增加条数」「面板 id 永不重复」「归档需求的卡片不再响应动作」（fast-check 5.x，官方文档 §6.2）。
- 轨迹模拟第二步：`fc.modelRun` / `fc.commands` 对照简单模型跑随机事件序列，失败自动 shrink 成最小复现序列——这个序列本身就是给 agent 的归因输入。
- 若某块逻辑复杂到值得显式状态机（如面板生命周期：生成 → 渲染 → 动作往返 → 关闭），引入 XState 并用官方 MBT（v5 `xstate/graph` 生成路径断言；等 v6 稳定可切 `@xstate/test@beta` 的 `testPaths` + `cover.requirements`）；**不强制全仓状态机化**——Stately 官方也把「写/维护模型」列为主要前期成本。
- 测试即实现镜像的风险（Stately 官方警告）：模型/模型实现从**需求与验收标准**起草、人 review，不从实现反推。

**第 3 步：组件级驱动（happy-dom，无真浏览器——基建已在，扩展即可）**
- 本仓库已经在用 `bun test` + `@happy-dom/global-registrator`（packages/ui）跑测试：这一步只是把组件级测试接到同一套基建上。React 组件用 `@testing-library/react` + happy-dom（官方 Works With：Vitest/Bun/Jest/Testing Library）在 node 里 render + fireEvent + 断言可见文案与回调——布局之外的绝大多数组件 bug 在这层排出。
- postMessage 回路的**协议断言下沉到这里**：面板动作回路全是 iframe+postMessage 边界，但不真开 iframe——在模拟 DOM 里直接 dispatch `MessageEvent` 模拟面板对端、断言宿主状态迁移与回包消息形状（数据协议是纯逻辑）；iframe 沙箱/CSP/跨源强制留给冒烟层。
- 环境：happy-dom 官方支持 Bun；`bun test` node 环境即可，**不开 browser mode**（保持「测试不碰真浏览器、不出网」的既有沙箱习惯，`PLANNOTATOR_DATA_DIR` 临时目录红线不变）。

**第 4 步：冒烟层用什么（原浏览器路线压缩至此，只兜 §6.6 的边界）**
- 保留项（§6.6 清单的逐项兜底）：① 每入口 1 条冒烟——能打开、无 console error、关键交互真实点一遍（inbox / review / 工厂页）；② 工厂页昼/夜各 1 张 `expect(page).toHaveScreenshot()` 视觉基线（`page.emulateMedia({ colorScheme })` 切换、动态区 `mask`、基线 WebP、`snapshotPathTemplate` 按 `{platform}` 分）；③ 面板 iframe 真实加载冒烟（sandbox/CSP/postMessage 跨源）。
- 依赖与配套不变：`@playwright/test` ^1.66（1.65 起官方 Bun 支持，`bunx --bun playwright test`），`trace: 'retain-on-failure'`，agent 归因走 `npx playwright trace actions/snapshot` CLI（1.59），测试资产维护交给 Playwright Test Agents healer（`init-agents --loop=claude` / `--loop=opencode`）。来源：release-notes 1.56/1.59/1.65、https://playwright.dev/docs/test-agents
- 视觉失败时启用 VLM 裁判（Argos 官方工作流的自托管简化版）：确定性 diff 打底 → 「截图 + 验收标准」给 Claude 出结构化结论 → 人只读结论（§4.3）。VLM 不碰 DOM、不做动作。
- CI：冒烟层进独立 workflow（复用现有 inbox-e2e 经验），模拟层挂进普通 `test.yml`——前者分钟级、后者秒级，频率可以差一个量级。

**第 5 步：hooks 串联成闭环**
- UI 改动任务收尾（Stop/PostToolUse hook）自动跑两级：模拟层（Vitest + fast-check，秒级）→ 冒烟层（Playwright，分钟级）；失败回注归因（模拟层 = shrink 后的事件序列 + 模块名；冒烟层 = trace CLI 文本 + diff 截图路径）给同一 agent 修，最多 N 轮，仍失败才升级给人。
- 这条链路后台自动跑，**不弹任何确认框**（UX 硬规则）。

### 8.2 B 线：产品能力——把「agent 自验收」嵌进 Plannotator 交付流

**先例盘点（业界做到哪了）**：
- **组件级先例存在**：Skyvern `page.validate(prompt)`（页面状态断言命令化）；Playwright 1.59「Agentic video receipts」（agent 产出验收视频作为交付凭据）；Argos「agent 按 PR 意图审视觉 diff、可出 approve/request-changes」；OpenAI 官方要求 agent 自查实际结果；Playwright healer 自愈测试；**Stately 官方 MBT 指南明确「coding agent 可从测试与需求起草模型」**——这是「agent 写 UI → agent 自验收」最直接的官方方法论背书。
- **「agent 产出 → agent 自验收」的完整闭环产品，公开检索未发现现成品**——各平台都停在「平台审 agent 的产出」或「agent 自跑测试」，没有人把它做成「生成方交付前的强制门禁并附人审结论」。Plannotator 的 ExitPlanMode 拦截位 + 需求卡/交付物/审批流正好是这个门禁的天然宿主，属独有卡位（此判断基于本调研覆盖范围，标注为调研结论而非业界定论）。

**落地形态（全部遵守「独立模块 + inbox.ts 一行接线」红线）**：
1. **面板协议测试包（模拟层下沉，先做）**：面板与宿主的 postMessage 动作回路是协议，不是渲染——把「注入 `MessageEvent` → 断言宿主状态迁移与回包形状」做成共享测试包（happy-dom/node，秒级、无浏览器），在 A 线第 3 步先落地，厂长面板直接复用。这是 owner 方向在 B 线的落点：**面板的功能验收大部分不需要真开窗口**。
2. **厂长面板交付前自动验收（真浏览器层，后做）**：新模块（engine 式 start/stop）在交付物登记前起 Playwright 无头实例加载面板 HTML → 跑冒烟（加载无 console error + `toHaveScreenshot` 昼/夜）+ 需求文本作为验收标准交 VLM 判定 → 与协议包结果合并成 `{verdict, protocol, screenshots, 失败清单}` 挂到交付物上随 `request-review` 呈现。人审看到的不再是裸截图，而是「协议 3/3 通过 + 视觉建议 1 条 + 对比图」。
3. **ExitPlanMode 前的验收门（进阶，后做）**：Plannotator 本就以 hook 拦截 ExitPlanMode；对声明了 UI 变更的 plan，放行前跑「模拟层子集 + 冒烟子集」，把两层结果注入审阅页。控制时长（模拟层秒级、冒烟 ≤1–2 分钟），避免把 plan 审阅变成 CI 全量。
4. **验收标准结构化**：把「验收标准」作为需求卡/交付物的一等字段——Stately 官方指路：agent 从「测试 + 需求」起草交互模型（机器可执行），VLM 从同一份需求文本判定视觉（Midscene/Skyvern 证明自然语言验收标准可直接消费）；验收结论回写台账，与现有 trace/ledger 投影机制同构。
5. **边界**：VLM 判定只产出「建议结论 + 证据」，最终 verdict 仍是人（Argos 官方立场）；agent-facing 文本（验收报告模板若给 agent 读）遵守「永不翻译」红线；成本 = 面板一次协议包（免费）+ 一次无头加载 + 一次 VLM 调用，量级可控。

### 8.3 风险与边界

- **「95%」没有权威统计**：模拟层能排掉的比例是经验估计（未证实）；应以本仓库实测校准——上线半年后统计「冒烟层才抓到、模拟层没抓到」的 bug 占比，再决定冒烟层厚薄。模拟层排不掉的清单见 §6.6，其中视觉基线与安全边界冒烟不可再砍。
- **状态机抽取是本次路线的最大成本项**：不要一次性全仓状态机化；从「数字化工厂卡片墙选中/昼夜切换」「面板生命周期」这类事件密集、渲染简单的模块开始，先收割 fast-check 不变量（第 2 步前半，几乎零成本），再决定哪里值得显式状态机（Stately 官方：写/维护模型是主要前期成本）。
- **模型照抄实现的风险**（Stately 官方警告原话）：agent 只读实现会「copy a bug into the model and make the two agree」——模型必须从需求/验收标准起草并人审。
- **像素基线的平台耦合**：mac 与 win 渲染不同，基线必须分平台目录；开发机基线 ≠ CI 基线（Playwright 官方警告原文），本仓库 CI 是 Linux——要么 CI 只跑模拟层+功能断言、视觉基线只在开发机出，要么 CI 用固定 Docker 环境（Playwright 官方镜像）出基线。
- **自愈 ≠ 免维护**：Healenium/mabl/Playwright healer 都把修复变成「待审事件」；引入 healer 后需要审阅节奏，否则坏选择器被静默容忍。
- **基准分数不可横向比较**（§3.4）：选型依据应是本仓库页面的实测，而非厂商自报分。
- **computer-use 不进验收链**：模拟主轴下仅当未来出现「无 DOM 的桌面级验收」需求再评估（OpenAI 代码执行路径届时优先）。
