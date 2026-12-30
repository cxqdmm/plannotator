/**
 * 个性化面板弹框的内容（owner 2026-12-31「面板加标注功能，用 plannotator 已有的标注，
 * 评论后一键反馈给管家」）：
 *
 *   - 面板 HTML 不再裸 iframe：用 @plannotator/ui 的 HtmlViewer 渲染（和收件箱附件同一套
 *     标注能力——选中文字评论 + 点选元素 pinpoint + 高亮编号 + 评论栏），并经过 Inbox 的
 *     /api/inbox/pages 伺服（页面自带脚本/外链图片都能跑，和附件页一致）；
 *   - 工具栏：标注 / 浏览切换 + 批注计数 + 「反馈给管家」一键发送（把所有批注整理成一条
 *     热线消息交给管家重做面板）；
 *   - 右侧评论栏复用 ui 的 AnnotationPanel（选中跳转、删除、编辑）。
 */
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { HtmlViewer } from '@plannotator/ui/components/html-viewer';
import { AnnotationPanel } from '@plannotator/ui/components/AnnotationPanel';
import type { Annotation, Block } from '@plannotator/ui/types';
import { inboxApi } from '../api';
import { inboxUrl } from '../inboxUrl';

/** 工厂面板不是 markdown 文档：没有 blocks（同收件箱 HTML 附件：blocks = []）。 */
const NO_BLOCKS: Block[] = [];

/** HtmlViewer 伺服帧：把（带标注桥的）文档交给 Inbox 的页面缓存，返回可被同源 iframe 加载的 URL。 */
async function panelFrameUrl(document: string): Promise<string | null> {
  const answer = await inboxApi.page(document);
  return typeof answer.url === 'string' && answer.url.startsWith(inboxUrl('/pages/')) ? answer.url : null;
}

/** 一条面板批注 → 给管家看的文字（文本引述优先，元素定位兜底）。 */
function annotationLine(annotation: Annotation, index: number): string {
  const comment = (annotation.text ?? '').replace(/\s+/g, ' ').trim();
  const quote = (annotation.originalText ?? '').replace(/\s+/g, ' ').trim();
  const ctx = annotation.elementContext;
  let where = '';
  if (quote) where = `「${quote.length > 80 ? `${quote.slice(0, 80)}…` : quote}」`;
  else if (ctx) {
    const attrs = [ctx.id ? `#${ctx.id}` : '', ctx.classes && ctx.classes.length > 0 ? `.${ctx.classes[0]}` : ''].join('');
    const name = ctx.name ? ` ${ctx.name}` : ctx.text ? ` ${ctx.text.slice(0, 40)}` : '';
    where = `<${ctx.tag}${attrs}>${name}`;
  }
  return `${index + 1}. ${where ? `${where}：` : ''}${comment || '（无文字）'}`;
}

/** 把当前全部批注整理成一条给管家的热线消息。 */
export function panelFeedbackText(title: string, annotations: readonly Annotation[]): string {
  const lines = annotations.map((annotation, index) => annotationLine(annotation, index));
  return `【面板批注】《${title}》的个性化面板收到 ${annotations.length} 条批注，请按批注修改并重做面板（数据按最新实况重取）：\n${lines.join('\n')}`;
}

export function PanelDialog({
  requirement,
  title,
  onFeedback,
  onToast,
}: {
  requirement: string;
  /** 需求标题（反馈消息里带上，管家一眼知道是哪张卡）。 */
  title: string;
  /** 一键反馈：把整理好的批注文字交给工厂发一条热线消息给管家。 */
  onFeedback: (text: string) => void;
  onToast: (lead: string) => void;
}) {
  const [html, setHtml] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [annotations, setAnnotations] = useState<Annotation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [annotating, setAnnotating] = useState(false);
  /** 弹框 header 右侧的槽位（标注切换 / 批注数 / 反馈给管家都放 header 上，省空间——owner 2026-12-31）。 */
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  useEffect(() => {
    setHeaderSlot(document.querySelector<HTMLElement>('[data-fct-panelhead]'));
  }, []);

  useEffect(() => {
    let alive = true;
    setHtml(null);
    setLoadError(null);
    setAnnotations([]);
    setSelectedId(null);
    setAnnotating(false);
    void fetch(`/api/requirements/${encodeURIComponent(requirement)}/panel`, { cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw new Error(`面板没读出来（${response.status}）`);
        return response.text();
      })
      .then((text) => {
        if (alive) setHtml(text);
      })
      .catch((cause: unknown) => {
        if (alive) setLoadError(cause instanceof Error ? cause.message : String(cause));
      });
    return () => {
      alive = false;
    };
  }, [requirement]);

  const sendFeedback = () => {
    if (annotations.length === 0) return;
    const count = annotations.length;
    onFeedback(panelFeedbackText(title, annotations));
    setAnnotations([]);
    setSelectedId(null);
    setAnnotating(false);
    onToast(`已把 ${count} 条批注发给管家`);
  };

  const headerControls = (
    <>
      <button
        type="button"
        className={`fct-panelmode${annotating ? ' on' : ''}`}
        aria-pressed={annotating}
        onClick={() => setAnnotating((value) => !value)}
        title="标注模式：点元素或选文字写评论，右侧会出现批注栏；再点回到浏览（可直接操作面板按钮）"
      >
        {annotating ? '标注中' : '标注'}
      </button>
      <span className="fct-panelcount">{annotations.length} 条批注</span>
      <button
        type="button"
        className="fct-panelsend"
        disabled={annotations.length === 0}
        onClick={sendFeedback}
        title="把所有批注整理成一条消息发给管家，让它按批注重做面板"
      >
        反馈给管家{annotations.length > 0 ? `（${annotations.length}）` : ''}
      </button>
    </>
  );

  return (
    <div className="fct-panelwrap">
      {headerSlot && createPortal(headerControls, headerSlot)}
      <div className="fct-panellayout">
        <div className="fct-panelhost">
          {loadError ? (
            <p className="fct-panelerr" role="alert">{loadError}</p>
          ) : !html ? (
            <p className="fct-panelerr" aria-busy="true">读取面板中…</p>
          ) : (
            <HtmlViewer
              rawHtml={html}
              frameUrl={panelFrameUrl}
              title={`个性化面板 · ${title}`}
              annotations={annotations}
              onAddAnnotation={(annotation) => setAnnotations((current) => [...current, annotation])}
              onSelectAnnotation={setSelectedId}
              selectedAnnotationId={selectedId}
              mode="selection"
              inputMethod="pinpoint"
              annotateModeActive={annotating}
              onAnnotateModeExit={() => setAnnotating(false)}
              onAnnotateModeToggle={() => setAnnotating((value) => !value)}
              fullViewport
              hideControls
            />
          )}
        </div>
        {/* 批注栏只在标注模式出现（owner 2026-12-31）：平时面板吃满整行，进标注模式才裂出右栏。 */}
        {annotating && (
          <aside className="fct-panelside" aria-label="面板批注">
            <AnnotationPanel
              isOpen
              presentation="embedded"
              annotations={annotations}
              blocks={NO_BLOCKS}
              onSelect={setSelectedId}
              onDelete={(id) => {
                setAnnotations((current) => current.filter((annotation) => annotation.id !== id));
                setSelectedId((current) => (current === id ? null : current));
              }}
              onEdit={(id, updates) =>
                setAnnotations((current) => current.map((annotation) => (annotation.id === id ? { ...annotation, ...updates } : annotation)))
              }
              selectedId={selectedId}
              emptyHint="选中面板里的文字或点选元素后写评论，再一键反馈给管家"
            />
          </aside>
        )}
      </div>
    </div>
  );
}
