/**
 * 管家（approval "butler" 一期）：the Inbox's digital butler — a persistent chat
 * persona living in its own folder (`~/plannotator-butler/`). Phase 1:
 * conversation only. The brain = an **opencode provider session** (this
 * machine's opencode install; claude.cmd spawn is broken here — measured), cwd
 * = the butler folder, persona = 管家 (AIContext mode "butler"). Phase 2
 * (future): requirement tools + dispatch in the butler's tool surface.
 *
 *   POST /api/inbox/butler/chat   `{ message, files? }` → SSE 增量 + done（window only）；
 *     过程帧：`{ reasoning }` 思考增量、`{ tool }` 工具开始、`{ tool_result }` 工具结果
 *   GET  /api/inbox/butler/history → `{ history: [{ at, role, text, files? }] }`
 *
 * The folder: `history.jsonl` (append per turn) + `state.json` (the opencode
 * session id, so the conversation continues across daemon restarts) + `files/`
 * (主人发来的附件按字节落盘，会话用工具可再读)。Nothing here writes anywhere
 * else; the folder is the butler's own.
 */
import { mkdirSync, existsSync, readdirSync, readFileSync, writeFileSync, appendFileSync, rmSync } from "node:fs";
import { BUTLER_SKILLS } from "./butler-skills";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { requirementCardGuide, requirementCardTemplate } from "@plannotator/core/requirement-card";
import { createProvider, buildButlerPrompt } from "@plannotator/ai";
import type { AIQueryOptions } from "@plannotator/ai";
import { BUTLER_FILE_INLINE_BYTES, BUTLER_FILE_MAX_BYTES, BUTLER_FILE_MAX_COUNT } from "@plannotator/core/inbox-types";
import { butlerTraceOf, traceBrief } from "./inbox-butler-trace";
import { butlerEngine, readButlerPreferences, setButlerEngine, writeButlerPreferences, type ButlerEngine } from "./inbox-butler-preferences";
import { speechForOwner } from "./inbox-butler-review";
import { createButlerOwnerChatQueue, type ButlerOwnerChatQueue, type ButlerOwnerChatView } from "./inbox-butler-chat-queue";

/** 主人 opencode.json 里的默认模型（`glm/glm-5.3-flash` 之类），读不到给 null。 */
function readOpencodeDefaultModel(): string | null {
  try {
    const config = JSON.parse(readFileSync(join(homedir(), ".config", "opencode", "opencode.json"), "utf8")) as { model?: unknown };
    return typeof config.model === "string" && config.model ? config.model : null;
  } catch {
    return null;
  }
}

/** 管家给主人复制的命令的引号：Windows（cmd/PowerShell）用双引号，其余平台用 POSIX
 *  单引号（内含单引号走 `'\''`）。 */
export function butlerShellQuote(platform: NodeJS.Platform): (value: string) => string {
  if (platform === "win32") return (value) => `"${value}"`;
  return (value) => `'${value.replace(/'/g, "'\\''")}'`;
}

/** 管家的家：`~/plannotator-butler/`。测试与开发用 `PLANNOTATOR_BUTLER_DIR` 沙箱
 *  （与 PLANNOTATOR_DATA_DIR 同款模式），避免测试写进真实的管家文件夹。 */
/** 部署归属标记（inbox-butler.ts ensureButlerDir 部署循环落在每个内置技能目录里）：
 *  清理只删「带标记且不在 BUTLER_SKILLS 清单」的目录——厂长自建的技能没有标记，永不误伤。 */
const DEPLOY_MARKER = ".plannotator-deployed";
/** 内置但已退役的技能 id：老安装上的残留没有标记，靠这份名单清一次（owner 2026-12-01）。 */
const RETIRED_BUILT_IN_SKILLS: ReadonlySet<string> = new Set(["butler-card-design"]);

export function butlerDir(): string {
  const override = process.env.PLANNOTATOR_BUTLER_DIR?.trim();
  if (override) return override;
  return join(homedir(), "plannotator-butler");
}

/** 管家的独有技能（技能 ID 一律 `butler-*`）：写到管家文件夹的 `.opencode/skills/` 下，
 *  opencode 会话（cwd = 这里）只认这些。加新技能时同步加到这份表——白名单按 ID 放行。 */

/** `butler-card` 技能正文：协议、工具类词表、铁律（多选必须先选后确认）、阿里 C 端卡片风格与模板。 */


/** 管家项目的 opencode 配置（技能白名单）：环境里的技能（主人自己的 `~/.claude/skills`、
 *  全局目录等）一概 deny，只放行 `butler-*`——被拒的技能连模型的可见清单都不进
 *  （owner 2026-11-25「管家要有技能白名单」；实测 scratch 目录：deny 后只报 butler-*）。
 *  与 AGENTS.md 同款幂等覆写：每次守护进程启动重写，手改会被重置。 */
/** 自动压缩触发点（owner 2026-12-08「触发压缩控制在 128k」）：opencode 的公式是
 *  「用量 ≥ limit.context − compaction.buffer」；自定义模型没写 limit 时窗口视为 0，
 *  自动压缩整个停摆（现场 2026-12-01 的诊断结论——管家的会话才会涨到爆）。这里把账
 *  算死：窗口 148000（实测 GLM coding-plan ≥171k，148k 是保守值）− 缓冲 20000 =
 *  128000 tokens 触发。模型换了（全局默认改了）limits 跟着新模型走。 */
const BUTLER_COMPACTION_TRIGGER = 128_000;
const BUTLER_COMPACTION_BUFFER = 20_000;

function butlerProjectConfig(model?: string | null): string {
  const rules = [{ action: "skill", resource: "*", effect: "deny" }, { action: "skill", resource: "butler-*", effect: "allow" }];
  // 管家的提问写在回复里（页面能看见、主人能直接回），不用 opencode 的交互式提问工具：
  // 那个工具在本页面没有作答入口，会把整轮挂住（现场 2026-11-27「Asked 1 question」）。
  const policies = [{ action: "tool.use", resource: "question", effect: "deny" }];
  const config: Record<string, unknown> = {
    $schema: "https://opencode.ai/config.json",
    compaction: { buffer: BUTLER_COMPACTION_BUFFER },
    permissions: rules,
    policies,
  };
  // 模型的窗口声明（压缩触发公式的一半）：跟随全局默认模型，写在项目配置里只影响管家会话。
  if (model && model.includes("/")) {
    const providerID = model.slice(0, model.indexOf("/"));
    const modelID = model.slice(model.indexOf("/") + 1);
    config.provider = { [providerID]: { models: { [modelID]: { name: modelID, limit: { context: BUTLER_COMPACTION_TRIGGER + BUTLER_COMPACTION_BUFFER, output: 20000 } } } } };
  }
  return `${JSON.stringify(config, null, 2)}\n`;
}

/** 守护进程初始化时调用：管家文件夹不存在则创建，写好人设（AGENTS.md）、技能白名单
 *  （opencode.json）与独有技能（.opencode/skills/butler-*，幂等）。
 *  人设写进 AGENTS.md——opencode 会话（cwd = 这里）自动读取，CLI 引导的会话与
 *  页面续接的会话因此一致地以管家身份说话。 */
export function ensureButlerDir(cardsDir?: string, model?: string | null): string {
  const dir = butlerDir();
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o755 });
  try {
    // 页脚给出卡片文件目录与电话簿的绝对路径（owner 2026-11-30 草稿区 + 电话簿 spec）：
    // 卡片正文直接写 cards/<req_id>.md；电话簿（项目=人，路径=户口，会话id=号码）读它
    // 查主人认识的项目，登记走 register-project 动作（机械簿记直接执行）。
    const footer = cardsDir
      ? `\n---\n\nRequirement-card files (write a card's body HERE, one file per\nrequirement: <req_id>.md): ${cardsDir}\nPhonebook (projects the owner works with; read it to find one by name/path,\nregister a new one with the register-project action): ${join(dir, "phonebook.json")}\n`
      : `\n---\n\nPhonebook (projects the owner works with; read it to find one by name/path,\nregister a new one with the register-project action): ${join(dir, "phonebook.json")}\n`;
    writeFileSync(join(dir, "AGENTS.md"), `${buildButlerPrompt()}${footer}`, { mode: 0o600 });
  } catch {
    // 人设写失败不阻断：会话照常能开，只是少了口吻设定。
  }
  try {
    writeFileSync(join(dir, "opencode.json"), butlerProjectConfig(model), { mode: 0o600 });
    // 技能部署（owner 2026-11-27「skill 就该写一个真正的 skill」；2026-12-31 修二进制）：
    // 正文来自 butler-skills.ts 的**静态文本导入**（bun --compile 会随代码嵌入）——
    // 此前运行时 readdir 源码目录，单文件二进制里没有那个目录，全新机器上技能
    // 静默部署失败。技能仍是可独立编辑的 markdown（改 butler-skills/<id>/SKILL.md
    // 即可），部署时行尾归一成 LF（opencode 的 YAML 前言解析认 LF，现场 2026-11-30）。
    const deployedRoot = join(dir, ".opencode", "skills");
    mkdirSync(deployedRoot, { recursive: true });
    for (const [id, body] of Object.entries(BUTLER_SKILLS)) {
      mkdirSync(join(deployedRoot, id), { recursive: true });
      writeFileSync(join(deployedRoot, id, "SKILL.md"), body.replace(/\r\n/g, "\n"));
      writeFileSync(join(deployedRoot, id, DEPLOY_MARKER), `${new Date().toISOString()}\n`);
    }
    // 清理只认「部署产物」：带 DEPLOY_MARKER 且不在当前清单的（内置技能后来退役）才删；
    // 厂长自建的技能目录没有标记，**永不误伤**（owner 2026-12-31 现场：另一台机器上
    // 厂长给自己建的 skill 被下一轮消息当「不在清单」清掉）。RETIRED 清单兜底老安装上
    // 没有标记的历史残留（交互卡片，owner 2026-12-01「残留部署一并清掉」）。
    for (const id of readdirSync(deployedRoot)) {
      const deployedByUs = existsSync(join(deployedRoot, id, DEPLOY_MARKER));
      if ((deployedByUs && !(id in BUTLER_SKILLS)) || RETIRED_BUILT_IN_SKILLS.has(id)) {
        rmSync(join(deployedRoot, id), { recursive: true, force: true });
      }
    }
  } catch {
    // 白名单写失败不阻断：会话照常能开，只是技能面退回环境默认（下轮启动再试）。
  }
  return dir;
}

/** 一轮的 token 消耗（多步求和后）。 */
interface ButlerTurnUsage {
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

/** 用量记账口径：chat=主人对话，wake=事件唤醒（管家自己开口的轮次）。 */
type ButlerUsageOrigin = "chat" | "wake";

interface ButlerTurn {
  at: string;
  role: "you" | "butler";
  text: string;
  /** 这条消息带的附件名（落盘在 files/ 下）；无附件省略。 */
  files?: string[];
  /** 消息卡片分流（doc/管家消息卡片-spec.md）：asked=主人主动问（内联）；event=事件驱动
   *  开口（出卡片）。旧历史无此字段 → 窗口按 asked 兜底（零迁移）。 */
  origin?: "asked" | "event";
  /** event 开口的来源面：唤醒 / 组处理 / 回顾转达；chat=对话【等你】自动转留言卡
   *  （relayCardIfWaiting，窗口来源签兜底显示「消息」）。 */
  channel?: "wake" | "group" | "review" | "chat";
  /** 触发这条开口的事件 id / 需求 id（卡片追踪因果用）。 */
  cause?: string;
  /** 需求归属（消息卡片 spec 的需求签）：这条开口为哪个需求而发。 */
  req?: string;
  /** 需求标题快照（写时定格,卡片直接显示,不回查）。 */
  reqTitle?: string;
}

/** 主人发来的一个附件（base64，wire 上与工坊上传同款）。 */
export interface ButlerFile {
  name: string;
  mime: string;
  data: string;
}

/** 流式过程中的非正文事件：模型的思考增量、工具调用的开始与结果（管家页分别画成
 *  「思考」与工具行；历史只存正文，这些是过程不是内容）。 */
export type ButlerStreamEvent =
  | { type: "reasoning"; delta: string }
  | { type: "tool"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; id: string | null; text: string };

/** 一条已验收的附件：落盘路径 + 内联用的 dataUrl（图片且够小才有）。 */
interface ButlerStoredFile {
  name: string;
  mime: string;
  path: string;
  dataUrl: string | null;
}

/** 一条排队中的主人对话（SSE 流的 send 挂在这里；弹出即消费）。 */
interface QueuedOwnerChat {
  id: string;
  at: string;
  message: string;
  quote: string;
  storedFiles: ButlerStoredFile[];
  /** 吃掉后推给这条对话的 SSE 帧；连接已断时静默丢弃。 */
  send: (payload: Record<string, unknown>) => void;
  /** 这一轮收尾后关掉 SSE（done/error/stopped 帧之后）。 */
  close: () => void;
  /** 是否已被消费（用于入队后判断要不要立刻推一个 queued 帧）。 */
  started?: boolean;
}

/** 附件验收：数量/大小/形态，过了直接回 413/422 的错。 */
function storeButlerFiles(files: ButlerFile[]): { stored: ButlerStoredFile[] } | { error: string; status: number } {
  if (files.length > BUTLER_FILE_MAX_COUNT) return { error: `附件最多 ${BUTLER_FILE_MAX_COUNT} 个。`, status: 413 };
  const dir = join(butlerDir(), "files");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o755 });
  const stamp = Date.now().toString(36);
  const stored: ButlerStoredFile[] = [];
  for (const [index, file] of files.entries()) {
    const name = typeof file.name === "string" && file.name.trim() ? file.name.trim().replace(/[/\\]/g, "_").slice(0, 120) : `file-${index + 1}`;
    const mime = typeof file.mime === "string" && file.mime.trim() ? file.mime.trim() : "application/octet-stream";
    const data = typeof file.data === "string" ? file.data.replace(/^data:[^;]*;base64,/, "") : "";
    if (!/^[A-Za-z0-9+/=\s]+$/.test(data)) return { error: `附件 ${name} 不是 base64 数据。`, status: 422 };
    let bytes: Buffer;
    try {
      bytes = Buffer.from(data, "base64");
    } catch {
      return { error: `附件 ${name} 解不开。`, status: 422 };
    }
    if (bytes.length > BUTLER_FILE_MAX_BYTES) return { error: `附件 ${name} 超过 ${Math.round(BUTLER_FILE_MAX_BYTES / 1024 / 1024)} MB。`, status: 413 };
    const path = join(dir, `${stamp}-${index}-${name}`);
    try {
      writeFileSync(path, bytes, { mode: 0o600 });
    } catch {
      return { error: `附件 ${name} 没能存下。`, status: 500 };
    }
    stored.push({
      name,
      mime,
      path,
      dataUrl: bytes.length <= BUTLER_FILE_INLINE_BYTES && mime.startsWith("image/") ? `data:${mime};base64,${data.replace(/\s/g, "")}` : null,
    });
  }
  return { stored };
}

/** 附件进提示词的说明行：模型靠它在会话里知道有什么、在哪，工具可再读。 */
function filesNoteOf(files: readonly ButlerStoredFile[]): string {
  if (files.length === 0) return "";
  const lines = files.map((file) => `- ${file.name}（${file.mime}）已存到 ${file.path}`);
  return `\n\n[主人随这条消息发来了 ${files.length} 个附件：\n${lines.join("\n")}\n]`;
}

/** 内联文件（够小的图片）作为 opencode 原生 file parts；其余只走提示词里的路径。 */
function butlerQueryFiles(files: readonly ButlerStoredFile[]): AIQueryOptions {
  const inline = files.filter((file) => file.dataUrl !== null).map((file) => ({ name: file.name, mime: file.mime, dataUrl: file.dataUrl! }));
  return inline.length ? { files: inline } : {};
}

/** What the butler needs from a brain provider: resuming its one session. The test injects a fake;
 *  the real one is created from `@plannotator/ai` (the opencode-sdk provider). */
export interface ButlerBrainProvider {
  resumeSession(id: string, systemPrompt: string): Promise<import("@plannotator/ai").AISession>;
}

export class Butler {
  private brainSession: import("@plannotator/ai").AISession | null = null;
  private readonly dir = butlerDir();
  private readonly historyPath = join(this.dir, "history.jsonl");
  private readonly statePath = join(this.dir, "state.json");
  /** 需求标题清单（消息卡片 spec 的需求签回填数据源;inbox.ts 传工坊台账的 id+title）。 */
  private requirementTitles: (() => { id: string; title: string }[]) | null = null;
  /** 测试注入：bootstrap 用的 CLI 路径（默认 PATH 上的 opencode）。 */
  private readonly bootstrapBin: string;
  /** bootstrap 回合用的模型（主人的 opencode.json 默认模型）；测试可注入。 */
  private readonly model: string | null;
  /** The event plane's pending digest (doc 管家-事件机制设计 §8.1): what happened since the
   *  butler last looked, put at the front of the next prompt. Absent in tests without events. */
  private readonly digests: (() => string) | null;
  /** A wake digest that could not be spoken now (no session yet, or a turn running): said on the next chat. */
  private readonly deferred: string[] = [];
  /** Queries running now: a wake never speaks over the owner's own turn. */
  private running = 0;
  /** 主人对话队列（owner 2026-12-17）：忙时排队、空闲依序消费；主人消息优先于事件跑。 */
  private readonly ownerChats: ButlerOwnerChatQueue<QueuedOwnerChat> = createButlerOwnerChatQueue<QueuedOwnerChat>({
    canRun: () => this.running === 0 && !(this.brainSession?.isActive ?? false),
    run: (item) => this.runOwnerChat(item),
  });
  /** 连续由事件唤起、中间没有主人说话的次数：防「动作→事件→唤醒→动作」自我循环。 */

  /** 主人按过停止（stopStreaming）：聊天收尾只有在这个标记下才把 abort/中断字样的失败当成
   *  打断。现场 2026-12-01：provider 的失败文本里带 "interrupted"，被字面 regex 误判成打断 →
   *  空的 stopped 帧 → 页面一言不发（「主人说话，管家没反应」的根因之一）。 */
  private stopRequested = false;
  /** 当前会话活过（一轮 query 成功，或重启后续接过旧会话）：撑爆/连败的自愈只对活过的会话做。
   *  全新会话首轮就失败是另一档问题（模型/参数坏了），重建救不了，也不许循环重建。 */
  private sessionEverWorked = false;
  /** 连续失败的回合数（成功清零）：活过的会话连败两次且错误详情不足以判断时，也自愈重建。 */
  private turnFailures = 0;
  /** opencode 的 usage 事件是「会话生命周期累计快照」而非本轮增量（现场 2026-12-08：连续
   *  四轮单步闲聊的账面输入精确到千分位几乎相同——累计计数器的指纹）。这里是上一条快照，
   *  本轮入账 = 相邻差分；换会话/压缩重置会让快照回落，差分记 0 并就地换基线。 */
  private usagePrev: ButlerTurnUsage | null = null;
  /** Tests inject the brain provider instead of mocking `@plannotator/ai` process-wide (the mock
   *  leaked into every other test file in the same run). Absent: the real opencode-sdk provider. */
  private readonly provider: ButlerBrainProvider | null;
  /** 卡片文件目录（草稿区）：AGENTS.md 页脚给管家写文件的绝对路径。 */
  private readonly cardsDir: string | null;

  constructor(options: { bootstrapBin?: string; model?: string; digests?: () => string; provider?: ButlerBrainProvider | null; cardsDir?: string | null; requirementTitles?: () => { id: string; title: string }[] } = {}) {
    this.model = options.model ?? readOpencodeDefaultModel();
    this.bootstrapBin = options.bootstrapBin ?? (Bun.which("opencode") ?? "opencode");
    this.digests = options.digests ?? null;
    this.cardsDir = options.cardsDir ?? null;
    this.provider = options.provider ?? null;
    this.requirementTitles = options.requirementTitles ?? null;
  }

  /** 初始化（守护进程启动时调用）：管家文件夹就绪。 */
  init(): void {
    ensureButlerDir(this.cardsDir ?? undefined, this.model);
  }

  /** 历史（窗口管家界面的初始渲染，最旧在前）。旧卡（落账时还没有 req 字段）读回时
   *  按「正文包含需求标题」唯一命中回填归属（owner 2026-12-06「管家消息不知道是
   *  哪个需求的」）——正文提到谁就归谁;零命中或多命中宁缺毋滥。 */
  history(): ButlerTurn[] {
    if (!existsSync(this.historyPath)) return [];
    try {
      const rows = readFileSync(this.historyPath, "utf8")
        .split("\n")
        .filter((line) => line.trim())
        .map((line) => JSON.parse(line) as ButlerTurn);
      // 需求签回填（owner 2026-12-06「管家消息不知道是哪个需求的」）:落账时还没有 req
      // 字段的旧卡,正文唯一提到某需求标题（≥4 字,防超短误命中）→ 标上归属;零命中或
      // 多命中宁缺毋滥。纯读回填,不落盘——落盘的新卡自带 req。
      const titles = this.requirementTitles?.() ?? [];
      if (titles.length > 0) {
        for (const row of rows) {
          if (row.req || row.role !== "butler") continue;
          const hits = titles.filter((entry) => entry.title.length >= 4 && row.text.includes(entry.title));
          if (hits.length === 1) {
            row.req = hits[0]!.id;
            row.reqTitle = hits[0]!.title;
          }
        }
      }
      return rows;
    } catch {
      return [];
    }
  }

  /**
   * 管家会话的终端入口：会话 id 与在终端打开它的命令（首次会先起好会话）。
   *
   * opencode 自己收目录（positional `directory`），所以不用 `cd … &&`：一条命令在
   * cmd、PowerShell、Git Bash、zsh 里原样可粘。引号按平台挑——cmd/PowerShell 不认
   * POSIX 单引号（现场事故 2026-11-26：`cd 'C:\…'` 在 Windows 报「文件名、目录名或
   * 卷标语法不正确」），Windows 一律双引号，其余平台保持单引号。
   */
  async session(): Promise<{ sessionId: string; dir: string; command: string }> {
    const brain = await this.brain();
    this.persistSessionId(brain.id);
    const quote = butlerShellQuote(process.platform);
    return {
      sessionId: brain.id,
      dir: this.dir,
      command: `opencode -s ${quote(brain.id)} ${quote(this.dir)}`,
    };
  }

  /** 上次管家的 opencode 会话 id（跨守护进程重启延续对话）。 */
  private priorSessionId(): string | null {
    try {
      const state = JSON.parse(readFileSync(this.statePath, "utf8")) as { sessionId?: unknown };
      return typeof state.sessionId === "string" && state.sessionId ? state.sessionId : null;
    } catch {
      return null;
    }
  }

  private persistSessionId(sessionId: string): void {
    try {
      writeFileSync(this.statePath, `${JSON.stringify({ sessionId })}\n`, { mode: 0o600 });
    } catch {
      // 状态写失败不阻断对话（管家照常回，只是重启后开新会话）。
    }
  }

  /**
   * 主人打断（owner 2026-11-27「没法打断管家的说话」）：中止当前正在流式的回合。
   * session.abort() 打到 opencode 服务端，正在生成的回复立刻停下；已流出的部分
   * 由 chatRoute 的 catch 保留进历史。没有在说话时调用是安全的空操作。
   */
  stopStreaming(): { ok: boolean; error?: string } {
    const session = this.brainSession;
    if (!session || !session.isActive) {
      butlerTraceOf(this.dir).append({ at: new Date().toISOString(), type: "action", summary: "主人打断：没有正在进行的回复", outcome: "no-op" });
      return { ok: false, error: "管家没有正在进行的回复。" };
    }
    // 收尾凭这个标记判别打断（而非错误文本的字面）：只有主人真的按过停止，含 abort/
    // interrupted 字样的失败才算打断。
    this.stopRequested = true;
    session.abort();
    butlerTraceOf(this.dir).append({ at: new Date().toISOString(), type: "action", summary: "主人打断：中止当前回合", outcome: "ok" });
    return { ok: true };
  }

  /** 一条对话：先落 you 侧历史，opencode 回复后落 butler 侧并返回全文。
   *  `quote`：卡片快捷回复的引用摘要（消息卡片 spec）——前缀进 prompt 让管家秒懂
   *  指代；history 的 you 回合留主人净话，不带机械前缀。 */
  async chat(message: string, files: ButlerStoredFile[] = [], quote?: string): Promise<string> {
    const at = new Date().toISOString();
    this.appendHistory({ at, role: "you", text: message, ...(files.length ? { files: files.map((file) => file.name) } : {}) });
    const reply = await this.askButler(quote ? `（就「${quote}」卡）\n${message}` : message, files);
    this.appendHistory({ at: new Date().toISOString(), role: "butler", text: reply, origin: "asked" });
    this.relayCardIfWaiting(reply);
    return reply;
  }

  /** 对话回复 → 留言卡（owner 2026-12-13「主人不盯对话框,等主人的事收归信箱」）:
   *  判档是 butler-relay 技能的活（回复带【等你】= 球在主人手里）;服务端只机械转发——
   *  同一处标记后正文补一张 origin=event 的卡进需求木牌,对话原文保持 origin=asked 不动。
   *  认全文第一处标记（管家偶尔先写过程叙述再补标记,owner 2026-12-15）。 */
  private relayCardIfWaiting(reply: string): void {
    const head = reply.trim().replace(/^【对主人说】\s*/, "");
    const m = /【(等你|知会)】/.exec(head);
    if (!m || m[1] !== "等你") return;
    this.appendHistory({
      at: new Date().toISOString(),
      role: "butler",
      text: reply,
      origin: "event",
      channel: "chat",
    });
  }

  private appendHistory(turn: ButlerTurn): void {
    try {
      appendFileSync(this.historyPath, `${JSON.stringify(turn)}\n`, { mode: 0o600 });
    } catch {
      // 历史写失败不阻断对话（管家照常回）。
    }
  }

  /** 管家的大脑：一个**固定 id 的真 opencode 会话**（终端 `opencode -s <id>` 可打开同一
   *  份对话；cwd = 总管文件夹）。跨守护进程重启：state.json 存着会话 id，优先续接；
   *  会话不存在（首次/被清理）时用 CLI bootstrap 一次（CLI 能建会话，serve 不能）。 */
  private async brain(): Promise<import("@plannotator/ai").AISession> {
    // 唤醒可能先于主人打开管家页（审批结果直接叫醒）：文件夹和人设先就绪，spawn 的 cwd 才在。
    ensureButlerDir(this.cardsDir ?? undefined, this.model);
    if (this.brainSession) return this.brainSession;
    // A test's provider stands in for the real one; otherwise the provider factory is registered
    // by the module import's side effect (ai-runtime 同款): import first, then create.
    const provider: ButlerBrainProvider = this.provider ?? (await (async () => {
      await import("@plannotator/ai/providers/opencode-sdk");
      return await createProvider({
        type: "opencode-sdk",
        cwd: this.dir,
        ...(this.bootstrapBin ? { opencodeExecutablePath: this.bootstrapBin } : {}),
      } as never);
    })());
    let priorId = this.priorSessionId();
    if (priorId) {
      try {
        this.brainSession = await provider.resumeSession(priorId, buildButlerPrompt());
        // 旧会话能续接 = 它此前是活的（重启后发现会话撑爆的自愈靠这个标记放行）。
        this.sessionEverWorked = true;
        return this.brainSession;
      } catch {
        // 会话没了（存储清理等）：重新 bootstrap。
      }
    }
    // Bootstrap：CLI 起一次管家会话（CLI 能建会话，serve 不能）——固定 id，一次性回合。
    priorId = `ses_butler${Math.random().toString(36).slice(2, 10)}`;
    // 模型显式带上主人的默认配置：CLI run 不带 --model 会落到 opencode 的免费默认
    // 模型，额度耗尽时退出 1（现场事故 2026-11-24：Free usage limit reached）。
    const bootstrap = spawn(
      this.bootstrapBin,
      [
        "run", "--standalone", "--session", priorId,
        ...(this.model ? ["--model", this.model] : []),
        "（管家就位，等待主人吩咐。）",
      ],
      // PWD 必须与 cwd 对齐：opencode（Bun CLI）信 PWD 环境变量胜过进程 cwd——daemon 从
      // 仓库目录的 shell 启动时 PWD=仓库原样漏进来，管家的会话就被登记到仓库去了（现场
      // 2026-12-04：管家「起初落在 plannotator 代码仓库里」，家当全靠绝对路径找）。
      { cwd: this.dir, env: { ...process.env, PWD: this.dir.replace(/\\/g, "/") }, timeout: 120_000, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] },
    );
    await new Promise<void>((resolve, reject) => {
      let stderrTail = "";
      bootstrap.stderr?.on("data", (chunk: Buffer) => { stderrTail = (stderrTail + String(chunk)).slice(-400); });
      bootstrap.on("error", reject);
      bootstrap.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`管家会话初始化失败（退出码 ${code}）${stderrTail ? `：${stderrTail}` : ""}`));
      });
    });
    this.persistSessionId(priorId);
    this.brainSession = await provider.resumeSession(priorId, buildButlerPrompt());
    return this.brainSession;
  }

  private async askButler(message: string, files: ButlerStoredFile[] = []): Promise<string> {
    return await this.askButlerStream(message, () => {}, files);
  }

  /**
   * opencode 说这个会话 id 不存在（存储清理、重装、别的机器留下的 state.json）：
   * 是「会话没了」，不是「这轮答不了」——丢掉记录的 id 重建一次即可，别让它把管家焊死。
   * 现场事故 2026-11-26：Windows 上 state.json 留着一个 Mac/旧装留下的 id，每句话都 400。
   */
  private static staleSession(error: unknown): boolean {
    const text = error instanceof Error ? error.message : String(error);
    return /Invalid session ID|session .*does not exist|session not found|NotFoundError/i.test(text);
  }

  /** 忘掉记录的会话 id（下次 brain() 走 bootstrap 起新会话）。 */
  private forgetSession(): void {
    this.brainSession = null;
    try {
      writeFileSync(this.statePath, "{}\n", { mode: 0o600 });
    } catch {
      // 写不掉也没关系：进程内的 brainSession 已清空，这一次仍会重建。
    }
  }

  /**
   * 会话层面的「上下文/参数不可用」（撑爆窗口、上游参数 400）：换一个新会话就能活，
   * 不是这轮答不了。现场 2026-12-01：一个月的会话 ~222 条消息 ≈ 26 万 token，超出
   * glm-5.3-flash 的窗口后 GLM 对每轮都回 400/1210，管家从此永久哑火。
   */
  private static contextOverflow(error: unknown): boolean {
    const text = error instanceof Error ? error.message : String(error);
    return /invalid-request|API 调用参数有误|\b1210\b|context.{0,32}(length|exceed|too long)|prompt.{0,32}too long|too many tokens/i.test(text);
  }

  /**
   * The event plane's pending digest, once: what happened since the butler last looked is put
   * at the front of the next prompt (doc 管家-事件机制设计 §8.1). A wake that could not be
   * spoken (no session yet, a turn running) waits here too. Empty when there is nothing new.
   */
  private takeDigest(): string {
    const parts = this.deferred.splice(0);
    if (this.digests) {
      try {
        const fresh = this.digests();
        if (fresh) parts.push(fresh);
      } catch {
        // A projector failure never blocks a chat; the ledger still has the facts.
      }
    }
    return parts.join("\n");
  }

  /**
   * 事件唤醒：something needs the person, so the butler speaks first (the page shows it as
   * the butler's own line; there is no fake "you" bubble). A turn already running is never
   * spoken over.
   *
   * 没有会话时（守护进程刚重启、主人还没开口）：普通动态留到下一句对话再说；但**审批结果**
   * （butler.action.*）不同——主人刚刚在管家页点过按钮，正看着结果，这一步的后续动作
   * （比如提议开执行会话）就该由管家接着做。现场 2026-11-27：批准建卡后没有任何后续，
   * 因为重启后 brainSession 为空，唤醒被静静压后了。
   */
  /** events 可带 req/reqTitle（调用方从事件 subject 映射,消息卡片 spec 的需求签数据源）。 */
  async wake(digest: string, events: readonly { kind: string; id?: string; req?: string; reqTitle?: string }[] = []): Promise<void> {
    const text = digest.trim();
    // 欠账也能自己触发补说（dev 2026-12-16「拒绝建卡管家不知道」）：此前 `if (!text) return`
    // 让「忙回合挡下的动态」只能等下一笔新事件才出口——若那笔本身就是最后一笔（如主人
    // 拒绝建卡），欠账无限积压，管家永远不知道。现在欠账非空时空 digest 也放行补说。
    if (!text && this.deferred.length === 0) return;
    const trace = butlerTraceOf(this.dir);
    const cause = events.find((event) => typeof event.id === "string" && event.id)?.id;
    // 连醒熔断退役（owner 2026-12-05「把限制去掉就行了」）：防失控靠更内层的保险——
    // 单回合内的工具循环熔断（同工具同输入 4 次/一轮 60 次）与事件去重（cursor.handled）。
    // 熔断的「等主人救」语义在无人化场景只会让管家装睡、事件堆积。
    // 唤醒即自愈（owner 2026-11-30「主人期望管家主动处理，重启后也要能醒来」）：
    // 没有会话不再是延迟理由——brain() 会自愈重建（哑火修复的机制），管家醒来开口，
    // 主人在会话里看得到。旧的「留到下一句对话」在重启后等于管家永远装睡（现场
    // 2026-12-02：猫头鹰需求的催办挂着，管家因无会话被延迟，主人质问为何不去处理）。
    // 主人刚发的消息优先于事件：队列里还有主任问题就让路，等主人消息被消费完再补说。
    if (this.running > 0 || this.brainSession?.isActive || this.ownerChats.hasPending()) {
      const deferredBy = this.ownerChats.hasPending() ? "主任消息排队优先，延迟到主人消息说完" : "上一轮还在说话，延迟到它说完";
      trace.append({ at: new Date().toISOString(), type: "wake", summary: traceBrief(text, 160), cause, outcome: "deferred", detail: deferredBy });
      this.deferred.push(text);
      this.armDeferredFlush();
      return;
    }
    // 压队里的旧动态（主人已批但管家忙没说出的）随这次唤醒一并补上——不再等主人开口。
    const pendingText = this.deferred.splice(0).join('\n');
    const full = [pendingText, text].filter(Boolean).join('\n');
    this.running += 1;
    const reqEvent = events.find((event) => event.req);
    try {
      const reply = await this.askButlerStream(full, () => {}, [], false, cause, undefined, "wake", reqEvent?.req);
      this.appendHistory({
        at: new Date().toISOString(),
        role: "butler",
        text: reply,
        origin: "event",
        channel: "wake",
        cause: events[0]?.id ?? cause,
        // 需求归属（owner 2026-12-06「管家消息不知道是哪个需求的」）:首个带需求的事件映射而来
        ...(reqEvent?.req ? { req: reqEvent.req, ...(reqEvent.reqTitle ? { reqTitle: reqEvent.reqTitle } : {}) } : {}),
      });
      // detail 带全量注入文本（动态注入 spec）：现场「管家没做」可回查当时给了什么指令。
      // （owner 2026-12-15「不知道管家的动态上下文是什么」：不再只留 400 字,整段落 trace。）
      trace.append({ at: new Date().toISOString(), type: "wake", summary: traceBrief(text, 160), cause, outcome: "spoken", detail: full, ...(pendingText ? { note: "随本次唤醒补上了此前延迟的动态" } : {}) });
    } catch (error) {
      // Could not speak now (the session went away, the model refused): say it with the next chat.
      if (text) this.deferred.push(text);
      trace.append({ at: new Date().toISOString(), type: "wake", summary: traceBrief(text, 160), cause, outcome: "error", detail: error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200) });
    } finally {
      this.running -= 1;
      this.ownerChats.pump();
      this.armDeferredFlush();
    }
  }

  /** 欠账补播的闹钟（dev 2026-12-16）：忙回合挡下的动态此前只能在「下一次外部唤醒」出口，
   *  若那笔动态是最后一笔（如主人拒绝建卡），欠账无限积压。欠账非空就武装一个 15 秒的
   *  补播闹钟——管家一空下来凭欠账自己补说，说到即停（空队不再武装）。 */
  private deferredTimer: ReturnType<typeof setTimeout> | null = null;
  private armDeferredFlush(): void {
    if (this.deferred.length === 0 || this.deferredTimer) return;
    this.deferredTimer = setTimeout(() => {
      this.deferredTimer = null;
      if (this.deferred.length === 0) return;
      void this.wake("").catch(() => {});
    }, 15_000);
    (this.deferredTimer as { unref?: () => void }).unref?.();
  }

  /** 事件组调度（owner 2026-12-05 spec 管家事件管理）：管家是否空闲可整组批处理——
   *  无进行中的回合、无在途批处理即可（连醒熔断已退役,owner 2026-12-05「把限制去掉」）。 */
  get canProcessGroup(): boolean {
    return !this.ownerChats.hasPending() && this.running === 0 && !this.brainSession?.isActive;
  }

  /**
   * 需求组批处理（spec 管家事件管理「批处理提示词」）：一组未消费事件一次回合说完。
   *  增量给足（事件行，时间序）、存量指路（台账文件绝对路径，管家自己读）——不在
   *  提示词里复述台账。返回 true = 回合成功（事件面据此 ack 清箱）；false = 让路或
   *  失败（事件面归还，事件回组下一拍再来）。
   */
  async processGroup(input: {
    req: string;
    title: string;
    events: readonly { id?: string; at: string; kind: string; level: string; summary: string; ref?: { kind: string; id: string } }[];
    /** 需求上下文（inbox-butler-context.render 现算）：需求绑定的事实直接给全，
     *  交付物 id/裁决/待批一并可见——模型不再读台账找 id 或重登记。缺省回退台账路径。 */
    contextText?: string | null;
  }): Promise<boolean> {
    const trace = butlerTraceOf(this.dir);
    if (this.running > 0 || this.brainSession?.isActive || this.ownerChats.hasPending()) {
      trace.append({ at: new Date().toISOString(), type: "group", summary: `批处理《${input.req}》让路：${this.ownerChats.hasPending() ? "主任消息排队优先" : "回合进行中"}`, outcome: "deferred", detail: input.req, refs: { requirement: input.req } });
      return false;
    }
    // 事件行时间转本地时（owner 2026-12-13「14:21?现在都22:25了」）:at 是 UTC ISO,
    // 直接 slice 出来是 UTC——主人看的包要本地 HH:MM。
    const hhmmLocal = (at: string): string => {
      const d = new Date(at);
      return Number.isNaN(d.getTime()) ? at.slice(11, 16) : d.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
    };
    const lines = input.events.map((event) => {
      const ref = event.ref?.kind === "deliverable" && event.ref.id && !event.summary.includes(event.ref.id) ? `（deliverable: ${event.ref.id}）` : "";
      return `- [${hhmmLocal(event.at)}] ${event.summary}${ref}`;
    });
    const contextSnapshot = input.contextText?.trim() ? input.contextText : null;
    const contextBlock = contextSnapshot
      ? contextSnapshot
      : `台账（存量——还站着的球与待办）：${join(this.dir, "ledger", `${input.req}.md`)}——先读它再动手。`;
    const eventLines = lines.map((line) => line.replace(/^- /, ""));
    const text = [
      `【需求组批处理】《${input.title}》（${input.req}）`,
      `未处理事件 ${input.events.length} 条（时间序，旧的在前）：`,
      ...lines,
      "",
      contextBlock,
      "请处理这一组事件：该答的答（tell-session）、该转达的转达、该送审的送审（request-review，deliverable 用上下文里的 id）；交付物已存在就不要再 annotate-deliverable 登记；做完即可，这组事件随即视为已消费。",
      "对主人开口：回复的**第一个字**先写 butler-relay 判档标记——默认【知会】（进展/完成/已按主人交代办妥）；只有确实卡住、只有主人能定、且主人没交代过的具体缺口才写【等你】。主人没说的不做，也不要主动问「要不要继续/提交/推送/归档/重挂/下一步做什么」；审批走签字台不要在留言里重复报；主人忽略的审批=已办结，不要重挂也不要反问是否重挂。不要先写过程叙述再补标记（标记不在开头会被判成知会而丢掉）。",
    ].join("\n");
    this.running += 1;
    try {
      const reply = await this.askButlerStream(text, () => {}, [], false, input.events[0]?.id, undefined, "chat", input.req);
      this.appendHistory({
        at: new Date().toISOString(),
        role: "butler",
        text: reply,
        origin: "event",
        channel: "group",
        cause: input.events[0]?.id ?? input.req,
        req: input.req,
        reqTitle: input.title,
      });
      // detail 带全量注入原文（含事件行与上下文,owner 2026-12-13「电报看不到是哪 3 件事件」）；
      // context 单独存管家这一轮看到的动态上下文快照（owner 2026-12-15「不知道动态上下文是什么」），
      // events 存事件行——电报与工单档案展开即可还原「他收到什么、看到了什么」。
      trace.append({
        at: new Date().toISOString(),
        type: "group",
        summary: `批处理《${input.req}》说完（${input.events.length} 条）`,
        outcome: "spoken",
        detail: text,
        context: contextBlock,
        events: eventLines,
        refs: { requirement: input.req },
      });
      return true;
    } catch (error) {
      trace.append({
        at: new Date().toISOString(),
        type: "group",
        summary: `批处理《${input.req}》失败`,
        outcome: "error",
        detail: error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200),
        context: contextBlock,
        events: eventLines,
        refs: { requirement: input.req },
      });
      return false;
    } finally {
      this.running -= 1;
      this.ownerChats.pump();
    }
  }

  /**
   * 整板定期回顾（owner 2026-12-05 spec 管家回顾机制）：expecting 退役后的巡检回合。
   *  **静默回合**——大脑照跑、trace 留一笔，但不进聊天历史；回复里以「【对主人说】」
   *  开头的行是唯一例外，只那段落进聊天（需要主人「现在」动的事才开口）。管家的回顾
   *  记忆存台账（record-review 落的决定），不依赖聊天上下文。
   */
  async reviewBoard(lines: readonly string[]): Promise<boolean> {
    const trace = butlerTraceOf(this.dir);
    if (this.running > 0 || this.brainSession?.isActive || this.ownerChats.hasPending()) {
      trace.append({ at: new Date().toISOString(), type: "review", summary: `整板回顾让路（${lines.length} 件）：${this.ownerChats.hasPending() ? "主任消息排队优先" : "回合进行中"}`, outcome: "deferred" });
      return false;
    }
    const text = [
      "【定期回顾】按 butler-review 技能逐件判断「球在谁手里」，该动的动（动作通道），决定有变或该行动的调 record-review 落台账；同局面且上次决定仍成立的不必重落。",
      `活跃需求 ${lines.length} 件：`,
      ...lines,
      "",
      "无事则回复「回顾完毕」即可（静默，不进聊天）。有真的卡住且只有主人能做的事，回复末尾用一行「【对主人说】…」带话——只有这行会送到主人眼前。不要用【对主人说】问「要不要继续/提交/归档/重挂/下一步」这类可自行按卡推进或主人没说的事；主人忽略过的审批已翻篇：不重挂、不反问、不催。",
    ].join("\n");
    this.running += 1;
    try {
      const reply = await this.askButlerStream(text, () => {}, [], false, `review:${new Date().toISOString()}`);
      const speech = speechForOwner(reply);
      if (speech) this.appendHistory({ at: new Date().toISOString(), role: "butler", text: speech, origin: "event", channel: "review", cause: "review" });
      trace.append({ at: new Date().toISOString(), type: "review", summary: speech ? `整板回顾（${lines.length} 件），对主人说：${speech.slice(0, 80)}` : `整板回顾（${lines.length} 件）完毕，静默`, outcome: "spoken", detail: reply.slice(0, 300) });
      return true;
    } catch (error) {
      trace.append({ at: new Date().toISOString(), type: "review", summary: `整板回顾（${lines.length} 件）失败`, outcome: "error", detail: error instanceof Error ? error.message.slice(0, 200) : String(error).slice(0, 200) });
      return false;
    } finally {
      this.running -= 1;
      this.ownerChats.pump();
    }
  }

  /** 流式一问：增量经 onDelta 出去，返回全文（历史照记）。`cause`：由哪笔事件引发（行为 trace 用）。
   *  `origin`：token 用量的记账口径（chat=主人对话 / wake=事件唤醒）。 */
  private async askButlerStream(message: string, onDelta: (delta: string) => void, files: ButlerStoredFile[] = [], withDigest = true, cause?: string, onEvent?: (event: ButlerStreamEvent) => void, origin: ButlerUsageOrigin = "chat", refRequirement?: string): Promise<string> {
    // The digest is the event plane's "since you last looked", never the owner's own words.
    const digest = withDigest ? this.takeDigest() : "";
    const prompt = `${digest ? `${digest}\n\n` : ""}${message}${filesNoteOf(files)}`;
    this.running += 1;
    try {
      const { reply, usage } = await this.askButlerRun(prompt, onDelta, files, onEvent);
      this.recordUsage(origin, usage);
      // 行为 trace：开口只记一句摘要（正文在 history.jsonl，这里是索引，不存两份）；
      // 这轮临时注入的动态 digest 也留一份快照（有的话），读侧能回查当时管家手上有什么新动态。
      butlerTraceOf(this.dir).append({
        at: new Date().toISOString(),
        type: "turn",
        summary: traceBrief(reply || message, 400),
        cause,
        outcome: "spoken",
        ...(digest ? { context: digest } : {}),
        ...(refRequirement ? { refs: { requirement: refRequirement } } : {}),
      });
      return reply;
    } catch (error) {
      // The turn never happened: the digest goes back to the queue, so the next one still sees it
      // (a failed turn must not quietly eat a delivery the owner was waiting to hear about).
      if (digest) this.deferred.push(digest);
      throw error;
    } finally {
      this.running -= 1;
    }
  }

  /** 一轮的 token 消耗（差分入账；usage 事件每步一条、是会话累计快照，恰在 execution.succeeded 前）。 */
  recordUsage(origin: ButlerUsageOrigin, usage: ButlerTurnUsage): void {
    try {
      appendFileSync(join(this.dir, "tokens.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), origin, ...usage })}\n`, { mode: 0o600 });
    } catch {
      // 用量记账失败不阻断对话（管家照常回）。
    }
  }

  /** Token 用量（owner 2026-12-07「列表列出每次调用的输入输出 token」；2026-12-08
   *  「我需要记录的是每一轮的输入输出，不需要总的」——只有每轮列表，不聚合）：
   *  全量行；窗口自己算最近 N 条，避免传输无限增长的历史。 */
  tokenUsage(limit = 200): { count: number; turns: (ButlerTurnUsage & { at: string; origin: ButlerUsageOrigin })[] } {
    const rows: (ButlerTurnUsage & { at: string; origin: ButlerUsageOrigin })[] = [];
    try {
      for (const line of readFileSync(join(this.dir, "tokens.jsonl"), "utf8").split("\n")) {
        if (!line.trim()) continue;
        try {
          const row = JSON.parse(line) as ButlerTurnUsage & { at: string; origin: ButlerUsageOrigin };
          if (typeof row.input === "number" && typeof row.at === "string") rows.push(row);
        } catch {
          // 坏行跳过。
        }
      }
    } catch {
      // 还没有记账文件：空表。
    }
    return { count: rows.length, turns: rows.slice(-limit).reverse() };
  }

  private async askButlerRun(prompt: string, onDelta: (delta: string) => void, files: ButlerStoredFile[], onEvent?: (event: ButlerStreamEvent) => void): Promise<{ reply: string; usage: ButlerTurnUsage }> {
    const run = async (): Promise<{ reply: string; usage: ButlerTurnUsage }> => {
      const session = await this.brain();
      let reply = "";
      let usage: ButlerTurnUsage = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };
      // 循环保险（现场 2026-11-27：模型退化，连发 127 次 `shell: echo .` 不停）。
      // 连续同一个工具+同一份输入 4 次，或一轮超过 60 次工具调用，就中止这一轮并说明。
      let lastSig = "";
      let sameCount = 0;
      let calls = 0;
      for await (const msg of session.query(prompt, butlerQueryFiles(files))) {
        if (msg.type === "text") {
          reply += msg.text;
          onDelta(msg.text);
        } else if (msg.type === "text_delta") {
          reply += msg.delta;
          onDelta(msg.delta);
        } else if (msg.type === "reasoning_delta") {
          // 思考不是回答：不进 reply，只作为过程事件给页面。
          onEvent?.({ type: "reasoning", delta: msg.delta });
        } else if (msg.type === "tool_use") {
          calls += 1;
          const signature = `${msg.toolName}:${JSON.stringify(msg.toolInput ?? {})}`;
          sameCount = signature === lastSig ? sameCount + 1 : 1;
          lastSig = signature;
          if (sameCount >= 4 || calls > 60) {
            try {
              session.abort();
            } catch {
              // 中止失败也要抛出：这一轮不能再跑下去。
            }
            butlerTraceOf(this.dir).append({ at: new Date().toISOString(), type: "fuse", summary: "工具循环熔断，本轮中止", detail: `同一工具连发 ${sameCount} 次 / 本轮共 ${calls} 次调用`, outcome: "error" });
            throw new Error("管家连续重复调用同一个工具，已中止这一轮。可以换个说法再试。");
          }
          onEvent?.({ type: "tool", id: msg.toolUseId, name: msg.toolName, input: msg.toolInput ?? {} });
        } else if (msg.type === "tool_result") {
          onEvent?.({ type: "tool_result", id: msg.toolUseId ?? null, text: msg.result });
        } else if (msg.type === "usage") {
          // 差分入账（owner 2026-12-08「我需要记录的是每一轮的输入输出，不需要总的」）：
          // 快照求和曾把账虚高到亿级（把会话累计当本轮）。首个快照没有基线记 0——不编造；
          // 快照回落（换会话/压缩重置计数器）同样记 0，基线就地更新。
          const snap: ButlerTurnUsage = { input: msg.input, output: msg.output, reasoning: msg.reasoning, cacheRead: msg.cacheRead, cacheWrite: msg.cacheWrite };
          const prev = this.usagePrev;
          this.usagePrev = snap;
          if (prev) {
            usage = {
              input: usage.input + Math.max(0, snap.input - prev.input),
              output: usage.output + Math.max(0, snap.output - prev.output),
              reasoning: usage.reasoning + Math.max(0, snap.reasoning - prev.reasoning),
              cacheRead: usage.cacheRead + Math.max(0, snap.cacheRead - prev.cacheRead),
              cacheWrite: usage.cacheWrite + Math.max(0, snap.cacheWrite - prev.cacheWrite),
            };
          }
        } else if (msg.type === "error") {
          throw new Error(msg.error ?? "管家这会儿没法回答。");
        }
      }
      const trimmed = reply.trim();
      if (!trimmed) throw new Error("the butler gave no answer");
      this.turnFailures = 0;
      this.sessionEverWorked = true;
      return { reply: trimmed, usage };
    };
    const heal = (why: string, summary: string): void => {
      butlerTraceOf(this.dir).append({ at: new Date().toISOString(), type: "fuse", summary, detail: why.slice(0, 200), outcome: "ok" });
      this.forgetSession();
      this.sessionEverWorked = false;
      this.turnFailures = 0;
    };
    try {
      return await run();
    } catch (error) {
      // 续接通过了、prompt 才被拒（会话在 resumed 之后被删）：自愈一次，不把错误抛给主人。
      if (Butler.staleSession(error)) {
        const why = error instanceof Error ? error.message : String(error);
        heal(why, "会话 id 失效，自愈重建");
        return await run();
      }
      // 会话撑爆（现场 2026-12-01：GLM 每轮 400/1210，管家永久哑火）或活会话连败两次
      // （错误详情不达时的兜底）：丢掉旧会话，本轮内 bootstrap 新会话把这轮答完——主人
      // 什么都不用做。自愈只对「活过」的会话做，全新会话失败不重建（防循环）。
      this.turnFailures += 1;
      if (this.sessionEverWorked && (Butler.contextOverflow(error) || this.turnFailures >= 2)) {
        const why = error instanceof Error ? error.message : String(error);
        heal(why, "会话不可用（上下文过载或连续失败），自愈重建");
        return await run();
      }
      throw error;
    }
  }

  /**
   * 清记忆三档（owner 2026-12-04「删除管家自身记忆的入口」，inbox-butler-data.ts 调）：
   * conversation = 对话历史 + 当前 opencode 会话（下次说话按自愈机制起新会话）；ledger = 需求
   * 台账整个目录；all = 以上 + 行为轨迹 + 附件。人设/技能/白名单是配置，永不在这里删；偏好
   * （催办节奏）也是配置，保留。管家正在说话时拒绝——清一半的回合没法收拾。
   */
  clearMemory(tier: "conversation" | "ledger" | "all"): { ok: boolean; error?: string } {
    if (this.running > 0 || this.brainSession?.isActive) {
      return { ok: false, error: "管家正在说话，等这一轮结束再清。" };
    }
    try {
      if (tier === "conversation" || tier === "all") {
        try {
          rmSync(this.historyPath, { force: true });
        } catch {
          // 历史文件删不掉不挡会话丢弃。
        }
        this.forgetSession();
      }
      if (tier === "ledger" || tier === "all") {
        rmSync(join(this.dir, "ledger"), { recursive: true, force: true });
      }
      if (tier === "all") {
        // 轨迹清空（保留文件，读侧吃空文件）；附件清掉。这一条动作本身随后落进新轨迹。
        try {
          writeFileSync(join(this.dir, "trace.jsonl"), "", { mode: 0o600 });
        } catch {
          // 轨迹清不掉不挡其余。
        }
        rmSync(join(this.dir, "files"), { recursive: true, force: true });
      }
      butlerTraceOf(this.dir).append({ at: new Date().toISOString(), type: "action", summary: `主人清空管家记忆（${tier}）`, outcome: "ok" });
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }

  /** 窗口专属（same-origin 才答）：管家路由。 */
  async route(req: Request, url: URL): Promise<Response | null> {    const sameOrigin = req.headers.get("sec-fetch-site")?.trim().toLowerCase() === "same-origin";
    if (!sameOrigin) return null;
    if (url.pathname === "/api/inbox/butler/chat" && req.method === "POST") {
      return await this.chatRoute(req);
    }
    // 行为 trace（owner 2026-11-28「对管家本身的监控」）：事件入账、唤醒处置、开口、
    // 动作与结果、熔断自愈——一条因果可查的时间线。读时裁剪（14 天 / 2000 条）。
    if (url.pathname === "/api/inbox/butler/trace" && req.method === "GET") {
      // limit（owner 2026-12-05「实况里行为轨迹默认只展示最近 50 条」）：10–500 夹取,缺省全量。
      const rawLimit = Number.parseInt(new URL(req.url).searchParams.get("limit") ?? "", 10);
      const limit = Number.isFinite(rawLimit) ? Math.min(500, Math.max(10, rawLimit)) : undefined;
      return Response.json({ entries: butlerTraceOf(this.dir).read({ ...(limit ? { limit } : {}) }) });
    }
    // Token 用量（owner 2026-12-07「列表列出每次调用的输入输出 token，还有一个总的」）：
    // 全量合计 + 最近 200 轮（新的在前）。窗口定时轮它做用量表。
    if (url.pathname === "/api/inbox/butler/tokens" && req.method === "GET") {
      return Response.json(this.tokenUsage());
    }
    // 会话引擎（owner 2026-12-04 spec 管家电话簿 US 6「在配置页统一切换」）：全局统一
    // 配置，主人不再逐次选 agent。切换立即生效（launch 每次现读偏好）并落行为轨迹。
    if (url.pathname === "/api/inbox/butler/engine" && (req.method === "GET" || req.method === "POST")) {
      if (req.method === "GET") return Response.json({ engine: butlerEngine(this.dir) });
      const body = (await req.json().catch(() => ({}))) as { engine?: unknown };
      const engine = typeof body.engine === "string" && (body.engine === "claude-code" || body.engine === "opencode") ? (body.engine as ButlerEngine) : null;
      if (!engine) return Response.json({ error: "engine: claude-code | opencode。" }, { status: 422 });
      setButlerEngine(this.dir, engine);
      butlerTraceOf(this.dir).append({ at: new Date().toISOString(), type: "action", summary: `主人切换会话引擎：${engine}`, outcome: "ok" });
      return Response.json({ ok: true, engine });
    }
    // 期望未达定时器的节奏（owner 2026-11-29「闲置 20 分钟要做成配置」）：偏好文件
    // expecting 节的读写。分钟数限 1–720，防手滑把管家变成秒表或哑巴。
    if (url.pathname === "/api/inbox/butler/expecting-config" && (req.method === "GET" || req.method === "POST")) {      const defaults = { idleMinutes: 1, cooldownMinutes: 1, maxNags: 2, everyMinutes: 1 }; // 验证期临时默认
      if (req.method === "GET") {
        const prefs = readButlerPreferences(this.dir).expecting ?? {};
        return Response.json({
          idleMinutes: prefs.idleMinutes ?? defaults.idleMinutes,
          cooldownMinutes: prefs.cooldownMinutes ?? defaults.cooldownMinutes,
          maxNags: prefs.maxNags ?? defaults.maxNags,
          everyMinutes: prefs.everyMinutes ?? defaults.everyMinutes,
        });
      }
      const body = (await req.json().catch(() => ({}))) as { idleMinutes?: unknown; cooldownMinutes?: unknown; maxNags?: unknown; everyMinutes?: unknown };
      const clamp = (value: unknown, lo: number, hi: number, fallback: number): number => {
        const num = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : fallback;
        return Math.min(hi, Math.max(lo, num));
      };
      const prefs = readButlerPreferences(this.dir);
      prefs.expecting = {
        idleMinutes: clamp(body.idleMinutes, 1, 720, defaults.idleMinutes),
        cooldownMinutes: clamp(body.cooldownMinutes, 1, 720, defaults.cooldownMinutes),
        maxNags: clamp(body.maxNags, 1, 10, defaults.maxNags),
      };
      return writeButlerPreferences(this.dir, prefs)
        ? Response.json({ ok: true, ...prefs.expecting })
        : Response.json({ error: "偏好文件写不进去。" }, { status: 500 });
    }
    if (url.pathname === "/api/inbox/butler/history" && req.method === "GET") {
      return Response.json({ history: this.history() });
    }
    // 打断（owner 2026-11-27「类似 interrupt 功能」）：中止正在流式的回复。
    if (url.pathname === "/api/inbox/butler/stop" && req.method === "POST") {
      return Response.json(this.stopStreaming());
    }
    // 管家会话的终端入口（窗口右上角按钮）：会话 id + 可直接粘贴的命令。
    if (url.pathname === "/api/inbox/butler/session" && req.method === "GET") {
      try {
        return Response.json({ ...(await this.session()), busy: this.butlerBusy });
      } catch (error) {
        return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 502 });
      }
    }
    // 管家实时忙碌（owner 2026-12-13「任务在处理猫头鹰还在睡」）:回合在跑或大脑会话
    // 活跃即 busy——工厂页轮询这个信号叫醒猫头鹰,不再依赖本页 chatBusy。
    if (url.pathname === "/api/inbox/butler/busy" && req.method === "GET") {
      return Response.json({ busy: this.butlerBusy, queue: this.ownerChatQueueView() });
    }
    return null;
  }

  /** 管家此刻是否在处理（回合在跑、大脑会话活跃，或主任消息在排队）——跨页面真实状态。 */
  private get butlerBusy(): boolean {
    return this.running > 0 || (this.brainSession?.isActive ?? false) || this.ownerChats.hasPending();
  }

  /** 热线里展示的排队主任问题（被消费弹出即消失）。 */
  private ownerChatQueueView(): ButlerOwnerChatView[] {
    return this.ownerChats.view((item) => ({
      id: item.id,
      at: item.at,
      text: item.message || `（主人发来了 ${item.storedFiles.length} 个附件）`,
      ...(item.storedFiles.length ? { files: item.storedFiles.map((file) => file.name) } : {}),
      ...(item.quote ? { quote: item.quote } : {}),
    }));
  }

  private async chatRoute(req: Request): Promise<Response> {
    let message = "";
    let quote = "";
    let files: ButlerStoredFile[] = [];
    try {
      const body = (await req.json()) as { message?: unknown; files?: unknown; quote?: unknown };
      message = typeof body.message === "string" ? body.message.trim() : "";
      // 卡片快捷回复的引用摘要（消息卡片 spec）：前缀进 prompt,history 留净话。
      quote = typeof body.quote === "string" ? body.quote.trim().slice(0, 60) : "";
      // 附件（图片文件等，owner 2026-11-25「关键的输入框的基础功能…图片文件等等」）：
      // 先验收落盘，验收失败直接 4xx，不进历史不进会话。
      const raw = Array.isArray(body.files) ? (body.files as ButlerFile[]) : [];
      if (raw.length > 0 || body.files !== undefined) {
        const outcome = storeButlerFiles(raw);
        if ("error" in outcome) return Response.json({ error: outcome.error }, { status: outcome.status });
        files = outcome.stored;
      }
    } catch {
      message = "";
    }
    if (!message && files.length === 0) return Response.json({ error: "message: 要对管家说的话（或附件）不能为空。" }, { status: 422 });
    // 主人消息排队（owner 2026-12-17）：忙时不撞大脑会话，先入队；空闲立即消费。
    // SSE 流按条挂 send/close：入队才收得到 queued/started 帧；断开后这轮仍会跑完并落历史。
    const id = `chat_${crypto.randomUUID()}`;
    const at = new Date().toISOString();
    let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
    let closed = false;
    const send = (payload: Record<string, unknown>) => {
      if (closed || !controllerRef) return;
      try {
        controllerRef.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(payload)}\n\n`));
      } catch {
        closed = true;
      }
    };
    const close = () => {
      if (closed) return;
      closed = true;
      try {
        controllerRef?.close();
      } catch {
        // 连接已断：无事可做。
      }
    };
    const item: QueuedOwnerChat = { id, at, message, quote, storedFiles: files, send, close };
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controllerRef = controller;
        this.ownerChats.enqueue(item);
        // 厂长在忙：告诉页面这条已入队，热线里立刻能看见排队列表；空闲时已同步 started 开跑。
        if (!item.started) {
          const view = this.ownerChatQueueView().find((entry) => entry.id === id);
          if (view) send({ queued: view });
        }
      },
      cancel: () => {
        closed = true;
      },
    });
    return new Response(stream, {
      headers: { "content-type": "text/event-stream", "cache-control": "no-cache" },
    });
  }

  /** 消费一条排队的主任消息：落 you 历史 → 发 started → 流式回答 → 落 butler 历史 / 收尾。 */
  private async runOwnerChat(item: QueuedOwnerChat): Promise<void> {
    item.started = true;
    let reply = "";
    let received = "";
    this.stopRequested = false;
    try {
      this.appendHistory({ at: new Date().toISOString(), role: "you", text: item.message, ...(item.storedFiles.length ? { files: item.storedFiles.map((file) => file.name) } : {}) });
      item.send({ started: true, id: item.id });
      const prompt = item.quote
        ? `（就「${item.quote}」卡）\n${item.message || `（主人发来了 ${item.storedFiles.length} 个附件）`}`
        : item.message || `（主人发来了 ${item.storedFiles.length} 个附件）`;
      reply = await this.askButlerStream(
        prompt,
        (delta) => {
          received += delta;
          item.send({ delta });
        },
        item.storedFiles,
        true,
        undefined,
        (event) => {
          if (event.type === "reasoning") item.send({ reasoning: event.delta });
          else if (event.type === "tool") item.send({ tool: { id: event.id, name: event.name, input: event.input } });
          else item.send({ tool_result: { id: event.id, text: event.text } });
        },
      );
      this.appendHistory({ at: new Date().toISOString(), role: "butler", text: reply, origin: "asked" });
      this.relayCardIfWaiting(reply);
      item.send({ done: true, reply });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      // 主人主动打断：只有主人刚按过停止才算（stopRequested），不再按错误文本的字面猜——
      // provider 的失败文本里也带 "interrupted"（现场 2026-12-01：失败被误判成打断，空的
      // stopped 帧让页面一言不发）。已流出的部分算数——落历史、发 done 帧。
      if (this.stopRequested && /abort|interrupt/i.test(why)) {
        this.stopRequested = false;
        if (received.trim()) {
          this.appendHistory({ at: new Date().toISOString(), role: "butler", text: received.trim(), origin: "asked" });
          item.send({ done: true, reply: received.trim(), stopped: true });
        } else {
          item.send({ done: true, reply: "", stopped: true });
        }
      } else {
        // 失败要看得见也要查得到：错误帧给页面，trace 里留一条（「没反应」从此有据可查）。
        butlerTraceOf(this.dir).append({
          at: new Date().toISOString(),
          type: "turn",
          summary: traceBrief(item.message || `（主人发来了 ${item.storedFiles.length} 个附件）`, 160),
          outcome: "error",
          detail: why.slice(0, 200),
        });
        item.send({ error: why });
      }
    } finally {
      item.close();
    }
  }
}

