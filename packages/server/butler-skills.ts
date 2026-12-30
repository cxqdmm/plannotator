/**
 * 管家技能的**内嵌清单**（owner 2026-12-31 mac 二进制修复）：
 *
 * 编译型单文件二进制（bun --compile）只嵌入**静态引用**的文件——此前技能部署是运行时
 * `readdirSync(import.meta.dir/butler-skills)` 动态读源码目录，二进制里没有这个目录，
 * 全新机器上技能部署静默失败（`~/plannotator-butler/.opencode/skills` 建不出来），
 * 源码/开发版才正常。修法与 `agent-terminal-node-sidecar.mjs` 同款先例：
 * 每个 SKILL.md 用 `with { type: "text" }` 静态导入，bun 编译时随代码嵌入，
 * 部署侧（inbox-butler.ts ensureButlerDir）只认这份清单写文件。
 *
 * 加新技能：在 butler-skills/ 建文件夹 + 在下面的表里加一行导入。
 */
import butlerInboxGuide from "./butler-skills/butler-inbox-guide/SKILL.md" with { type: "text" };
import butlerIntake from "./butler-skills/butler-intake/SKILL.md" with { type: "text" };
import butlerPanel from "./butler-skills/butler-panel/SKILL.md" with { type: "text" };
import butlerRelay from "./butler-skills/butler-relay/SKILL.md" with { type: "text" };
import butlerRequirementCard from "./butler-skills/butler-requirement-card/SKILL.md" with { type: "text" };
import butlerReview from "./butler-skills/butler-review/SKILL.md" with { type: "text" };

/** 技能 id → 内嵌的 SKILL.md 正文（顺序即部署顺序，无含义）。 */
export const BUTLER_SKILLS: Readonly<Record<string, string>> = Object.freeze({
  "butler-inbox-guide": butlerInboxGuide,
  "butler-intake": butlerIntake,
  "butler-panel": butlerPanel,
  "butler-relay": butlerRelay,
  "butler-requirement-card": butlerRequirementCard,
  "butler-review": butlerReview,
});
