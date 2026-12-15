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
import { DeliverableMaterial } from '../components/DeliverableMaterial';
import { ReviewWorkbench } from '../components/ReviewWorkbench';
import { ButlerActionIcon, ButlerVerdictIcon } from '../components/butlerIcons';
import { RequirementContextCard } from '../components/RequirementContextCard';
import { TRACE_TYPE_WORDS, traceOutcomeOf, traceSubtypeWord } from '../components/ButlerTrace';
import { Icon } from '../icons';
import { inboxApi, type InboxButlerApproval, type InboxButlerApprovalsModel, type InboxButlerLedgerRow, type InboxButlerTraceEntry } from '../api';
import type { Usage } from './model';
import { annotateDeliverable, reviewDeliverable } from '../requirements/api';
import { DELIVERABLE_KIND_LABELS, requirementStageLabel, type Deliverable, type DeliverableKind } from '@plannotator/core/requirements-types';

/** 今天的短时间：今天给钟点，往年月日都给。 */
export function timeWord(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const now = new Date();
  const hm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  const sameDay = at.toDateString() === now.toDateString();
  if (sameDay) return hm;
  const md = `${at.getMonth() + 1}-${at.getDate()}`;
  return at.getFullYear() === now.getFullYear() ? `${md} ${hm}` : `${at.getFullYear()}-${md} ${hm}`;
}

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

export function ChatPanel({
  turns, live, busy, onSend, onStop, mentions,
}: {
  turns: ChatTurn[];
  /** 最后一轮正在流式时的过程（思考/工具帧实时落进来）。 */
  live: FctProcess;
  busy: boolean;
  onSend: (text: string, files: { name: string; mime: string; data: string }[]) => void;
  onStop: () => void;
  /** @ 候选（owner 2026-12-12「@后出需求选择下拉」）:在線需求 { id, title }。 */
  mentions: { id: string; title: string }[];
}) {
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<{ name: string; mime: string; data: string }[]>([]);
  const [expanded, setExpanded] = useState(false);
  /* @提及:输入里的光标前最后一个「@词」;有候选项时上下键选、Enter/点选回填「《标题》」、Esc 关。 */
  const [mentionPick, setMentionPick] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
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
  }, [turns, live, expanded, busy]);
  const send = () => {
    if (!draft.trim() || busy) return;
    onSend(draft, files);
    setDraft('');
    setFiles([]);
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
          const isLast = index === visible.length - 1;
          const streaming = busy && isLast && turn.role === 'butler';
          const process = streaming ? live : turn.process ?? { reasoning: '', tools: [] };
          const procShown = process.reasoning !== '' || process.tools.length > 0;
          return (
            <div key={index} className={`fct-turn ${turn.role === 'you' ? 'owner' : 'butler'}`}>
              {turn.role === 'butler' && procShown && (
                <FctProc process={process} streaming={streaming} answered={turn.text !== ''} />
              )}
              <div className={`fct-bubble ${turn.role === 'you' ? 'owner' : 'butler'}`}>
                {turn.role === 'butler' && turn.text !== '' ? (
                  <div className="ib-butler-md" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(turn.text) }} />
                ) : (
                  turn.text || (streaming && !procShown ? <span className="fct-typing">工头正在想…</span> : '')
                )}
              </div>
            </div>
          );
        })}
        {turns.length === 0 && <p className="fct-fnnote">和工头说话：查线、催单、立卡、让它动手——它管整间厂。</p>}
      </div>
      {files.length > 0 && (
        <div className="fct-filesrow">
          {files.map((file, index) => (
            <span key={index} className="fct-filechip">{file.name}</span>
          ))}
        </div>
      )}
      <div className="fct-chatinput">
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
        <input
          ref={inputRef}
          value={draft}
          placeholder="对工头说…（@ 提需求，Enter 发送）"
          onChange={(event) => { setDraft(event.target.value); setMentionPick(0); }}
          onScroll={() => {/* 光标移动不改 selectionStart 的读取 */}}
          onClick={() => setMentionPick(0)}
          onKeyDown={(event) => {
            if (mentionState) {
              if (event.key === 'ArrowDown') { event.preventDefault(); setMentionPick((pick) => (pick + 1) % mentionState.hits.length); return; }
              if (event.key === 'ArrowUp') { event.preventDefault(); setMentionPick((pick) => (pick - 1 + mentionState.hits.length) % mentionState.hits.length); return; }
              if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); applyMention(mentionState.hits[mentionPick]!); return; }
              if (event.key === 'Escape') { event.preventDefault(); setDraft(draft + ' '); return; }
            }
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) send();
          }}
        />
        <label className="fct-filebtn" title="带文件">
          📎
          <input
            type="file"
            multiple
            aria-label="带文件"
            onChange={(event) => {
              const picked = Array.from(event.target.files ?? []);
              void Promise.all(
                picked.map(
                  (file) =>
                    new Promise<{ name: string; mime: string; data: string }>((resolve) => {
                      const reader = new FileReader();
                      reader.onload = () => {
                        const data = typeof reader.result === 'string' ? reader.result.slice(reader.result.indexOf(',') + 1) : '';
                        resolve({ name: file.name, mime: file.type || 'application/octet-stream', data });
                      };
                      reader.readAsDataURL(file);
                    }),
                ),
              ).then(setFiles);
              event.target.value = '';
            }}
          />
        </label>
        {busy ? (
          <button type="button" className="fct-mbtn a" onClick={onStop}>停止</button>
        ) : (
          <button type="button" className="fct-mbtn" onClick={send}>发送</button>
        )}
      </div>
    </>
  );
}

/* ═══ 工头留言签（管家消息卡片栏）═══ */

export function NoticesPanel({
  turns, readIds, onMarkRead, onQuickSend, dismissedIds, onDismissRead,
}: {
  turns: NoticeTurn[];
  readIds: string[];
  onMarkRead: (id: string) => void;
  onQuickSend: (quote: string, words: string) => void;
  dismissedIds: string[];
  onDismissRead: () => void;
}) {
  /* 游戏式公告板（owner 2026-12-12 第三轮「跳出原思路,像游戏画面,去掉小字提示」）：
   * 顶部一块大计数牌（等你/知会像分数），下面按需求挂公告卡——左侧一枚印章：
   * 红色「!」= 等你拍板，蓝色「·」= 知会。卡上只有时间、正文、【等你】徽；
   * 没有来源小签、没有说明小字。点卡展开；展开后可直接回话。 */
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  /** 快速过滤「只看等你」（owner 2026-12-12）。 */
  const [waitingOnly, setWaitingOnly] = useState(false);
  const events = turns
    .filter((turn) => turn.role === 'butler' && turn.origin === 'event')
    .filter((turn) => !dismissedIds.includes(cardIdOf(turn)))
    .reverse();
  const tally = { waiting: 0, info: 0 };
  for (const turn of events) {
    if (!readIds.includes(cardIdOf(turn))) tally[relayTierOf(turn.text).tier === 'waiting' ? 'waiting' : 'info'] += 1;
  }
  const clearable = events.filter((turn) => readIds.includes(cardIdOf(turn))).map(cardIdOf);
  const groups: { key: string; name: string; turns: NoticeTurn[] }[] = [];
  const byKey = new Map<string, { key: string; name: string; turns: NoticeTurn[] }>();
  for (const turn of events) {
    // 过滤（owner 2026-12-12「支持快速过滤等你」）:只看等你档。
    if (waitingOnly && relayTierOf(turn.text).tier !== 'waiting') continue;
    const key = turn.req ?? '';
    let group = byKey.get(key);
    if (!group) {
      group = { key, name: turn.reqTitle || turn.req || '全厂', turns: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.turns.push(turn);
  }
  // 排序（owner 2026-12-12「等你排序尽量靠前」）:有等你的组提到最前;
  // 组内等你档在前,同档按时间新在前。
  const tierOf = (turn: NoticeTurn) => (relayTierOf(turn.text).tier === 'waiting' ? 0 : 1);
  for (const group of groups) group.turns.sort((a, b) => tierOf(a) - tierOf(b) || (a.at < b.at ? 1 : -1));
  groups.sort((a, b) => {
    const aw = a.turns.some((turn) => tierOf(turn) === 0) ? 0 : 1;
    const bw = b.turns.some((turn) => tierOf(turn) === 0) ? 0 : 1;
    return aw - bw;
  });
  const toggle = (id: string) => {
    setOpenId((cur) => (cur === id ? null : id));
    if (!readIds.includes(id)) onMarkRead(id);
  };
  return (
    <div className="fct-mail">
      <header className="fct-mail-head">
        <span className="mail-icon" aria-hidden="true">📮</span>
        <div className="mail-tallies">
          <span className="tally waiting"><b>{tally.waiting}</b><i>等你</i></span>
          <span className="tally info"><b>{tally.info}</b><i>知会</i></span>
        </div>
        <button
          type="button"
          className={`mail-filter${waitingOnly ? ' on' : ''}`}
          aria-pressed={waitingOnly}
          onClick={() => setWaitingOnly((on) => !on)}
        >
          只看等你
        </button>
        {clearable.length > 0 && (
          <button type="button" className="mail-clear" onClick={() => onDismissRead()}>清已读</button>
        )}
      </header>
      {events.length === 0 && <p className="mail-empty">{waitingOnly ? '没有等你的事，板上都是知会。' : '板上空着——有事工头会钉上来。'}</p>}
      {groups.map((group) => (
        <section key={group.key} className="mail-grp">
          <header className="mail-grp-h"><b>{group.name}</b></header>
          {group.turns.map((turn) => {
            const id = cardIdOf(turn);
            const open = openId === id;
            const unread = !readIds.includes(id);
            const { tier, body } = relayTierOf(turn.text);
            return (
              <article
                key={id}
                className={`mail-card ${tier}${open ? ' open' : ''}${unread ? ' unread' : ''}`}
                role="button"
                tabIndex={0}
                onClick={() => toggle(id)}
                onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); toggle(id); } }}
              >
                <span className="seal" aria-hidden="true">{tier === 'waiting' ? '!' : '·'}</span>
                <div className="mail-main">
                  <div className="mail-meta">
                    {tier === 'waiting' && <span className="mail-tag">等你拍板</span>}
                    <time>{timeWord(turn.at)}</time>
                    {unread && <i className="spark" aria-label="新" />}
                  </div>
                  <div className="mail-body" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(body) }} />
                  {open && (
                    <div className="mail-reply" onClick={(event) => event.stopPropagation()}>
                      <input
                        value={draft}
                        placeholder="回工头一句…"
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && draft.trim()) { onQuickSend(turn.text, draft.trim()); setDraft(''); }
                        }}
                      />
                      <button type="button" disabled={!draft.trim()} onClick={() => { if (draft.trim()) { onQuickSend(turn.text, draft.trim()); setDraft(''); } }}>发送</button>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      ))}
    </div>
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
  const [bench, setBench] = useState(false);
  const [reviewError, setReviewError] = useState<string | null>(null);
  // 审阅工作台 portal 直挂 body（不在 .fct-pop 里,作用域选择器够不到）:
  // 开台时给 body 挂标志类,贴纸化样式按 body.fct-bench-open 作用域,管家页不受影响。
  useEffect(() => {
    if (!bench) return;
    document.body.classList.add('fct-bench-open');
    return () => document.body.classList.remove('fct-bench-open');
  }, [bench]);
  // 项目由管家按电话簿定了（批的是卡的内容）:批准时原样随行;卡上自带引擎同理。
  const projectId = approval.detail.project_id ?? null;
  const agent = approval.detail.agent ?? null;
  const card = approval.detail.card ?? '';
  const reqId = approval.detail.requirement ?? '';
  const dlvId = approval.detail.deliverable ?? '';
  const facts: [string, string][] = [];
  if (approval.detail.agent) facts.push(['工人', approval.detail.agent]);
  if (approval.detail.projects?.length) facts.push(['项目', approval.detail.projects.map((entry) => entry.name).join('、')]);
  else if (approval.detail.project_name || approval.detail.project_id) facts.push(['项目', approval.detail.project_name ?? approval.detail.project_id!]);
  if (approval.detail.folder) facts.push(['文件夹', approval.detail.folder]);
  if (approval.detail.session) facts.push(['会话', approval.detail.session]);
  if (approval.detail.thread) facts.push(['线程', approval.detail.thread]);
  if (approval.detail.words) facts.push(['要说的话', approval.detail.words]);
  if (approval.detail.released !== undefined) facts.push(['释放会话', String(approval.detail.released)]);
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
      {approval.action === 'request-review' && reqId && dlvId && (
        <div className="qc-material">
          <DeliverableMaterial
            requirementId={reqId}
            deliverableId={dlvId}
            size="card"
            name={approval.detail.ref ? (approval.detail.ref.replaceAll('\\', '/').split('/').pop() || undefined) : undefined}
          />
        </div>
      )}
      {card && (
        <details className="qc-doc" open>
          <summary>查看完整需求卡 <span className="caret">›</span></summary>
          <div className="ib-butler-md" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(card) }} />
        </details>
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
          {approval.action === 'request-review' && reqId && dlvId && (
            <button type="button" className="qc-btn bench" disabled={busy} title="打开审阅工作台：大视图读材料，多文件逐个翻"
              onClick={() => setBench(true)}>
              <Icon name="doc" size={14} /> 审阅台
            </button>
          )}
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
      {bench && approval.action === 'request-review' && reqId && dlvId && (
        <ReviewWorkbench
          requirementId={reqId}
          deliverableId={dlvId}
          title={approval.title.replace(/^审阅：/, '') || approval.title}
          kindLabel={DELIVERABLE_KIND_LABELS[(approval.detail.kind ?? '') as DeliverableKind] ?? '材料'}
          refPath={approval.detail.ref ?? ''}
          onClose={() => setBench(false)}
          onGateReview={() => {
            void reviewDeliverable(reqId, dlvId)
              .then((result) => {
                if (result.ok) {
                  const url = result.answer?.url;
                  if (url) {
                    window.open(url, '_blank');
                    setReviewError(null);
                  } else {
                    setReviewError('评审页没有返回地址；请到工坊需求卡的交付物区再试。');
                  }
                } else {
                  setReviewError(result.error);
                }
              })
              .catch(() => setReviewError('评审页没能打开；请到工坊需求卡的交付物区再试。'));
          }}
        />
      )}
    </div>
  );
}

/**
 * 信箱（owner 2026-12-13「主人要主动介入的事收归信箱」）:上半待批示（ReviewPanel 原样）,
 * 下半【等你】未读留言卡——展开就地快捷回复（与留言签同一套 quick-send 管线）,
 * 已读账本共用 ib-butler-cards-*（信箱读了留言签就不闪,反过来也一样）。
 * 知会卡不进信箱:信箱是行动收件箱,知会留在留言签看一眼即可。
 */
export function MailboxPanel({
  review, turns, readIds, onMarkRead, onDismissCard, onQuickSend, dismissedIds,
}: {
  review: ReviewPanelProps;
  turns: NoticeTurn[];
  readIds: string[];
  onMarkRead: (id: string) => void;
  /** 单卡移除:回复完/点了「不用回」才从信箱消失（已读只消红点,owner 2026-12-13）。 */
  onDismissCard: (id: string) => void;
  onQuickSend: (quote: string, words: string) => void;
  dismissedIds: string[];
}) {
  // 已读不消失——要等主人回复（发送）或明确点「不用回」才移卡（owner 2026-12-13）。
  const waiting = turns
    .filter((turn) => turn.role === 'butler' && turn.origin === 'event')
    .filter((turn) => !dismissedIds.includes(cardIdOf(turn)))
    .filter((turn) => relayTierOf(turn.text).tier === 'waiting')
    .reverse();
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const replyAndClear = (turn: NoticeTurn) => {
    const id = cardIdOf(turn);
    onMarkRead(id);
    onDismissCard(id);
    onQuickSend(turn.text, draft.trim());
    setDraft('');
    setOpenId(null);
  };
  return (
    <div className="fct-mailbox">
      <div className="fct-mb-sec">
        <div className="fct-mb-h">✍ 待批示 · 要厂长批准/裁决的</div>
        <ReviewPanel {...review} />
      </div>
      <div className="fct-mb-sec">
        <div className="fct-mb-h">📮 等你留言 · 要厂长答复/拍板的（{waiting.length}）</div>
        {waiting.length === 0 && <div className="fct-mb-empty">没有等你的留言——球都不在你手里。</div>}
        {waiting.map((turn) => {
          const id = cardIdOf(turn);
          const open = openId === id;
          const unread = !readIds.includes(id);
          const { body } = relayTierOf(turn.text);
          const time = Number.isNaN(Date.parse(turn.at)) ? '' : new Date(turn.at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
          return (
            <div
              key={id}
              className={`fct-mb-card${open ? ' open' : ''}${unread ? ' unread' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => { setOpenId(open ? null : id); if (unread) onMarkRead(id); }}
              onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); setOpenId(open ? null : id); if (unread) onMarkRead(id); } }}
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
                    title="看完不用回:把这条从信箱移走"
                    onClick={() => { onMarkRead(id); onDismissCard(id); setOpenId(null); }}
                  >
                    不用回
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export interface ReviewPanelProps {
  model: InboxButlerApprovalsModel | null;
  error: string | null;
  busy: string | null;
  onDecide: (id: string, decision: 'approve' | 'deny', always: boolean, projectId?: string | null, agent?: string | null, note?: string) => void;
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
        {decided.length > 0 && (
          <>
            <div className="fct-msec">最近裁决</div>
            <div className="fct-qcdecided">
              {decided.slice(0, 5).map((entry) => (
                <span key={entry.id} className={`fct-qcdec ${entry.status}`}>
                  {entry.status !== 'failed' && <ButlerVerdictIcon status={entry.status === 'approved' ? 'approved' : 'denied'} size={11} />} {entry.title}
                </span>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/* ═══ 工单档案（纯台账,owner 2026-12-11「交付物/代码评审/归档都撤出档案」）═══ */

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
  const sections = useMemo(() => (detail ? splitSections(detail.markdown) : []), [detail]);
  // 本需求的最近行为（电报同源）：在档案里就能看到管家对这张单做过什么。
  const recentBehavior = useMemo(() => entries.filter((entry) => entry.refs?.requirement === req).slice(-8).reverse(), [entries, req]);
  return (
    <>
      <span className="fct-fntag">承载：需求上下文（与管家同源现算）+ 台账（ButlerLedger 分节/进展倒序）+ 本需求行为</span>
      <p className="fct-fnnote">先看<b>上下文</b>（这张单绑定了什么：交付物、审批、会话、待办），再看<b>履历</b>与<b>行为</b>，对照判断管家做得合不合理。</p>
      <RequirementContextCard req={req} />
      <div className="fct-fnblock">
        <div className="fct-msec">最近行为（这张单的电报）</div>
        {recentBehavior.length === 0 ? (
          <p className="fct-fnnote">这张单还没有行为记录。</p>
        ) : (
          <div className="fct-tg mini">
            {recentBehavior.map((entry) => {
              const sub = traceSubtypeWord(entry);
              const out = traceOutcomeOf(entry);
              return (
                <div key={entry.id} className="fct-tg-row">
                  <div className="fct-tg-line static">
                    <span className="tm">{timeWord(entry.at)}</span>
                    <span className={`fct-tg-type t-${entry.type}`}>{TRACE_TYPE_WORDS[entry.type] ?? entry.type}</span>
                    {sub && <span className="fct-tg-sub">{sub}</span>}
                    <span className="fct-tg-sum">{entry.summary}</span>
                    {out && <span className={`fct-tg-out ${out.mood}`}>{out.word}</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {onOpenTrace && (
          <div className="fct-mrow" style={{ marginTop: 8 }}>
            <span className="grow"><small>完整因果链（事件 → 管家处理 → 动作）在事件电报里看。</small></span>
            <button type="button" className="fct-mbtn" onClick={() => onOpenTrace(req)}>看全部电报</button>
          </div>
        )}
      </div>
      <div className="fct-fnblock">
        <div className="fct-msec">生产履历（台账）</div>
        <div className="fct-tabs">
          <span className={`fct-mtab${tab === '__all' ? ' on' : ''}`} onClick={() => setTab('__all')}>全部</span>
          {sections.map((section) => (
            <span key={section.title} className={`fct-mtab${tab === section.title ? ' on' : ''}`} onClick={() => setTab(section.title)}>{section.title}</span>
          ))}
        </div>
        {!detail && <p className="fct-fnnote">正在读档案…</p>}
        {detail && sections.length === 0 && <p className="fct-fnnote">这份档案还没有内容。</p>}
        {detail && sections.filter((section) => tab === '__all' || tab === section.title).map((section) => (
          <div key={section.title} className="fct-fnblock" style={{ marginTop: 6 }}>
            <div className="fct-msec" style={{ marginTop: 0 }}>{section.title}</div>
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
      </div>
    </>
  );
}

/* ═══ 出货箱（交付物,全厂聚合真数据）═══ */

export interface DlvEntry extends Deliverable {
  reqTitle: string;
  reqId: string;
}

export function DlvPanel({ entries, onToast }: { entries: DlvEntry[]; onToast: (lead: string) => void }) {
  const open = (entry: DlvEntry, reveal: boolean) => {
    void inboxApi.butlerOpen(entry.ref, reveal, entry.reqId).then((answer) => {
      if (answer.error) onToast(answer.error);
    }).catch((cause: unknown) => onToast(cause instanceof Error ? cause.message : String(cause)));
  };
  return (
    <>
      <span className="fct-fntag">承载：交付物（工坊同源 deliverables）——审阅开评审页,打开调系统程序,定位回资源管理器;章 = 厂长裁决</span>
      {entries.length === 0 && <p className="fct-fnnote">还没有交付物——执行会话交付后会出现在这里。</p>}
      {entries.map((entry) => (
        <div key={entry.id} className="fct-mrow">
          <span className="grow">
            📦 {entry.title?.trim() || entry.ref.split(/[\\/]/).pop()}
            <small> · {DELIVERABLE_KIND_LABELS[entry.kind]} · {entry.reqTitle}</small>
          </span>
          {entry.verdict === 'approved' && <b style={{ color: 'var(--fct-green)' }}>已批准</b>}
          {entry.verdict === 'annotated' && <b style={{ color: 'var(--fct-amber)' }}>已退回</b>}
          <i
            className="fct-mbtn"
            role="button"
            tabIndex={0}
            onClick={() => {
              void annotateDeliverable(entry.reqId, entry.id).then((outcome) => {
                if (!outcome.ok) onToast(`审阅没能打开：${outcome.error ?? '未知原因'}`);
                else if (outcome.answer.url) window.open(outcome.answer.url, '_blank', 'noreferrer');
              }).catch((cause: unknown) => onToast(cause instanceof Error ? cause.message : String(cause)));
            }}
            onKeyDown={(e) => { if (e.key === 'Enter') { void annotateDeliverable(entry.reqId, entry.id); } }}
          >
            审阅
          </i>
          <i className="fct-mbtn" role="button" tabIndex={0} onClick={() => open(entry, false)} onKeyDown={(e) => { if (e.key === 'Enter') open(entry, false); }}>打开</i>
          <i className="fct-mbtn" role="button" tabIndex={0} onClick={() => open(entry, true)} onKeyDown={(e) => { if (e.key === 'Enter') open(entry, true); }}>定位</i>
        </div>
      ))}
    </>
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

export function WatchdogPanel({ entries }: { entries: InboxButlerTraceEntry[] }) {
  /* 保安牌回归保安牌（owner 2026-12-12「看门狗和电报的区别」）:只答「现在有没有会话
   * 没接住转达」——按会话聚合、只看最近 24 小时;同一会话连环吠算一处,带次数徽。
   * 历史账在电报里,这里不翻。 */
  const DAY_MS = 24 * 60 * 60_000;
  const recent = entries.filter((entry) => Date.now() - Date.parse(entry.at) < DAY_MS);
  const hits = recent.filter((entry) => entry.summary.includes('未开工') || entry.subtype === 'delivery.unstarted');
  // 按会话聚合:summary 里「thread msg_xxx」即吠的对象。
  const byThread = new Map<string, { thread: string; last: InboxButlerTraceEntry; count: number }>();
  for (const entry of hits) {
    const m = /thread (msg_[A-Za-z0-9]+)/.exec(entry.summary);
    const thread = m?.[1] ?? 'unknown';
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
          {sessions.map(({ thread, last, count }) => (
            <p key={thread}>
              <span className="paw" aria-hidden="true">🐾</span>
              <span className="tm">{timeWord(last.at)}</span>
              <span className="th">会话 {thread.slice(0, 14)}…</span>
              {count > 1 && <span className="cnt">×{count}</span>}
              <span className="hint">{timeWord(last.at)} 吠的,话还没被接住</span>
            </p>
          ))}
        </div>
      )}
    </>
  );
}

/* ═══ 事件电报（全量轨迹，看门狗超时的条目标红）═══ */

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
  const hot = new Set(hits.map((entry) => entry.id));
  // 条目可展开（owner 2026-12-13「批处理/消费看不到是哪 3 件事件」）:有 detail 的电报
  // 点击展开全文——组处理的 detail 里就是那几行事件原文。
  const [openId, setOpenId] = useState<string | null>(null);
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

  return (
    <>
      <span className="fct-fntag">承载：行为轨迹（butlerTrace）+ 需求上下文（与管家同源现算）——事件入账 / 组处理 / 唤醒 / 动作 / 回顾，最新在最前</span>
      <p className="fct-fnnote">
        一封电报 = 工头（管家）在厂里做的一件事。<b>组处理</b>展开能看到喂给他的事件与<b>需求上下文原文</b>；
        橙色 = 看门狗超时；带 ▸ 的点击展开详情；点需求签只看这张单，下面同时给出这张单的上下文。
      </p>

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
        <>
          {onOpenDossier && (
            <div className="fct-mrow">
              <span className="grow">只看《<b>{labelOfReq(filterReq)}</b>》的电报 · 需求 <code>{filterReq}</code></span>
              <button type="button" className="fct-mbtn" onClick={() => onOpenDossier(filterReq)}>看工单档案</button>
            </div>
          )}
          <RequirementContextCard req={filterReq} collapsible />
        </>
      )}

      <div className="fct-tg">
        {visible.slice().reverse().slice(0, 120).map((entry) => {
          const open = openId === entry.id;
          const hasDetail = Boolean(entry.detail && entry.detail.trim());
          const causeEntry = entry.cause ? byId.get(entry.cause) : undefined;
          const expandable = hasDetail || Boolean(entry.cause);
          const sub = traceSubtypeWord(entry);
          const outcome = traceOutcomeOf(entry);
          const req = entry.refs?.requirement;
          return (
            <div key={entry.id} className={`fct-tg-row${hot.has(entry.id) ? ' hot' : ''}${open ? ' open' : ''}`}>
              <div
                className={`fct-tg-line${expandable ? ' clickable' : ''}`}
                role={expandable ? 'button' : undefined}
                tabIndex={expandable ? 0 : undefined}
                onClick={expandable ? () => setOpenId(open ? null : entry.id) : undefined}
                onKeyDown={expandable ? (event) => { if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); setOpenId(open ? null : entry.id); } } : undefined}
              >
                <span className="tm">{timeWord(entry.at)}</span>
                <span className={`fct-tg-type t-${entry.type}`}>{TRACE_TYPE_WORDS[entry.type] ?? entry.type}</span>
                {sub && <span className="fct-tg-sub">{sub}</span>}
                <span className="fct-tg-sum">{entry.summary}</span>
                {outcome && <span className={`fct-tg-out ${outcome.mood}`}>{outcome.word}</span>}
                {req && filterReq === ALL && (
                  <button
                    type="button"
                    className="fct-tg-req"
                    title={`只看《${labelOfReq(req)}》`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setFilterReq(req);
                    }}
                  >
                    {labelOfReq(req)}
                  </button>
                )}
                {expandable && <span className="fct-tg-caret">{open ? '▾' : '▸'}</span>}
              </div>
              {open && (
                <div className="fct-tg-detail">
                  {hasDetail && <pre>{entry.detail}</pre>}
                  {entry.cause && (
                    <p className="fct-tg-cause">
                      起因：{causeEntry ? `「${TRACE_TYPE_WORDS[causeEntry.type] ?? causeEntry.type} · ${causeEntry.summary}」` : `事件 ${entry.cause}`}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {visible.length === 0 && <p className="fct-fnnote">筛选下还没有电报。</p>}
      </div>
    </>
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
