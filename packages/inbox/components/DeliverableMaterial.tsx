/**
 * 交付物素材渲染（doc/审阅工作台-spec.md §3）：审批卡预览（card）与审阅工作台（desk）
 * 共用的一套读法与画法——同一份材料卡上是紧凑预览（服务端 200KB 档 + 截断标志），
 * 进台是大视图（full 档，超 1MB 分段懒加载，滚到底自动续）。
 *
 * - md/markdown：chatMarkdownHtml（同聊天/审批卡的净化 HTML，无类名）；其他文本等宽 pre。
 * - html：双视图——预览 sandbox="" iframe + 注入 CSP（零脚本零网络，交付 HTML 里的远程
 *   图/远程 CSS 一并掐断），源码等宽分段；不用 ui 的 HtmlViewer（批注视图带 allow-scripts）。
 * - 图片（含 SVG）：data URI 直显；目录 ref：卡上文件数提示（台内由 ReviewWorkbench 驱动）；
 *   链接/会话引用/二进制：指引文案，不假装能读。
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { chatMarkdownHtml } from '@plannotator/ui/components/chat';
import { deliverableContent, deliverableFiles, type DeliverableContent } from '../requirements/api';

/** ≤1MB 整篇直读直渲（spec 大文件阈值定案）；更大的走分段懒加载。调参改这一处。 */
export const INLINE_LIMIT = 1024 * 1024;

/** 按文件名分用途（md 走 markdown 渲染，其余文本等宽；html 由服务端 html 标志定）。 */
export function fileKindOf(name: string): 'md' | 'text' | 'html' | 'image' | 'binary' {
  const lower = name.toLowerCase();
  if (/\.(md|markdown)$/.test(lower)) return 'md';
  if (/\.(html?|htm)$/.test(lower)) return 'html';
  if (/\.(png|jpe?g|gif|webp|svg)$/.test(lower)) return 'image';
  if (/\.(md|markdown|txt|csv|json|log|ya?ml|toml|html?|htm)$/.test(lower) || !/\.[a-z0-9]{1,8}$/.test(lower)) return 'text';
  return 'binary';
}

type Loaded =
  | { kind: 'text'; segments: string[]; html: boolean; md: boolean; nextFrom: number | null; eof: boolean; total: number; ceiling: boolean }
  | { kind: 'image'; src: string; truncated: boolean; totalBytes: number | null }
  | { kind: 'binary' }
  | { kind: 'dir'; count: number; names: string[]; overflow: boolean }
  | { kind: 'session' }
  | { kind: 'link'; url: string }
  | { kind: 'error'; message: string };

const fmt = (n: number): string => (n >= 10000 ? `${(n / 10000).toFixed(1)} 万` : String(n));
const fmtBytes = (n: number): string => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** html 预览的 srcdoc：注入 CSP（default-src 'none'，只留内联样式与 data/blob 图），
 *  脚本面与网络面双双为零；字符集显式 utf-8（截断的中文不至于乱码）。 */
function cspSrcdoc(html: string): string {
  const meta = '<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\' data:; img-src data: blob:;">';
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => `${m}${meta}`);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => `${m}<head>${meta}</head>`);
  return `<!doctype html><html><head>${meta}</head><body>${html}</body></html>`;
}

export function DeliverableMaterial({
  requirementId,
  deliverableId,
  size,
  file,
  name,
  sizeHint,
}: {
  requirementId: string;
  deliverableId: string;
  /** card = 审批卡紧凑预览（200KB 档）；desk = 工作台大视图（full 档 + 懒加载）。 */
  size: 'card' | 'desk';
  /** 目录型交付物里点名的子文件（相对路径）。不传 = 读 ref 本体。 */
  file?: string;
  /** 文件名（决定 md 渲染还是等宽；卡上取 ref 尾段，台内取文件栏条目）。 */
  name?: string;
  /** 文件字节量（文件栏带来）：>1MB 才走分段，≤1MB 一把读全。 */
  sizeHint?: number;
}) {
  const [state, setState] = useState<Loaded | null>(null);
  const [view, setView] = useState<'preview' | 'source'>('preview');
  const [loadingMore, setLoadingMore] = useState(false);
  const stateRef = useRef<Loaded | null>(null);
  stateRef.current = state;
  const moreRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let alive = true;
    setView('preview');
    setLoadingMore(false);
    setState(null);
    const desk = size === 'desk';
    // 分段读的条件：台内 + 已知超阈值。第一次就带 from=0 走分段路；其余一把读全。
    const segmented = desk && sizeHint !== undefined && sizeHint > INLINE_LIMIT;
    const run = async (): Promise<void> => {
      // 卡上不知道 ref 是不是目录：先按内容读，服务端 is_directory 再转 /files 列个数。
      if (!desk && !file) {
        const first = await deliverableContent(requirementId, deliverableId);
        if (!alive) return;
        const err = first as { error?: string; code?: string };
        if (err.error && err.code === 'is_directory') {
          const list = await deliverableFiles(requirementId, deliverableId);
          if (!alive) return;
          if ('error' in list) setState({ kind: 'error', message: '材料读不到；请到工坊需求卡查看。' });
          else if ('files' in list) setState({ kind: 'dir', count: list.files.filter((f) => !f.dir).length, names: list.files.slice(0, 4).map((f) => f.name), overflow: list.truncated === true });
          else setState({ kind: 'error', message: '材料读不到；请到工坊需求卡查看。' });
        } else {
          setState(materialOf(first, name));
        }
        return;
      }
      const answer = await deliverableContent(requirementId, deliverableId, {
        ...(file ? { file } : {}),
        ...(desk ? { full: true } : {}),
        ...(segmented ? { from: 0 } : {}),
      });
      if (!alive) return;
      setState(materialOf(answer, name));
    };
    void run().catch(() => {
      if (alive) setState({ kind: 'error', message: '材料读不到；请到工坊需求卡查看。' });
    });
    return () => {
      alive = false;
    };
    // sizeHint 变化意味着换文件，file/name 同理：整组作依赖。
  }, [requirementId, deliverableId, size, file, name, sizeHint]);

  // 懒加载续段（台内分段态）：哨兵进入视口（提前 400px）就取下一段，行边界切段直接 append。
  useEffect(() => {
    if (size !== 'desk' || !moreRef.current) return;
    const el = moreRef.current;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting) || loadingMore) return;
        const now = stateRef.current;
        if (!now || now.kind !== 'text' || now.eof || now.nextFrom === null) return;
        setLoadingMore(true);
        void deliverableContent(requirementId, deliverableId, {
          ...(file ? { file } : {}),
          full: true,
          from: now.nextFrom,
        })
          .then((answer) => {
            const piece = materialOf(answer, name);
            const prev = stateRef.current;
            if (piece.kind === 'text' && prev && prev.kind === 'text') {
              setState({ ...piece, segments: [...prev.segments, ...piece.segments] });
            } else if (piece.kind !== 'error') {
              setState(piece);
            } else if (prev && prev.kind === 'text') {
              // 这一段读坏了：已读的内容原地保留，停止续页（不再反复打转）。
              setState({ ...prev, nextFrom: null, eof: true });
            }
          })
          .catch(() => {
            const prev = stateRef.current;
            if (prev && prev.kind === 'text') setState({ ...prev, nextFrom: null, eof: true });
          })
          .finally(() => setLoadingMore(false));
      },
      { rootMargin: '400px' },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [requirementId, deliverableId, file, name, size, loadingMore, state]);

  const body = useMemo((): ReactNode => {
    if (!state) return <p className="ib-butler-ap-material-hint">正在读材料…</p>;
    switch (state.kind) {
      case 'error':
        return <p className="ib-butler-ap-material-hint">{state.message}</p>;
      case 'session':
        return <p className="ib-butler-ap-material-hint">这是一次评审会话的引用，不是文件——用门控评审页打开它。</p>;
      case 'link':
        return (
          <p className="ib-butler-ap-material-hint">
            外部链接，面板不拉取远程内容：<span dir="ltr">{state.url}</span>
          </p>
        );
      case 'dir':
        return (
          <p className="ib-butler-ap-material-hint">
            这是文件夹交付（{state.count} 个文件{state.names.length ? `：${state.names.join('、')}${state.count > state.names.length ? ' …' : ''}` : ''}）——点「审阅」进工作台逐个看。
          </p>
        );
      case 'binary':
        return <p className="ib-butler-ap-material-hint">这份材料是二进制文件，面板不预览；请到工坊需求卡查看。</p>;
      case 'image':
        return (
          <>
            <img className="ib-butler-ap-material-img" src={state.src} alt="交付物材料预览" />
            {state.truncated && <p className="ib-dlvmat-note">图片过大，仅显示前 2 MB（共 {state.totalBytes !== null ? fmtBytes(state.totalBytes) : '未知大小'}）。</p>}
          </>
        );
      case 'text': {
        const preview = state.html && view === 'preview';
        // 预览最多喂 1MB 进 srcdoc（spec §3：超大 html 预览首段，全文走源码分段）。
        const joined = (state.segments.length > 1 ? state.segments.join('') : state.segments[0] ?? '').slice(0, preview ? INLINE_LIMIT : undefined);
        const previewCut = preview && state.total > joined.length;
        return (
          <>
            {state.html && (
              <div className="ib-dlvmat-views" role="group" aria-label="HTML 视图切换">
                <div className="ib-butler-seg">
                  <button type="button" className={view === 'preview' ? 'is-on' : ''} aria-pressed={view === 'preview'} onClick={() => setView('preview')}>
                    预览
                  </button>
                  <button type="button" className={view === 'source' ? 'is-on' : ''} aria-pressed={view === 'source'} onClick={() => setView('source')}>
                    源码
                  </button>
                </div>
              </div>
            )}
            {preview ? (
              <>
                <iframe className="ib-dlvmat-frame" sandbox="" srcDoc={cspSrcdoc(joined)} title="HTML 预览" />
                {previewCut && <p className="ib-dlvmat-note">文件过大，预览只含前 {fmt(INLINE_LIMIT)} 字；切「源码」分段读全。</p>}
              </>
            ) : state.md ? (
              state.segments.map((seg, i) => (
                <div key={i} className="ib-butler-md ib-dlvmat-md" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(seg) }} />
              ))
            ) : (
              state.segments.map((seg, i) => (
                <pre key={i} className="ib-dlvmat-pre" dir="auto">
                  {seg}
                </pre>
              ))
            )}
            {!state.eof && state.total > 0 && <p className="ib-dlvmat-note">{loadingMore ? '正在续读…' : `已读 ${fmt(state.segments.reduce((n, s) => n + s.length, 0))} 字 / 共 ${fmt(state.total)} 字，往下滚动续读`}</p>}
            {state.eof && state.ceiling && <p className="ib-dlvmat-note">{size === 'card' ? '材料较长，卡上只带前一段；点「审阅」进工作台读全文。' : `文件过大，仅服务前 ${fmt(state.total)} 字。`}</p>}
          </>
        );
      }
    }
  }, [state, view, loadingMore]);

  return (
    <div className="ib-butler-ap-material" data-dlvmat={size}>
      {body}
      {/* 懒加载哨兵：分段未完时挂在尾部，进入视口触发续段。 */}
      {size === 'desk' && state?.kind === 'text' && !state.eof && <div ref={moreRef} className="ib-dlvmat-sentinel" aria-hidden="true" />}
    </div>
  );
}

/** 服务端应答 → 组件态（纯函数，读与续段共用）。 */
function materialOf(answer: DeliverableContent, name?: string): Loaded {
  if (answer.error) return { kind: 'error', message: '材料读不到（文件可能被移动）；请到工坊需求卡查看。' };
  if (answer.session) return { kind: 'session' };
  if ('link' in answer && typeof answer.link === 'string') return { kind: 'link', url: answer.link };
  if (answer.image) return { kind: 'image', src: answer.image, truncated: answer.truncated === true, totalBytes: typeof answer.total_bytes === 'number' ? answer.total_bytes : null };
  if (answer.binary) return { kind: 'binary' };
  if (typeof answer.text === 'string') {
    const md = name ? fileKindOf(name) === 'md' : true;
    return {
      kind: 'text',
      segments: [answer.text],
      html: answer.html === true,
      md,
      nextFrom: typeof answer.next_from === 'number' ? answer.next_from : null,
      eof: answer.eof !== false,
      total: typeof answer.total_chars === 'number' ? answer.total_chars : answer.text.length,
      ceiling: answer.truncated === true,
    };
  }
  return { kind: 'error', message: '这份材料无法在面板里预览；请到工坊需求卡查看。' };
}
