/**
 * 项目名旁的轻量 git 状态提示（owner 2026-12-23「我并不知道一个项目当前的项目情况」）：
 * 工作区有没有未提交的改动、有没有没推送的提交（以及落后几个）——一眼提示，不展开细节；
 * 详细差异去看代码评审（Reviews）。
 *
 * 数据走 `GET /api/inbox/projects/:id/git-state`（服务端 6 秒共享缓存），挂载时读一次、
 * 之后每 15 秒刷新一次（会话弹框开着时 worker 可能在提交）；读不到就不显示，不打扰。
 */
import { useEffect, useState, type ReactNode } from 'react';
import type { InboxProjectGitState } from '@plannotator/core/inbox-types';
import { inboxApi } from '../api';
import { Tip } from './Tip';

const POLL_MS = 15_000;

function tipOf(state: InboxProjectGitState): ReactNode {
  const lines: string[] = [];
  const where = state.branch
    ? `分支 ${state.branch}${state.upstream ? ` → ${state.upstream}` : '（没有上游）'}`
    : state.upstream
      ? `分离 HEAD → ${state.upstream}`
      : '分离 HEAD';
  lines.push(where);
  if (state.changed > 0) {
    const parts: string[] = [];
    if (state.staged > 0) parts.push(`已暂存 ${state.staged}`);
    if (state.unstaged > 0) parts.push(`未暂存 ${state.unstaged}`);
    if (state.untracked > 0) parts.push(`未跟踪 ${state.untracked}`);
    lines.push(`工作区 ${state.changed} 处未提交改动${parts.length > 0 ? `（${parts.join(' · ')}）` : ''}`);
  } else {
    lines.push('工作区干净');
  }
  if (state.ahead > 0) lines.push(`${state.ahead} 个本地提交还没推送`);
  if (state.behind > 0) lines.push(`落后上游 ${state.behind} 个提交（还没拉取）`);
  lines.push('详细差异看代码评审');
  return (
    <span className="ib-pgit-tip">
      {lines.map((line, index) => (
        <span key={index} className={index === lines.length - 1 ? 'ib-pgit-tip-more' : undefined}>
          {line}
        </span>
      ))}
    </span>
  );
}

export function ProjectGitHint({ projectId }: { projectId: string }) {
  const [state, setState] = useState<InboxProjectGitState | null>(null);
  useEffect(() => {
    let alive = true;
    setState(null);
    const load = () => {
      void inboxApi
        .projectGitState(projectId)
        .then((answer) => {
          if (alive) setState(answer?.state ?? null);
        })
        .catch(() => {});
    };
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [projectId]);

  // 没读到、不是 git 仓库：不显示。
  if (!state || !state.repo) return null;

  const clean = state.changed === 0 && state.ahead === 0 && state.behind === 0;
  return (
    <Tip content={tipOf(state)}>
      <span
        className={`ib-pgit${clean ? ' is-clean' : ''}`}
        data-project-git={clean ? 'clean' : 'dirty'}
        data-project-git-branch={state.branch ?? ''}
      >
        {clean ? (
          <span className="ib-pgit-i is-clean">干净</span>
        ) : (
          <>
            {state.changed > 0 && <span className="ib-pgit-i is-dirty">未提交 {state.changed}</span>}
            {state.ahead > 0 && <span className="ib-pgit-i is-ahead">未推送 {state.ahead}</span>}
            {state.behind > 0 && <span className="ib-pgit-i is-behind">未拉取 {state.behind}</span>}
          </>
        )}
      </span>
    </Tip>
  );
}
