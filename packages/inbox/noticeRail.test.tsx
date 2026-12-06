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

type RailTurn = { at: string; role: 'you' | 'butler'; text: string; origin?: string; channel?: string; req?: string; reqTitle?: string };

const JX = { at: '2026-12-06T14:47:00.000Z', text: '泾县海报巨图 v1 已挂审批，等您裁决。\n\n**交付物**：横版一张\n- 附评审页链接' };
/** 卡 id = at|text前40字（与组件 cardIdOf 同式）。 */
const jxId = `${JX.at}|${JX.text.slice(0, 40)}`;
const TURNS: RailTurn[] = [
  { at: '2026-12-06T14:15:00.000Z', role: 'butler', text: '【对主人说】探针闲置 46 分钟', origin: 'event', channel: 'review' },
  { at: '2026-12-06T14:32:00.000Z', role: 'butler', text: '独角兽组消费完：v4 萌化稿登记并送审', origin: 'event', channel: 'group', req: 'req_unicorn', reqTitle: '独角兽形象' },
  { at: '2026-12-06T14:40:00.000Z', role: 'you', text: '独角兽那边怎么样？' },
  { at: '2026-12-06T14:41:00.000Z', role: 'butler', text: 'v4 已交付送审，等您过目。', origin: 'asked' },
  { at: JX.at, role: 'butler', text: JX.text, origin: 'event', channel: 'wake', req: 'req_jingxian', reqTitle: '泾县旅游海报' },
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
    // 按需求分组（owner 2026-12-06「相同需求的消息放一个大 group,group 标题就是需求名」）:
    // 组按最新卡排序,无归属的落「未归属」组;卡上不再重复需求名
    const grpNames = Array.from(host!.querySelectorAll('.ib-notice-grp-h b')).map((b) => b.textContent);
    expect(grpNames).toEqual(['泾县旅游海报', '独角兽形象', '未归属']);
    expect(host!.querySelectorAll('.req-name')).toHaveLength(0);
  });

  test('未读:readIds 之外的卡带未读点,头部计数正确', () => {
    mount();
    expect(host!.querySelectorAll('.ncard.unread')).toHaveLength(3);
    expect(host!.querySelector('[data-count]')?.textContent).toContain('3');
    // 已读其中一张:计数减、卡摘签
    mount({ readIds: [jxId] });
    expect(host!.querySelectorAll('.ncard.unread')).toHaveLength(2);
    expect(host!.querySelector('[data-count]')?.textContent).toContain('2');
  });

  test('点卡展开全文;再点收起', () => {
    mount();
    const card = host!.querySelectorAll('.ncard')[0];
    act(() => { (card as HTMLElement).click(); });
    expect(card.classList.contains('open')).toBe(true);
    // 点卡后卡片栏变宽（owner 2026-12-06「点击消息后应该变宽一点,不然没法读」）
    expect(host!.querySelector('.ib-notice-rail')?.classList.contains('open')).toBe(true);
    // 正文走对话同款 markdown 渲染器（owner 同日「消息内容也要用 markdown 渲染器」）:
    // 换行成型为 <br>、段落包裹——与管家对话排版一致。
    expect(card.querySelector('.txt')?.innerHTML).toContain('<br>');
    expect(card.querySelector('.txt')?.innerHTML).toContain('<p>');
    expect(card.querySelector('.txt')?.textContent).toContain('横版一张');
    act(() => { (card as HTMLElement).click(); });
    expect(card.classList.contains('open')).toBe(false);
    expect(host!.querySelector('.ib-notice-rail')?.classList.contains('open')).toBe(false);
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
    expect(sent!).toEqual({ quote: '泾县海报巨图 v1 已挂审批，等您裁决。\n\n**交付物**：横版一张\n- 附评审页链接', words: '好，评审页发我' });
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

  test('清除已读:按钮只在有已读卡时出现,回调带上已读卡 id;dismissed 不渲染（未读保留）', () => {
    let dismissed: string[] | null = null;
    mount({ readIds: [jxId], onDismissRead: (ids) => { dismissed = ids; } });
    const btn = host!.querySelector('[data-clear-read]') as HTMLElement;
    expect(btn).toBeTruthy(); // 有已读卡:按钮在
    act(() => { btn.click(); });
    expect(dismissed!).toEqual([jxId]);
    // dismissed 后:该卡消失,未读两张保留,按钮隐藏（没有已读卡了）
    mount({ readIds: [jxId], dismissedIds: [jxId], onDismissRead: (ids) => { dismissed = ids; } });
    const cards = Array.from(host!.querySelectorAll('.ncard'));
    expect(cards).toHaveLength(2);
    expect(cards.map((c) => c.textContent ?? '').join('|')).not.toContain('泾县海报巨图');
    expect(host!.querySelector('[data-clear-read]')).toBeNull();
    // 全未读:按钮不出现
    mount({});
    expect(host!.querySelector('[data-clear-read]')).toBeNull();
  });

  test('空态:没有 event 卡时显示静默占位', () => {
    act(() => {
      root!.render(<ButlerNoticeRail turns={[{ at: '2026-12-06T14:41:00.000Z', role: 'butler', text: 'asked 回答', origin: 'asked' }]} readIds={[]} onMarkRead={() => {}} onQuickSend={() => {}} />);
    });
    expect(host!.querySelector('.ib-notice-empty')?.textContent).toContain('有事我会卡片通知您');
  });
