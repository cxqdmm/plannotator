/**
 * 项目名旁的「在 VS Code 打开」按钮（owner 2026-12-23「快速在 VS Code 打开项目」）：
 * 只在电脑装了 VS Code 时出现（和「Open in」同一份本机应用探测）；点一下服务端就用
 * VS Code 打开项目根目录。开不起来时给一句 toast，不静默失败。
 * 其他编辑器（Cursor 等）以后要加，照这个按钮的样式排一串即可。
 */
import { useState } from 'react';
import { AppIcon } from '@plannotator/ui/components/icons/AppIcon';
import { useOpenInApps } from '@plannotator/ui/hooks/useOpenInApps';
import { inboxApi } from '../api';
import { inboxUrl } from '../inboxUrl';
import { Tip } from './Tip';

/** 本机探测到的应用（GET /open-in/apps；和 OpenIn.tsx 用同一份缓存，只请求一次）。 */
const APPS_URL = inboxUrl('/open-in/apps');

export function ProjectOpenButton({
  projectId,
  projectName,
  root,
  onToast,
}: {
  projectId: string;
  projectName: string;
  root?: string | null;
  onToast?: (toast: { icon: 'warn' | 'check'; lead: string }) => void;
}) {
  const detected = useOpenInApps(APPS_URL);
  const [busy, setBusy] = useState(false);
  const hasVscode = detected?.available === true && detected.apps.some((app) => app.id === 'vscode');
  if (!hasVscode) return null;
  const open = () => {
    if (busy) return;
    setBusy(true);
    void inboxApi
      .openProjectIn(projectId, 'vscode')
      .then((result) => {
        if (!result.ok) onToast?.({ icon: 'warn', lead: `VS Code 没打开：${result.error ?? '未知原因'}` });
      })
      .catch((cause: unknown) => {
        onToast?.({ icon: 'warn', lead: `VS Code 没打开：${cause instanceof Error ? cause.message : String(cause)}` });
      })
      .finally(() => setBusy(false));
  };
  return (
    <Tip content={root ? `在 VS Code 打开项目 ${projectName}（${root}）` : `在 VS Code 打开项目 ${projectName}`}>
      <button
        type="button"
        className="ib-pvscode"
        disabled={busy}
        onClick={open}
        aria-label={`在 VS Code 打开项目 ${projectName}`}
        data-project-open="vscode"
      >
        <AppIcon id="vscode" className="ib-appic" />
        <span>VS Code</span>
      </button>
    </Tip>
  );
}
