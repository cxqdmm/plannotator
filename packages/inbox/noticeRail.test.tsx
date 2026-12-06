/**
 * 管家消息卡片栏（doc/管家消息卡片-spec.md）：分流（event 出卡/asked 不进）、
 * 未读计数、点卡展开 + 快捷回复（引用回传）、已读标记。
 * DOM-gated: runs under DOM_TESTS=1 (happy-dom), from tests/dom-test-list.txt.
 * 组件受控（readIds/onMarkRead/onQuickSend 注入）——存储与发送在调用方，这里只验渲染与回调。
 */
import { act } from 'react';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createRoot, type Root } from 'react-dom/client';

const hasDom = typeof document !== 'undefined';
const { ButlerNoticeRail } = (hasDom ? await import('./components/ButlerNoticeRail') : {}) as typeof import('./components/ButlerNoticeRail');

type RailTurn = { at: string; role: 'you' | 'butler'; text: string; origin?: string; channel?: string };

const TURNS: RailTurn[] = [
  { at: '2026-12-06T14:15:00.000Z', role: 'butler', text: '【对主人说】探针闲置 46 分钟', origin: 'event', channel: 'review' },
  { at: '2026-12-06T14:32:00.000Z', role: 'butler', text: '独角兽组消费完：v4 萌化稿登记并送审', origin: 'event', channel: 'group' },
  { at: '2026-12-06T14:40:00.000Z', role: 'you', text: '独角兽那边怎么样？' },
  { at: '2026-12-06T14:41:00.000Z', role: 'butler', text: 'v4 已交付送审，等您过目。', origin: 'asked' },
  { at: '2026-12-06T14:47:00.000Z', role: 'butler', text: '泾县海报巨图 v1 已挂审批，等您裁决。', origin: 'event', channel: 'wake' },
];

let root: Root | null = null;
/* eslint-disable */
let host: HTMLElement | null = null;

beforeEach(() => {
  if (!hasDom) return;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  root = null;
  host?.remove();
  host = null;
});

const mount = (props: Partial<Parameters<typeof ButlerNoticeRail>[0]> = {}) => {
  act(() => {
    root!.render(
      <ButlerNoticeRail
        turns={TURNS}
        readIds={[]}
        onMarkRead={() => {}}
        onQuickSend={() => {}}
        {...props}
      />,
    );
  });
};

test('分流:event 出卡,asked/you 不进卡片栏', () => {
    mount();
    const cards = Array.from(host!.querySelectorAll('.ncard'));
    expect(cards).toHaveLength(3);
    const texts = cards.map((c) => c.textContent ?? '');
    expect(texts.join('|')).toContain('泾县海报巨图');
    expect(texts.join('|')).not.toContain('独角兽那边怎么样');
    expect(texts.join('|')).not.toContain('v4 已交付送审，等您过目');
  });

  test('未读:readIds 之外的卡带未读点,头部计数正确', () => {
    mount();
    expect(host!.querySelectorAll('.ncard.unread')).toHaveLength(3);
    expect(host!.querySelector('[data-count]')?.textContent).toContain('3');
    // 已读其中一张:计数减、卡摘签
    mount({ readIds: ['2026-12-06T14:47:00.000Z|泾县海报巨图 v1 已挂审批，等您裁决。'] });
    expect(host!.querySelectorAll('.ncard.unread')).toHaveLength(2);
    expect(host!.querySelector('[data-count]')?.textContent).toContain('2');
  });

  test('点卡展开全文;再点收起', () => {
    mount();
    const card = host!.querySelectorAll('.ncard')[0];
    act(() => { (card as HTMLElement).click(); });
    expect(card.classList.contains('open')).toBe(true);
    expect(card.querySelector('.txt')?.textContent).toContain('泾县海报巨图 v1 已挂审批，等您裁决。');
    act(() => { (card as HTMLElement).click(); });
    expect(card.classList.contains('open')).toBe(false);
  });

  test('快捷回复:发送回调带卡片引用摘要与话;展开态注入回复行', () => {
    let sent: { quote: string; words: string } | undefined = undefined;
    mount({ onQuickSend: (quote, words) => { sent = { quote, words }; } });
    const card = host!.querySelectorAll('.ncard')[0];
    act(() => { (card as HTMLElement).click(); });
    const row = card.querySelector('[data-quick]');
    expect(row).toBeTruthy();
    const input = row!.querySelector('input')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(input, '好，评审页发我');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => { (row!.querySelector('[data-quick-send]') as HTMLElement).click(); });
    expect(sent!).toEqual({ quote: '泾县海报巨图 v1 已挂审批，等您裁决。', words: '好，评审页发我' });
  });

  test('发送后标已读回调;空话不发送', () => {
    const reads: string[] = [];
    let sent = 0;
    mount({ onMarkRead: (id) => reads.push(id), onQuickSend: () => { sent += 1; } });
    const card = host!.querySelectorAll('.ncard')[0];
    act(() => { (card as HTMLElement).click(); });
    expect(reads).toHaveLength(1);
    // 空话点发送:不回调
    act(() => { (card.querySelector('[data-quick-send]') as HTMLElement).click(); });
    expect(sent).toBe(0);
  });

  test('空态:没有 event 卡时显示静默占位', () => {
    act(() => {
      root!.render(<ButlerNoticeRail turns={[{ at: '2026-12-06T14:41:00.000Z', role: 'butler', text: 'asked 回答', origin: 'asked' }]} readIds={[]} onMarkRead={() => {}} onQuickSend={() => {}} />);
    });
    expect(host!.querySelector('.ib-notice-empty')?.textContent).toContain('有事我会卡片通知您');
  });
