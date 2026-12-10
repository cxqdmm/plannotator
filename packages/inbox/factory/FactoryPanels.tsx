/**
 * 数字化工厂 · 功能面板（owner 2026-12-09「功能都要留着」→「画进去吧」的落地）:
 * 每个面板承载一个现有能力——台账档案/质检审批/交付物/工位会话直播/配电箱配置
 * 与检修/出货口与仓库/看门狗/全厂看板/厂长热线(对话)——全部走既有 API,
 * 现有管家页组件与路由一字未动。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { chatMarkdownHtml } from '@plannotator/ui/components/chat';
import { ButlerNoticeRail, type NoticeTurn } from '../components/ButlerNoticeRail';
import { inboxApi, type InboxButlerTraceEntry, type InboxDeliverableRef } from '../api';
import type { Usage } from './model';
import { annotateDeliverable, archiveRequirement, reviewDeliverable } from '../requirements/api';
import { RequirementSessions } from '../requirements/components/RequirementsPanel';
import { DELIVERABLE_KIND_LABELS, requirementStageLabel, type Deliverable, type Requirement } from '@plannotator/core/requirements-types';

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

/* ═══ 厂长热线（对话主线）═══ */

export function ChatPanel({
  turns, busy, onSend, onStop,
}: {
  turns: { role: 'you' | 'butler'; text: string }[];
  busy: boolean;
  onSend: (text: string, files: { name: string; mime: string; data: string }[]) => void;
  onStop: () => void;
}) {
  const [draft, setDraft] = useState('');
  const [files, setFiles] = useState<{ name: string; mime: string; data: string }[]>([]);
  const [expanded, setExpanded] = useState(false);
  const logRef = useRef<HTMLDivElement | null>(null);
  // 默认只渲染最近 10 条（owner 2026-12-09「打开别从顶滚到底」）;展开看全量。
  const earlier = Math.max(0, turns.length - 10);
  const visible = expanded ? turns : turns.slice(-10);
  // 每次开板、每条新消息、流式增量都钉在底部。
  useEffect(() => {
    const el = logRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [turns, expanded, busy]);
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
        {visible.map((turn, index) => (
          <div key={index} className={`fct-bubble ${turn.role === 'you' ? 'owner' : 'butler'}`}>
            {turn.text || (busy && index === visible.length - 1 ? <span className="fct-typing">工头正在说话…</span> : '')}
          </div>
        ))}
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
        <input
          value={draft}
          placeholder="对工头说…（Enter 发送）"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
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
  return (
    <>
      <span className="fct-fntag">承载：消息卡片栏（ButlerNoticeRail 原件——按需求分组/未读点/快捷回复/清除已读）</span>
      <p className="fct-fnnote">工头开口找你的事都在这：事件驱动的出卡片，主人问话走热线不走签。快捷回复带卡片摘要直接回。</p>
      <div className="fct-noticeswrap">
        <ButlerNoticeRail
          turns={turns}
          readIds={readIds}
          onMarkRead={onMarkRead}
          onQuickSend={onQuickSend}
          dismissedIds={dismissedIds}
          onDismissRead={onDismissRead}
        />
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

/* ═══ 工位（会话列表 + 直播入口）═══ */

export function StationPanel({
  station, threads, threadLabel, onOpenThread,
}: {
  station: string;
  threads: string[];
  threadLabel: (threadId: string) => string;
  onOpenThread: (threadId: string) => void;
}) {
  return (
    <>
      <span className="fct-fntag">承载：会话列表（RequirementSessions）+ 会话直播（EmbeddedThread）</span>
      <p className="fct-fnnote">{station}名下的执行会话——点「看直播」在本厂内打开工位监控（工坊同款终端流）。</p>
      {threads.length === 0 && <p className="fct-fnnote">这个工位现在没有在册工人。</p>}
      {threads.map((threadId) => (
        <div key={threadId} className="fct-mrow">
          <span className="grow">{threadLabel(threadId)}</span>
          <i className="fct-mbtn" role="button" tabIndex={0} onClick={() => onOpenThread(threadId)} onKeyDown={(e) => { if (e.key === 'Enter') onOpenThread(threadId); }}>看直播</i>
        </div>
      ))}
    </>
  );
}

/* ═══ 质检站 = ButlerApprovals 原件（在 FactoryApp 直接挂载）═══ */

/* ═══ 工单档案（台账 + 会话 + 交付物 + 入仓）═══ */

export function DossierPanel({
  req, requirement, rowsByThread, pnHost, hideArchivedSessions, onOpenThread, onArchive, onToast,
}: {
  req: string;
  requirement: Requirement | null;
  rowsByThread: Map<string, unknown>;
  pnHost: HTMLElement | null;
  hideArchivedSessions: boolean;
  onOpenThread: (threadId: string) => void;
  onArchive: (req: string) => void;
  onToast: (lead: string) => void;
}) {
  const [detail, setDetail] = useState<{ markdown: string; deliverables: InboxDeliverableRef[] } | null>(null);
  const [tab, setTab] = useState('__all');
  const [archiving, setArchiving] = useState(false);
  useEffect(() => {
    let alive = true;
    setDetail(null);
    setTab('__all');
    void inboxApi
      .butlerLedgerOf(req)
      .then((answer) => {
        if (alive && answer) setDetail({ markdown: answer.markdown, deliverables: answer.deliverables ?? [] });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [req]);
  const sections = useMemo(() => (detail ? splitSections(detail.markdown) : []), [detail]);
  const reviewDlv = (entry: InboxDeliverableRef) => {
    void annotateDeliverable(req, entry.id).then((outcome) => {
      if (!outcome.ok) {
        onToast(`审阅没能打开：${outcome.error ?? '未知原因'}`);
        return;
      }
      if (outcome.answer.url) window.open(outcome.answer.url, '_blank', 'noreferrer');
    }).catch((cause: unknown) => onToast(cause instanceof Error ? cause.message : String(cause)));
  };
  return (
    <>
      <span className="fct-fntag">承载：台账（ButlerLedger 分节/进展倒序）+ 会话 + 交付物 + 归档</span>
      <p className="fct-fnnote">这张工单的完整生产履历：进展<b>最新在最前</b>；交付物、会话、入仓操作都挂在档内。</p>
      <div className="fct-tabs">
        <span className={`fct-mtab${tab === '__all' ? ' on' : ''}`} onClick={() => setTab('__all')}>全部</span>
        {sections.map((section) => (
          <span key={section.title} className={`fct-mtab${tab === section.title ? ' on' : ''}`} onClick={() => setTab(section.title)}>{section.title}</span>
        ))}
      </div>
      {!detail && <p className="fct-fnnote">正在读档案…</p>}
      {detail && sections.length === 0 && <p className="fct-fnnote">这份档案还没有内容。</p>}
      {detail && sections.filter((section) => tab === '__all' || tab === section.title).map((section) => (
        <div key={section.title} className="fct-fnblock">
          <div className="fct-msec">{section.title}</div>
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
      <div className="fct-msec">交付物</div>
      {(detail?.deliverables ?? []).length === 0 && <p className="fct-fnnote">还没有交付物——执行会话交付后会出现在这里。</p>}
      {(detail?.deliverables ?? []).map((entry) => (
        <div key={entry.id} className="fct-mrow">
          <span className="grow">📦 {entry.title?.trim() || entry.ref.split(/[\\/]/).pop()} <small>· {DELIVERABLE_KIND_LABELS[entry.kind]}</small></span>
          <i className="fct-mbtn" role="button" tabIndex={0} onClick={() => reviewDlv(entry)} onKeyDown={(e) => { if (e.key === 'Enter') reviewDlv(entry); }}>审阅</i>
          <i
            className="fct-mbtn"
            role="button"
            tabIndex={0}
            onClick={() => { void inboxApi.butlerOpen(entry.ref, false, req); }}
            onKeyDown={(e) => { if (e.key === 'Enter') void inboxApi.butlerOpen(entry.ref, false, req); }}
          >
            打开
          </i>
        </div>
      ))}
      <div className="fct-msec">会话（工坊同款原件:状态/未读/归档过滤/去审阅）</div>
      {requirement ? (
        <RequirementSessions
          requirement={requirement}
          rowsByThread={rowsByThread}
          hideArchivedSessions={hideArchivedSessions}
          selectedThreadId={null}
          onSession={(threadId) => onOpenThread(threadId)}
          onReview={(reqId, dlvId) => {
            onToast('正在打开评审页…');
            void reviewDeliverable(reqId, dlvId).then((outcome) => {
              if (!outcome.ok) onToast(`审阅没能打开：${outcome.error ?? '未知原因'}`);
              else if (outcome.answer.url) window.open(outcome.answer.url, '_blank', 'noreferrer');
            });
          }}
          onToast={onToast as never}
          portal={pnHost}
        />
      ) : (
        <p className="fct-fnnote">需求读取中…</p>
      )}
      <div className="fct-mrow">
        <span className="grow">这单做完了？入仓释放全部会话，名下待批单随之作废（可随时恢复）。</span>
        <i
          className="fct-mbtn a"
          role="button"
          tabIndex={0}
          style={{ opacity: archiving ? 0.5 : 1 }}
          onClick={() => {
            if (archiving) return;
            setArchiving(true);
            void archiveRequirement(req).finally(() => {
              setArchiving(false);
              onArchive(req);
            });
          }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !archiving) { setArchiving(true); void archiveRequirement(req).finally(() => { setArchiving(false); onArchive(req); }); } }}
        >
          入仓（归档）
        </i>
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

export function ShipPanel({
  done, archived, onDossier,
}: {
  done: { req: string; title: string; stage: string }[];
  archived: { req: string; title: string; stage: string }[];
  onDossier: (req: string) => void;
}) {
  return (
    <>
      <span className="fct-fntag">承载：需求列表三视图（进行中=装配线 / 已完成=出货口 / 已归档=仓库）</span>
      <div className="fct-msec">出货口 · 已完成（{done.length}）</div>
      {done.length === 0 && <p className="fct-fnnote">出货口空着。</p>}
      {done.map((row) => (
        <div key={row.req} className="fct-mrow">
          <span className="grow">{row.title} <small>· {requirementStageLabel(row.stage as never)}</small></span>
          <i className="fct-mbtn" role="button" tabIndex={0} onClick={() => onDossier(row.req)} onKeyDown={(e) => { if (e.key === 'Enter') onDossier(row.req); }}>档案</i>
        </div>
      ))}
      <div className="fct-msec">仓库 · 已归档（{archived.length}）</div>
      {archived.length === 0 && <p className="fct-fnnote">仓库空着。</p>}
      {archived.map((row) => (
        <div key={row.req} className="fct-mrow" style={{ opacity: 0.65 }}>
          <span className="grow">{row.title}</span>
          <i className="fct-mbtn" role="button" tabIndex={0} onClick={() => onDossier(row.req)} onKeyDown={(e) => { if (e.key === 'Enter') onDossier(row.req); }}>档案</i>
        </div>
      ))}
      <p className="fct-fnnote">恢复入仓的工单回到线上：在管家页的需求卡里操作（工厂只看不碰私权）。</p>
    </>
  );
}

/* ═══ 投递看门狗 ═══ */

export function WatchdogPanel({ entries }: { entries: InboxButlerTraceEntry[] }) {
  const hits = entries.filter((entry) => entry.summary.includes('未开工') || entry.subtype === 'delivery.unstarted');
  return (
    <>
      <span className="fct-fntag">承载：投递看门狗（DELIVERY_WATCH_MS = 5 分钟）</span>
      <p className="fct-fnnote">工单派给工人后 <b>5 分钟没开机</b>，工头自动递卡上报——工厂里不允许有悄悄停了的机器。</p>
      {hits.length === 0 && <p className="fct-fnnote">巡线正常：没有超时的派单。</p>}
      <div className="fct-tl">
        {hits.slice(0, 12).map((entry) => (
          <p key={entry.id}><span className="tm">{timeWord(entry.at)}</span>{entry.summary}</p>
        ))}
      </div>
    </>
  );
}

/* ═══ 事件电报（全量轨迹，看门狗超时的条目标红）═══ */

export function TracePanel({ entries }: { entries: InboxButlerTraceEntry[] }) {
  const hits = entries.filter((entry) => entry.summary.includes('未开工') || entry.subtype === 'delivery.unstarted');
  const hot = new Set(hits.map((entry) => entry.id));
  return (
    <>
      <span className="fct-fntag">承载：行为轨迹（butlerTrace）——事件入账 / 唤醒 / 开口 / 动作 / 熔断，最新在最前</span>
      <p className="fct-fnnote">工头在厂里做的每件事都发一封电报。看门狗超时的条目标成橙色。</p>
      <div className="fct-tl">
        {entries.slice().reverse().slice(0, 80).map((entry) => (
          <p key={entry.id} className={hot.has(entry.id) ? 'hot' : ''}><span className="tm">{timeWord(entry.at)}</span>{entry.summary}</p>
        ))}
        {entries.length === 0 && <p><span className="tm">—</span>还没有电报。</p>}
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
