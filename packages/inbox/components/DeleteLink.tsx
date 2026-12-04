/**
 * Delete from Inbox, on a thread's row and on a project's (record 7.1; the words, approval
 * "settings-storage-activity", 2026-11-08: "Delete project" read as deleting the project itself, while it only
 * removes the project's messages and files from the Inbox). A first click asks "Delete? Click again" for a few
 * seconds, a second one deletes. Nothing is undone once deleted, so one stray click never removes a project.
 * 管家数据管理（ButlerData）沿用同一确认交互：不另设门槛（UX 铁律）。
 */
import { useEffect, useState } from 'react';

const DELETE_LABEL = '从收件箱删除';

export function DeleteLink({ what, onDelete }: { what: string; onDelete: () => Promise<void> }) {
  const [state, setState] = useState<'idle' | 'confirm' | 'busy'>('idle');
  useEffect(() => {
    if (state !== 'confirm') return;
    const timer = setTimeout(() => setState('idle'), 4000);
    return () => clearTimeout(timer);
  }, [state]);
  return (
    <button
      type="button"
      className={`ib-del-l${state === 'confirm' ? ' ib-confirm' : ''}`}
      disabled={state === 'busy'}
      aria-label={state === 'confirm' ? `${DELETE_LABEL}：${what}（再次点击以删除）` : `${DELETE_LABEL}：${what}`}
      onClick={() => {
        if (state === 'idle') return setState('confirm');
        if (state !== 'confirm') return;
        setState('busy');
        onDelete().finally(() => setState('idle'));
      }}
    >
      {state === 'confirm' ? '删除？再次点击' : DELETE_LABEL}
    </button>
  );
}
