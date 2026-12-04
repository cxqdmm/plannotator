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
import { inboxApi, type InboxButlerApproval, type InboxButlerApprovalsModel } from '../api';
import { Icon } from '../icons';
import { RequirementProjectPicker, type RequirementProjectChoice } from '../requirements/components/RequirementProjectPicker';
import { deliverableContent, reviewDeliverable } from '../requirements/api';
import { ButlerData } from './ButlerData';

const ACTION_LABEL: Record<InboxButlerApproval['action'], string> = {
  'create-requirement': '建需求卡',
  'update-requirement': '改需求卡',
  'launch-session': '启动执行会话',
  'annotate-deliverable': '登记交付物',
  'request-review': '送审',
  'archive-requirement': '归档需求',
  'stop-session': '停止会话',
  'set-stage': '推进阶段',
};

function timeOf(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function statusLabel(status: InboxButlerApproval['status']): string {
  if (status === 'approved') return '已批准';
  if (status === 'denied') return '已拒绝';
  if (status === 'failed') return '执行失败';
  return '待审批';
}

/** 送审材料预览（owner 2026-11-30「审批里就能看到要裁决的文件」）：markdown 直渲，
 *  图片（含 SVG）直显，其他二进制提示去工坊看。读失败给出台账的兜底路径。 */
function RequestReviewPreview({ requirement, deliverable }: { requirement: string; deliverable: string }) {
  const [text, setText] = useState<string | null>(null);
  const [image, setImage] = useState<string | null>(null);
  const [hint, setHint] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    setText(null);
    setImage(null);
    setHint('正在读材料…');
    deliverableContent(requirement, deliverable)
      .then((answer) => {
        if (!alive) return;
        const a = answer as { text?: string; image?: string; binary?: boolean; error?: string };
        if (a.error) setHint('材料读不到（文件可能被移动）；请到工坊需求卡查看。');
        else if (a.image) setImage(a.image);
        else if (a.text) setText(a.text);
        else setHint('这份材料无法在审批里预览；请到工坊需求卡查看。');
      })
      .catch(() => {
        if (alive) setHint('材料读不到；请到工坊需求卡查看。');
      });
    return () => {
      alive = false;
    };
  }, [requirement, deliverable]);

  return (
    <div className="ib-butler-ap-material">
      {image ? (
        <img className="ib-butler-ap-material-img" src={image} alt="送审材料预览" />
      ) : text !== null ? (
        <div className="ib-butler-md ib-butler-ap-material-md" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(text) }} />
      ) : (
        <p className="ib-butler-ap-material-hint">{hint ?? '正在读材料…'}</p>
      )}
    </div>
  );
}

function ApprovalCard({
  approval,
  busy,
  projects,
  onProjectsChanged,
  onDecide,
  open,
}: {
  approval: InboxButlerApproval;
  busy: boolean;
  projects: RequirementProjectChoice[];
  onProjectsChanged: (projects: RequirementProjectChoice[]) => void;
  onDecide: (id: string, decision: 'approve' | 'deny', always: boolean, projectId?: string | null, agent?: string | null, note?: string) => void;
  /** 原型（审批样式选型）：批阅台的卡文档默认展开。 */
  open?: boolean;
}) {
  const [always, setAlways] = useState(false);
  const [note, setNote] = useState('');
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [projectId, setProjectId] = useState(approval.detail.project_id ?? '');
  // 卡上自带的引擎（管家按主人原话填的才有的话）：批准时原样随行；引擎全局配置在设置页。
  const agent = approval.detail.agent ?? null;
  const card = approval.detail.card ?? '';
  const selectedProject = projects.find((project) => project.id === projectId)
    ?? (projectId && approval.detail.project_id === projectId
      ? { id: projectId, name: approval.detail.project_name ?? projectId, root: approval.detail.project_root ?? '' }
      : null);
  const noteId = `butler-ap-note-${approval.id}`;
  return (
    <article className="ib-butler-ap-card" data-action={approval.action}>
      <header className="ib-butler-ap-cardhead">
        <span className="ib-butler-ap-kind">
          <i aria-hidden="true" />
          {ACTION_LABEL[approval.action]}
        </span>
        <span className="ib-butler-ap-time">{timeOf(approval.requested_at)}</span>
      </header>
      <h3 className="ib-butler-ap-title">{approval.title}</h3>
      {approval.summary && <p className="ib-butler-ap-summary">{approval.summary}</p>}

      <dl className="ib-butler-ap-facts">
        {approval.detail.agent && <div><dt>agent</dt><dd>{approval.detail.agent}</dd></div>}
        {(approval.detail.project_name || approval.detail.project_id) && <div><dt>项目</dt><dd>{approval.detail.project_name ?? approval.detail.project_id}</dd></div>}
        {approval.detail.folder && <div><dt>文件夹</dt><dd>{approval.detail.folder}</dd></div>}
        {approval.detail.session && <div><dt>会话</dt><dd>{approval.detail.session}</dd></div>}
        {approval.detail.thread && <div><dt>线程</dt><dd>{approval.detail.thread}</dd></div>}
        {approval.detail.words && <div><dt>要说的话</dt><dd>{approval.detail.words}</dd></div>}
        {approval.detail.released !== undefined && <div><dt>释放会话</dt><dd>{approval.detail.released}</dd></div>}
      </dl>

      {approval.action === 'create-requirement' && (
        <div className="ib-butler-ap-pickers">
          <RequirementProjectPicker
            projects={projects}
            selected={selectedProject}
            onPick={(project) => setProjectId(project?.id ?? '')}
            onProjectsChanged={onProjectsChanged}
          />
        </div>
      )}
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
        <RequestReviewPreview requirement={approval.detail.requirement ?? ''} deliverable={approval.detail.deliverable ?? ''} />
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
              title="打开门控评审页（annotator）：逐条批注后在页面里提交批准/退回，这张审批单会自动销账"
              onClick={() => {
                void reviewDeliverable(approval.detail.requirement ?? '', approval.detail.deliverable ?? '')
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
            >
              <Icon name="doc" size={13} /> 审阅
            </button>
          )}
          <button type="button" className="ib-butler-ap-approve" disabled={busy} onClick={() => onDecide(approval.id, 'approve', always, approval.action === 'create-requirement' ? projectId || null : undefined, approval.action === 'create-requirement' ? agent : undefined, note)}>
            批准
          </button>
          <button type="button" className="ib-butler-ap-deny" disabled={busy} onClick={() => onDecide(approval.id, 'deny', false, undefined, undefined, note)}>
            拒绝
          </button>
          <label className="ib-butler-ap-always">
            <input type="checkbox" checked={always} onChange={(event) => setAlways(event.target.checked)} disabled={busy} />
            以后直接允许
          </label>
        </div>
      </div>
    </article>
  );
}

/** 抽屉「待批事项」（owner 2026-11-26：审批不再是页签，而是右侧抽屉）。
 * 样式选型（owner 2026-11-30，三方案原型实拍后拍板）：**A 批阅台**——左轨待批队列
 * （类型徽 + 标题 + 时间），右侧一张聚焦「批阅单」，卡文档直接摊开不再折叠。
 * （原型 B 对话流 / C 清单快批已按「被否即删」移除；截图存 scratch-apr-proto/。） */
export function ButlerApprovals({
  model,
  projects,
  onProjectsChanged,
  error,
  busy,
  onDecide,
  onRefresh,
}: {
  model: InboxButlerApprovalsModel | null;
  error: string | null;
  /** The approval being decided now, or null. */
  projects: RequirementProjectChoice[];
  /** A folder became (or was found as) a project in the card's picker: keep it for the other cards. */
  onProjectsChanged: (projects: RequirementProjectChoice[]) => void;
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
              <button key={a.id} type="button" role="tab" aria-selected={i === idx} className={`ib-butler-ap-railitem${i === idx ? ' on' : ''}`} onClick={() => setAt(i)}>
                <span className="k">{ACTION_LABEL[a.action]}</span>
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
                projects={projects}
                onProjectsChanged={onProjectsChanged}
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
              <span className={`ib-butler-ap-status is-${approval.status}`}>{statusLabel(approval.status)}</span>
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
  onMode: (action: 'create-requirement' | 'update-requirement' | 'launch-session' | 'archive-requirement' | 'stop-session' | 'set-stage', mode: 'ask' | 'auto') => void;
}) {
  // set-stage 服务端默认"直接允许"（spec 管家工作流 §8）：auto 表里没有它时也显示 auto。
  const modeOf = (action: 'create-requirement' | 'update-requirement' | 'launch-session' | 'archive-requirement' | 'stop-session' | 'set-stage'): 'ask' | 'auto' =>
    action === 'set-stage' ? (model?.auto[action] === false ? 'ask' : 'auto') : (model?.auto[action] === true ? 'auto' : 'ask');
  return (
    <div className="ib-butler-config">
      <EngineSettings />
      <section className="ib-butler-switch" aria-label="授权开关">
        <div className="ib-butler-switch-head">
          <b>授权开关</b>
          <span>每次审批 / 直接允许</span>
        </div>
        {([
          { action: 'create-requirement' as const, label: '建需求卡', hint: '管家整理好的卡，先给您看还是直接创建' },
          { action: 'update-requirement' as const, label: '改需求卡', hint: '按您的调整意见修改已有的卡（改后整卡过目）' },
          { action: 'launch-session' as const, label: '启动执行会话', hint: '从需求卡开一个执行会话' },
          { action: 'archive-requirement' as const, label: '归档需求', hint: '退场并释放全部会话' },
          { action: 'stop-session' as const, label: '停止会话', hint: '打断正在跑的回合' },
          { action: 'set-stage' as const, label: '推进阶段', hint: '验收通过后的机械推进（默认直接允许）' },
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
      <ExpectingConfig />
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

export function ExpectingConfig() {
  const fields = [
    { key: 'idleMinutes' as const, label: '闲置阈值', hint: '会话闲置超过这么多分钟，管家去催（1–720）' },
    { key: 'cooldownMinutes' as const, label: '催办冷却', hint: '两次催办的最小间隔分钟（1–720）' },
    { key: 'maxNags' as const, label: '最多催办', hint: '超过这次数升级给主人（1–10）' },
    { key: 'everyMinutes' as const, label: '检查间隔', hint: '多久检查一次期望是否达成（1–60）' },
  ];
  const [values, setValues] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void inboxApi.butlerExpectingConfig().then((answer) => {
      setValues({
        idleMinutes: String(answer.idleMinutes),
        cooldownMinutes: String(answer.cooldownMinutes),
        maxNags: String(answer.maxNags),
        everyMinutes: String(answer.everyMinutes),
      });
    }).catch(() => {});
  }, []);

  const save = () => {
    const num = (k: string, fallback: number) => {
      const parsed = Number.parseInt(values[k] ?? '', 10);
      return Number.isFinite(parsed) ? parsed : fallback;
    };
    void inboxApi
      .butlerExpectingConfigSave({
        idleMinutes: num('idleMinutes', 20),
        cooldownMinutes: num('cooldownMinutes', 20),
        maxNags: num('maxNags', 2),
        everyMinutes: num('everyMinutes', 1),
      })
      .then(() => {
        setSaved(true);
        setTimeout(() => setSaved(false), 1600);
      });
  };

  return (
    <div className="ib-butler-switch" aria-label="催办节奏">
      <div className="ib-butler-switch-head">
        <b>催办节奏</b>
        <span>期望未达定时器的四档阈值</span>
      </div>
      {fields.map(({ key, label, hint }) => (
        <div key={key} className="ib-butler-switch-row">
          <span className="ib-butler-switch-name">
            {label}
            <small>{hint}</small>
          </span>
          <div className="ib-blp-pacing">
            <input
              type="number"
              value={values[key] ?? ''}
              onChange={(event) => setValues((current) => ({ ...current, [key]: event.target.value }))}
              aria-label={label}
            />
            <span>分钟</span>
          </div>
        </div>
      ))}
      <div className="ib-butler-switch-row">
        <button type="button" className="ib-blp-pacing-save" onClick={save} disabled={saved}>
          {saved ? '已保存' : '保存节奏'}
        </button>
      </div>
    </div>
  );
}
