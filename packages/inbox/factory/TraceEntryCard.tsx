/**
 * 行为电报的一条卡片（工单档案「最近行为」与「事件电报」共用，owner 2026-12-15）：
 * 折叠时一眼看清「什么时候 · 谁做的事 · 结果」，带动态上下文的还给出预览小签；
 * 点开后还原现场——喂给他的这一组事件、他当时看到的动态上下文（结构化好读）、完整原文。
 * 样式住在 factory.css 的 `.fct-tr*` / `.fct-snap*`，作用域在 `.fct-dossier` / `.fct-trace` 下。
 */
import { useMemo, useState } from 'react';
import type { InboxButlerTraceEntry } from '../api';
import { TRACE_TYPE_WORDS, traceOutcomeOf, traceSubtypeWord } from '../components/ButlerTrace';
import { contextTextOf, eventsOf, parseTraceContext, timeWord, type ParsedTraceContext } from './traceContext';

function ContextSnapshot({ parsed, raw, source }: { parsed: ParsedTraceContext; raw: string; source: 'stored' | 'legacy' | 'none' }) {
  if (!parsed.isSnapshot) {
    const isLedgerPointer = raw.startsWith('台账（存量');
    return (
      <div className="fct-snap raw">
        <p className="fct-snap-note">{isLedgerPointer ? '这一轮没有现算需求上下文，只把台账位置指给了管家：' : '这一轮临时注入给管家的动态内容：'}</p>
        <pre>{raw}</pre>
      </div>
    );
  }
  const hasAnything =
    parsed.stage ||
    parsed.deliverables.length ||
    parsed.approvals.length ||
    parsed.sessions.length ||
    parsed.todos.length ||
    parsed.timeline.length ||
    parsed.lastReview ||
    parsed.warnings.length ||
    parsed.changesRaw;
  return (
    <div className="fct-snap">
      <div className="fct-snap-head">
        <b>{parsed.title}</b>
        <code>{parsed.req}</code>
      </div>
      {parsed.warnings.length > 0 && (
        <div className="fct-snap-warn" role="alert">
          {parsed.warnings.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </div>
      )}
      <div className="fct-snap-facts">
        {parsed.stage && <span className="fct-snap-fact"><em>阶段</em>{parsed.stage}</span>}
        {parsed.priority && <span className="fct-snap-fact"><em>优先级</em>{parsed.priority}</span>}
        {parsed.locked && <span className="fct-snap-fact warn"><em>卡</em>已锁</span>}
        {parsed.archived && <span className="fct-snap-fact"><em>状态</em>已归档</span>}
        <span className="fct-snap-fact"><em>交付物</em>{parsed.deliverables.length}</span>
        <span className={`fct-snap-fact${parsed.approvals.length > 0 ? ' warn' : ''}`}><em>待批</em>{parsed.approvals.length}</span>
        <span className="fct-snap-fact"><em>活会话</em>{parsed.sessions.length}</span>
        <span className={`fct-snap-fact${parsed.todos.length > 0 ? ' warn' : ''}`}><em>待处理</em>{parsed.todos.length}</span>
      </div>
      {parsed.changesRaw && (
        <div className="fct-snap-line">
          <b>变更</b>
          {parsed.changeItems.length > 0 ? (
            <span className="fct-snap-changes">
              {parsed.changeItems.map((change) => (
                <span key={change.no} className={`fct-snap-change${change.open ? ' open' : ''}`}>
                  R{change.no} {change.open ? '未决' : '已消化'} · {change.what}
                </span>
              ))}
            </span>
          ) : (
            <span>{parsed.changesRaw}</span>
          )}
        </div>
      )}
      {parsed.deliverables.length > 0 && (
        <div className="fct-snap-sec">
          <div className="fct-snap-sech">交付物 <em>{parsed.deliverables.length} 件</em></div>
          <div className="fct-snap-dlvs">
            {parsed.deliverables.map((dlv) => (
              <div key={dlv.id} className="fct-snap-dlv">
                <div className="fct-snap-dlv-top">
                  <span className="fct-snap-kind">[{dlv.kind}]</span>
                  <b>{dlv.title}</b>
                  <span className={`fct-snap-badge${dlv.verdict === '已批准' ? ' ok' : dlv.verdict === '已退回' ? ' back' : dlv.verdict === '已忽略' ? ' ignored' : ''}`}>{dlv.verdict}</span>
                  {dlv.approval && <span className="fct-snap-badge pending" title={`审批 ${dlv.approval}`}>审批中</span>}
                </div>
                <div className="fct-snap-dlv-meta">
                  <code>{dlv.id}</code>
                  <span>by {dlv.by}</span>
                  <span>{dlv.time}</span>
                  {dlv.approval && <span>审批 <code>{dlv.approval}</code></span>}
                  <span className="fct-snap-ref" title={dlv.ref}>{dlv.ref}</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
      {(parsed.todos.length > 0 || parsed.approvals.length > 0) && (
        <div className="fct-snap-cols">
          {parsed.todos.length > 0 && (
            <div className="fct-snap-sec">
              <div className="fct-snap-sech">待处理 <em>谁欠什么</em></div>
              <ul className="fct-snap-todos">
                {parsed.todos.map((todo, index) => (
                  <li key={index}>
                    <span className={`fct-snap-tag ${todo.kind}`}>{todo.tag}</span>
                    <span>{todo.text}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {parsed.approvals.length > 0 && (
            <div className="fct-snap-sec">
              <div className="fct-snap-sech">挂着的审批 <em>{parsed.approvals.length} 件</em></div>
              <div className="fct-snap-aps">
                {parsed.approvals.map((approval) => (
                  <div key={approval.id} className="fct-snap-ap">
                    <span className="fct-snap-tag act">{approval.actionLabel}</span>
                    <span className="fct-snap-ap-title">{approval.title}</span>
                    <span className="fct-snap-ap-meta">{approval.time} · <code>{approval.id}</code></span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      {parsed.sessions.length > 0 && (
        <div className="fct-snap-sec">
          <div className="fct-snap-sech">活会话 <em>{parsed.sessions.length} 个</em></div>
          <div className="fct-snap-sesss">
            {parsed.sessions.map((session) => (
              <div key={`${session.label}-${session.host}`} className="fct-snap-sess">
                <b>{session.label}</b>
                <span className="fct-snap-sess-host">{session.host}</span>
                <span className={`fct-snap-badge${session.busy === 'busy' ? ' ok' : session.busy === 'idle' ? ' wait' : ''}`}>{session.status}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {parsed.timeline.length > 0 && (
        <div className="fct-snap-sec">
          <div className="fct-snap-sech">最近进展 <em>{parsed.timeline.length} 条（旧的在前）</em></div>
          <div className="fct-snap-tl">
            {parsed.timeline.map((item, index) => (
              <p key={index}>
                {item.time && <span className="tm">{item.time}</span>}
                <span>{item.text}</span>
              </p>
            ))}
          </div>
        </div>
      )}
      {parsed.lastReview && (
        <div className="fct-snap-last">
          <b>上次回顾</b>
          <span>{parsed.lastReview}</span>
        </div>
      )}
      {parsed.leftover.length > 0 && (
        <div className="fct-snap-left">
          {parsed.leftover.map((line, index) => (
            <p key={index}>{line}</p>
          ))}
        </div>
      )}
      {!hasAnything && <p className="fct-snap-note">这一轮的需求上下文是空的。</p>}
      {source === 'legacy' && <p className="fct-snap-note">旧格式记录：这段上下文是从当时的提示词原文里抽取的，原文可能已被截断。</p>}
    </div>
  );
}

export function TraceEntryCard({
  entry,
  byId,
  compact = false,
  showReqChip = false,
  labelOfReq,
  onPickReq,
  hot = false,
}: {
  entry: InboxButlerTraceEntry;
  /** 同批电报的 id 索引（展开时把 cause 翻成读得懂的一句话）。 */
  byId?: Map<string, InboxButlerTraceEntry>;
  /** 工单档案里的紧凑版：去掉需求签，行距更紧。 */
  compact?: boolean;
  showReqChip?: boolean;
  labelOfReq?: (req: string) => string;
  onPickReq?: (req: string) => void;
  hot?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const sub = traceSubtypeWord(entry);
  const outcome = traceOutcomeOf(entry);
  const ctx = useMemo(() => contextTextOf(entry), [entry]);
  const parsed = useMemo(() => (ctx.text ? parseTraceContext(ctx.text) : null), [ctx.text]);
  const events = useMemo(() => eventsOf(entry), [entry]);
  const hasDetail = Boolean(entry.detail && entry.detail.trim());
  const hasCtx = Boolean(ctx.text);
  const causeEntry = entry.cause && byId ? byId.get(entry.cause) : undefined;
  const expandable = hasDetail || Boolean(entry.cause) || hasCtx || events.length > 0;
  const req = entry.refs?.requirement;
  const toggle = () => {
    if (expandable) setOpen((value) => !value);
  };
  const peek = parsed && parsed.isSnapshot
    ? [
        parsed.stage ? `阶段 ${parsed.stage}` : '',
        parsed.deliverables.length > 0 ? `交付物 ${parsed.deliverables.length}` : '',
        parsed.approvals.length > 0 ? `待批 ${parsed.approvals.length}` : '',
        parsed.sessions.length > 0 ? `活会话 ${parsed.sessions.length}` : '',
        parsed.todos.length > 0 ? `待办 ${parsed.todos.length}` : '',
        parsed.timeline.length > 0 ? `进展 ${parsed.timeline.length}` : '',
      ].filter(Boolean)
    : [];

  return (
    <div className={`fct-tr${hot ? ' hot' : ''}${open ? ' open' : ''}${compact ? ' mini' : ''}`}>
      <div
        className={`fct-tr-head${expandable ? ' clickable' : ''}`}
        role={expandable ? 'button' : undefined}
        tabIndex={expandable ? 0 : undefined}
        aria-expanded={expandable ? open : undefined}
        onClick={toggle}
        onKeyDown={
          expandable
            ? (event) => {
                if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) {
                  event.preventDefault();
                  toggle();
                }
              }
            : undefined
        }
      >
        <span className="fct-tr-time">{timeWord(entry.at)}</span>
        <span className={`fct-tr-type t-${entry.type}`}>{TRACE_TYPE_WORDS[entry.type] ?? entry.type}</span>
        {sub && <span className="fct-tr-sub">{sub}</span>}
        <span className="fct-tr-sum">{entry.summary}</span>
        {hasCtx && <span className="fct-tr-ctxpill">动态上下文</span>}
        {outcome && <span className={`fct-tr-out ${outcome.mood}`}>{outcome.word}</span>}
        {showReqChip && req && onPickReq && (
          <button
            type="button"
            className="fct-tr-req"
            title={`只看《${labelOfReq ? labelOfReq(req) : req}》`}
            onClick={(event) => {
              event.stopPropagation();
              onPickReq(req);
            }}
          >
            {labelOfReq ? labelOfReq(req) : req}
          </button>
        )}
        {expandable && <span className="fct-tr-caret" aria-hidden="true">{open ? '▾' : '▸'}</span>}
      </div>

      {hasCtx && peek.length > 0 && (
        <div className="fct-tr-peek">
          <span className="fct-tr-peek-label">管家当时看到</span>
          {peek.map((item) => (
            <span key={item} className="fct-tr-peek-chip">{item}</span>
          ))}
          {!open && (
            <button
              type="button"
              className="fct-tr-peek-btn"
              onClick={(event) => {
                event.stopPropagation();
                setOpen(true);
              }}
            >
              展开动态上下文
            </button>
          )}
        </div>
      )}

      {open && (
        <div className="fct-tr-body">
          {entry.cause && (
            <p className="fct-tr-cause">
              <span className="fct-tr-sec-tag">起因</span>
              {causeEntry
                ? `「${TRACE_TYPE_WORDS[causeEntry.type] ?? causeEntry.type} · ${causeEntry.summary}」`
                : `事件 ${entry.cause}`}
            </p>
          )}
          {events.length > 0 && (
            <section className="fct-tr-sec">
              <div className="fct-tr-sec-h">📥 喂给他的这一组事件 <em>{events.length} 条</em></div>
              <ul className="fct-tr-events">
                {events.map((line, index) => {
                  const m = /^\[([^\]]+)\]\s*([\s\S]*)$/.exec(line);
                  return (
                    <li key={index}>
                      {m ? (
                        <>
                          <span className="tm">{m[1]}</span>
                          <span>{m[2]}</span>
                        </>
                      ) : (
                        <span>{line}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          )}
          {hasCtx && parsed && (
            <section className="fct-tr-sec">
              <div className="fct-tr-sec-h">🧭 管家当时看到的动态上下文 <em>{ctx.source === 'legacy' ? '旧记录抽取' : '当时快照'}</em></div>
              <ContextSnapshot parsed={parsed} raw={ctx.text} source={ctx.source} />
            </section>
          )}
          {entry.type === 'group' && /^批处理/.test(entry.summary) && !hasCtx && (
            <p className="fct-tr-oldnote">这条是旧记录：当时的动态上下文没有存下来（新记录会自动带快照）。</p>
          )}
          {hasDetail && (
            <details className="fct-tr-raw" open={!hasCtx && events.length === 0}>
              <summary>{hasCtx || events.length > 0 ? '喂给管家的完整原文' : '详情'}</summary>
              <pre>{entry.detail}</pre>
            </details>
          )}
        </div>
      )}
    </div>
  );
}
