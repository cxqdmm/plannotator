/**
 * 审阅工作台（doc/审阅工作台-spec.md §4）：从审批卡「审阅」与工坊「看材料」一键进入的
 * 大视图阅读面——全屏浮层（先例：管家台配置浮层 + BottomSheet 的焦点管理），单文件
 * 聚焦阅读，目录型交付左侧文件栏逐个翻。裁决不在这里：批准/退回仍在底层审批卡上，
 * 门控评审页（逐条批注裁决）是台内的次级入口，走原 reviewDeliverable 路由。
 *
 * 形态取舍（spec 开放问题落定）：浮层而非独立页——审批面板正在等裁决，读完关浮层即
 * 回卡，裁决动线不断。Esc / scrim / × 关闭；焦点圈在浮层内，关闭还给触发处。
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { deliverableFiles, type DeliverableFilesEntry } from '../requirements/api';
import { Icon } from '../icons';
import { fileKindOf, INLINE_LIMIT } from './DeliverableMaterial';
import { DeliverablePreview } from './DeliverablePreview';

const KIND_DOT: Record<ReturnType<typeof fileKindOf>, string> = { md: 'md', text: 'text', html: 'html', image: 'image', binary: 'binary' };
/** 门控评审页吃单文档（服务端同款正则）：台内的门控入口按这个显隐。 */
const GATE_SUFFIXES = /\.(md|markdown|txt|html?)$/i;

export function ReviewWorkbench({
  requirementId,
  deliverableId,
  title,
  kindLabel,
  refPath,
  onClose,
  onGateReview,
}: {
  requirementId: string;
  deliverableId: string;
  /** 交付物标题（头栏主文案）。 */
  title: string;
  /** kind 徽文案（提案/测试报告/文件…），可选。 */
  kindLabel?: string;
  /** ref 原文（头栏路径行）。 */
  refPath: string;
  onClose: () => void;
  /** 门控评审页入口（仅单文档可批注时显示）；无则不显示该按钮。 */
  onGateReview?: () => void;
}) {
  const [entries, setEntries] = useState<DeliverableFilesEntry[] | null>(null);
  const [filesError, setFilesError] = useState<string | null>(null);
  const [special, setSpecial] = useState<'session' | 'link' | null>(null);
  const [overflow, setOverflow] = useState(false);
  /** ref 本体是目录（服务端 /files 的 root 判定；哪怕只列出一个文件也是目录型）。 */
  const [dirRef, setDirRef] = useState(false);
  // 目录型：当前选中的子文件；文件型 ref：null（不传 file，读 ref 本体）。
  const isDirRef = dirRef && entries !== null;
  const [selected, setSelected] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);

  useEffect(() => {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    panelRef.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      const back = returnFocus.current;
      if (back && back.isConnected) back.focus({ preventScroll: true });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let alive = true;
    setEntries(null);
    setFilesError(null);
    setSpecial(null);
    setDirRef(false);
    setSelected(null);
    void deliverableFiles(requirementId, deliverableId)
      .then((answer) => {
        if (!alive) return;
        if ('error' in answer) setFilesError(answer.error);
        else if ('session' in answer) setSpecial('session');
        else if ('link' in answer) setSpecial('link');
        else {
          setEntries(answer.files);
          setDirRef(answer.root === 'dir');
          setOverflow(answer.truncated === true);
          // 目录型默认选第一个文件（目录在前，跳过它们）。
          const first = answer.files.find((f) => !f.dir);
          if (first) setSelected(first.path);
        }
      })
      .catch(() => {
        if (alive) setFilesError('材料列表读不到；请到工坊需求卡查看。');
      });
    return () => {
      alive = false;
    };
  }, [requirementId, deliverableId]);

  const current = entries?.find((f) => !f.dir && f.path === selected) ?? null;
  // 门控入口只给单文件交付物（服务端 /review 只吃单文档；目录型没有单文档可批注）。
  const gateable = onGateReview !== undefined && !dirRef && entries !== null && entries.length === 1 && !entries[0].dir && GATE_SUFFIXES.test(entries[0].name);

  return createPortal(
    <div
      className="ib-workbench-scrim"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="ib-workbench" role="dialog" aria-modal="true" aria-label={`审阅工作台 · ${title}`} tabIndex={-1} ref={panelRef}>
        <header className="ib-workbench-head">
          <span className="ib-workbench-kind">{kindLabel ?? '材料'}</span>
          <h2 className="ib-workbench-title" dir="auto">
            {title}
          </h2>
          <span className="ib-workbench-ref" dir="ltr" title={refPath}>
            {refPath}
          </span>
          <div className="ib-workbench-tools">
            {gateable && (
              <button type="button" className="ib-workbench-gate" onClick={onGateReview} title="打开门控评审页（annotator）：逐条批注后在页面里提交批准/退回">
                <Icon name="doc" size={13} /> 门控评审页
              </button>
            )}
            <button type="button" className="ib-iconbtn" onClick={onClose} aria-label="关闭工作台">
              <Icon name="x" />
            </button>
          </div>
        </header>
        <div className="ib-workbench-body" data-rail={isDirRef ? '' : undefined}>
          {isDirRef && (
            <nav className="ib-workbench-rail" aria-label="交付物文件">
              {entries!.map((entry) =>
                entry.dir ? (
                  <span key={entry.path} className="ib-workbench-dir" title={entry.path}>
                    <i aria-hidden="true" /> {entry.name}
                  </span>
                ) : (
                  <button
                    key={entry.path}
                    type="button"
                    className={`ib-workbench-file${entry.path === selected ? ' on' : ''}`}
                    aria-current={entry.path === selected ? 'true' : undefined}
                    onClick={() => setSelected(entry.path)}
                    title={entry.path}
                  >
                    <i className={`k-${KIND_DOT[fileKindOf(entry.name)]}`} aria-hidden="true" />
                    <span className="n" dir="auto">
                      {entry.name}
                    </span>
                    <span className="s">{entry.size >= INLINE_LIMIT ? `${(entry.size / 1024 / 1024).toFixed(1)}M` : `${Math.max(1, Math.round(entry.size / 1024))}K`}</span>
                  </button>
                ),
              )}
              {overflow && <p className="ib-workbench-railnote">文件太多，只列出前 300 项。</p>}
            </nav>
          )}
          <div className="ib-workbench-reading">
            {special === 'session' ? (
              <p className="ib-butler-ap-material-hint">这是一次评审会话的引用，不是文件——用门控评审页打开它。</p>
            ) : special === 'link' ? (
              <p className="ib-butler-ap-material-hint">外部链接，工作台不拉取远程内容。</p>
            ) : filesError ? (
              <p className="ib-butler-ap-material-hint">{filesError}</p>
            ) : entries === null ? (
              <p className="ib-butler-ap-material-hint">正在读材料…</p>
            ) : current === null ? (
              <p className="ib-butler-ap-material-hint">这个文件夹里没有可读的文件。</p>
            ) : (
              <DeliverablePreview requirementId={requirementId} deliverableId={deliverableId} size="desk" file={isDirRef ? current.path : undefined} name={current.name} sizeHint={current.size} onClose={onClose} />
            )}
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
