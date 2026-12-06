# 阶段编排全量去自动化（阶段变更只出管家判断或主人手动）· Spec

> owner 2026-12-06 修订卡（第二程）拍板，管家转达原话：「所有的阶段推进，不要用自动化
> 流程来做，这个本来就该是管家在推进的过程中自己的判断来推进」。口径从宽：**任何自动
> 阶段推送都去掉**——含批准收敛自动推「已完成」、含裁决退回/变更登记的机械回 dev，
> 不止「已完成」一处。
> 隐喻：**阶段是管家手里的排期，不是流水线上的行程开关**——事件只报事实，扳不扳开关
> 由管家判断（或主人亲手）。

## Problem Statement

现存两条机械推阶段的链路（全库逐点核实后的全部存量，见矩阵）：

1. **收敛看护②**：裁决批准 → `convergedRequirement` 判定通过 → 自动 `set-stage done`
   （inbox.ts 借管家动作通道带 `{approved: true}` 旁路审批）——「标记完成」是机器的
   判断，不是管家的。
2. **变更登记重开**（收敛看护①与手动/会话变更共用 `store.change`）：R 号自增之外，
   **阶段超 dev 机械回 dev**——退回返工的复工是机器定的，管家与主人只被通知。

另：agent 的 `progress` op 带 `to` 参数可直接推阶段（inbox-mcp-requirements.ts:112）。
它不是「自动」（是 agent 显式动词），但验收第二条「变更仅出管家或主人」容不下第三只手
——按验收口径一并收掉（本 spec 定案，非开放问题；主人批提案时可否决）。

## 现状触发点全量清单 + before/after 行为矩阵

| # | 触发点 | 代码位置 | 以前（自动推什么） | 以后 |
|---|---|---|---|---|
| 1 | 裁决批准 → 收敛判定通过 | `inbox-butler-convergence.ts` 臂②；`inbox.ts:5225` markDone 接线 | 借 set-stage 通道推 **done**（`{approved:true}` 旁路） | **不推**。臂②整体拆除（markDone 选项与接线删除）；done 由管家判断（见开放问题）或主人工坊手动 |
| 2 | 裁决退回 → 自动记 R（收敛看护臂①） | 同上臂① → `store.change` | 记 R **＋** 阶段>dev 机械回 dev | **R 照记**（12-05 拍板「退回自动记 R 照旧」，是记账不是阶段）；阶段不动 |
| 3 | 变更登记（主人/会话提议来源） | `requirements.ts` `store.change` 611-616 | 阶段>dev 机械回 dev ＋解锁 | **只记账＋解锁卡片＋解档**（螺旋簿记，非阶段）；回 dev 由管家 set-stage 判断 |
| 4 | 会话开工 / 复工 | 全库检索 | 无（不存在自动流转） | 无（本行明记在案，防将来误加） |
| 5 | 交付落账 | `store.deliver` | 无（注释明示不挪阶段） | 无 |
| 6 | 审阅裁决落账 | `reviewVerdict` | 无（350d4537a 拍板裁决不挪阶段） | 无 |
| 7 | agent `progress` op 带 `to` | `inbox-mcp-requirements.ts:112` | agent 显式推阶段（落 stage 事件） | **`to` 收掉**：progress 只记 note；工具描述同步改写（「stage 由管家或主人定」）；agent 的阶段判断改走 交付→裁决→管家链路 |
| 8 | 主人批准管家 set-stage 审批单 | `inbox-approvals` → `executeSetStage` | 推到单上的目标阶段 | **保留**（主人批准的管家判断＝本裁定认可的通道）；仅配置页 hint 文案「机械推进」→「管家的阶段判断」 |
| 9 | 管家 set-stage 直接允许档 | auto 表默认直接允许 | 同上 | 保留默认档（裁定信任管家判断；通道没变，变的只是谁决定推） |
| 10 | 主人工坊手动改阶段 | PATCH 路由 `requirements.ts:1141` | 推 | 保留（主人手动） |
| 11 | 卡片文件轮询同步 | `syncAllCards`（2s 轮询） | 卡上 stage 行 → 记录跟随 | 保留（卡是主人/管家写下的文档事实，读跟进不是推） |

**结论**：去自动化后，阶段写入只剩三条合规通路——主人 PATCH（工坊/卡片）、主人批准的
或直接允许档的管家 `set-stage`、卡片同步。机读键（design/dev/test/done 等七阶段）不变。

## 改动清单

| 文件 | 改什么 |
|---|---|
| `packages/server/requirements.ts` | `store.change` 删 611-616 回卷块（R 号/解锁/解档全保留）；注释更新 |
| `packages/server/inbox-butler-convergence.ts` | 删臂②（approved→markDone 整段）与 `markDone` 选项；臂①照旧（store.change 已无阶段副作用）；模块头注释改写 |
| `packages/server/inbox.ts` | 删 `markDone` 回调接线（convergence 照常创建，只喂 watch+store） |
| `packages/server/inbox-mcp-requirements.ts` | `progress` op：`stage` 入参改为明确拒收（回一句「stage 由管家或主人定，progress 只记进展」）；`REQUIREMENT_DESCRIPTION` 同步改写 |
| `packages/inbox/components/ButlerApprovals.tsx` | `ButlerAuthSettings` set-stage 行 hint：「验收通过后的机械推进」→「管家按判断推进阶段」（文案） |
| 测试 | `requirements.test.ts` 变更登记重开用例改为断言**阶段不动**；`inbox-butler-convergence.test.ts` 删②用例、①用例断言不再回卷阶段；`inbox-mcp-requirements.test.ts` progress 带 stage 的用例改断言拒收；set-stage 动作测试不动 |

## 不动清单（验收对照）

- 审批裁决流程与权限模型：批准/退回/批注、auto 表、same-origin、serverSession——零触碰。
- 管家动作通道协议：动作名/管道/幂等键/refresh/行为轨迹——零触碰（set-stage 仍是那条通道，只是不再被机器借用）。
- 阶段机读键与七阶段生命周期常量——不变。
- 在飞卡不受扰动：无数据迁移、无历史改写；存量 done 单保持 done；已开的 R 轮保持。
- `convergedRequirement` 纯函数保留在 core（收敛判定仍是事实计算，工坊/管家随时可读；仅不再绑定机械动作）。

## 开放问题（一个，给方案）

**收敛后「已完成」由谁推？** expecting 已随回顾机制退役（无 requirement.expecting 字段可跟调）；现役的机械依赖只剩整板回顾 packet 的读侧跳过（`stageOf === "done" continue`，基准不变、照跳）。要定的是推 done 的手：

- **管家推（推荐）**：回顾 packet 对「已收敛未完成」的单子出一条提示，管家判断后 set-stage done——闭环在管家手里，主人不动手；符合「管家自己的判断来推进」。
- 只主人手动：管家永不推 done，回顾 packet 对已收敛单子出「等主人标记完成」的提示——最保守，但主人要多一步。

## 测试与验收（对照修订卡四条）

- [ ] 阶段不再自动变化：矩阵 #1/#2/#3/#7 落码后，批准/退回/变更登记/progress 均无 stage 写入（测试断言）
- [ ] 阶段变更仅出管家或主人：合规通路只剩 #8/#9/#10/#11
- [ ] 台账可辨推手：stage 事件本就带 thread/来源（管家动作落行为轨迹，PATCH 落主人事件）；测试补一条「去自动化后 stage 事件的来源只有两类」
- [ ] 后续批准不再跳阶段：批准裁决后阶段原地不动（收敛看护②删除的回归测试）
