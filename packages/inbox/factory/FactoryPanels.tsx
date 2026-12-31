/**
 * 数字化工厂 · 功能面板（owner 2026-12-09「功能都要留着」→「画进去吧」的落地）:
 * 每个面板承载一个现有能力——台账档案/质检审批/交付物/工位会话直播/配电箱配置
 * 与检修/出货口与仓库/看门狗/全厂看板/厂长热线(对话)——全部走既有 API,
 * 现有管家页组件与路由一字未动。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { chatMarkdownHtml } from '@plannotator/ui/components/chat';
import { cardIdOf, relayTierOf, type NoticeTurn } from '../components/ButlerNoticeRail';
import { ACTION_LABEL } from '../components/ButlerApprovals';
import { ButlerActionIcon, ButlerVerdictIcon } from '../components/butlerIcons';
import { RequirementContextCard } from '../components/RequirementContextCard';
import { Icon } from '../icons';
import { inboxApi, type InboxButlerApproval, type InboxButlerApprovalsModel, type InboxButlerLedgerRow, type InboxButlerOwnerChatQueueItem, type InboxButlerTraceEntry } from '../api';
import type { Usage } from './model';
import { TraceEntryCard } from './TraceEntryCard';
import { timeWord } from './traceContext';
export { timeWord };
import { annotateDeliverable, readRequirementCheckpointContent, readRequirementCheckpoints, reviewDeliverable, type RequirementCheckpointsPage } from '../requirements/api';
import { DELIVERABLE_KIND_LABELS, requirementStageLabel, type Deliverable } from '@plannotator/core/requirements-types';
import { BUTLER_FILE_MAX_BYTES, BUTLER_FILE_MAX_COUNT } from '@plannotator/core/inbox-types';
import { chosenFiles, clipboardHasText, pastedFiles } from '../compose/paste';
import { useFileDrop } from '../compose/ComposeFiles';
import { formatBytes } from '../format';

/** token 数的人话：k / M 一级。 */
export const fmtK = (n: number): string =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 10_000 ? `${(n / 1000).toFixed(1)}k` : String(Math.round(n));

/** 台账 markdown → 节列表：剥掉 H1 与引用行（标题由档案头承担）。 */
export function splitSections(markdown: string): { title: string; body: string }[] {
  const prepared = markdown
    .split('\n')
    .filter((line) => !line.startsWith('# ') && !line.startsWith('> '))
    .join('\n');
  return prepared
    .split(/^## /m)
    .map((part) => part.replace(/^\n+|\n+$/g, ''))
    .filter((part) => part.trim())
    .map((part) => {
      const newlineAt = part.indexOf('\n');
      if (newlineAt < 0) return { title: part.trim(), body: '' };
      return { title: part.slice(0, newlineAt).trim(), body: part.slice(newlineAt + 1) };
    });
}

/** 一节正文 → 行模型：条目行（`- ` 开头）与文字行。 */
function sectionLines(body: string): { item: boolean; text: string }[] {
  return body
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => ({ item: line.startsWith('- '), text: line.startsWith('- ') ? line.slice(2) : line }));
}

/** 进展条目 `ISO时间　摘要` → 时间与正文分离（renderLedger 的连接约定）。 */
function timelineSplit(text: string): { at: string; text: string } {
  const sep = text.indexOf('　');
  if (sep < 0) return { at: '', text };
  return { at: timeWord(text.slice(0, sep)), text: text.slice(sep + 1) };
}

/* ═══ 厂长热线（对话主线）═══
   流式过程全展示（owner 2026-12-11「没有流式对话效果…思考过程/工具调用都要展示」）:
   与管家工作台同款——但一轮里「思考」可折叠（回答出现后自动收起）,每个工具调用
   一行（名字+输入摘要+状态,结果可展开）;贴纸皮适配。 */

export interface FctTool {
  id: string;
  name: string;
  input: Record<string, unknown>;
  result?: string;
}
export interface FctProcess {
  reasoning: string;
  tools: FctTool[];
}
export interface ChatTurn {
  role: 'you' | 'butler';
  text: string;
  process?: FctProcess;
  /** 这条消息带的附件名（主人随消息发的截图/文件）——气泡里回显。 */
  files?: string[];
  /** 事件驱动的开口（留言签的卡）:热线不渲染（owner 2026-12-12「工头留言不该进热线,
   *  学管家台分流」）——热线只留主人主动问的对话;event 开口走 ✉ 留言签。 */
  origin?: string;
}

/** 工具输入的一行摘要（管家台同款规则）：常见字段优先,否则 JSON 截断。 */
function qcToolArg(input: Record<string, unknown>): string {
  for (const key of ['command', 'path', 'filePath', 'file_path', 'pattern', 'query', 'url', 'description']) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) return value.length > 90 ? `${value.slice(0, 90)}…` : value;
  }
  const json = JSON.stringify(input);
  return json.length > 90 ? `${json.slice(0, 90)}…` : json;
}

/** 一轮的过程块：思考（回答出现后自动收起）+ 工具调用行。 */
function FctProc({ process, streaming, answered }: { process: FctProcess; streaming: boolean; answered: boolean }) {
  if (process.reasoning === '' && process.tools.length === 0) return null;
  return (
    <div className="fct-proc">
      {process.reasoning !== '' && (
        <details className="fct-think" open={!answered}>
          <summary>
            <span className="k">💭 思考</span>
            <span className="n">{streaming && !answered ? '正在想…' : `${process.reasoning.length} 字`}</span>
          </summary>
          <div className="b">{process.reasoning}</div>
        </details>
      )}
      {process.tools.length > 0 && (
        <div className="fct-toolrow">
          {process.tools.map((tool) => (
            <details key={tool.id} className="fct-tool" data-done={tool.result !== undefined}>
              <summary>
                <span className="k">🔧 {tool.name}</span>
                <span className="a">{qcToolArg(tool.input)}</span>
                <span className="s">{tool.result === undefined ? (streaming ? '运行中' : '已结束') : '完成'}</span>
              </summary>
              {tool.result !== undefined && <pre className="o">{tool.result.slice(0, 2000)}</pre>}
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

interface ChatFile {
  id: string;
  name: string;
  mime: string;
  size: number;
  /** 纯 base64（不带 data: 前缀），与 /api/inbox/butler/chat 的 files 契约一致。 */
  data: string;
  /** 图片的本地预览 data URL。 */
  preview: string | null;
}

export function ChatPanel({
  turns, streaming, busy, queued, error, onSend, onStop, mentions,
}: {
  turns: ChatTurn[];
  /** 当前正在流式的那一轮回答（主人消息已在历史里；过程帧实时落进来）。 */
  streaming: { text: string; process: FctProcess } | null;
  /** 厂长是否在干活（流式中 / 服务端回合在跑 / 有主任消息排队）。 */
  busy: boolean;
  /** 服务端排队等厂长处理的主任消息（被消费就从列表消失）。 */
  queued: InboxButlerOwnerChatQueueItem[];
  /** 上一轮失败提示（下一次发送清掉）。 */
  error?: string | null;
  onSend: (text: string, files: { name: string; mime: string; data: string }[]) => void;
  onStop: () => void;
  /** @ 候选（owner 2026-12-12「@后出需求选择下拉」）:在線需求 { id, title }。 */
  mentions: { id: string; title: string }[];
}) {
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<ChatFile[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  /* @提及:输入里的光标前最后一个「@词」;有候选项时上下键选、Enter/点选回填「《标题》」、Esc 关。 */
  const [mentionPick, setMentionPick] = useState(0);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const mentionState = (() => {
    const el = inputRef.current;
    const at = el ? el.selectionStart ?? draft.length : draft.length;
    const upto = draft.slice(0, at);
    const m = /@([^@\s]{0,24})$/.exec(upto);
    if (!m) return null;
    const query = m[1] ?? '';
    const hits = mentions.filter((entry) => entry.title.toLowerCase().includes(query.toLowerCase())).slice(0, 6);
    return hits.length > 0 ? { query, start: at - query.length - 1, hits } : null;
  })();
  const applyMention = (entry: { id: string; title: string }) => {
    const el = inputRef.current;
    const at = el ? el.selectionStart ?? draft.length : draft.length;
    const upto = draft.slice(0, at);
    const m = /@([^@\s]{0,24})$/.exec(upto);
    if (!m) return;
    const insert = `《${entry.title}》`;
    setDraft(draft.slice(0, at - (m[1]?.length ?? 0) - 1) + insert + draft.slice(at));
    requestAnimationFrame(() => {
      const pos = at - (m[1]?.length ?? 0) - 1 + insert.length;
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });
  };
  const logRef = useRef<HTMLDivElement | null>(null);
  // 默认只渲染最近 10 条（owner 2026-12-09「打开别从顶滚到底」）;展开看全量。
  // 分流（owner 2026-12-12,管家台同款）:事件驱动的开口不进热线——留言签的卡才是它的家。
  const spoken = turns.filter((turn) => !(turn.role === 'butler' && turn.origin === 'event'));
  const earlier = Math.max(0, spoken.length - 10);
  const visible = expanded ? spoken : spoken.slice(-10);
  // 每次开板、每条新消息、流式增量都钉在底部。
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, streaming, expanded, busy, queued]);
  // 多行文本框随内容长高（最多 ~7 行，再多滚动），像工人的回复框一样能换行查看。
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    const max = 200;
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 54), max)}px`;
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden';
  }, [draft]);

  const addFileList = (input: File[]) => {
    if (input.length === 0) return;
    setFileError(null);
    let room = BUTLER_FILE_MAX_COUNT - files.length;
    if (room <= 0) {
      setFileError(`附件最多 ${BUTLER_FILE_MAX_COUNT} 个。`);
      return;
    }
    for (const file of input) {
      if (room <= 0) {
        setFileError(`附件最多 ${BUTLER_FILE_MAX_COUNT} 个，多出的没收。`);
        break;
      }
      if (file.size > BUTLER_FILE_MAX_BYTES) {
        setFileError(`「${file.name}」超过 ${Math.round(BUTLER_FILE_MAX_BYTES / 1024 / 1024)} MB，没收。`);
        continue;
      }
      room -= 1;
      const id = `f-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        const comma = dataUrl.indexOf(',');
        const data = comma >= 0 ? dataUrl.slice(comma + 1) : '';
        const mime = file.type || 'application/octet-stream';
        setFiles((current) => [...current, { id, name: file.name, mime, size: file.size, data, preview: mime.startsWith('image/') && dataUrl ? dataUrl : null }]);
      };
      reader.onerror = () => setFileError(`「${file.name}」读不出来。`);
      reader.readAsDataURL(file);
    }
  };

  // 拖文件到输入框（与回复框同款：从系统拖进来的文件直接成为附件）。
  const drop = useFileDrop((list) => {
    addFileList(chosenFiles(Array.from(list), files.map((file) => file.name), new Date()));
  });

  const send = () => {
    if (!draft.trim() && files.length === 0) return;
    onSend(draft, files.map(({ name, mime, data }) => ({ name, mime, data })));
    setDraft('');
    setFiles([]);
    setFileError(null);
    setMentionPick(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  return (
    <>
      <div className="fct-chatlog" ref={logRef}>
        {!expanded && earlier > 0 && (
          <button type="button" className="fct-earlier" onClick={() => setExpanded(true)}>展开更早的 {earlier} 条</button>
        )}
        {expanded && earlier > 0 && (
          <button type="button" className="fct-earlier" onClick={() => setExpanded(false)}>收起，只看最近 10 条</button>
        )}
        {visible.map((turn, index) => {
          const process = turn.process ?? { reasoning: '', tools: [] };
          const procShown = process.reasoning !== '' || process.tools.length > 0;
          return (
            <div key={index} className={`fct-turn ${turn.role === 'you' ? 'owner' : 'butler'}`}>
              {turn.role === 'butler' && procShown && <FctProc process={process} streaming={false} answered={turn.text !== ''} />}
              {turn.role === 'you' && turn.files && turn.files.length > 0 && (
                <div className="fct-turnfiles">
                  {turn.files.map((name, fileIndex) => (
                    <span key={`${name}-${fileIndex}`} className="fct-filechip">{name}</span>
                  ))}
                </div>
              )}
              {!(turn.role === 'you' && !turn.text && (turn.files?.length ?? 0) > 0) && (
                <div className={`fct-bubble ${turn.role === 'you' ? 'owner' : 'butler'}`}>
                  {turn.role === 'butler' && turn.text !== '' ? (
                    <div className="ib-butler-md" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(turn.text) }} />
                  ) : (
                    turn.text
                  )}
                </div>
              )}
            </div>
          );
        })}
        {streaming && (() => {
          const process = streaming.process;
          const procShown = process.reasoning !== '' || process.tools.length > 0;
          return (
            <div className="fct-turn butler">
              {procShown && <FctProc process={process} streaming answered={streaming.text !== ''} />}
              {streaming.text !== '' ? (
                <div className="fct-bubble butler">
                  <div className="ib-butler-md" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(streaming.text) }} />
                </div>
              ) : !procShown ? (
                <div className="fct-bubble butler"><span className="fct-typing">工头正在想…</span></div>
              ) : null}
            </div>
          );
        })()}
        {turns.length === 0 && !streaming && queued.length === 0 && <p className="fct-fnnote">和工头说话：查线、催单、立卡、让它动手——它管整间厂。</p>}
      </div>
      {/* 排队中的主人消息（owner 2026-12-17）：厂长消费掉一条就少一条；主任消息优先于事件。 */}
      {queued.length > 0 && (
        <div className="fct-chatqueue" role="status" aria-label="排队中的主任消息">
          <div className="fct-chatqueue-head">
            <span>排队中 · {queued.length} 条</span>
            <small>主任消息优先，厂长忙完当前这轮依次处理</small>
          </div>
          {queued.map((item, index) => (
            <div className="fct-chatqueue-item" key={item.id}>
              <span className="fct-chatqueue-n">{index + 1}</span>
              <span className="fct-chatqueue-text">
                {item.quote ? <em className="fct-chatqueue-quote">就「{item.quote}」</em> : null}
                {item.text}
                {item.files && item.files.length > 0 ? <em className="fct-chatqueue-files">{item.files.join('、')}</em> : null}
              </span>
            </div>
          ))}
        </div>
      )}
      {busy && (
        <p className="fct-chatstatus" role="status">
          <span aria-hidden="true">⚙️</span> 厂长正在干活{queued.length > 0 ? '，你的消息已排队' : '…'}
        </p>
      )}
      {error && <p className="fct-chaterr" role="alert">{error}</p>}
      <div
        className="fct-chatinput"
        data-drop-over={drop.over ? '' : undefined}
        {...drop.handlers}
        onPaste={(event) => {
          const data = event.clipboardData;
          const pasted = pastedFiles(data, files.map((file) => file.name), new Date());
          if (pasted.length === 0) return;
          addFileList(pasted);
          // 纯图片/文件粘贴（截图）：别让浏览器再往文本框里塞东西；带文字的一并让文字正常粘贴。
          if (!clipboardHasText(data)) event.preventDefault();
        }}
      >
        {mentionState && (
          <div className="fct-mention" role="listbox" aria-label="提到需求">
            {mentionState.hits.map((entry, index) => (
              <button
                key={entry.id}
                type="button"
                role="option"
                aria-selected={index === mentionPick}
                className={index === mentionPick ? 'on' : ''}
                onMouseDown={(event) => { event.preventDefault(); applyMention(entry); }}
                onMouseEnter={() => setMentionPick(index)}
              >
                <b>《{entry.title}》</b>
              </button>
            ))}
          </div>
        )}
        {files.length > 0 && (
          <div className="ib-cp-files fct-chatfiles">
            {files.map((file) => (
              <div key={file.id} className="ib-cp-file" data-compose-file="done">
                {file.preview ? (
                  <span className="ib-fi ib-thumb"><img src={file.preview} alt="" draggable={false} /></span>
                ) : (
                  <span className="ib-fi"><Icon name="doc" size={16} /></span>
                )}
                <span className="ib-att-text">
                  <span className="ib-nm">{file.name}</span>
                  <span className="ib-kd">
                    <span className="ib-kd-w">{file.mime.startsWith('image/') ? '图片' : '文件'}</span>
                    <span className="ib-kd-n">，{formatBytes(file.size)}</span>
                  </span>
                </span>
                <button
                  type="button"
                  className="ib-cp-fx"
                  aria-label={`移除 ${file.name}`}
                  onClick={() => setFiles((current) => current.filter((entry) => entry.id !== file.id))}
                >
                  <Icon name="x" size={14} />
                </button>
              </div>
            ))}
          </div>
        )}
        {fileError && <p className="fct-chaterr" role="alert">{fileError}</p>}
        <div className="fct-chatrow">
          <textarea
            ref={inputRef}
            value={draft}
            rows={2}
            placeholder="对工头说…（Enter 发送，Shift+Enter 换行；厂长在忙会自动排队；可粘贴截图或拖文件进来；@ 提需求）"
            aria-label="对工头说"
            onChange={(event) => { setDraft(event.target.value); setMentionPick(0); }}
            onClick={() => setMentionPick(0)}
            onKeyDown={(event) => {
              if (mentionState) {
                if (event.key === 'ArrowDown') { event.preventDefault(); setMentionPick((pick) => (pick + 1) % mentionState.hits.length); return; }
                if (event.key === 'ArrowUp') { event.preventDefault(); setMentionPick((pick) => (pick - 1 + mentionState.hits.length) % mentionState.hits.length); return; }
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); applyMention(mentionState.hits[mentionPick]!); return; }
                if (event.key === 'Escape') { event.preventDefault(); setDraft(draft + ' '); return; }
              }
              if (event.key === 'Enter' && !event.nativeEvent.isComposing && !event.shiftKey) {
                event.preventDefault();
                send();
              }
            }}
          />
          <label className="fct-filebtn" title="附加文件（也可粘贴截图）">
            <Icon name="clip" size={16} />
            <input
              type="file"
              multiple
              aria-label="附加文件"
              onChange={(event) => {
                const picked = Array.from(event.target.files ?? []);
                addFileList(chosenFiles(picked, files.map((file) => file.name), new Date()));
                event.target.value = '';
              }}
            />
          </label>
          {busy && (
            <button type="button" className="fct-mbtn a" onClick={onStop}>停止</button>
          )}
          <button type="button" className="fct-mbtn" onClick={send} disabled={!draft.trim() && files.length === 0}>
            {busy ? '排队' : '发送'}
          </button>
        </div>
      </div>
    </>
  );
}
/* ═══ 工单投放口（立卡 + 最近动静）═══ */

export function IntakePanel({ onSend, recent }: { onSend: (text: string) => void; recent: InboxButlerTraceEntry[] }) {
  const [draft, setDraft] = useState('');
  return (
    <>
      <span className="fct-fntag">承载：需求卡立起（butler-requirement-card）+ 事件动静</span>
      <p className="fct-fnnote">向工头描述需求，卡立起来就上带运转。说清楚<b>要什么、给谁用、怎么算好</b>，卡的质量就是工单的质量。</p>
      <div className="fct-chatinput">
        <input
          value={draft}
          placeholder="例如：给管家页加一个数字化工厂视图…"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && draft.trim()) {
              onSend(draft.trim());
              setDraft('');
            }
          }}
        />
        <button
          type="button"
          className="fct-mbtn"
          onClick={() => {
            if (draft.trim()) {
              onSend(draft.trim());
              setDraft('');
            }
          }}
        >
          立卡
        </button>
      </div>
      <div className="fct-msec">线上最近的动静</div>
      <div className="fct-tl">
        {recent.slice(0, 6).map((entry) => (
          <p key={entry.id}><span className="tm">{timeWord(entry.at)}</span>{entry.summary}</p>
        ))}
        {recent.length === 0 && <p><span className="tm">—</span>还没有动静。</p>}
      </div>
    </>
  );
}

/* ═══ 质检台 · 游戏化签字台（owner 2026-12-10「签字台弹框要有游戏 UI 感」）:
   左轨待签队列（类型徽+标题+时间）,右侧聚焦「质检单」贴纸卡——材料预览/完整需求卡/
   补充话术/此后一律/盖章批准与退回;审阅工作台（ReviewWorkbench 原件）从卡上开。
   数据与签法和管家台批阅台完全同源,只是换了张皮。 ═══ */

function qcTimeOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function QcFocused({ approval, busy, onDecide }: { approval: InboxButlerApproval; busy: boolean; onDecide: ReviewPanelProps['onDecide'] }) {
  const [always, setAlways] = useState(false);
  const [note, setNote] = useState('');
  // 需求卡展开态（非送审类审批用；受控 div 替代 <details>，Chrome/Safari flex 稳定）。
  const [cardOpen, setCardOpen] = useState(true);
  const [gateOpening, setGateOpening] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  // 项目由管家按电话簿定了（批的是卡的内容）:批准时原样随行;卡上自带引擎同理。
  const projectId = approval.detail.project_id ?? null;
  const agent = approval.detail.agent ?? null;
  const card = approval.detail.card ?? '';
  const reqId = approval.detail.requirement ?? '';
  const dlvId = approval.detail.deliverable ?? '';
  const isRequestReview = approval.action === 'request-review';
  const facts: [string, string][] = [];
  if (approval.detail.agent) facts.push(['工人', approval.detail.agent]);
  if (approval.detail.projects?.length) facts.push(['项目', approval.detail.projects.map((entry) => entry.name).join('、')]);
  else if (approval.detail.project_name || approval.detail.project_id) facts.push(['项目', approval.detail.project_name ?? approval.detail.project_id!]);
  if (approval.detail.folder) facts.push(['文件夹', approval.detail.folder]);
  if (approval.detail.session) facts.push(['会话', approval.detail.session]);
  if (approval.detail.thread) facts.push(['线程', approval.detail.thread]);
  if (approval.detail.words) facts.push(['要说的话', approval.detail.words]);
  if (approval.detail.released !== undefined) facts.push(['释放会话', String(approval.detail.released)]);

  // 送审裁决走门控评审页（owner 2026-12-16「签字台审阅太卡→直接去审阅」）：签字台只留入口，
  // 材料/批注/批准/退回都在评审页完成，裁决落账后服务端自动销掉这张送审审批。
  const openReview = () => {
    if (gateOpening) return;
    if (!reqId || !dlvId) {
      setReviewError('这张送审单没带交付物 id，没法打开评审页。');
      return;
    }
    setGateOpening(true);
    setReviewError(null);
    void reviewDeliverable(reqId, dlvId)
      .then((result) => {
        if (result.ok) {
          const url = result.answer?.url;
          if (url) window.open(url, '_blank');
          else setReviewError('评审页没有返回地址；请到工坊需求卡的交付物区再试。');
        } else {
          setReviewError(result.error || '评审页没能打开。');
        }
      })
      .catch(() => setReviewError('评审页没能打开；请稍后再试。'))
      .finally(() => setGateOpening(false));
  };

  if (isRequestReview) {
    return (
      <div className="fct-skin fct-qccard fct-qcgatecard">
        <div className="qc-head">
          <span className="qc-kind"><ButlerActionIcon action={approval.action} size={20} /></span>
          <span className="qc-action">{ACTION_LABEL[approval.action] ?? approval.action}</span>
          <span className="qc-time">{qcTimeOf(approval.requested_at)}</span>
        </div>
        <h3>{approval.title}</h3>
        {approval.summary && <p className="qc-sum">{approval.summary}</p>}
        <div className="qc-gate">
          {reviewError && <p className="qc-warn" role="alert">{reviewError}</p>}
          <div className="qc-gate-actions">
            <button type="button" className="qc-go" disabled={gateOpening || busy} onClick={openReview}>
              <Icon name="doc" size={18} /> {gateOpening ? '正在打开评审页…' : '去审阅'}
            </button>
            <button
              type="button"
              className="qc-ignore"
              disabled={busy || gateOpening}
              title="忽略本次审批：不批准也不退回，只把这张送审从签字台移走"
              onClick={() => onDecide(approval.id, 'ignore', false)}
            >
              忽略
            </button>
          </div>
          <p className="qc-gate-note">看材料、写批注、批准或退回都在评审页里完成；裁决会自动回到签字台。忽略只把这次送审移出签字台，不改交付物裁决。</p>
        </div>
      </div>
    );
  }

  return (
    <div className="fct-skin fct-qccard">
      <div className="qc-head">
        <span className="qc-kind"><ButlerActionIcon action={approval.action} size={20} /></span>
        <span className="qc-action">{ACTION_LABEL[approval.action] ?? approval.action}</span>
        <span className="qc-time">{qcTimeOf(approval.requested_at)}</span>
      </div>
      <h3>{approval.title}</h3>
      {approval.summary && <p className="qc-sum">{approval.summary}</p>}
      {facts.length > 0 && (
        <dl className="qc-facts">
          {facts.map(([key, value]) => (
            <div key={key}><dt>{key}</dt><dd title={value}>{value}</dd></div>
          ))}
        </dl>
      )}
      {approval.detail.contexts && approval.detail.contexts.length > 0 && (
        <div className="qc-chiprow">
          {approval.detail.contexts.map((context, index) => (
            <span key={`${context.kind}-${context.name}-${index}`} className="qc-chip">{context.kind === 'link' ? '🔗' : '📄'} {context.name}</span>
          ))}
        </div>
      )}
      {approval.detail.warnings && approval.detail.warnings.length > 0 && (
        <p className="qc-warn">⚠️ {approval.detail.warnings.join('；')}</p>
      )}
      {card && (
        <div className={`qc-doc${cardOpen ? ' open' : ''}`}>
          <button
            type="button"
            className="qc-doc-tog"
            aria-expanded={cardOpen}
            onClick={() => setCardOpen((open) => !open)}
          >
            查看完整需求卡 <span className="caret">›</span>
          </button>
          {cardOpen && <div className="ib-butler-md" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(card) }} />}
        </div>
      )}
      <div className="qc-decide">
        {reviewError && <p className="qc-warn" role="alert">{reviewError}</p>}
        <textarea
          className="qc-note"
          rows={2}
          placeholder="补充话术（可选）：说清理由、边界，或让管家下一步注意什么"
          value={note}
          disabled={busy}
          onChange={(event) => setNote(event.target.value)}
        />
        <div className="qc-btns">
          <button
            type="button"
            className="qc-btn ok"
            disabled={busy}
            onClick={() => onDecide(approval.id, 'approve', always, approval.action === 'create-requirement' ? projectId || null : undefined, approval.action === 'create-requirement' ? agent : undefined, note)}
          >
            <Icon name="check" size={14} /> 盖章批准
          </button>
          <button
            type="button"
            className="qc-btn no"
            disabled={busy}
            onClick={() => onDecide(approval.id, 'deny', false, undefined, undefined, note)}
          >
            <Icon name="reply" size={14} /> 退回
          </button>
          <label className="qc-always">
            <input type="checkbox" checked={always} disabled={busy} onChange={(event) => setAlways(event.target.checked)} />
            以后直接允许
          </label>
        </div>
      </div>
    </div>
  );
}

/**
 * 等你留言（owner 2026-12-15「等你留言应该放在需求上/需求园圃上」）:只列**这个需求**名下的
 * 【等你】留言卡——展开就地快捷回复（与留言签同一套 quick-send 管线）,或点「不用回」移走。
 * 已读账本共用 ib-butler-cards-*（和留言签/管家台同一本账）。
 */
export function WaitingPanel({
  req, title, turns, readIds, onMarkRead, onDismissCard, onQuickSend, dismissedIds,
}: {
  req: string;
  title: string;
  turns: NoticeTurn[];
  readIds: string[];
  onMarkRead: (id: string) => void;
  onDismissCard: (id: string) => void;
  onQuickSend: (quote: string, words: string) => void;
  dismissedIds: string[];
}) {
  // 已读不消失——要等主人回复（发送）或明确点「不用回」才移卡（owner 2026-12-13）。
  // owner 2026-12-15「等你留言只展示未读的,已读的折叠起来」:主列表=未读（+ 正在展开
  // 的那张,刚被标已读也不立刻跳走）;已读收进 <details> 折叠里。
  const waiting = turns
    .filter((turn) => turn.role === 'butler' && turn.origin === 'event')
    .filter((turn) => turn.req === req)
    .filter((turn) => !dismissedIds.includes(cardIdOf(turn)))
    .filter((turn) => relayTierOf(turn.text).tier === 'waiting')
    .reverse();
  const [openId, setOpenId] = useState<string | null>(null);
  /** 点开时刚被标已读的卡:保持出现在主列表直到收起。 */
  const [stickyId, setStickyId] = useState<string | null>(null);
  const [draft, setDraft] = useState<string>('');
  const isRead = (turn: NoticeTurn): boolean => readIds.includes(cardIdOf(turn));
  const unreadCount = waiting.filter((turn) => !isRead(turn)).length;
  const readList = waiting.filter((turn) => isRead(turn) && cardIdOf(turn) !== stickyId);
  const mainList = waiting.filter((turn) => !isRead(turn) || cardIdOf(turn) === stickyId);
  const clearOpen = () => {
    setOpenId(null);
    setStickyId(null);
  };
  const replyAndClear = (turn: NoticeTurn) => {
    const id = cardIdOf(turn);
    onMarkRead(id);
    onDismissCard(id);
    onQuickSend(turn.text, draft.trim());
    setDraft('');
    clearOpen();
  };
  const renderCard = (turn: NoticeTurn) => {
    const id = cardIdOf(turn);
    const open = openId === id;
    const unread = !isRead(turn);
    const { body } = relayTierOf(turn.text);
    const time = Number.isNaN(Date.parse(turn.at)) ? '' : new Date(turn.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    const toggle = () => {
      if (open) {
        clearOpen();
        return;
      }
      setOpenId(id);
      if (unread) {
        setStickyId(id);
        onMarkRead(id);
      } else {
        setStickyId(null);
      }
    };
    return (
      <div
        key={id}
        className={`fct-mb-card${open ? ' open' : ''}${unread ? ' unread' : ''}`}
        role="button"
        tabIndex={0}
        onClick={toggle}
        onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); toggle(); } }}
      >
        <div className="fct-mb-top">
          <span className="wait">等你</span>
          {turn.reqTitle ? <span className="req">{turn.reqTitle}</span> : null}
          <span className="t">{time}</span>
          {unread && <span className="dot" />}
        </div>
        <div className="txt" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(body) }} />
        {open && (
          <div className="fct-mb-reply" onClick={(event) => event.stopPropagation()}>
            <input
              value={draft}
              placeholder="就这条回复管家…（自动带上卡片引用）"
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && draft.trim()) replyAndClear(turn);
              }}
            />
            <button
              type="button"
              disabled={!draft.trim()}
              onClick={() => { if (draft.trim()) replyAndClear(turn); }}
            >
              发送
            </button>
            <button
              type="button"
              className="noreply"
              title="看完不用回:把这条移走"
              onClick={() => { onMarkRead(id); onDismissCard(id); clearOpen(); }}
            >
              不用回
            </button>
          </div>
        )}
      </div>
    );
  };
  return (
    <div className="fct-mailbox">
      <div className="fct-mb-sec">
        <div className="fct-mb-h">📮 等你留言 · 《{title}》· 未读 {unreadCount}{readList.length > 0 ? ` · 已读 ${readList.length}` : ''}</div>
        {mainList.length === 0 && (
          <div className="fct-mb-empty">{readList.length > 0 ? '没有未读的等你留言了（已读在下面折叠里）。' : '这个需求没有等你的留言了。'}</div>
        )}
        {mainList.map(renderCard)}
        {readList.length > 0 && (
          <details className="fct-mb-read">
            <summary>已读 · {readList.length} 条（点开查看）</summary>
            <div className="fct-mb-readlist">{readList.map(renderCard)}</div>
          </details>
        )}
      </div>
    </div>
  );
}

export interface ReviewPanelProps {
  model: InboxButlerApprovalsModel | null;
  error: string | null;
  busy: string | null;
  onDecide: (id: string, decision: 'approve' | 'deny' | 'ignore', always: boolean, projectId?: string | null, agent?: string | null, note?: string) => void;
  onRefresh: () => void;
}

export function ReviewPanel({ model, error, busy, onDecide, onRefresh }: ReviewPanelProps) {
  const [at, setAt] = useState(0);
  const pending = model?.approvals.pending ?? [];
  const decided = model?.approvals.decided ?? [];
  const focus = pending.length > 0 ? pending[Math.min(at, pending.length - 1)] : null;
  return (
    <div className="fct-qc">
      <div className="fct-qcrail">
        <div className="fct-qcrail-h">待签 · {pending.length} 件</div>
        {pending.map((approval, index) => (
          <button key={approval.id} type="button" className={`fct-qcslot${index === at ? ' on' : ''}`} onClick={() => setAt(index)}>
            <span className="ic"><ButlerActionIcon action={approval.action} size={16} /></span>
            <span className="nm">{approval.title}</span>
            <span className="tm">{qcTimeOf(approval.requested_at)}</span>
          </button>
        ))}
        {pending.length === 0 && <p className="fct-fnnote">队列空了 🎉</p>}
        <button type="button" className="fct-qcrefresh" onClick={onRefresh}><Icon name="replay" size={12} /> 刷新</button>
        {/* 最近裁决：收成小按钮（<details>），点开才看列表（owner 2026-12-15「太占位置」）。 */}
        {decided.length > 0 && (
          <details className="fct-qcdecided">
            <summary>最近裁决 · {decided.length}</summary>
            <div className="fct-qcdecided-list">
              {decided.slice(0, 8).map((entry) => (
                <span key={entry.id} className={`fct-qcdec ${entry.status}`}>
                  {entry.status !== 'failed' && <ButlerVerdictIcon status={entry.status === 'approved' ? 'approved' : entry.status === 'ignored' ? 'ignored' : 'denied'} size={11} />} {entry.title}
                </span>
              ))}
            </div>
          </details>
        )}
      </div>
      <div className="fct-qcmain">
        {error && <p className="qc-warn" role="alert">{error}</p>}
        {focus ? (
          <QcFocused key={focus.id} approval={focus} busy={busy === focus.id} onDecide={onDecide} />
        ) : (
          <div className="fct-hero">
            <span className="lv">🎉</span>
            <div className="who">
              <b>质检台清空</b>
              <small>工厂全自动运转中，一件都不欠厂长。</small>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══ 工单档案（纯台账,owner 2026-12-11「交付物/代码评审/归档都撤出档案」）═══ */

/** 台账 markdown 里和上方「需求上下文 · 待处理」重复的小节（owner 2026-12-15「下方这些展示没必要」）：
 *  等你 / 等会话 / 等管家（待办）与 下一步（管家下一步指令）都不再在工单档案里重复展示。 */
const DOSSIER_HIDDEN_LEDGER_SECTIONS = new Set(['等你', '等会话', '等管家', '下一步']);

export function DossierPanel({ req, entries = [], onOpenTrace }: { req: string; entries?: InboxButlerTraceEntry[]; onOpenTrace?: (req: string) => void }) {
  const [detail, setDetail] = useState<{ markdown: string } | null>(null);
  const [tab, setTab] = useState('__all');
  useEffect(() => {
    let alive = true;
    setDetail(null);
    setTab('__all');
    void inboxApi
      .butlerLedgerOf(req)
      .then((answer) => {
        if (alive && answer) setDetail({ markdown: answer.markdown });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [req]);
  // 自动档运作（owner 2026-12-31「档案要能看到自动档整体运作流程」）：档位/挂起审阅/
  // 连败/阻塞/裁决记录，30s 轮询跟随回路跳。
  const [autoState, setAutoState] = useState<{ mode: 'auto' | 'review'; streak: number; blocked: { reason: string; at: string } | null; reviews: { id: string; kind: 'plan' | 'deliverable'; status: 'pending' | 'approved' | 'rejected' | 'escalated'; createdAt: string; feedback?: string }[] } | null>(null);
  useEffect(() => {
    let alive = true;
    setAutoState(null);
    const pull = () => void inboxApi.butlerAutomationState(req).then((state) => { if (alive) setAutoState(state); }).catch(() => {});
    pull();
    const timer = setInterval(pull, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [req]);
  const sections = useMemo(
    () => (detail ? splitSections(detail.markdown).filter((section) => !DOSSIER_HIDDEN_LEDGER_SECTIONS.has(section.title)) : []),
    [detail],
  );
  // 本需求的最近行为（电报同源）：在档案里就能看到管家对这张单做过什么、当时看到了什么。
  const recentBehavior = useMemo(() => entries.filter((entry) => entry.refs?.requirement === req).slice(-10).reverse(), [entries, req]);
  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries]);
  const autoReviews = autoState?.reviews ?? [];
  // 自动档检查点（owner 2026-12-31「工人干活的标准」）：spec / self-test / standards 三份 md 的现状；
  // 点开看原文（缺的不可点）。与自动档运作同拍轮询。
  const [checkpoints, setCheckpoints] = useState<RequirementCheckpointsPage | null>(null);
  const [cpPreview, setCpPreview] = useState<{ kind: string; label: string; text: string | null } | null>(null);
  useEffect(() => {
    let alive = true;
    setCheckpoints(null);
    setCpPreview(null);
    const pull = () => void readRequirementCheckpoints(req).then((page) => { if (alive) setCheckpoints(page); }).catch(() => {});
    pull();
    const timer = setInterval(pull, 30_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [req]);
  const openCheckpoint = (kind: string, label: string) => {
    if (cpPreview?.kind === kind) {
      setCpPreview(null);
      return;
    }
    setCpPreview({ kind, label, text: null });
    void readRequirementCheckpointContent(req, kind)
      .then((text) => { setCpPreview((prev) => (prev && prev.kind === kind ? { ...prev, text } : prev)); })
      .catch(() => {});
  };
  const activeCp = cpPreview ? checkpoints?.checkpoints.find((entry) => entry.kind === cpPreview.kind) ?? null : null;
  return (
    <div className="fct-dossier">
      <div className="fct-fresh-hero">
        <span className="fct-fresh-hero-ico" aria-hidden="true">🦉</span>
        <div className="fct-fresh-hero-txt">
          <b>这张需求的全部线索</b>
          <p>先看<b>自动档运作</b>（这张单现在谁在推进）；再看<b>需求上下文</b>与<b>最近行为</b>；最后对照<b>生产履历</b>。</p>
        </div>
      </div>

      <div className="fct-dossier-cols">
      <div className="fct-dossier-main">
      {/* 自动档运作（档位恒显示；auto 卡展示回路全景：流程条 + 挂起/连败/阻塞 + 裁决记录） */}
      {autoState && (
        <section className="fct-fresh-sec fct-autoflow" data-mode={autoState.mode}>
          <div className="fct-fresh-sech">
            <span className="fct-fresh-secico" aria-hidden="true">⚙️</span>
            <b>自动档运作</b>
            <span className={`fct-autoflow-gear${autoState.mode === 'auto' ? ' on' : ''}`}>{autoState.mode === 'auto' ? '自动档' : '审核档'}</span>
            {autoState.mode === 'auto' && autoState.streak > 0 && <em className="fct-autoflow-streak">连续打回 {autoState.streak}/3</em>}
          </div>
          {autoState.mode === 'auto' ? (
            <>
              <div className="fct-autoflow-rail">
                {[
                  { key: 'plan', label: '计划审阅' },
                  { key: 'dev', label: '开发' },
                  { key: 'dlv', label: '交付验收' },
                  { key: 'done', label: '完工' },
                ].map((step, index) => (
                  <span key={step.key} className="fct-autoflow-step">
                    <i className="fct-autoflow-dot" data-step={step.key} aria-hidden="true" />
                    {step.label}
                    {index < 3 && <span className="fct-autoflow-link" aria-hidden="true" />}
                  </span>
                ))}
              </div>
              {autoState.blocked && (
                <div className="fct-autoflow-blocked" role="alert">
                  <b>阻塞中 · 球在主人手里</b>
                  <p>{autoState.blocked.reason}</p>
                  <small>自 {autoState.blocked.at.slice(0, 16).replace('T', ' ')} 起看门狗闭嘴；回复厂长你的决定即解锁</small>
                </div>
              )}
              {autoReviews.filter((review) => review.status === 'pending').length > 0 && (
                <div className="fct-autoflow-pending">
                  {autoReviews.filter((review) => review.status === 'pending').map((review) => (
                    <span key={review.id} className="fct-autoflow-chip is-pending">
                      {review.kind === 'plan' ? '计划' : '交付'}待管家裁决 · {review.createdAt.slice(11, 16)}
                    </span>
                  ))}
                </div>
              )}
              {autoReviews.length === 0 && <p className="fct-fresh-empty">回路还没转起来：派工后计划会到这里等厂长裁决。</p>}
              {autoReviews.length > 0 && (
                <div className="fct-autoflow-records">
                  {autoReviews.map((review) => (
                    <div key={review.id} className={`fct-autoflow-record is-${review.status}`}>
                      <span className="fct-autoflow-record-st">{review.status === 'approved' ? '通过' : review.status === 'rejected' ? '打回' : review.status === 'escalated' ? '熔断收口' : '待裁决'}</span>
                      <span className="fct-autoflow-record-kind">{review.kind === 'plan' ? '计划审阅' : '交付验收'}</span>
                      <span className="fct-autoflow-record-at">{review.createdAt.slice(5, 16).replace('T', ' ')}</span>
                      {review.feedback && <p className="fct-autoflow-record-fb">{review.feedback}</p>}
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <p className="fct-fresh-empty">审核档：计划与交付由主人审阅（在审批/审阅页裁决）。热线说「拨自动档」可切换。</p>
          )}
          {checkpoints && (checkpoints.mode === 'auto' || checkpoints.checkpoints.some((entry) => entry.state !== 'missing')) && (
            <div className="fct-cp">
              <div className="fct-cp-head">
                <b>检查点</b>
                <span className="fct-cp-hint">
                  {checkpoints.mode === 'auto'
                    ? '自动档：spec 写代码前 / 自测用例·开发规范符合性 交付验收前；缺了厂长向工人要，点开看原文'
                    : '审核档：检查点只作沉淀，不强制'}
                </span>
              </div>
              <div className="fct-autoflow-pending fct-cp-chips">
                {checkpoints.checkpoints.map((entry) => (
                  <button
                    key={entry.kind}
                    type="button"
                    className={`fct-autoflow-chip fct-cp-chip is-${entry.state}${cpPreview?.kind === entry.kind ? ' is-open' : ''}`}
                    disabled={entry.state === 'missing'}
                    onClick={() => openCheckpoint(entry.kind, entry.label)}
                    title={entry.checkpoint?.ref ?? '还没交'}
                  >
                    {entry.state === 'ok' ? '✓' : entry.state === 'stale' ? '↻' : '✗'} {entry.label}
                    {entry.state === 'ok' && entry.checkpoint ? `（第 ${entry.checkpoint.round} 轮 · ${entry.checkpoint.at.slice(5, 16).replace('T', ' ')}）` : entry.state === 'stale' ? '（上一轮，需重交）' : '（缺）'}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      <RequirementContextCard req={req} />

      <section className="fct-fresh-sec">
        <div className="fct-fresh-sech">
          <span className="fct-fresh-secico" aria-hidden="true">🕘</span>
          <b>最近行为</b>
          <em>{recentBehavior.length > 0 ? `${recentBehavior.length} 条` : '暂无'}</em>
          <span className="fct-fresh-sechint">点开一条，看管家处理时的动态上下文</span>
        </div>
        {recentBehavior.length === 0 ? (
          <p className="fct-fresh-empty">这张单还没有行为记录。</p>
        ) : (
          <div className="fct-tr-list">
            {recentBehavior.map((entry) => (
              <TraceEntryCard key={entry.id} entry={entry} byId={byId} compact />
            ))}
          </div>
        )}
        {onOpenTrace && (
          <div className="fct-fresh-more">
            <span>完整因果链（事件 → 管家处理 → 动作）在事件电报里看。</span>
            <button type="button" className="fct-fresh-link" onClick={() => onOpenTrace(req)}>看全部电报 →</button>
          </div>
        )}
      </section>

      </div>
      <div className="fct-dossier-side">
      <section className="fct-fresh-sec">
        <div className="fct-fresh-sech">
          <span className="fct-fresh-secico" aria-hidden="true">📒</span>
          <b>生产履历</b>
          <em>台账</em>
        </div>
        <div className="fct-tabs">
          <span className={`fct-mtab${tab === '__all' ? ' on' : ''}`} onClick={() => setTab('__all')}>全部</span>
          {sections.map((section) => (
            <span key={section.title} className={`fct-mtab${tab === section.title ? ' on' : ''}`} onClick={() => setTab(section.title)}>{section.title}</span>
          ))}
        </div>
        {!detail && <p className="fct-fresh-empty">正在读档案…</p>}
        {detail && sections.length === 0 && <p className="fct-fresh-empty">这份档案还没有内容。</p>}
        {detail && sections.filter((section) => tab === '__all' || tab === section.title).map((section) => (
          <div key={section.title} className="fct-fresh-subsec">
            <div className="fct-fresh-subh">{section.title}</div>
            {section.title === '进展' ? (
              <div className="fct-tl">
                {sectionLines(section.body).map((line, index) => {
                  const { at, text } = timelineSplit(line.text);
                  return (
                    <p key={index}>
                      {at && <span className="tm">{at}</span>}
                      <span dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(text) }} />
                    </p>
                  );
                })}
              </div>
            ) : (
              sectionLines(section.body).map((line, index) => (
                <p key={index} className="fct-mline" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(line.text) }} />
              ))
            )}
          </div>
        ))}
      </section>
      </div>
      </div>

      {/* 检查点原文抽屉（owner 2026-12-31「检查点是 md，用 markdown 渲染器」）：全屏档案右侧滑出，
          三签可在抽屉内切换；正文走 chatMarkdownHtml 渲染（.ib-butler-md 排版）。 */}
      {cpPreview && (
        <>
          <div className="fct-cp-drawer-scrim" onClick={() => setCpPreview(null)} />
          <aside className="fct-cp-drawer" role="dialog" aria-label="检查点原文">
            <div className="fct-cp-drawer-head">
              <div className="fct-cp-drawer-title">
                <span className="fct-cp-drawer-kicker">检查点原文</span>
                <b>{cpPreview.label}</b>
              </div>
              <div className="fct-cp-drawer-tabs">
                {checkpoints?.checkpoints.map((entry) => (
                  <button
                    key={entry.kind}
                    type="button"
                    className={`fct-cp-drawer-tab${cpPreview.kind === entry.kind ? ' is-on' : ''}`}
                    disabled={entry.state === 'missing'}
                    onClick={() => openCheckpoint(entry.kind, entry.label)}
                    title={entry.state === 'stale' ? '上一轮交付，需按本轮重交' : entry.state === 'missing' ? '还没交' : entry.label}
                  >
                    {entry.state === 'ok' ? '✓' : entry.state === 'stale' ? '↻' : '✗'} {entry.label}
                  </button>
                ))}
              </div>
              <button type="button" className="fct-cp-drawer-close" onClick={() => setCpPreview(null)} aria-label="关闭检查点原文" title="关闭">✕</button>
            </div>
            {activeCp?.checkpoint && (
              <div className="fct-cp-drawer-meta">
                <span>第 {activeCp.checkpoint.round} 轮</span>
                <span>{activeCp.checkpoint.at.slice(0, 16).replace('T', ' ')}</span>
                {activeCp.checkpoint.by && <span>by {activeCp.checkpoint.by}</span>}
                {activeCp.checkpoint.source && <code title={activeCp.checkpoint.source}>{activeCp.checkpoint.source}</code>}
              </div>
            )}
            <div className="fct-cp-drawer-body">
              {cpPreview.text === null
                ? <p className="fct-fresh-empty">读取中…</p>
                : cpPreview.text.trim()
                  ? <div className="ib-butler-md" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(cpPreview.text) }} />
                  : <p className="fct-fresh-empty">这份检查点还是空的。</p>}
            </div>
          </aside>
        </>
      )}
    </div>
  );
}

/* ═══ 出货箱（交付物,全厂聚合真数据）═══ */

export interface DlvEntry extends Deliverable {
  reqTitle: string;
  reqId: string;
}

const DLV_KIND_EMOJI: Record<string, string> = {
  'design-doc': '🍃',
  'test-report': '🍋',
  checklist: '🌼',
  link: '🔗',
  file: '🥕',
};

export function DlvPanel({ entries, onToast }: { entries: DlvEntry[]; onToast: (lead: string) => void }) {
  const open = (entry: DlvEntry, reveal: boolean) => {
    void inboxApi.butlerOpen(entry.ref, reveal, entry.reqId).then((answer) => {
      if (answer.error) onToast(answer.error);
    }).catch((cause: unknown) => onToast(cause instanceof Error ? cause.message : String(cause)));
  };
  return (
    <div className="fct-dlv">
      <div className="fct-dlv-hero">
        <span className="fct-dlv-hero-ico" aria-hidden="true">🧺</span>
        <div className="fct-dlv-hero-txt">
          <b>草原上收下来的成果</b>
          <p>每件交付物是一颗果实：可以去审阅、在浏览器预览，或打开所在文件夹。</p>
        </div>
        <span className="fct-dlv-count">{entries.length} 件</span>
      </div>
      {entries.length === 0 && <p className="fct-dlv-empty">🌱 还没有交付物——执行会话交付后，果实会挂到这里。</p>}
      <div className="fct-dlv-list">
        {entries.map((entry) => {
          const title = entry.title?.trim() || entry.ref.split(/[\\/]/).pop() || '未命名交付物';
          const fileName = entry.ref.replaceAll('\\', '/').split('/').pop() || '';
          const verdictLabel = entry.verdict === 'approved' ? '已批准' : entry.verdict === 'annotated' ? '已退回' : entry.verdict === 'ignored' ? '已忽略' : '待裁决';
          return (
            <article key={entry.id} className={`fct-dlvc${entry.verdict ? ` is-${entry.verdict}` : ''}`}>
              <div className="fct-dlvc-main">
                <span className="fct-dlvc-ico" aria-hidden="true">{DLV_KIND_EMOJI[entry.kind] ?? '🍎'}</span>
                <div className="fct-dlvc-txt">
                  <b className="fct-dlvc-title" title={title}>{title}</b>
                  <div className="fct-dlvc-meta">
                    <span className="fct-dlvc-kind">{DELIVERABLE_KIND_LABELS[entry.kind]}</span>
                    <span className="fct-dlvc-req" title={entry.reqTitle}>{entry.reqTitle}</span>
                    {fileName && <code className="fct-dlvc-file" title={entry.ref}>{fileName}</code>}
                  </div>
                </div>
                <span className={`fct-dlvc-verdict ${entry.verdict ?? 'pending'}`}>{verdictLabel}</span>
              </div>
              <div className="fct-dlvc-acts">
                <button
                  type="button"
                  className="fct-dlvc-btn primary"
                  onClick={() => {
                    void annotateDeliverable(entry.reqId, entry.id).then((outcome) => {
                      if (!outcome.ok) onToast(`审阅没能打开：${outcome.error ?? '未知原因'}`);
                      else if (outcome.answer.url) window.open(outcome.answer.url, '_blank', 'noreferrer');
                    }).catch((cause: unknown) => onToast(cause instanceof Error ? cause.message : String(cause)));
                  }}
                >
                  审阅
                </button>
                <button
                  type="button"
                  className="fct-dlvc-btn"
                  title="浏览器预览：md/html 在新标签页看，其它类型交给系统默认程序"
                  onClick={() => open(entry, false)}
                >
                  预览
                </button>
                <button
                  type="button"
                  className="fct-dlvc-btn"
                  title="打开所在文件夹：资源管理器打开并选中这个文件"
                  onClick={() => open(entry, true)}
                >
                  打开文件夹
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}

/* ═══ 出货口 & 仓库 ═══ */

/* 游戏物品栏式的木箱图标（owner 2026-12-12「仓库要充满游戏元素」）:
   2.5D 木箱,墨边,Q 版;待入仓带琥珀封条,已入仓灰调。 */
function CrateIcon({ tone }: { tone: 'ship' | 'store' }) {
  const front = tone === 'ship' ? '#c9a27a' : '#a8a08f';
  const side = tone === 'ship' ? '#a8835a' : '#8b8578';
  const top = tone === 'ship' ? '#e0c096' : '#c4bcaa';
  const seal = tone === 'ship' ? '#ffb020' : '#7c8794';
  return (
    <svg viewBox="0 0 64 52" width="58" height="48" aria-hidden="true">
      <g stroke="#2b3440" strokeWidth="2.4" strokeLinejoin="round">
        <polygon points="10,18 24,10 54,10 40,18" fill={top} />
        <rect x="10" y="18" width="30" height="26" fill={front} />
        <polygon points="40,18 54,10 54,36 40,44" fill={side} />
        <path d="M12 26 H38 M12 34 H38" stroke="#8a6a4a" strokeWidth="1.4" opacity="0.7" />
        <path d="M12 18 L38 44" stroke="#8a6a4a" strokeWidth="1.6" opacity="0.55" />
        <circle cx="14" cy="20.5" r="1.3" fill="#2b3440" stroke="none" />
        <circle cx="36" cy="20.5" r="1.3" fill="#2b3440" stroke="none" />
        <circle cx="14" cy="41.5" r="1.3" fill="#2b3440" stroke="none" />
        <circle cx="36" cy="41.5" r="1.3" fill="#2b3440" stroke="none" />
        {/* 封条 */}
        <rect x="22" y="26" width="14" height="8" rx="2" fill={seal} />
      </g>
    </svg>
  );
}

export function ShipPanel({
  done, archived, onDossier,
}: {
  done: { req: string; title: string; stage: string }[];
  archived: { req: string; title: string; stage: string }[];
  onDossier: (req: string) => void;
}) {
  /* 游戏物品栏仓库（owner 2026-12-12「弹框充满游戏元素」）:
   * 一块木牌招牌 + 两层货架;每件工单是一枚木箱,箱上贴着封条(待收/封存),
   * 点箱子开档案。空架的角落趴着一只打盹的看门狗。 */
  const rack = (rows: { req: string; title: string; stage: string }[], tone: 'ship' | 'store') => (
    <div className={`ware-rack ${tone}`}>
      <div className="ware-items">
        {rows.map((row) => (
          <button key={row.req} type="button" className="ware-crate" onClick={() => onDossier(row.req)} title={row.title}>
            <CrateIcon tone={tone} />
            <span className="ware-tag">{row.title}</span>
            <span className={`ware-stamp ${tone}`}>{tone === 'ship' ? '待收' : '封存'}</span>
          </button>
        ))}
        {rows.length === 0 && (
          <div className="ware-empty">
            <span aria-hidden="true">{tone === 'ship' ? '🏷' : '🐕'}</span>
            <p>{tone === 'ship' ? '货架空着' : '仓库空着——狗在这儿打盹'}</p>
          </div>
        )}
      </div>
      <div className="ware-plank" aria-hidden="true" />
    </div>
  );
  return (
    <div className="fct-ware">
      <section className="ware-zone">
        <header className="ware-zone-h">
          <span className="ware-zone-chip ship">待入仓</span>
          <span className="ware-zone-n">{done.length}</span>
        </header>
        {rack(done, 'ship')}
      </section>
      <section className="ware-zone">
        <header className="ware-zone-h">
          <span className="ware-zone-chip store">已入仓</span>
          <span className="ware-zone-n">{archived.length}</span>
        </header>
        {rack(archived, 'store')}
      </section>
    </div>
  );
}

/* ═══ 投递看门狗 ═══ */

export function WatchdogPanel({ entries, titleOf, onOpenThread }: { entries: InboxButlerTraceEntry[]; /** 线程 → 人话标题（需求标题，退回会话名）；看门狗行不再裸奔 msg_ id（owner 2026-12-19「压根看不懂」）。 */ titleOf?: (thread: string) => string | null; /** 点行打开该会话弹框。 */ onOpenThread?: (thread: string) => void }) {
  /* 保安牌回归保安牌（owner 2026-12-12「看门狗和电报的区别」）:只答「现在有没有会话
   * 没接住转达」——按会话聚合、只看最近 24 小时;同一会话连环吠算一处,带次数徽。
   * 历史账在电报里,这里不翻。 */
  const DAY_MS = 24 * 60 * 60_000;
  const recent = entries.filter((entry) => Date.now() - Date.parse(entry.at) < DAY_MS);
  const hits = recent.filter((entry) => entry.summary.includes('未开工') || entry.subtype === 'delivery.unstarted');
  // 按会话聚合：吠的对象优先取 refs.thread（完整 id；summary 里的 thread id 是截断的展示文本，
  // 拿它对不上需求/会话标题——owner 2026-12-19「看门狗裸奔 msg_ id 看不懂」的另一半根因），
  // 旧记录没有 refs 再退回从 summary 里抠（截断前缀，标题解析靠前缀匹配兜底）。
  const byThread = new Map<string, { thread: string; last: InboxButlerTraceEntry; count: number }>();
  for (const entry of hits) {
    const m = /thread (msg_[A-Za-z0-9]+)/.exec(entry.summary);
    const thread = entry.refs?.thread ?? m?.[1] ?? 'unknown';
    const found = byThread.get(thread);
    if (found) {
      found.count += 1;
      if (entry.at > found.last.at) found.last = entry;
    } else {
      byThread.set(thread, { thread, last: entry, count: 1 });
    }
  }
  const sessions = [...byThread.values()].sort((a, b) => (a.last.at < b.last.at ? 1 : -1));
  return (
    <>
      <div className={`fct-dogstate${sessions.length > 0 ? ' bark' : ''}`}>
        <span className="dog" aria-hidden="true">{sessions.length > 0 ? '🐕' : '😴'}</span>
        <div className="tx">
          <b>{sessions.length > 0 ? `汪！${sessions.length} 个会话没接住转达` : '巡线一切正常'}</b>
          <small>{sessions.length > 0 ? '最近 24 小时内派话 5 分钟没开工的会话——下面按会话列出,最近一次的吠在前' : '最近 24 小时每张派话 5 分钟内都有人开工,没有悄悄停下的机器'}</small>
        </div>
      </div>
      <p className="fct-fnnote">工单派给工人后 <b>5 分钟没开机</b>，工头自动递卡上报。这里只看最近 24 小时、按会话聚合；历史记录在📜电报里翻。</p>
      {sessions.length === 0 && <p className="fct-fnnote" style={{ marginTop: 4 }}>今天没有超时 🎉</p>}
      {sessions.length > 0 && (
        <div className="fct-doglist">
          {sessions.map(({ thread, last, count }) => {
            const title = titleOf?.(thread) ?? null;
            const label = title?.trim() || `会话 ${thread.slice(0, 14)}…`;
            return (
              <p key={thread}>
                <span className="paw" aria-hidden="true">🐾</span>
                <span className="tm">{timeWord(last.at)}</span>
                <button
                  type="button"
                  className="th"
                  title={title ? `${title}（${thread}）` : thread}
                  onClick={() => onOpenThread?.(thread)}
                >
                  {label}
                </button>
                {count > 1 && <span className="cnt">叫了 {count} 次</span>}
                <span className="hint">派的话 5 分钟没人接（最近 {timeWord(last.at)}）</span>
              </p>
            );
          })}
        </div>
      )}
    </>
  );
}

/* ═══ 事件电报（全量轨迹，看门狗超时的条目标红）═══ */

function traceDayLabel(at: string): string {
  const day = new Date(at);
  if (Number.isNaN(day.getTime())) return '未知时间';
  const now = new Date();
  const startOf = (value: Date) => new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(day)) / 86_400_000);
  if (diff === 0) return '今天';
  if (diff === 1) return '昨天';
  const md = `${day.getMonth() + 1}月${day.getDate()}日`;
  return day.getFullYear() === now.getFullYear() ? md : `${day.getFullYear()}年${md}`;
}

export function TracePanel({
  entries,
  rows = [],
  focusReq = null,
  onOpenDossier,
}: {
  entries: InboxButlerTraceEntry[];
  /** 需求行（标题/归档）：需求签与筛选用。 */
  rows?: InboxButlerLedgerRow[];
  /** 从工单档案跳来：直接筛到这张单。 */
  focusReq?: string | null;
  onOpenDossier?: (req: string) => void;
}) {
  const hits = entries.filter((entry) => entry.summary.includes('未开工') || entry.subtype === 'delivery.unstarted');
  const hot = useMemo(() => new Set(hits.map((entry) => entry.id)), [entries]);
  // 需求筛选（dev 2026-12-15）：按需求签只看一张单的电报 + 它的上下文，
  // 一眼对上「这张单绑定了什么 → 管家收到了什么 → 做了什么 → 结果如何」。
  const ALL = '__all';
  const NONE = '__none';
  const [filterReq, setFilterReq] = useState<string>(focusReq ?? ALL);
  useEffect(() => {
    setFilterReq(focusReq ?? ALL);
  }, [focusReq]);

  const titleOf = useMemo(() => new Map(rows.map((row) => [row.req, row.title])), [rows]);
  const reqStats = useMemo(() => {
    const map = new Map<string, { req: string; count: number; lastAt: string }>();
    for (const entry of entries) {
      const req = entry.refs?.requirement;
      if (!req) continue;
      const known = map.get(req);
      if (known) {
        known.count += 1;
        if (entry.at > known.lastAt) known.lastAt = entry.at;
      } else {
        map.set(req, { req, count: 1, lastAt: entry.at });
      }
    }
    return [...map.values()].sort((a, b) => (a.lastAt < b.lastAt ? 1 : -1));
  }, [entries]);
  const unowned = useMemo(() => entries.filter((entry) => !entry.refs?.requirement).length, [entries]);
  const visible = useMemo(() => {
    if (filterReq === ALL) return entries;
    if (filterReq === NONE) return entries.filter((entry) => !entry.refs?.requirement);
    return entries.filter((entry) => entry.refs?.requirement === filterReq);
  }, [entries, filterReq]);
  const byId = useMemo(() => new Map(entries.map((entry) => [entry.id, entry])), [entries]);
  const labelOfReq = (req: string) => titleOf.get(req) ?? req;
  // 最新的在最前，按天分堆（今天 / 昨天 / 月日），更好扫读。
  const dayGroups = useMemo(() => {
    const groups: { key: string; label: string; items: InboxButlerTraceEntry[] }[] = [];
    for (const entry of visible.slice().reverse().slice(0, 120)) {
      const day = new Date(entry.at);
      const key = Number.isNaN(day.getTime()) ? 'unknown' : `${day.getFullYear()}-${day.getMonth()}-${day.getDate()}`;
      const last = groups[groups.length - 1];
      if (last && last.key === key) {
        last.items.push(entry);
      } else {
        groups.push({ key, label: traceDayLabel(entry.at), items: [entry] });
      }
    }
    return groups;
  }, [visible]);

  return (
    <div className="fct-trace">
      <div className="fct-fresh-hero">
        <span className="fct-fresh-hero-ico" aria-hidden="true">📡</span>
        <div className="fct-fresh-hero-txt">
          <b>工头（管家）的电报流水</b>
          <p>一封电报 = 他做的一件事。<b>组处理</b>点开能回看喂给他的这一组事件，以及他<b>当时看到的动态上下文</b>；点需求签只看这张单，下面同时给出它此刻的上下文。</p>
          <div className="fct-trace-legend">
            <span className="fct-trace-lg ctx">动态上下文</span>
            <span>→ 可回看当时喂给他的内容</span>
            <span className="fct-trace-lg hot">橙色条目</span>
            <span>→ 看门狗超时</span>
          </div>
        </div>
      </div>

      <div className="fct-tg-chips" role="tablist" aria-label="按需求筛选电报">
        <button type="button" role="tab" aria-selected={filterReq === ALL} className={`fct-tg-chip${filterReq === ALL ? ' on' : ''}`} onClick={() => setFilterReq(ALL)}>
          全部 <em>{entries.length}</em>
        </button>
        {reqStats.map((stat) => (
          <button
            key={stat.req}
            type="button"
            role="tab"
            aria-selected={filterReq === stat.req}
            className={`fct-tg-chip${filterReq === stat.req ? ' on' : ''}`}
            onClick={() => setFilterReq(stat.req)}
            title={`${stat.req} · ${stat.count} 条`}
          >
            {labelOfReq(stat.req)} <em>{stat.count}</em>
          </button>
        ))}
        {unowned > 0 && (
          <button type="button" role="tab" aria-selected={filterReq === NONE} className={`fct-tg-chip${filterReq === NONE ? ' on' : ''}`} onClick={() => setFilterReq(NONE)}>
            全局/无归属 <em>{unowned}</em>
          </button>
        )}
      </div>

      {filterReq !== ALL && filterReq !== NONE && (
        <section className="fct-fresh-sec filtered">
          <div className="fct-fresh-filterhead">
            <span>只看《<b>{labelOfReq(filterReq)}</b>》的电报 · 需求 <code>{filterReq}</code></span>
            {onOpenDossier && (
              <button type="button" className="fct-fresh-link" onClick={() => onOpenDossier(filterReq)}>看工单档案 →</button>
            )}
          </div>
          <RequirementContextCard req={filterReq} collapsible />
        </section>
      )}

      {dayGroups.map((group) => (
        <section key={group.key} className="fct-tr-day">
          <div className="fct-tr-daylabel">
            <span>{group.label}</span>
            <em>{group.items.length} 封</em>
          </div>
          <div className="fct-tr-list">
            {group.items.map((entry) => (
              <TraceEntryCard
                key={entry.id}
                entry={entry}
                byId={byId}
                hot={hot.has(entry.id)}
                showReqChip={filterReq === ALL}
                labelOfReq={labelOfReq}
                onPickReq={setFilterReq}
              />
            ))}
          </div>
        </section>
      ))}
      {visible.length === 0 && <p className="fct-fresh-empty">筛选下还没有电报。</p>}
    </div>
  );
}

/* ═══ 电表读数（配电箱面板的上半截）═══ */

export function PowerPanel({ tokens }: { tokens: { count: number; sum: Usage; last: Usage | null } }) {
  const rows: [string, number][] = [
    ['输入', tokens.sum.input],
    ['输出', tokens.sum.output],
    ['缓存读', tokens.sum.cacheRead],
    ['缓存写', tokens.sum.cacheWrite],
  ];
  return (
    <>
      <div className="fct-msec">电表读数 · {tokens.count} 轮</div>
      <div className="fct-meters">
        {rows.map(([name, value]) => (
          <div key={name} className="fct-meter">
            <span>{name}</span>
            <b>{fmtK(value)}</b>
          </div>
        ))}
      </div>
      <p className="fct-fnnote">token 用量（差分口径：每轮 = 相邻快照之差）。厂里配电箱上的指针与涡轮跟着最近一轮的输出走。</p>
    </>
  );
}

/* ═══ 配电箱（配置 + 引擎 + 检修）═══ */

export type ModeAction = 'create-requirement' | 'update-requirement' | 'launch-session' | 'stop-session' | 'set-stage' | 'annotate-deliverable' | 'register-project';

const APPROVAL_ACTIONS: { key: ModeAction; label: string }[] = [
  { key: 'create-requirement', label: '立卡' },
  { key: 'update-requirement', label: '改卡' },
  { key: 'launch-session', label: '开工' },
  { key: 'stop-session', label: '停工' },
  { key: 'set-stage', label: '换站' },
  { key: 'annotate-deliverable', label: '交付审' },
  { key: 'register-project', label: '登记项目' },
];

export function ConfigPanel({
  auto, engine, onMode, onEngine, onClearMemory, onDeleteRequirement, onToast,
}: {
  auto: Record<string, boolean> | null;
  engine: 'claude-code' | 'opencode' | null;
  onMode: (action: ModeAction, mode: 'ask' | 'auto') => void;
  onEngine: (engine: 'claude-code' | 'opencode') => void;
  onClearMemory: (tier: 'conversation' | 'ledger' | 'all') => void;
  onDeleteRequirement: (id: string) => void;
  onToast: (lead: string) => void;
}) {
  // 按单销毁的数据管理（ButlerData 同源）：需求列表 + 逐条删除（四处联动）。
  const [reqs, setReqs] = useState<{ id: string; title: string; stage: string; archived: boolean; ledger: boolean }[] | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void inboxApi.butlerDataRequirements().then((answer) => {
      if (alive) setReqs(answer?.requirements ?? []);
    }).catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  const deleteReq = (id: string, title: string) => {
    if (!window.confirm(`删除《${title}》？联动清掉台账与卡片草稿、待批销账；关联会话保留。不可恢复。`)) return;
    setDeleting(id);
    void inboxApi
      .butlerDataDeleteRequirement(id)
      .then(() => {
        setReqs((cur) => cur?.filter((row) => row.id !== id) ?? cur);
        onDeleteRequirement(id);
        onToast(`《${title}》已销毁`);
      })
      .catch(() => onToast('销毁没执行成功'))
      .finally(() => setDeleting(null));
  };
  return (
    <>
      <span className="fct-fntag">承载：审批模式（butlerApprovalSettings）+ 会话引擎 + 数据管理（ButlerData 同源）</span>
      <div className="fct-msec">质检规则（每类动作：逐件签字 / 工头直接干）</div>
      {APPROVAL_ACTIONS.map(({ key, label }) => (
        <div key={key} className="fct-mrow">
          <span className="grow">{label}</span>
          <span className={`fct-mradio${auto && !auto[key] ? ' on' : ''}`} onClick={() => onMode(key, 'ask')}><i />每件必批</span>
          <span className={`fct-mradio${auto && auto[key] ? ' on' : ''}`} onClick={() => onMode(key, 'auto')}><i />直接干</span>
        </div>
      ))}
      {!auto && <p className="fct-fnnote">读规则中…</p>}
      <div className="fct-msec">工人机型（会话引擎，立即生效）</div>
      <div className="fct-mrow">
        <span className={`fct-mradio${engine === 'claude-code' ? ' on' : ''}`} onClick={() => onEngine('claude-code')}><i />claude-code</span>
        <span className={`fct-mradio${engine === 'opencode' ? ' on' : ''}`} onClick={() => onEngine('opencode')}><i />opencode</span>
      </div>
      <div className="fct-msec">工头脑容量（压缩触发点）</div>
      <p className="fct-fnnote">用量超 <b>128k</b> 自动盘点压缩（窗口 148k − 缓冲 20k）；全局默认模型换了，窗口声明跟着重新生成。</p>
      <div className="fct-msec">按单销毁（删除单个需求，四处联动）</div>
      {(reqs ?? []).length === 0 && <p className="fct-fnnote">{reqs ? '没有在册需求。' : '读需求列表中…'}</p>}
      {(reqs ?? []).map((row) => (
        <div key={row.id} className="fct-mrow" style={row.archived ? { opacity: 0.6 } : undefined}>
          <span className="grow">{row.title} <small>· {requirementStageLabel(row.stage as never)}{row.ledger ? ' · 有台账' : ''}{row.archived ? ' · 已归档' : ''}</small></span>
          <i
            className="fct-mbtn r"
            role="button"
            tabIndex={0}
            style={{ opacity: deleting === row.id ? 0.5 : 1 }}
            onClick={() => { if (deleting !== row.id) deleteReq(row.id, row.title); }}
            onKeyDown={(e) => { if (e.key === 'Enter' && deleting !== row.id) deleteReq(row.id, row.title); }}
          >
            销毁
          </i>
        </div>
      ))}
      <div className="fct-msec">车间检修（危险区）</div>
      <div className="fct-fnblock danger">
        <div className="fct-mrow"><span className="grow">清对话记忆（工头忘掉聊天，会话重建）</span><i className="fct-mbtn r" role="button" tabIndex={0} onClick={() => onClearMemory('conversation')} onKeyDown={(e) => { if (e.key === 'Enter') onClearMemory('conversation'); }}>执行</i></div>
        <div className="fct-mrow"><span className="grow">清需求台账（所有工单履历清空）</span><i className="fct-mbtn r" role="button" tabIndex={0} onClick={() => onClearMemory('ledger')} onKeyDown={(e) => { if (e.key === 'Enter') onClearMemory('ledger'); }}>执行</i></div>
        <div className="fct-mrow"><span className="grow">全部清空（+ 行为轨迹 + 附件）</span><i className="fct-mbtn r" role="button" tabIndex={0} onClick={() => onClearMemory('all')} onKeyDown={(e) => { if (e.key === 'Enter') onClearMemory('all'); }}>执行</i></div>
      </div>
      <p className="fct-fnnote">人设、技能、白名单、催办节奏是<b>配置</b>，检修永不动它们。</p>
    </>
  );
}
