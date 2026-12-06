# 审阅工作台（审批卡片素材必带 + 一键进台）· Spec

> owner 2026-12-06 需求卡 req_01M94CX3YQ94QB0TP0MN023E8V。起因现场：svg-icons 案
> （req_01M93DJ5PDM2NSMTNR8BM6XN9T）的 figure-characters.md 送审单挂在审批面板里，
> 文本材料只有标题与路径，读不了；「审阅」按钮又因评审页只吃单文档而报
> 「Only documents open for review」——主人被留在没有材料的位置上裁决。
> 隐喻：**审批卡是案卷封面，材料必须订在卷里；「审阅」是翻开卷宗的阅览室，
> 裁决章还盖在封面那页**。

## Problem Statement

现链路（已核实）的两个缺口：

1. **材料不齐**。request-review 审批卡已有材料预览（ff1a6b57b 送审审批闭环：
   `RequestReviewPreview` 调 `/content`，md 用 `chatMarkdownHtml` 渲染、图片 data URI
   直显），但 html 交付物的 `html` 标志被客户端忽略——当 md 源码转义渲染；文本超
   200KB 被服务端静默截断，无任何提示；ref 是目录（如 svg-icons 技能包交付）时只有
   一条读不到的路径，没有任何浏览面。
2. **审阅入口不通**。「审阅」按钮直开**门控评审页**（spawnAnnotate 子进程），它只吃
   单文档（`/\.(md|markdown|txt|html?)$/i`）；多文件/目录/其他 kind 的交付物点了就
   报错。面板内也没有一个大视图阅读的地方——200KB 卡片预览读不完一份像样的文档。

两条链路在裁决处汇合（工坊「去审阅」与审批卡「审阅」都走 `reviewDeliverable` →
POST `/review` → 门控评审页 → stdout 裁决 → `reviewVerdict` + 通知产出会话），这条
裁决主干**不动**。

## Solution

**素材必带 + 阅览室**。两件东西：

1. `DeliverableMaterial`——交付物素材渲染组件（md/html/文本/图片/目录提示），审批卡
   预览与工作台共用同一套渲染，卡上是紧凑态（限高滚动），台内是大视图态。
2. `ReviewWorkbench`——审阅工作台，全屏浮层（大视图、聚焦阅读、多文件浏览）；审批卡
   「审阅」按钮一律开台，不再挑 kind；门控评审页降为台内的次级入口（仅单文档可批注时
   显示），批注裁决能力原样保留。

```
审批卡(request-review)                    工坊交付物(登记链路)
  │ 默认带材料:DeliverableMaterial 紧凑态     │ 历史交付物事件行加「看材料」
  │   md/chatMarkdownHtml · 图/data URI      │
  │   html/预览⇄源码 · 目录/文件数提示        │
  ▼                                        ▼
「审阅」按钮 ──────────▶ ReviewWorkbench 浮层 ◀──── 「看材料」按钮
                          左轨:文件栏(目录时) + 右栏:大视图阅读
                          台内次级入口:「门控评审页」(仅单文档 annotatable)
                                        │
                                        ▼
                    reviewDeliverable → /review → 门控评审页（裁决主干,不动）
```

## User Stories

1. 作为主人，我想让送审卡默认带着可读的材料（md 排版、html 预览、图片直显），这样我不用离开审批面板就能读完一份交付物
2. 作为主人，我想点「审阅」进入一个大视图工作台，目录型交付物能在文件栏里逐个翻，这样多文件交付不再是死路
3. 作为主人，我想 html 交付物在「预览 / 源码」间切换，预览不执行任何脚本、不发起任何网络请求，这样看别人写的 HTML 也安全
4. 作为主人，我想超长文档懒加载分段渲染，这样大文件不卡死面板
5. 作为主人，我想门控评审页（逐条批注裁决）依然可达，这样批注裁决的习惯不被打断

## 现有代码盘点（spec 依据，已逐文件核实）

| 件 | 位置 | 现状 |
|---|---|---|
| 审批卡 | `packages/inbox/components/ButlerApprovals.tsx` | `ApprovalCard`（批阅台聚焦单）；`RequestReviewPreview` 只处理 text/image，忽略 `html`；「审阅」按钮直调 `reviewDeliverable`；工作区在飞修补（审阅按钮诚实性）将被本 spec 取代 |
| 工坊面板 | `packages/inbox/requirements/components/RequirementsPanel.tsx` | 无独立交付物列表；交付物以历史事件行呈现（带去批注/去审阅按钮） |
| 客户端 API | `packages/inbox/requirements/api.ts` | `deliverableContent(id, dlvId)`、`reviewDeliverable`、`annotateDeliverable` |
| 内容路由 | `packages/server/requirements.ts` `deliverableContent` | 只读 ref 本体；SVG→data URI、图片 2MB、文本 200KB 截断（无截断标志）；same-origin 限制 |
| 送审路由 | 同上 `/review` | 单文档正则闸；每需求一把锁；stdout 裁决协议 |
| 渲染器 | `@plannotator/ui/components/chat` `chatMarkdownHtml` | 净化语义 HTML，聊天与审批卡同款（复用，不另造） |
| 浮层先例 | `ib-desk-config`（Butler.tsx 配置浮层）、`BottomSheet.tsx` | 工作台浮层的形态与焦点管理先例 |
| 交付物类型 | `packages/core/requirements-types.ts` | design-doc / test-report / checklist / link / file |

## 改动清单

### 1. 服务端：内容读取扩展（`packages/server/requirements.ts`）

**`GET /api/requirements/:id/deliverables/:dlv/files`**（新，same-origin 限制同 `/content`）：

- ref 解析复用 `fileTargetOf`（pn- 注册表解 target、相对路径按 `projectRootOf` 绝对化；活会话 URL 返回 `{session}` 提示）。
- ref 是文件 → `[该文件]`；ref 是目录 → 递归列文件：深度 ≤3、总数 ≤300、跳过隐藏目录与 `node_modules`；返回 `[{ path(相对 ref 目录), name, size, dir }]`，目录在前、名字排序。
- 只列元数据不读内容；http(s) ref 返回 `{link}`（不做远程拉取，范围外）。

**`GET .../deliverables/:dlv/content` 扩参**（缺省行为不变，审批卡零波及）：

- `?file=<相对路径>`：仅当 ref 解析为目录时可用；`join(目录, 相对路径)` 后做包含校验（resolve 后必须以目录为前缀，拒绝 `..`），仍走同一套后缀判断与安全读。**目录逃逸=403**。
- 截断诚实化：文本/图片被截断时返回 `truncated: true, total_bytes: N`。
- `?full=1`：文本上限 200KB → 2MB（工作台整篇读）；`?full=1&from=<字节偏移>` 返回 `{ text, next_from, eof }`——读 512KB 后向前找最近换行（至多 +64KB）切齐行边界，供懒加载续段。
- 图片维持 2MB data URI 上限（超限也带 truncated 标志）。

安全边界不变：只读本地文件、same-origin、无路径猜测、无网络请求；写权限模型零触碰。

### 2. 客户端 API（`packages/inbox/requirements/api.ts`）

- `deliverableFiles(id, dlvId)`：读 `/files`。
- `deliverableContent` 扩参 `{ file?, full?, from? }`。

### 3. 素材渲染组件 `DeliverableMaterial`（新，`packages/inbox/components/DeliverableMaterial.tsx`）

props `{ requirementId, deliverableId, size: 'card' | 'desk' }`，自管读取态。按内容分支：

- **md / 文本**：`chatMarkdownHtml` 渲染（同聊天/审批卡，净化 HTML，无类名，样式挂在 `ib-butler-md` 同款类上）。表格/代码块/标题排版由现有渲染器与样式承担。
- **图片（含 SVG）**：`<img>` data URI 直显（现状语义不变，验收第三条不回归）。
- **html：双视图**。头部小切换「预览 / 源码」，默认预览：
  - 预览 = `<iframe sandbox="" srcDoc={…}>`。sandbox 空串=无脚本、opaque origin；srcdoc 头部注入 `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline' data:; img-src data: blob:;">`——脚本面为零、远程请求面为零（连交付 HTML 里的远程图/远程 CSS 也掐断），只留内联样式与 data/blob 图。**不用** `@plannotator/ui` 的 `HtmlViewer`：那是批注视图，桥脚本默认 `allow-scripts` 还拖 185KB 桥进来；工作台是纯阅读，不给脚本任何执行面。此处不是重造文档 UI，是安全预览原语（iframe sandbox 是平台能力，样式沿用现有 token）。
  - 源码 = 等宽 `<pre>`（同代码块样式），走文本渲染分支（含懒加载）。
- **目录 ref**：紧凑态显示文件数与首个文件名（「N 个文件 · 点审阅进工作台逐个看」）；台内态驱动文件栏。
- **link / 二进制 / 读不到 / pn- 会话引用**：维持现有 hint 文案口径（「这类材料去工坊看」）。
- **大文件（>1MB）**：不整篇渲染。先取首段 512KB 渲染，阅读到底（IntersectionObserver 哨兵）自动续段 append；md 分段按行边界切，逐段渲染拼接（块级结构不被切断，也避免整篇重渲的 O(n²)）。状态行「已读 X KB / 共 Y KB」。
- 阈值常量集中在文件顶部：`INLINE_LIMIT = 1MB`、`CHUNK = 512KB`，调参改一处。

### 4. 审阅工作台 `ReviewWorkbench`（新，`packages/inbox/components/ReviewWorkbench.tsx`）

- **形态：全屏浮层**（沿用 `ib-desk-config` 浮层先例，占满主区域，`role="dialog"` `aria-modal`，portal 到 body；Esc / scrim / × 关闭；焦点圈在浮层内——BottomSheet 的焦点管理思路，桌面无拖拽）。不选独立页面：审批面板正在等裁决，读完关浮层即回卡，裁决动线不断。
- **布局**：头部 = 标题（交付物 title）+ kind 徽 + ref 路径 + 「门控评审页」次级按钮（仅 ref 为单文档且后缀可批注时显示，点了仍走 `reviewDeliverable`，服务端幂等/锁协议原样）+ 关闭钮。
  - 单文件：正文大栏居中（最大宽 ~860px 聚焦阅读），`DeliverableMaterial size="desk"`。
  - 目录：左侧文件栏（复用批阅台左轨视觉语言：文件名 + 大小微徽，目录缩进），右栏阅读；文件栏项按后缀标类型点（md/html/图/文本/二进制灰点）。当前文件状态在 URL 无关的组件态里，点文件即 `?file=` 读取。
- **接线**：`ApprovalCard` 的「审阅」按钮改为开台（`useState` + portal，状态留在卡片内，不抬到 Butler.tsx）；工坊历史交付物事件行加「看材料」小按钮开同一个台（`RequirementsPanel.tsx`，与去批注/去审阅并列）。两个入口共用组件，零新链路。

### 5. 审批卡预览升级（`ButlerApprovals.tsx`）

- `RequestReviewPreview` 换成 `DeliverableMaterial size="card"`（限高滚动区，样式沿用 `ib-butler-ap-material`）——html 卡上即有双视图小切换，截断给「已截断 · 点审阅读全文」。
- 「审阅」按钮：request-review 单一律显示、一律开台；工作区在飞的 `reviewable` 启发式与「评审页只吃单文档」提示语退役（其 `detail.ref` 客户端字段保留，卡上目录提示用到）。
- 批准 / 拒绝 / 以后直接允许 / 补充话术：原样不动。

### 6. 工坊对齐（`RequirementsPanel.tsx`）

交付物历史事件行与「去批注 / 去审阅」并列加「看材料」（开 `ReviewWorkbench`）——登记链路的素材必带。会话行「去审阅」与历史「去审阅」语义是批注裁决，**不动**。

### 7. 不动清单（验收时对照）

- 裁决流程：approve/deny/always、deny→退回裁决落账、送审联动挂单、裁决通知产出会话——全不动。
- 权限模型：审批 auto 表、same-origin、serverSession 写校验——全不动。
- 管家动作通道协议：动作名/管道/幂等键/refresh——全不动。
- 门控评审页 spawn、stdout 裁决协议、每需求一把锁——全不动。

## 大文件阈值定案（开放问题落定）

| 面 | 阈值 | 行为 |
|---|---|---|
| 卡片预览 | 200KB（服务端现状） | 截断带标志，提示进工作台 |
| 工作台整篇 | ≤1MB 直读直渲 | `?full=1`（服务端硬顶 2MB） |
| 工作台懒加载 | >1MB，512KB/段 | 行边界切段，滚动到底自动续，状态行示进度 |
| 图片 | 2MB data URI（现状） | 超限截断带标志 |
| 文件栏 | ≤300 项 / 深度 ≤3 | 超限给「只列出前 300 项」提示 |

## 改动文件总表

| 文件 | 改什么 |
|---|---|
| `packages/server/requirements.ts` | `/files` 新路由；`/content` 扩 `file=`/`full=`/`from=` 与截断标志；目录逃逸 403 |
| `packages/inbox/requirements/api.ts` | `deliverableFiles`；`deliverableContent` 扩参 |
| `packages/inbox/components/DeliverableMaterial.tsx` | 新：素材渲染（md/html 双视图/图/懒加载） |
| `packages/inbox/components/ReviewWorkbench.tsx` | 新：工作台浮层（文件栏+阅读栏+门控评审页入口） |
| `packages/inbox/components/ButlerApprovals.tsx` | 预览换组件；审阅按钮改开台；退役单文档启发式 |
| `packages/inbox/requirements/components/RequirementsPanel.tsx` | 交付物事件行加「看材料」 |
| `packages/inbox/components/butler.css`、`packages/inbox/inbox.css` | 工作台与双视图样式（`ib-*`，现有 token；均在既有 `@source` 范围内，无需新增） |

## 测试

- 服务端：`/files` 列目录（深度/上限/隐藏目录跳过）、`?file=` 包含校验（`..` 逃逸 403）、`full=1` 与分段 `from=` 行边界、截断标志；落 `tests/` 现有 requirements 路由测试旁，沙箱 `PLANNOTATOR_DATA_DIR`。
- 客户端：`DeliverableMaterial` 分支（md 渲染/html 双视图默认预览/图直显/截断提示/目录计数）；既有审批测试（`inbox-butler-actions-request-review.test.ts`、`inbox-approvals.test.ts` 等）全绿回归。

## 验收（对照需求卡）

- [ ] md 交付物在审批卡内渲染可读（标题/代码块/表格正常）——试金石 figure-characters.md 的表格与红线清单
- [ ] html 交付物支持预览/源码双视图切换；预览无脚本、无网络请求（CSP 掐断）
- [ ] 点「审阅」进入工作台，目录型交付物可浏览全部文件并切换
- [ ] 图片类交付物直显不回归（unicorn SVG 历史单）
- [ ] 现有审批流程（批准/退回/批注）不受影响——不动清单逐条对照 + 既有测试回归
- [ ] 试金石：pending 单 apr_01M94BDFH04GBZZ3YR5B95YGS2（figure-characters.md，6.6KB），主人在面板内直接读完全文并完成裁决
