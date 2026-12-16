# macOS 安装步骤（给 Agent 执行）

> 读者是运行在用户 macOS 机器上的 Agent（例如 Claude Code）。按顺序执行命令、逐步验证；
> 遇到"需要用户操作"的地方停下来告诉用户。不确定文件在哪、或用户是否用 OpenCode 时，先问。
> **用户已装过旧版？直接跳到「第 8 节 更新」，不要重走安装。**

## 0. 清点安装文件

用户应把这几个文件放在同一个文件夹里（常见是 `~/Downloads/` 下某个文件夹，路径以用户给的为准）。

```bash
cd "<安装文件所在目录>"
ls -la
```

确认至少有以下文件（版本号以实际为准，本包是 0.29.1）：

| 文件 | 用途 |
| --- | --- |
| `plannotator-darwin-arm64.tar.xz` | 二进制，Apple 芯片（M1/M2/M3…）用 |
| `plannotator-darwin-x64.tar.xz` | 二进制，Intel 芯片 Mac 用 |
| `plannotator-plugin-0.29.1.zip` | Claude Code 插件 |
| `plannotator-opencode-plugin-0.29.1.zip` | OpenCode 插件（仅用户用 OpenCode 时才需要） |
| `INSTALL.zh-CN.md` | 给用户看的完整说明（可选） |

缺文件就告诉用户缺哪个，不要自己编造或去别处下载。

## 1. 判断芯片架构

```bash
uname -m
```

- 输出 `arm64` → 用 `plannotator-darwin-arm64.tar.xz`
- 输出 `x86_64` → 用 `plannotator-darwin-x64.tar.xz`

## 2. 安装二进制到 `~/.local/bin/plannotator`

把下面命令里的 `ARCH` 换成 `arm64` 或 `x64`（按第 1 步结果）：

```bash
mkdir -p "$HOME/.local/bin"
tar -xJf "plannotator-darwin-${ARCH}.tar.xz" -C "$HOME/.local/bin"
mv -f "$HOME/.local/bin/plannotator-darwin-${ARCH}" "$HOME/.local/bin/plannotator"
chmod +x "$HOME/.local/bin/plannotator"
xattr -d com.apple.quarantine "$HOME/.local/bin/plannotator" 2>/dev/null || true
```

> 说明：`xattr` 是去掉"从网络下载"的隔离标记，否则首次运行会被 Gatekeeper 拦。

**把它加进 PATH（zsh）**——先看有没有，没有才追加，别重复写：

```bash
grep -q 'HOME/.local/bin' "$HOME/.zshrc" 2>/dev/null || \
  printf '\nexport PATH="$HOME/.local/bin:$PATH"\n' >> "$HOME/.zshrc"
```

**验证**（用绝对路径验证，不依赖新开终端）：

```bash
"$HOME/.local/bin/plannotator" --version
```

期望输出 `plannotator 0.29.1`（或对应版本号）。

- 报 `bad CPU type in executable` → 选错了 ARCH（Intel/Apple 芯片弄反）。
- 报 `killed` / 无法验证开发者 → 再执行一次 `xattr -d com.apple.quarantine`。
- 报文件不存在 → `tar -xJf` 先看看解压出来叫什么名字：`tar -tJf plannotator-darwin-${ARCH}.tar.xz`。

> 本步骤之后，本文其余命令都用 `"$HOME/.local/bin/plannotator"` 全路径——因为当前
> 终端会话的 PATH 可能还没刷新。

## 3. 安装 Claude Code 插件（用户用 Claude Code 时）

解压到固定目录 `~/tools/`：

```bash
mkdir -p "$HOME/tools"
unzip -q -o plannotator-plugin-0.29.1.zip -d "$HOME/tools"
ls "$HOME/tools/plugin/.claude-plugin/marketplace.json"
```

`~/tools/plugin` 这个目录就是"市场"（marketplace）。

**优先用 claude CLI 安装**（Agent 可以直接执行）：

```bash
claude plugin marketplace add "$HOME/tools/plugin"
claude plugin install plannotator@plannotator --yes
claude plugin list
```

`claude plugin list` 里能看到 `plannotator` 即成功。

**如果 `claude` 命令不可用**（或 CLI 报错），改让用户在 Claude Code 对话框里手动输入这两行：

```
/plugin marketplace add ~/tools/plugin
/plugin install plannotator@plannotator
```

装好后**告诉用户重启 Claude Code**（退出再打开）插件才会生效。

不要手改 `~/.claude.json` 或 `~/.claude/` 里的配置来"模拟安装"；用上面的 CLI/斜杠命令。

## 4. 启动收件箱 / 看工厂界面

```bash
"$HOME/.local/bin/plannotator" inbox
```

- 它会启动本机 Inbox 服务并打开浏览器（默认 `http://localhost:65455/`，端口被占用会自动换，
  **以终端打印的 URL 为准**）。
- 打开后：浏览器左侧栏点「数字化工厂」进入低多边形 3D 牧场（地址以 `#factory` 结尾）。
  想看旧版 2D 画面就在地址后加 `&fct2d`（`#factory&fct2d`）。
- 不需要 bun/node。服务在后台常驻，`plannotator inbox status` 看状态，
  `plannotator inbox stop` 停掉。

把终端打印出来的 URL 告诉用户。

## 5. （可选）OpenCode 插件——只有用户用 OpenCode 时才做

先问用户是否用 OpenCode；不用就跳过整节。

```bash
mkdir -p "$HOME/tools"
unzip -q -o plannotator-opencode-plugin-0.29.1.zip -d "$HOME/tools"
ls "$HOME/tools/plannotator-opencode-plugin-0.29.1/package.json"
```

得到目录 `$HOME/tools/plannotator-opencode-plugin-0.29.1`（这里是绝对路径，macOS 用正斜杠）。

编辑 `~/.config/opencode/opencode.json`（没有就新建；**先备份**，合并进去，不要覆盖用户原有配置）：

- **OpenCode 2**：在顶层加 `"plugins": [{ "package": "/Users/<用户名>/tools/plannotator-opencode-plugin-0.29.1" }]`
  （已有 `plugins` 数组就追加一项）
- **OpenCode 1**：在顶层加 `"plugin": ["/Users/<用户名>/tools/plannotator-opencode-plugin-0.29.1"]`

注意：

- 路径写成绝对路径；`$HOME` 要展开成真实用户目录（如 `/Users/zhangsan/...`）。
- 改完用 `python3 -m json.tool ~/.config/opencode/opencode.json` 校验 JSON 合法。
- **不要加 `mcp` 配置**——插件已含全部收件箱能力，加 MCP 会导致消息归属记错。

然后重启 OpenCode（或运行 `opencode2 reload`），验证：

```bash
opencode2 plugin list
```

看到 plannotator 即成功。

## 6. 常见问题

| 现象 | 处理 |
| --- | --- |
| `command not found: plannotator` | 新开终端，或直接用全路径 `"$HOME/.local/bin/plannotator"` |
| 首次运行被 Gatekeeper 拦 / 提示"无法验证开发者" | `xattr -d com.apple.quarantine "$HOME/.local/bin/plannotator"` |
| `bad CPU type in executable` | 换另一个架构的 tar.xz（arm64 ↔ x64） |
| 浏览器没弹出 | 看终端里打印的 URL，手动打开；或 `open <URL>` |
| 界面看不到「数字化工厂」 | 确认跑的是本包二进制：`"$HOME/.local/bin/plannotator" --version` 应为 0.29.1 |
| 数据在哪 | `~/.plannotator`（收件箱/需求等），`~/plannotator-butler`（管家）；不联网上传 |

## 7. 完成后向用户汇报

简短告诉用户：

1. 装了什么版本、二进制路径（`~/.local/bin/plannotator`）；
2. Claude Code 插件是否安装成功（`claude plugin list` 结果），并提醒**重启 Claude Code**；
3. 收件箱地址 URL，以及「数字化工厂」入口在侧栏；
4. 若装了 OpenCode 插件，说明已写入哪个配置文件、要重启 OpenCode；
5. 中途哪一步没做成/需要用户手动做什么。

## 8. 更新（已有安装，升级到新包）

> 本节自足：只拿这份文档 + 新包文件夹，就能把旧安装升到新包。按顺序做，每步验证。

**更新不丢任何数据。** 数据与代码分开存放——收件箱/需求/审批（`~/.plannotator`）、
管家台账/聊天历史/偏好/电话簿（`~/plannotator-butler`）、模型大脑会话
（`~/plannotator-butler/state.json` 的 sessionId，新二进制启动时自动续上，管家接着
之前的记忆聊）全部保留。启动时被覆盖的只有三样**配置类**文件：人设
`~/plannotator-butler/AGENTS.md`、`opencode.json`、`.opencode/skills/butler-*`——
这正是新规则生效的通道，无需手动迁移。

**新旧包版本号可能相同（如都是 0.29.1）**，`--version` 分不出新旧——判断新包以
**包文件夹的日期**（文件夹名如 `v0.29.1-20261216`，或文件修改时间）为准。

### 8.0 找到新包与旧安装

```bash
cd "<新包文件夹>"                       # 用户给的路径；ls -la 清点，文件清单同第 0 节
ls -la "$HOME/.local/bin/plannotator"   # 旧二进制（本套安装的默认路径）
ls "$HOME/tools/plugin/.claude-plugin/marketplace.json" 2>/dev/null && echo CC插件在
ls -d "$HOME/tools/plannotator-opencode-plugin-"* 2>/dev/null && echo OC插件在
```

- 旧二进制不在默认路径 → `command -v plannotator` 找真实路径，后续用它替换；
  找不到就问用户当初装在哪。
- 没装过插件 → 对应步骤跳过。

### 8.1 备份（数据 + 旧二进制）

```bash
DEST="$HOME/plannotator-backup/$(date +%Y%m%d-%H%M)"
mkdir -p "$DEST"
[ -d "$HOME/.plannotator" ] && cp -R "$HOME/.plannotator" "$DEST/"
[ -d "$HOME/plannotator-butler" ] && cp -R "$HOME/plannotator-butler" "$DEST/"
[ -f "$HOME/.local/bin/plannotator" ] && cp "$HOME/.local/bin/plannotator" "$DEST/plannotator.oldbin"
ls -la "$DEST"
```

备份里能看到数据目录（或旧二进制）才算过；都没有说明旧安装不在预期位置，停下问用户。

### 8.2 停服务

```bash
"$HOME/.local/bin/plannotator" inbox stop
"$HOME/.local/bin/plannotator" inbox status   # 期望：未在运行（或 command 找不到=旧路径已失效）
```

### 8.3 换二进制

按第 1 节判架构（`uname -m`），然后同第 2 节：

```bash
tar -xJf "plannotator-darwin-${ARCH}.tar.xz" -C "$HOME/.local/bin"
mv -f "$HOME/.local/bin/plannotator-darwin-${ARCH}" "$HOME/.local/bin/plannotator"
chmod +x "$HOME/.local/bin/plannotator"
xattr -d com.apple.quarantine "$HOME/.local/bin/plannotator" 2>/dev/null || true
ls -l "$HOME/.local/bin/plannotator"   # 修改时间应是新包的日期
```

### 8.4 换 Claude Code 插件（装过才做）

```bash
unzip -q -o plannotator-plugin-0.29.1.zip -d "$HOME/tools"
claude plugin marketplace add "$HOME/tools/plugin" 2>/dev/null || true
claude plugin update plannotator@plannotator
claude plugin list   # 能看到 plannotator 即成功
```

`update` 报错就重跑一次 `claude plugin install plannotator@plannotator --yes`。
提醒用户**重启 Claude Code** 后生效。

### 8.5 换 OpenCode 插件（装过才做）

```bash
unzip -q -o plannotator-opencode-plugin-0.29.1.zip -d "$HOME/tools"
cd "$HOME/tools/plannotator-opencode-plugin-0.29.1"
PLANNOTATOR_OPENCODE_POSTINSTALL=1 node scripts/postinstall.cjs   # 刷新命令存根与技能
```

（`opencode.json` 里登记的还是同一路径，无需改配置。）让用户重启 OpenCode。

### 8.6 启动并验证

```bash
"$HOME/.local/bin/plannotator" inbox
```

- 服务起来、浏览器打开，**打开终端打印的 URL**；
- 收件箱：线程/需求/审批记录都还在；
- 管家页：聊天历史、各需求台账都在；
- 让用户随口问管家一件**之前聊过的事**，它答得上来 = 大脑会话续上了；
- 界面有新功能（比如工单档案里的「需求上下文」卡片）= 新包确实生效。

### 8.7 出错红线与回退

- 任何一步失败：停下报告，**不要**删 `~/.plannotator` 或 `~/plannotator-butler` 里的
  任何东西——那是用户的全部数据。
- 回退：`plannotator inbox stop` → 用 `$DEST/plannotator.oldbin` 覆盖回
  `~/.local/bin/plannotator` → 启动。数据目录通常无需动；真被改坏了，把
  `$DEST` 里备份的两个目录原样拷回 `$HOME`。
