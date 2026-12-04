/**
 * 管家数据管理（owner 2026-12-04「删除管家需求 / 删除管家自身记忆的入口」）：管家页设置区
 * 的危险区，两个入口——
 * ① 删除管家需求：逐条删除并四处联动（Inbox 记录、管家台账、卡片草稿、待审批销账；关联
 *    会话保留——owner 拍板）。
 * ② 删除管家自身记忆三档（owner 拍板）：清对话记忆 / 清需求台账 / 全部清空；人设、技能与
 *    催办偏好是配置，永不在这里动。
 * 确认交互沿用 DeleteLink（点一次问、再点删），不另设门槛（UX 铁律）。
 */
import { useCallback, useEffect, useState } from 'react';
import { inboxApi } from '../api';
import { DeleteLink } from './DeleteLink';

interface RequirementRow {
  id: string;
  title: string;
  stage: string;
  archived: boolean;
  ledger: boolean;
}

interface MemoryUsage {
  history: number;
  ledger: { count: number; bytes: number };
  trace: number;
  files: { count: number; bytes: number };
}

const formatBytes = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : `${Math.round(bytes / 1024)} KB`);

const STAGE_LABEL: Record<string, string> = {
  design: '设计',
  dev: '开发',
  qa: '验收',
  done: '完成',
};

export function ButlerData() {
  const [requirements, setRequirements] = useState<RequirementRow[] | null>(null);
  const [memory, setMemory] = useState<MemoryUsage | null>(null);
  const [error, setError] = useState<string | null>(null);

  const readAll = useCallback(async () => {
    try {
      const [rows, usage] = await Promise.all([inboxApi.butlerDataRequirements(), inboxApi.butlerDataMemory()]);
      setRequirements(rows.requirements);
      setMemory(usage);
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, []);

  useEffect(() => {
    void readAll();
  }, [readAll]);

  const deleteRequirement = async (id: string) => {
    try {
      await inboxApi.butlerDataDeleteRequirement(id);
      await readAll();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  const clearMemory = async (tier: 'conversation' | 'ledger' | 'all') => {
    try {
      await inboxApi.butlerDataClearMemory(tier);
      await readAll();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  };

  return (
    <div className="ib-butler-config">
      <section className="ib-butler-switch" aria-label="管家需求管理">
        <div className="ib-butler-switch-head">
          <b>需求管理</b>
          <span>删除会联动清掉台账与卡片草稿；关联会话保留</span>
        </div>
        {requirements === null ? (
          <p className="ib-butler-switch-note">正在读取需求…</p>
        ) : requirements.length === 0 ? (
          <p className="ib-butler-switch-note">管家名下还没有需求。</p>
        ) : (
          requirements.map((row) => (
            <div key={row.id} className="ib-butler-switch-row">
              <span className="ib-butler-switch-name">
                {row.title || row.id}
                <small>
                  {STAGE_LABEL[row.stage] ?? row.stage}
                  {row.archived ? ' · 已归档' : ''}
                  {row.ledger ? ' · 有台账' : ''}
                </small>
              </span>
              <DeleteLink what={`需求「${row.title || row.id}」`} onDelete={() => deleteRequirement(row.id)} />
            </div>
          ))
        )}
      </section>
      <section className="ib-butler-switch" aria-label="管家记忆">
        <div className="ib-butler-switch-head">
          <b>管家记忆</b>
          <span>人设、技能与催办偏好是配置，不受影响</span>
        </div>
        <div className="ib-butler-switch-row">
          <span className="ib-butler-switch-name">
            清对话记忆
            <small>对话记录清空，下次说话从新会话开始{memory ? `（${formatBytes(memory.history)}）` : ''}</small>
          </span>
          <DeleteLink what="对话记忆" onDelete={() => clearMemory('conversation')} />
        </div>
        <div className="ib-butler-switch-row">
          <span className="ib-butler-switch-name">
            清需求台账
            <small>
              管家的记性（ledger）整个清空{memory ? `（${memory.ledger.count} 份 · ${formatBytes(memory.ledger.bytes)}）` : ''}
            </small>
          </span>
          <DeleteLink what="需求台账" onDelete={() => clearMemory('ledger')} />
        </div>
        <div className="ib-butler-switch-row">
          <span className="ib-butler-switch-name">
            全部清空
            <small>
              以上 + 行为轨迹 + 附件 + 挂着的审批单{memory ? `（${formatBytes(memory.history + memory.ledger.bytes + memory.trace + memory.files.bytes)}）` : ''}
            </small>
          </span>
          <DeleteLink what="管家全部记忆" onDelete={() => clearMemory('all')} />
        </div>
      </section>
      {error && (
        <p className="ib-butler-ap-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
