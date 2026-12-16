/**
 * 交付物文档预览（dev 2026-12-16，owner：「学一下 #thread=msg_…&file=att_… 这个页面怎么做的，
 * 签字台中的审批都用这种方式来做，审阅台只是放大，所有文档的预览都用 viewer」）。
 *
 * 与收件箱附件页（ThreadPane → AttachmentPane）**同一套查看器**：
 *  - 交付物 ref 在产出会话里已有附件（工作 Agent 交付时附在消息上）→ 直接嵌入
 *    `AttachmentPane`（ui `Viewer` 渲染 md/文本、`HtmlViewer` 渲染 html、代码高亮、
 *    图片查看，批注保存走附件批注同一通道）；
 *  - 没有附件但文件在线程项目里 → 走 `ReferencedFilePane`（同一套 Viewer/HtmlViewer，
 *    第一条批注自动把文件挂成该消息的附件）；
 *  - 链接 / 会话引用 / 目录型交付物 / 都解析不到 → 回退 `DeliverableMaterial` 的旧提示/目录路径。
 *
 * `size="card"` 是审批卡里的紧凑预览，`size="desk"` 是审阅台里放大版——同一个组件，
 * 只是容器高度不同（CSS `.ib-deliv-view[data-dlvmat=...]`）。
 */
import { useEffect, useMemo, useState } from 'react';
import { inboxAgentName, type InboxAnnotationRecord, type InboxAttachmentState, type InboxThread } from '@plannotator/core/inbox-types';
import { inboxApi, type AttachmentsModel } from '../api';
import { readRequirement } from '../requirements/api';
import { isFileComment } from '../attachments';
import { AttachmentPane } from './AttachmentPane';
import { DeliverableMaterial } from './DeliverableMaterial';
import { ReferencedFilePane } from './ReferencedFilePane';

const noop = () => {};

const norm = (path: string): string => path.replaceAll('\\', '/').replace(/\/+$/, '');

/** 交付物 ref 与附件路径是否同一份文件（绝对/相对都认；相对路径按结尾匹配）。 */
function samePath(attPath: string, ref: string): boolean {
  const a = norm(attPath);
  const r = norm(ref);
  if (a === r) return true;
  if (/^([a-zA-Z]:)?[\\/]/.test(ref)) return false;
  const clean = r.replace(/^\.\//, '');
  return a === clean || a.endsWith(`/${clean}`);
}

type Resolved =
  | { kind: 'pending' }
  | { kind: 'attachment'; attachment: InboxAttachmentState; thread: InboxThread; model: AttachmentsModel }
  | { kind: 'referenced'; threadId: string; messageId: string; path: string }
  | { kind: 'legacy' };

export interface DeliverablePreviewProps {
  requirementId: string;
  deliverableId: string;
  /** card = 审批卡紧凑预览；desk = 审阅台放大视图。 */
  size: 'card' | 'desk';
  /** 目录型交付物里选中的子文件（旧路径继续走 DeliverableMaterial 的分段读取）。 */
  file?: string;
  name?: string;
  sizeHint?: number;
  onClose?: () => void;
}

export function DeliverablePreview({ requirementId, deliverableId, size, file, name, sizeHint, onClose }: DeliverablePreviewProps) {
  const [resolved, setResolved] = useState<Resolved>({ kind: 'pending' });

  useEffect(() => {
    let alive = true;
    setResolved({ kind: 'pending' });
    if (file) {
      setResolved({ kind: 'legacy' });
      return;
    }
    (async () => {
      try {
        const page = await readRequirement(requirementId);
        if (!alive) return;
        const req = page?.requirement ?? null;
        const deliverable = req?.deliverables.find((entry) => entry.id === deliverableId) ?? null;
        const ref = deliverable?.ref?.trim() ?? '';
        if (!req || !ref || /^https?:\/\//i.test(ref)) {
          setResolved({ kind: 'legacy' });
          return;
        }
        const threadId = deliverable?.thread ?? req.threads.at(-1) ?? null;
        if (!threadId) {
          setResolved({ kind: 'legacy' });
          return;
        }
        const [threadModel, attachmentsModel] = await Promise.all([
          inboxApi.thread(threadId).catch(() => null),
          inboxApi.attachments(threadId).catch(() => null),
        ]);
        if (!alive) return;
        if (threadModel && attachmentsModel) {
          const all = [...(attachmentsModel.attachments ?? []), ...(attachmentsModel.inline_images ?? [])];
          const byId = new Map(all.map((entry) => [entry.id, entry]));
          // 同一路径可能有多次交付的附件：取线程里最新一条消息挂的那份。
          let chosen: InboxAttachmentState | null = null;
          for (const message of [...threadModel.thread.messages].reverse()) {
            for (const entry of message.attachments ?? []) {
              if (!samePath(entry.path, ref)) continue;
              chosen = byId.get(entry.id) ?? null;
              if (chosen) break;
            }
            if (chosen) break;
          }
          if (!chosen) chosen = [...all].reverse().find((entry) => samePath(entry.path, ref)) ?? null;
          if (chosen) {
            setResolved({ kind: 'attachment', attachment: chosen, thread: threadModel.thread, model: attachmentsModel });
            return;
          }
          // 没有附件：文件若在线程项目里，走引用文件查看器（同一套 Viewer；第一条评论自动挂附件）。
          const anchor = [...threadModel.thread.messages].reverse().find((message) => message.author.kind === 'agent') ?? threadModel.thread.messages.at(-1);
          if (anchor) {
            const probe = await inboxApi.referencedFile({ thread: threadId, message: anchor.id }, ref).catch(() => null);
            if (!alive) return;
            if (probe?.found) {
              setResolved({ kind: 'referenced', threadId, messageId: anchor.id, path: ref });
              return;
            }
          }
        }
        setResolved({ kind: 'legacy' });
      } catch {
        if (alive) setResolved({ kind: 'legacy' });
      }
    })();
    return () => {
      alive = false;
    };
  }, [requirementId, deliverableId, file]);

  if (resolved.kind === 'attachment') {
    return (
      <div className="ib-butler-ap-material ib-deliv-view" data-dlvmat={size}>
        <EmbeddedAttachment attachment={resolved.attachment} thread={resolved.thread} model={resolved.model} onClose={onClose} />
      </div>
    );
  }
  if (resolved.kind === 'referenced') {
    return (
      <div className="ib-butler-ap-material ib-deliv-view" data-dlvmat={size}>
        <EmbeddedReferenced threadId={resolved.threadId} messageId={resolved.messageId} path={resolved.path} onClose={onClose} />
      </div>
    );
  }
  if (resolved.kind === 'pending') {
    return (
      <div className="ib-butler-ap-material" data-dlvmat={size}>
        <p className="ib-butler-ap-material-hint">正在读材料…</p>
      </div>
    );
  }
  return <DeliverableMaterial requirementId={requirementId} deliverableId={deliverableId} size={size} {...(file ? { file } : {})} {...(name ? { name } : {})} {...(sizeHint !== undefined ? { sizeHint } : {})} />;
}

/** 内嵌附件查看器：与收件箱 #thread=…&file=att_… 的 AttachmentPane 同一个组件、同一批 Viewer。 */
function EmbeddedAttachment({ attachment, thread, model, onClose }: { attachment: InboxAttachmentState; thread: InboxThread; model: AttachmentsModel; onClose?: () => void }) {
  const [records, setRecords] = useState<InboxAnnotationRecord[]>(() => model.annotations ?? []);
  useEffect(() => {
    setRecords(model.annotations ?? []);
  }, [model]);
  const attachments = useMemo(() => [...(model.attachments ?? []), ...(model.inline_images ?? [])], [model]);
  const fileRecords = useMemo(() => records.filter(isFileComment), [records]);
  const root = thread.messages.find((message) => message.id === thread.thread_id) ?? thread.messages[0];
  const author = [...thread.messages].reverse().find((message) => message.author.kind === 'agent' && (message.author.host || message.author.name))?.author ?? root?.author;
  const agent = inboxAgentName(author);
  return (
    <div className="ib-deliv-attach">
      <AttachmentPane
        attachment={attachment}
        attachments={attachments}
        records={fileRecords}
        earlierRecords={model.earlier_annotations}
        agent={agent}
        projectName={thread.project.name}
        projectRoot={thread.project.root}
        repo={thread.project.repo ?? null}
        version="current"
        onVersion={noop}
        full={false}
        onToggleFull={noop}
        focusId={null}
        readOnly={false}
        onSaved={(record) =>
          setRecords((current) => {
            const at = current.findIndex((entry) => entry.id === record.id);
            if (at < 0) return [...current, record];
            const next = [...current];
            next[at] = record;
            return next;
          })
        }
        onRemoved={(id) => setRecords((current) => current.filter((entry) => entry.id !== id))}
        onOpenAt={noop}
        onClose={onClose ?? noop}
        strip={{ picks: 0, annotations: fileRecords.length, onWriteReply: noop }}
        onStep={noop}
        onOpenLinked={noop}
      />
    </div>
  );
}

/** 引用文件查看器（无附件时）：同一套 Viewer/HtmlViewer/CodeFileView，第一条批注自动挂成附件。 */
function EmbeddedReferenced({ threadId, messageId, path, onClose }: { threadId: string; messageId: string; path: string; onClose?: () => void }) {
  const [override, setOverride] = useState<{ messageId: string; path: string } | null>(null);
  return (
    <div className="ib-deliv-attach ib-deliv-ref">
      <ReferencedFilePane
        threadId={threadId}
        fileRef={{ messageId: override?.messageId ?? messageId, path: override?.path ?? path }}
        full={false}
        phone={false}
        onOpen={(ref) => setOverride({ messageId: ref.messageId, path: ref.path })}
        onClose={() => {
          if (override) setOverride(null);
          else onClose?.();
        }}
        onAttached={() => {}}
      />
    </div>
  );
}

