/**
 * 管家页的「审批」页签（doc/管家审批与需求卡-方案.html）：the switch and the one place
 * where a butler action waits for the owner. It lives inside the butler pane — not a
 * page of its own — so approving is part of talking to the butler.
 *
 * Presentational: the pane in Butler.tsx fetches and decides; this file draws the
 * switch, the pending cards (each with the complete requirement-card document) and the
 * recent decisions. The document uses the same Markdown renderer as the chat.
 */
import { useEffect, useState } from 'react';
import { chatMarkdownHtml } from '@plannotator/ui/components/chat';
import { DELIVERABLE_KIND_LABELS, type DeliverableKind } from '@plannotator/core/requirements-types';
import { inboxApi, type InboxButlerApproval, type InboxButlerApprovalsModel } from '../api';
import { Icon } from '../icons';
import { ButlerActionIcon, ButlerVerdictIcon } from './butlerIcons';
import { reviewDeliverable } from '../requirements/api';
import { ButlerData } from './ButlerData';
import { ButlerTokens } from './ButlerTokens';
import { DeliverablePreview } from './DeliverablePreview';
import { ReviewWorkbench } from './ReviewWorkbench';

export const ACTION_LABEL: Record<InboxButlerApproval['action'], string> = {
  'create-requirement': '建需求卡',
  'set-automation': '拨需求档位',
  'update-requirement': '改需求卡',
  'launch-session': '启动执行会话',
  'annotate-deliverable': '登记交付物',
  'request-review': '送审',
  'stop-session': '停止会话',
  'set-stage': '推进阶段',
  'register-project': '登记项目',
  'record-review': '回顾落账',
  'record-change': '变更登记',
};

function timeOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function statusLabel(status: InboxButlerApproval['status']): string {
  if (status === 'approved') return '已批准';
  if (status === 'denied') return '已拒绝';
  if (status === 'failed') return '执行失败';
  if (status === 'ignored') return '已忽略';
  return '待审批';
}

/** 送审材料预览（owner 2026-11-30「审批里就能看到要裁决的文件」；doc/审阅工作台-spec.md
 *  §5 素材必带）：渲染统一走 DeliverableMaterial 紧凑态——md 直渲、图片（含 SVG）直显、
 *  html 预览/源码双视图、截断带标志、目录给文件数。读失败给出台账的兜底路径。 */
function RequestReviewPreview({ requirement, deliverable, refPath }: { requirement: string; deliverable: string; refPath?: string }) {
  const name = refPath ? (refPath.replaceAll('\\', '/').split('/').pop() || undefined) : undefined;
  return <DeliverablePreview requirementId={requirement} deliverableId={deliverable} size="card" name={name} />;
}

export function ApprovalCard({
  approval,
  busy,
  onDecide,
  open,
}: {
  approval: InboxButlerApproval;
  busy: boolean;
  onDecide: (id: string, decision: 'approve' | 'deny', always: boolean, projectId?: string | null, agent?: string | null, note?: string) => void;
  /** 原型（审批样式选型）：批阅台的卡文档默认展开。 */
  open?: boolean;
}) {
  const [always, setAlways] = useState(false);
  const [note, setNote] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);
  // 审阅工作台（doc/审阅工作台-spec.md）：点「审阅」进台阅读（大视图/多文件/聚焦），
  // 不再挑 kind——门控评审页降为台内次级入口，裁决按钮仍在卡上。记开台的审批单 id：
  // 批阅台换聚焦卡时台随卡关，不把上一份材料串到这一单上。
  const [benchFor, setBenchFor] = useState<string | null>(null);
  const bench = benchFor === approval.id;
  // 项目由管家按电话簿定了（Q10 撤选择器）：批准时原样随行，不在这里改。
  const projectId = approval.detail.project_id ?? null;
  // 卡上自带的引擎（管家按主人原话填的才有的话）：批准时原样随行；引擎全局配置在设置页。
  const agent = approval.detail.agent ?? null;
  const card = approval.detail.card ?? '';
  const noteId = `butler-ap-note-${approval.id}`;
  const reqId = approval.detail.requirement ?? '';
  const dlvId = approval.detail.deliverable ?? '';
  return (
    <article className="ib-butler-ap-card" data-action={approval.action}>
      <header className="ib-butler-ap-cardhead">
        {/* kind 图标化（spec §3 #12，纯 A）：图标为主，动作词在 title/aria（same 词表 ACTION_LABEL）。 */}
        <span className="ib-butler-ap-kind" role="img" aria-label={ACTION_LABEL[approval.action]} title={ACTION_LABEL[approval.action]} data-action={approval.action}>
          <ButlerActionIcon action={approval.action} size={13} />
        </span>
        <span className="ib-butler-ap-time">{timeOf(approval.requested_at)}</span>
      </header>
      <h3 className="ib-butler-ap-title">{approval.title}</h3>
      {approval.summary && <p className="ib-butler-ap-summary">{approval.summary}</p>}

      <dl className="ib-butler-ap-facts">
        {approval.detail.agent && <div><dt>agent</dt><dd>{approval.detail.agent}</dd></div>}
        {/* 项目是管家按电话簿定的（owner 2026-12-04 spec Q10：主人批的是卡的内容，不再选项目）。 */}
        {approval.detail.projects && approval.detail.projects.length > 0 && (
          <div><dt>项目</dt><dd>{approval.detail.projects.map((entry) => entry.name).join('、')}</dd></div>
        )}
        {!approval.detail.projects?.length && (approval.detail.project_name || approval.detail.project_id) && (
          <div><dt>项目</dt><dd>{approval.detail.project_name ?? approval.detail.project_id}</dd></div>
        )}
        {approval.detail.folder && <div><dt>文件夹</dt><dd>{approval.detail.folder}</dd></div>}
        {approval.detail.session && <div><dt>会话</dt><dd>{approval.detail.session}</dd></div>}
        {approval.detail.thread && <div><dt>线程</dt><dd>{approval.detail.thread}</dd></div>}
        {approval.detail.words && <div><dt>要说的话</dt><dd>{approval.detail.words}</dd></div>}
        {approval.detail.released !== undefined && <div><dt>释放会话</dt><dd>{approval.detail.released}</dd></div>}
      </dl>

      {approval.detail.contexts && approval.detail.contexts.length > 0 && (
        <div className="ib-butler-ap-ctx" aria-label="上下文">
          {approval.detail.contexts.map((context, index) => (
            <span key={`${context.kind}-${context.name}-${index}`} className="ib-butler-ap-chip">
              <Icon name={context.kind === 'link' ? 'book' : 'doc'} size={11} /> {context.name}
            </span>
          ))}
        </div>
      )}
      {approval.detail.warnings && approval.detail.warnings.length > 0 && (
        <p className="ib-butler-ap-warn">{approval.detail.warnings.join('；')}</p>
      )}
      {approval.action === 'request-review' && (
        <RequestReviewPreview requirement={reqId} deliverable={dlvId} refPath={approval.detail.ref} />
      )}
      {card && (
        <details className="ib-butler-ap-doc" open={open}>
          <summary>
            <span>查看完整需求卡</span>
            <span className="ib-butler-ap-doc-caret" aria-hidden="true">›</span>
          </summary>
          <div className="ib-butler-md" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(card) }} />
        </details>
      )}

      {/* 补充话术（owner 2026-11-27）：批准或拒绝都能写一句，随决定送到管家。 */}
      <div className="ib-butler-ap-decide">
        {reviewError && <p className="ib-butler-ap-warn" role="alert">{reviewError}</p>}
        <label className="ib-butler-ap-notelabel" htmlFor={noteId}>补充话术</label>
        <textarea
          id={noteId}
          className="ib-butler-ap-note"
          rows={2}
          dir="auto"
          placeholder="可选：说清理由、边界，或让管家下一步注意什么"
          value={note}
          disabled={busy}
          onChange={(event) => setNote(event.target.value)}
        />
        <div className="ib-butler-ap-actions">
          {approval.action === 'request-review' && (
            <button
              type="button"
              className="ib-butler-ap-review"
              disabled={busy}
              title="打开审阅工作台：大视图读材料，多文件逐个翻；去审阅在台内"
              onClick={() => setBenchFor(approval.id)}
            >
              <Icon name="doc" size={13} /> 审阅
            </button>
          )}
          {/* 裁决按钮（owner 2026-12-06 定案③）：文字保留 + 图标前缀——裁决词不依赖 hover。 */}
          <button type="button" className="ib-butler-ap-approve" disabled={busy} onClick={() => onDecide(approval.id, 'approve', always, approval.action === 'create-requirement' ? projectId || null : undefined, approval.action === 'create-requirement' ? agent : undefined, note)}>
            <Icon name="check" size={13} /> 批准
          </button>
          <button type="button" className="ib-butler-ap-deny" disabled={busy} onClick={() => onDecide(approval.id, 'deny', false, undefined, undefined, note)}>
            <Icon name="reply" size={13} /> 拒绝
          </button>
          <label className="ib-butler-ap-always">
            <input type="checkbox" checked={always} onChange={(event) => setAlways(event.target.checked)} disabled={busy} />
            以后直接允许
          </label>
        </div>
      </div>
      {/* 审阅工作台（spec §4）：全屏浮层，Esc/scrim/× 关；门控评审页是台内次级入口，
          走原 reviewDeliverable 路由（幂等/锁在服务端），裁决按钮仍在本卡上。 */}
      {bench && approval.action === 'request-review' && reqId && dlvId && (
        <ReviewWorkbench
          requirementId={reqId}
          deliverableId={dlvId}
          title={approval.title.replace(/^审阅：/, '') || approval.title}
          kindLabel={DELIVERABLE_KIND_LABELS[(approval.detail.kind ?? '') as DeliverableKind] ?? '材料'}
          refPath={approval.detail.ref ?? ''}
          onClose={() => setBenchFor(null)}
          onGateReview={() => {
            void reviewDeliverable(reqId, dlvId)
              .then((result) => {
                // WriteOutcome 判别联合：ok=true 时 answer={ok,doc,url}；ok=false 时 error 说明原因。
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
    </article>
  );
}

/** 抽屉「待批事项」（owner 2026-11-26：审批不再是页签，而是右侧抽屉）。
 * 样式选型（owner 2026-11-30，三方案原型实拍后拍板）：**A 批阅台**——左轨待批队列
 * （类型徽 + 标题 + 时间），右侧一张聚焦「批阅单」，卡文档直接摊开不再折叠。
 * （原型 B 对话流 / C 清单快批已按「被否即删」移除；截图存 scratch-apr-proto/。） */
export function ButlerApprovals({
  model,
  error,
  busy,
  onDecide,
  onRefresh,
}: {
  model: InboxButlerApprovalsModel | null;
  error: string | null;
  busy: string | null;
  onDecide: (id: string, decision: 'approve' | 'deny', always: boolean, projectId?: string | null, agent?: string | null, note?: string) => void;
  onRefresh: () => void;
}) {
  const pending = model?.approvals.pending ?? [];
  const decided = model?.approvals.decided ?? [];
  // 批阅台聚焦游标：数据刷新后夹回合法区间（批准一件后自动落到下一件）。
  const [at, setAt] = useState(0);
  const idx = pending.length === 0 ? 0 : Math.min(at, pending.length - 1);
  const current = pending[idx];

  return (
    <div className="ib-butler-approvals">
      <div className="ib-butler-ap-bar">
        <span className="ib-butler-ap-count">
          {model ? (pending.length > 0 ? `${pending.length} 件待批` : '没有待批的事') : '正在读审批…'}
        </span>
        <button type="button" className="ib-butler-ap-refresh" onClick={onRefresh} aria-label="刷新审批">
          <Icon name="restart" size={13} /> 刷新
        </button>
      </div>

      {error && <p className="ib-butler-ap-error" role="alert">{error}</p>}

      {!model ? (
        <div className="ib-butler-ap-empty">正在读审批…</div>
      ) : pending.length === 0 ? (
        <div className="ib-butler-ap-empty">没有待批的事。管家请求建卡、派活、归档或停止时会出现在这里。</div>
      ) : (
        <div className="ib-butler-ap-desk">
          <div className="ib-butler-ap-rail" role="tablist">
            {pending.map((a, i) => (
              <button key={a.id} type="button" role="tab" aria-selected={i === idx} className={`ib-butler-ap-railitem${i === idx ? ' on' : ''}`} onClick={() => setAt(i)} title={`${ACTION_LABEL[a.action]}：${a.title}`}>
                <span className="k" role="img" aria-label={ACTION_LABEL[a.action]}>
                  <ButlerActionIcon action={a.action} size={12} />
                </span>
                <b>{a.title}</b>
                <span className="t">{timeOf(a.requested_at)}</span>
              </button>
            ))}
          </div>
          <div className="ib-butler-ap-focus">
            {current && (
              <ApprovalCard
                approval={current}
                open
                busy={busy === current.id}
                onDecide={onDecide}
              />
            )}
          </div>
        </div>
      )}

      {decided.length > 0 && (
        <div className="ib-butler-ap-history">
          <div className="ib-butler-ap-hh">已决定 · 最近</div>
          {decided.slice(0, 8).map((approval) => (
            <div key={approval.id} className="ib-butler-ap-hist">
              <span className="ib-butler-ap-hist-title">{approval.title}</span>
              <span className={`ib-butler-ap-status is-${approval.status}`}>
                <ButlerVerdictIcon status={approval.status} size={11} />
                {statusLabel(approval.status)}
              </span>
              <span className="ib-butler-ap-hist-time">{timeOf(approval.decided_at ?? approval.requested_at)}</span>
              {approval.note && <span className="ib-butler-ap-hist-note">{approval.note}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * 抽屉「配置」（owner 2026-11-26「再加一个配置按钮…侧边栏里是授权开关」）：四类管家动作的
 * 授权模式。窄栏里改成一列（说明在上、分段开关在下），比横排更好读。
 */
export function ButlerAuthSettings({
  model,
  error,
  onMode,
}: {
  model: InboxButlerApprovalsModel | null;
  error: string | null;
  onMode: (action: 'create-requirement' | 'update-requirement' | 'launch-session' | 'stop-session' | 'set-stage' | 'annotate-deliverable' | 'register-project', mode: 'ask' | 'auto') => void;
}) {
  // 服务端 auto 表带全量键（含默认直接允许的动作，spec 管家电话簿 Q4/US 2），读表即得。
  const modeOf = (action: 'create-requirement' | 'update-requirement' | 'launch-session' | 'stop-session' | 'set-stage' | 'annotate-deliverable' | 'register-project'): 'ask' | 'auto' =>
    model?.auto[action] === true ? 'auto' : 'ask';
  return (
    <div className="ib-butler-config">
      <ButlerTokens />
      <EngineSettings />
      <section className="ib-butler-switch" aria-label="授权开关">
        <div className="ib-butler-switch-head">
          <b>授权开关</b>
          <span>每次审批 / 直接允许</span>
        </div>
        {([
          { action: 'create-requirement' as const, label: '建需求卡', hint: '管家整理好的卡，先给您看还是直接创建' },
          { action: 'update-requirement' as const, label: '改需求卡', hint: '按您的调整意见修改已有的卡（改后整卡过目）' },
          { action: 'launch-session' as const, label: '启动执行会话', hint: '从需求卡开一个执行会话（默认直接允许）' },
          { action: 'stop-session' as const, label: '停止会话', hint: '打断正在跑的回合' },
          { action: 'set-stage' as const, label: '推进阶段', hint: '管家按自己的判断推进阶段（默认直接允许）' },
          { action: 'annotate-deliverable' as const, label: '登记交付物', hint: '代为补录交付物，随后送审（默认直接允许）' },
          { action: 'register-project' as const, label: '登记项目', hint: '电话簿新户口，对话即登记（默认直接允许）' },
        ]).map(({ action, label, hint }) => {
          const mode = modeOf(action);
          return (
            <div key={action} className="ib-butler-switch-row">
              <span className="ib-butler-switch-name">
                {label}
                <small>{hint}</small>
              </span>
              <div className="ib-butler-seg" role="group" aria-label={`${label}授权模式`}>
                <button type="button" className={mode === 'ask' ? 'is-on' : ''} aria-pressed={mode === 'ask'} onClick={() => onMode(action, 'ask')}>
                  每次审批
                </button>
                <button type="button" className={mode === 'auto' ? 'is-on' : ''} aria-pressed={mode === 'auto'} onClick={() => onMode(action, 'auto')}>
                  直接允许
                </button>
              </div>
            </div>
          );
        })}
        <p className="ib-butler-switch-note">所有需要您点头的管家动作都在这里；批准后立刻执行，结果送回管家。</p>
      </section>
      {/* 催办节奏配置随 expecting 退役撤下（owner 2026-12-05 spec 管家回顾机制）：
          节奏由整板回顾（15 分钟）接管，不再按分钟机械催办。 */}
      <ButlerData />
      {error && <p className="ib-butler-ap-error" role="alert">{error}</p>}
    </div>
  );
}



/**
 * 催办节奏（owner 2026-11-29「闲置 20 分钟要做成配置」）：期望未达定时器的闲置阈值。
 * 存管家偏好文件，跨会话生效；改动即存。
 */
/** 会话引擎（owner 2026-12-04 spec 管家电话簿 US 6「在配置页统一切换」）：全局统一配置——
 *  新需求的执行会话用哪个引擎起，一个开关定全部，主人不再逐次选。切换立即生效并落行为轨迹。 */
export function EngineSettings() {
  const [engine, setEngine] = useState<'claude-code' | 'opencode' | null>(null);
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  useEffect(() => {
    void inboxApi.butlerEngine().then((answer) => setEngine(answer.engine)).catch(() => setEngine(null));
  }, []);
  const pick = (next: 'claude-code' | 'opencode') => {
    if (next === engine || busy) return;
    setBusy(true);
    void inboxApi
      .butlerEngineSave(next)
      .then((answer) => {
        setEngine(answer.engine);
        setSaveError(null);
      })
      .catch((cause: unknown) => setSaveError(cause instanceof Error ? cause.message : String(cause)))
      .finally(() => setBusy(false));
  };
  return (
    <section className="ib-butler-switch" aria-label="会话引擎">
      <div className="ib-butler-switch-head">
        <b>会话引擎</b>
        <span>需求的执行会话统一用哪个引擎起（全局，立即生效）</span>
      </div>
      <div className="ib-butler-switch-row">
        <span className="ib-butler-switch-name">
          引擎
          <small>换引擎后，已登记的项目重开会话取新号（旧号入史）</small>
        </span>
        <div className="ib-butler-seg" role="group" aria-label="会话引擎">
          <button type="button" className={engine === 'claude-code' ? 'is-on' : ''} aria-pressed={engine === 'claude-code'} disabled={busy} onClick={() => pick('claude-code')}>
            Claude Code
          </button>
          <button type="button" className={engine === 'opencode' ? 'is-on' : ''} aria-pressed={engine === 'opencode'} disabled={busy} onClick={() => pick('opencode')}>
            OpenCode
          </button>
        </div>
      </div>
      {saveError && (
        <p className="ib-butler-ap-error" role="alert">
          {saveError}
        </p>
      )}
    </section>
  );
}

