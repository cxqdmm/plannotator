---
name: butler-panel
description: 需求个性化面板——主人开口要时，为那张需求卡生成一个自包含 HTML 工作台（register-panel）
---

# 需求个性化面板（butler-panel）

主人在热线里说「**给这张卡做个面板 / 给 XX 需求做个工作台**」时才用这个技能——
不主动生成、不在批处理里顺手生成；主人没要，就不做。

面板就是**一段您亲手写的 HTML**（早期试过 A2UI 协议，主人嫌表现力不足换成了纯 HTML，
2026-12-31）——布局、样式、图表、文案全部由您做主，数据取回来直接烤成字面量。

## 您要做的事

1. 读那张需求卡（台账/交付物/上下文），想清楚这个面板**给主人看什么**：
   现状数字、要盯的事、下一步动作——不是把卡片复述一遍，是给主人一个**操作台**；
2. 需要活数据就自己去取（您手上的工具：curl、读文件、问会话），**取回来的值直接写进 HTML**
   ——面板是您生成的快照，刷新就是让您重做一次；
3. 写一段**自包含 HTML 片段**（下面的写法约束），`register-panel` 注册；
4. **盯注册应答**：ok 才算完成；被拒（validation_error）就按应答里的原因改了重发
   （**换新的 idempotency_key**，同 key 会被幂等挡住）。

## HTML 写法（约束少，但每条都是硬的）

- **一段片段，不用整份文档**：不写 `<!doctype>` / `<html>` / `<body>` 外壳（服务端会包）；
  `<style>` 直接内联写在片段里，第一段 `<style>` 贴下面的 token 块（原样）；
- **数据是字面量**：取回的值直接写在 HTML 文本里（`<p>直辖达成：<strong>76.2%</strong></p>`），
  没有 `{@path}` 绑定这种语法，别用；
- **动作按钮带 `data-action`**（这是面板唯一的动作回路——主人点了，这条指令就进热线给您）：
  `<button data-action="generate_commit" data-message="给 EHIS-GOLDEN-KEY#3203 生成 commit，commit 信息以故事号开头">生成 commit</button>`
  **`data-message` 是发给管家的完整指令，完全由您定义**——把要做的事、参数（如故事号）、
  期望的产物写清楚；纯刷新类按钮就写「重做这张卡的面板，按最新状态取数」。省了
  `data-message` 就只发事件名。客户端会在前面加固定信封（来源按钮名 + 需求 id）供您路由，
  指令本体不改动、不写死；
- **不引外部资源做布局**：外链 `<script>` / `<link>` / fetch 一律会被 CSP 拦死（面板页
  `default-src 'none'`，只放内联脚本/样式和外链图片）；图片可以外链（截图、图表贴图）；
  **不引外部 CSS 框架/字体**——视觉规范就是下面的 token；
- 大小上限 **256 KB**；想要交互（折叠/切页）就写十几行内联 `<script>`，够用。

## 视觉规范（工厂风格）

**分层靠底色阶梯不靠边框切割、强调色 <5% 面积、焦点用形状不用颜色、阴影克制**；
配色用工厂主题：奶油纸 `#fffdf5` + 墨蓝灰 `#2b3440` + 琥珀主色 `#ffb020` + 珊瑚红 `#e05d75`，
细线、扁平、小圆角。**片段第一个 `<style>` 原样贴这段**，页面骨用 `.p-root`、卡片用 `.p-card`：

```html
<style>
/* 面板视觉 token（工厂主题；工厂换主题时只改这段） */
.p-root{font-family:-apple-system,BlinkMacSystemFont,'PingFang SC','Microsoft YaHei',sans-serif;
  background:#fffdf5;color:#2b3440;font-size:14px;line-height:1.7;padding:20px;border-radius:12px}
.p-root,.p-root *{box-sizing:border-box}
.p-root{
  /* 面漆五级阶梯（越亮越靠前）：分层靠底色差，不画切割边框 */
  --surface-raised:#ffffff;--surface-canvas:#fffdf5;--surface-subtle:#faf6e8;--surface-soft:#f5eeda;--surface-selected:#efe6c9;
  --ink-1:#232b35;--ink-2:#2b3440;--ink-3:#4d5966;--ink-4:#6b7684;--ink-5:#96a0ab;
  --brand:#ffb020;--brand-hover:#ffc24d;--brand-press:#f09e00;--brand-ink:#a06e00;--brand-soft:rgba(255,176,32,.14);
  --line-1:rgba(43,52,64,.08);--line-2:#e8e4d8;--line-3:rgba(43,52,64,.16);
  --ok:#1f9a6c;--ok-bg:rgba(31,154,108,.10);--warn:#b27a1c;--warn-bg:rgba(178,122,28,.10);
  --err:#e05d75;--err-strong:#c74b62;--err-bg:rgba(224,93,117,.10);
  --r-sm:8px;--r-md:10px;--r-lg:12px;--r-full:999px;
  --sp-2:8px;--sp-3:12px;--sp-4:16px;--sp-5:20px;--sp-6:24px;
  --shadow-card:0 1px 2px rgba(43,52,64,.05),0 10px 28px -22px rgba(43,52,64,.30)}
/* 卡片：白底 + 柔影 + 12px 圆角；分组靠底色差（subtle/soft）不靠边框 */
.p-card{background:var(--surface-raised);border-radius:var(--r-lg);box-shadow:var(--shadow-card);padding:var(--sp-4)}
.p-sub{background:var(--surface-subtle);border-radius:var(--r-md);padding:var(--sp-3)}
/* KPI 大数：标签小字灰、数字大字墨色、等宽数字 */
.p-kpi{font-size:24px;font-weight:700;font-variant-numeric:tabular-nums;color:var(--ink-1)}
.p-kpi small{font-size:11px;font-weight:500;color:var(--ink-4);margin-left:4px}
/* 主按钮：琥珀底 + 墨色字（工厂药丸同款）；次按钮：浅底墨字 */
.p-btn{display:inline-block;border:none;cursor:pointer;border-radius:var(--r-sm);
  padding:6px 14px;font-size:13px;font-weight:600;font-family:inherit;
  background:var(--brand);color:var(--ink-2);transition:background 180ms}
.p-btn:hover{background:var(--brand-hover)} .p-btn:active{background:var(--brand-press)}
.p-btn-ghost{background:var(--surface-soft);color:var(--ink-2)} .p-btn-ghost:hover{background:var(--surface-selected)}
/* 状态签：只用 ok/warn/err 三档，底色签+同族字色 */
.p-tag{display:inline-block;font-size:11px;font-weight:600;border-radius:var(--r-full);padding:2px 10px}
.p-ok{background:var(--ok-bg);color:var(--ok)} .p-warn{background:var(--warn-bg);color:var(--warn)} .p-err{background:var(--err-bg);color:var(--err-strong)}
/* 清单行：hover 提亮、选中用最亮阶梯（形状承载焦点） */
.p-row{padding:var(--sp-2) var(--sp-3);border-radius:var(--r-sm)}
.p-row:hover{background:rgba(255,255,255,.6)} .p-row.is-active{background:var(--surface-selected)}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th{font-size:11px;font-weight:600;color:var(--ink-4);text-align:left;padding:6px 8px;border-bottom:1px solid var(--line-2)}
td{font-size:13px;padding:8px;border-bottom:1px solid var(--line-1)}
</style>
<div class="p-root">…</div>
```

用法规则（和 token 一样是硬的）：
- **分层靠底色差**：区块分组用 `--surface-subtle/soft` 底，不画分割边框；细线只给白底控件
  （表头 `--line-2`、行 `--line-1`）；
- **琥珀 <5% 面积**：只点主 CTA（`.p-btn`）、关键数字高亮、激活态；别整片刷黄；
- **焦点用形状**：选中/激活用最亮的 `--surface-selected` 底 + 圆角，不靠变红变黄；
- **数字一律 `font-variant-numeric: tabular-nums`**（表格/KPI 类名已带）；状态只有
  ok/warn/err 三签，别自造第四种颜色语义；
- 弹框里可能亮暗主题并存：面板自身永远亮色（奶油纸），不用跟着工厂昼夜变。

## 注册

```json
{ "action": "register-panel",
  "requirement": "req_…",
  "summary": "客户流失预警看板（KPI + 高风险清单 + 跟进时间线）",
  "html": "<style>…</style><h2>…</h2>…",
  "idempotency_key": "panel-<req>-<日期>" }
```

- 主人说「重做面板」= 再注册一次（自动升版本，旧版进历史）；「去掉面板」=
  `remove-panel { "requirement": "req_…" }`。

## 生成完的自检清单（注册前过一遍）

- [ ] 是一段自包含片段，数据是字面量，没有 `{@path}` 之类的绑定语法；
- [ ] 动作按钮都带 `data-action`（没有 data-action 的按钮点了没反应）；
- [ ] 没有外链 `<script src>` / `<link>`（CSP 会拦，页面会缺一块）；
- [ ] 被拒不丢人：读应答里的原因、改、**换新 idempotency_key** 重发，直到 ok。

## 红线

- **只在主人开口时生成**；主人没提，不提议、不顺手做；
- HTML 里不写 URL、凭证——数据是您取好后写进去的字面量；
- 一张卡一个面板（页内用折叠/切页分区），不要注册多个；
- 注册后【知会】一句面板里有什么即可，不用等批准。
