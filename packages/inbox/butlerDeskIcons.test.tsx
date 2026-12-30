/**
 * 管家台图标化（doc/管家台图标化-spec.html；owner 2026-12-06 三定案：线性 Outline、
 * 纯 A「图标为主 + hover 提示」、裁决词保留文字 + 图标前缀）：ButlerDesk 的三数、
 * 需求行阶段、行徽标、全局待批条与审批 kind/裁决按钮的图标都带语义壳
 * （role=img + aria-label + title），未知阶段退回原文文字，永不空白。
 *
 * DOM-gated: runs under DOM_TESTS=1 (happy-dom), from tests/dom-test-list.txt.
 */
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const hasDom = typeof document !== 'undefined';
const { ButlerDesk } = (hasDom ? await import('./components/ButlerDesk') : {}) as typeof import('./components/ButlerDesk');
type InboxButlerLedgerRow = import('./api').InboxButlerLedgerRow;
type InboxButlerApprovalsModel = import('./api').InboxButlerApprovalsModel;

let root: Root | null = null;
let host: HTMLElement | null = null;
let savedFetch: typeof fetch;

const rows = [
  { req: 'req_1', title: '工坊卡片栏出卡', stage: 'dev', archived: false, next_action: null, waiting: 0, running: 1, live: { sessions: 2, working: false, idleMs: 0 } },
  { req: 'req_2', title: '管家事件管理', stage: 'done', archived: false, next_action: null, waiting: 0, running: 0 },
  { req: 'req_3', title: '奇怪阶段不空白', stage: 'weird', archived: false, next_action: null, waiting: 0, running: 0 },
] as unknown as InboxButlerLedgerRow[];

const approvalsModel = {
  approvals: {
    pending: [
      {
        id: 'apr_1',
        kind: 'butler-action',
        action: 'create-requirement',
        status: 'pending',
        title: '建需求卡《登录页改版》',
        summary: '',
        detail: { requirement: 'req_1' },
        requested_at: new Date().toISOString(),
        decided_at: null,
        result: null,
        note: null,
      },
    ],
    decided: [],
  },
  auto: {},
} as unknown as InboxButlerApprovalsModel;

beforeEach(() => {
  if (!hasDom) return;
  savedFetch = globalThis.fetch;
  // 端点按服务端形状给（ButlerLedger 详情直接拆 markdown，空对象会炸）：台账详情给最小完整形。
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes('/butler/ledger/')) return Response.json({ ledger: rows[0], markdown: '', deliverables: [], timeline: [] });
    if (path.includes('/butler/trace')) return Response.json({ entries: [] });
    return Response.json({});
  }) as typeof fetch;
});

afterEach(() => {
  if (!hasDom) return;
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  globalThis.fetch = savedFetch;
});

if (hasDom) {
  test('管家台图标化：三数/阶段/徽标/待批条/审批 kind 图标与语义壳齐备', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    host = document.createElement('div');
    document.body.appendChild(host);
    act(() => {
      root = createRoot(host!);
      root.render(
        <QueryClientProvider client={client}>
          <ButlerDesk
            noticeTurns={[]}
            noticeRead={[]}
            onMarkNoticeRead={() => {}}
            onNoticeQuickSend={() => {}}
            noticeDismissed={[]}
            onDismissNoticeRead={() => {}}
            noticeUnread={0}
            rows={rows}
            queue={[]}
            groups={[]}
            totals={{ needYou: 2, running: 1, pending: 3 }}
            approvalsModel={approvalsModel}
            approvalsError={null}
            approvalBusy={null}
            onDecide={() => {}}
            onRefreshApprovals={() => {}}
            onReloadLedger={() => {}}
            ledgerReload={0}
            onMarkDelivSeen={() => {}}
            delivSeen={null}
            onOpenConfig={() => {}}
            sessionCopy="idle"
            onCopySession={() => {}}
          />
        </QueryClientProvider>,
      );
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    // 三数：三枚图标 + 全词 aria（人/脉搏/印章，spec §2）。
    const tri = host!.querySelector('.ib-desk-tri')!;
    expect(tri.querySelectorAll('[role="img"]')).toHaveLength(3);
    expect(tri.querySelector('[data-icon="butler-stamp"]')).not.toBeNull();
    expect(host!.querySelector('.ib-desk-tri .chip[aria-label="需要你 2"]')).not.toBeNull();

    // 阶段：dev / done 出语义壳；不认识的阶段退回原文文字。
    expect(host!.querySelector('.ib-desk-item .stage [data-stage="dev"]')).not.toBeNull();
    expect(host!.querySelector('.ib-desk-item .stage [data-stage="done"]')).not.toBeNull();
    const items = [...host!.querySelectorAll('.ib-desk-item')];
    expect(items.some((item) => item.textContent?.includes('weird'))).toBe(true);

    // 行徽标：待批=印章 + 数字留显，全词在 title。
    const badge = host!.querySelector<HTMLElement>('.vb-badge[title^="待批 1 件"]')!;
    expect(badge.querySelector('[data-icon="butler-stamp"]')).not.toBeNull();
    expect(badge.textContent).toContain('1');

    // 全局待批条：章 + 条文案保留（spec §3 #6）。
    const gpending = host!.querySelector('.ib-desk-gpending')!;
    expect(gpending.querySelector('[data-icon="butler-stamp"]')).not.toBeNull();
    expect(gpending.textContent).toContain('全局待批 · 1');

    // 审批页：卡头 kind 图标 + aria 词；批准按钮 = 图标前缀 + 文字（定案③）。
    await act(async () => (host!.querySelector<HTMLButtonElement>('.ib-desk-gpending')!).click());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const kind = host!.querySelector<HTMLElement>('.ib-butler-ap-kind')!;
    expect(kind.getAttribute('aria-label')).toBe('建需求卡');
    expect(kind.querySelector('svg')).not.toBeNull();
    const approve = host!.querySelector<HTMLButtonElement>('.ib-butler-ap-approve')!;
    expect(approve.textContent).toContain('批准');
    expect(approve.querySelector('svg')).not.toBeNull();
  });
}
