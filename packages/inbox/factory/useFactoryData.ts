/**
 * 数字化工厂 · 数据层：轮询管家台账 / 审批 / 轨迹 / 电表（与管家页同一批 API、同一节奏）。
 * 只管取数与刷新，不知道画面的事；页面卸载即停。
 */
import { useCallback, useEffect, useState } from 'react';
import { inboxApi, type InboxButlerApprovalsModel, type InboxButlerGroupItem, type InboxButlerLedgerRow, type InboxButlerQueueItem, type InboxButlerTraceEntry } from '../api';
import type { Usage } from './model';

const EMPTY_USAGE: Usage = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 };

export interface FactoryData {
  /** null = 还没读到。 */
  ledger: InboxButlerLedgerRow[] | null;
  queue: InboxButlerQueueItem[];
  groups: InboxButlerGroupItem[];
  approvals: InboxButlerApprovalsModel | null;
  approvalsError: string | null;
  trace: InboxButlerTraceEntry[];
  tokens: { count: number; sum: Usage; last: Usage | null };
}

export function useFactoryData(): { data: FactoryData; reloadCore: () => void } {
  const [data, setData] = useState<FactoryData>({
    ledger: null,
    queue: [],
    groups: [],
    approvals: null,
    approvalsError: null,
    trace: [],
    tokens: { count: 0, sum: EMPTY_USAGE, last: null },
  });

  // 台账 + 审批：签字后立刻重读，所以单独拿出来。
  const reloadCore = useCallback(() => {
    void inboxApi.butlerLedger().then((answer) => {
      setData((cur) => ({ ...cur, ledger: answer?.ledgers ?? [], queue: answer?.queue ?? [], groups: answer?.groups ?? [] }));
    }).catch(() => {});
    void inboxApi.butlerApprovals().then((model) => {
      setData((cur) => ({ ...cur, approvals: model, approvalsError: null }));
    }).catch((cause: unknown) => {
      setData((cur) => ({ ...cur, approvalsError: cause instanceof Error ? cause.message : String(cause) }));
    });
  }, []);

  useEffect(() => {
    reloadCore();
    const coreTimer = setInterval(reloadCore, 5000);
    const traceTick = () => void inboxApi.butlerTrace(80).then((answer) => setData((cur) => ({ ...cur, trace: answer?.entries ?? [] }))).catch(() => {});
    traceTick();
    const traceTimer = setInterval(traceTick, 6000);
    const tokenTick = () =>
      void inboxApi.butlerTokens().then((answer) => {
        const sum = (answer?.turns ?? []).reduce<Usage>(
          (acc, row) => ({ input: acc.input + row.input, output: acc.output + row.output, reasoning: acc.reasoning + row.reasoning, cacheRead: acc.cacheRead + row.cacheRead, cacheWrite: acc.cacheWrite + row.cacheWrite }),
          EMPTY_USAGE,
        );
        setData((cur) => ({ ...cur, tokens: { count: answer?.count ?? 0, sum, last: answer?.turns?.[0] ?? null } }));
      }).catch(() => {});
    tokenTick();
    const tokenTimer = setInterval(tokenTick, 10000);
    return () => {
      clearInterval(coreTimer);
      clearInterval(traceTimer);
      clearInterval(tokenTimer);
    };
  }, [reloadCore]);

  return { data, reloadCore };
}
