/**
 * 需求上下文卡片（dev 2026-12-15「两层模型」的页面体验）：
 * 主人从工单档案 / 管家台账一眼看清「这张需求绑定了什么」——交付物（id、裁决、待审单）、
 * 挂着的审批、活会话、待处理、上次回顾、重复交付异常；还可以展开「管家处理这张需求时
 * 看到的上下文原文」，对照他实际做的动作判断合不合理。
 *
 * 数据来自服务端现算接口 GET /api/inbox/butler/context/:req（与喂给管家的上下文同源），
 * 每 4 秒刷新，不落副本。样式住在 butler.css 的 `.ib-ctx-*`。
 */
import { useCallback, useEffect, useState } from 'react';
import { inboxApi, type InboxRequirementContext } from '../api';

const ACTION_WORD: Record<string, string> = {
  'create-requirement': '立卡',
  'update-requirement': '改卡',
  'launch-session': '开工',
  'stop-session': '停工',
  'set-stage': '换站',
  'request-review': '送审',
  'annotate-deliverable': '登记交付物',
  'register-project': '登记项目',
  'record-review': '落回顾',
  'record-change': '记变更',
};

const REVIEW_WORD: Record<string, string> = {
  nagged_session: '催了会话',
  escalated_owner: '上报主人',
  awaiting_owner: '等主人',
  holding: '按约定待命',
  advanced: '管家推进',
  noop: '看过无事',
};

function shortTime(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const now = new Date();
  const hm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  if (at.toDateString() === now.toDateString()) return hm;
  return `${at.getMonth() + 1}-${at.getDate()} ${hm}`;
}

export function RequirementContextCard({
  req,
  showDeliverables = true,
  collapsible = false,
}: {
  req: string;
  /** 台账详情已经单独展示交付物时传 false，避免重复。 */
  showDeliverables?: boolean;
  /** 电报页里空间有限：默认收起明细，只留事实条 + 展开按钮（异常告警始终显示）。 */
  collapsible?: boolean;
}) {
  const [context, setContext] = useState<InboxRequirementContext | null>(null);
  const [text, setText] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState(!collapsible);

  useEffect(() => {
    setExpanded(!collapsible);
  }, [collapsible, req]);

  const load = useCallback(
    (alive: () => boolean) => {
      void inboxApi
        .butlerContext(req)
        .then((answer) => {
          if (!alive()) return;
          setContext(answer?.context ?? null);
          setText(answer?.text ?? null);
          setError(answer?.context ? null : '没有读到这张需求的上下文。');
        })
        .catch((cause: unknown) => {
          if (alive()) setError(cause instanceof Error ? cause.message : String(cause));
        })
        .finally(() => {
          if (alive()) setLoading(false);
        });
    },
    [req],
  );

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setContext(null);
    setText(null);
    load(() => alive);
    const timer = setInterval(() => load(() => alive), 4000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [load]);

  return (
    <section className="ib-ctx" aria-label="需求上下文">
      <div className="ib-ctx-head">
        <b>需求上下文</b>
        <span>需求即上下文容器 · 页面与管家同源现算</span>
        {collapsible && (
          <button type="button" className="ib-ctx-refresh" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded}>
            {expanded ? '收起' : '展开上下文'}
          </button>
        )}
        <button type="button" className="ib-ctx-refresh" onClick={() => load(() => true)} title="重新读取上下文">
          刷新
        </button>
      </div>
      {error && <p className="ib-ctx-error" role="alert">{error}</p>}
      {loading && !context && !error && <p className="ib-ctx-empty">正在读需求上下文…</p>}
      {context && (
        <>
          <div className="ib-ctx-facts">
            <span className="ib-ctx-fact"><em>阶段</em>{context.stageLabel}</span>
            <span className="ib-ctx-fact"><em>优先级</em>{context.priorityLabel}</span>
            {context.cardLocked && <span className="ib-ctx-fact lock"><em>卡</em>已锁</span>}
            {context.archived && <span className="ib-ctx-fact"><em>状态</em>已归档</span>}
            <span className={`ib-ctx-fact${context.changes.open > 0 ? ' warn' : ''}`}>
              <em>变更</em>{context.changes.total} 轮{context.changes.open > 0 ? ` · 未决 ${context.changes.open}` : ' · 已消化'}
            </span>
            <span className="ib-ctx-fact"><em>交付物</em>{context.deliverables.length}</span>
            <span className={`ib-ctx-fact${context.pendingApprovals.length > 0 ? ' warn' : ''}`}><em>待批</em>{context.pendingApprovals.length}</span>
            <span className="ib-ctx-fact"><em>活会话</em>{context.sessions.length}</span>
          </div>

          {context.duplicates.length > 0 && (
            <div className="ib-ctx-warn" role="alert">
              <b>数据异常：同一材料重复登记</b>
              {context.duplicates.map((entry) => (
                <span key={entry.key}>
                  `{entry.key}` → {entry.ids.join('、')}（不要重复送审；可在工坊删掉多余的交付物）
                </span>
              ))}
            </div>
          )}

          {(!collapsible || expanded) && (
          <>
          {showDeliverables && (
            <div className="ib-ctx-sec">
              <div className="ib-ctx-sec-h">
                <b>交付物</b>
                <span>{context.deliverables.length} 件</span>
              </div>
              {context.deliverables.length === 0 ? (
                <p className="ib-ctx-empty">还没有交付物。</p>
              ) : (
                <div className="ib-ctx-list">
                  {context.deliverables.map((entry) => (
                    <div key={entry.id} className="ib-ctx-dlv">
                      <div className="ib-ctx-dlv-top">
                        <span className="ib-ctx-kind">[{entry.kindLabel}]</span>
                        <b>{entry.title}</b>
                        {entry.verdict === 'approved' && <span className="ib-ctx-badge ok">已批准</span>}
                        {entry.verdict === 'annotated' && <span className="ib-ctx-badge back">已退回</span>}
                        {entry.verdict === 'ignored' && <span className="ib-ctx-badge ignored">已忽略</span>}
                        {entry.verdict === null && <span className="ib-ctx-badge wait">待裁决</span>}
                        {entry.pendingReview && <span className="ib-ctx-badge pending" title={`待批送审单 ${entry.pendingReview}`}>审批中</span>}
                      </div>
                      <div className="ib-ctx-dlv-meta">
                        <code>{entry.id}</code>
                        <span>by {entry.by ?? '未知'}</span>
                        <span>{shortTime(entry.created_at)}</span>
                        {entry.pendingReview && <span>审批 <code>{entry.pendingReview}</code></span>}
                        <span className="ib-ctx-ref" title={entry.ref}>{entry.ref}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="ib-ctx-cols">
            <div className="ib-ctx-sec">
              <div className="ib-ctx-sec-h">
                <b>待处理</b>
                <span>谁欠什么</span>
              </div>
              <p className="ib-ctx-hint">
                谁欠什么：按最新现况自动核对，已经处理完的事不会再挂在这儿。
              </p>
              {context.derived.forOwner.length + context.derived.forButler.length + context.todos.onPerson.length + context.todos.onSession.length + context.todos.onButler.length === 0 ? (
                <p className="ib-ctx-empty">没有站着的待办。</p>
              ) : (
                <ul className="ib-ctx-todos">
                  {context.derived.forOwner.map((item, index) => (
                    <li key={`o${index}`}><span className="ib-ctx-tag owner">等你</span>{item}</li>
                  ))}
                  {context.todos.onPerson.map((item, index) => (
                    <li key={`tp${index}`}><span className="ib-ctx-tag owner">等你</span>{item}</li>
                  ))}
                  {context.derived.forButler.map((item, index) => (
                    <li key={`b${index}`}><span className="ib-ctx-tag butler">管家</span>{item}</li>
                  ))}
                  {context.todos.onButler.map((item, index) => (
                    <li key={`tb${index}`}><span className="ib-ctx-tag butler">管家</span>{item}</li>
                  ))}
                  {context.todos.onSession.map((item, index) => (
                    <li key={`ts${index}`}><span className="ib-ctx-tag sess">等会话</span>{item}</li>
                  ))}
                </ul>
              )}
            </div>

            <div className="ib-ctx-sec">
              <div className="ib-ctx-sec-h">
                <b>挂着的审批</b>
                <span>{context.pendingApprovals.length} 件</span>
              </div>
              {context.pendingApprovals.length === 0 ? (
                <p className="ib-ctx-empty">没有待批的事。</p>
              ) : (
                <div className="ib-ctx-list">
                  {context.pendingApprovals.map((approval) => (
                    <div key={approval.id} className="ib-ctx-ap">
                      <span className="ib-ctx-tag act">{ACTION_WORD[approval.action] ?? approval.action}</span>
                      <span className="ib-ctx-ap-title">{approval.title}</span>
                      <span className="ib-ctx-ap-meta">{shortTime(approval.requested_at)} · <code>{approval.id}</code></span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="ib-ctx-sec">
            <div className="ib-ctx-sec-h">
              <b>活会话</b>
              <span>{context.sessions.length} 个 · 挂了这张需求的线程 {context.threads.length} 条</span>
            </div>
            {context.sessions.length === 0 ? (
              <p className="ib-ctx-empty">名下没有在线会话。</p>
            ) : (
              <div className="ib-ctx-list">
                {context.sessions.map((session) => (
                  <div key={session.session} className="ib-ctx-sess">
                    <b>{session.label}</b>
                    <span className="ib-ctx-sess-host">{session.host}</span>
                    <span className={`ib-ctx-badge${session.busy === true ? ' ok' : session.busy === false ? ' wait' : ''}`}>
                      {session.busy === true ? '在出活' : session.busy === false ? '闲置' : '状态未知'}
                    </span>
                    <code>{session.session.slice(0, 12)}…</code>
                  </div>
                ))}
              </div>
            )}
          </div>

          {context.lastReview && (
            <div className="ib-ctx-last">
              <b>上次回顾</b>
              {REVIEW_WORD[context.lastReview.decision] ?? context.lastReview.decision}
              {context.lastReview.why ? `——${context.lastReview.why}` : ''}
              {context.lastReview.checkpoint ? `（复核点：${context.lastReview.checkpoint}）` : ''}
              <span>{shortTime(context.lastReview.at)}</span>
            </div>
          )}

          {text && (
            <details className="ib-ctx-raw">
              <summary>管家处理这张需求时看到的上下文原文</summary>
              <pre>{text}</pre>
            </details>
          )}
          </>
          )}
        </>
      )}
    </section>
  );
}
