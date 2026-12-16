/**
 * 管家消息卡片栏（doc/管家消息卡片-spec.md，owner 2026-12-05「事件驱动的开口出卡片,
 * 主人主动问的保持内联」）：对话列左侧的消息卡片竖栏。
 *
 * 受控组件：数据（turns）与已读集合（readIds）由调用方持有（localStorage + history
 * 轮询在 Butler.tsx），本组件只渲染与回调——分流（origin=event 出卡）、展开、
 * 快捷回复（onQuickSend 走主对话同一条 chat 管线,服务端附卡片引用）、已读上报
 * （onMarkRead）。卡片 id = `at|text前40字`（稳定,无服务端 id 也够用）。
 */
import { useState } from 'react';
import { chatMarkdownHtml } from '@plannotator/ui/components/chat';

export interface NoticeTurn {
  at: string;
  role: 'you' | 'butler';
  text: string;
  /** 主人随消息发的附件名（气泡回显附件）。 */
  files?: string[];
  origin?: string;
  channel?: string;
  /** 需求归属（消息卡片 spec 的需求签）:这条开口为哪个需求而发。 */
  req?: string;
  /** 需求标题快照（写时定格）。 */
  reqTitle?: string;
}

/** 卡片稳定 id：时间 + 正文前 40 字（同刻同文几乎不可能撞）。 */
export const cardIdOf = (turn: NoticeTurn): string => `${turn.at}|${turn.text.slice(0, 40)}`;

/** 未读数（owner 2026-12-09 管家台菜单的徽标口径）：事件开口、没被清掉、还没读的卡。 */
export function noticeUnreadCount(turns: NoticeTurn[], readIds: string[], dismissedIds: string[] = []): number {
  return turns.filter((turn) => turn.role === 'butler' && turn.origin === 'event' && !dismissedIds.includes(cardIdOf(turn)) && !readIds.includes(cardIdOf(turn))).length;
}

/** 来源签：唤醒 / 组处理 / 回顾——卡片上的小签词。 */
const CHANNEL_WORD: Record<string, string> = { wake: '唤醒', group: '组处理', review: '回顾' };

/** 转达判档（owner 2026-12-12 留言签分档「哪些话需要主人介入」）:管家开口第一行带
 *  【等你】/【知会】前缀（butler-relay 技能判）。前端只认标记渲染:等你=红(球在主人
 *  手里)、知会=蓝(看一眼即可);无标记的旧消息/漏标按知会——不误报红。
 *  兜底（owner 2026-12-15 现场）:管家偶尔先写过程叙述再在「## 结论」后补【等你】
 *  （「卡已批准——…：【等你】派工卡在项目户口…」曾被误判知会）——认全文第一处标记,
 *  正文从标记之后起算（标记前的过程叙述不进卡片正文）。
 *  解析工具导出,管家页与数字工厂页共用一份。 */
export type RelayTier = 'waiting' | 'info';
export function relayTierOf(text: string): { tier: RelayTier; body: string } {
  // 剥离只发生在开头的【对主人说】（回顾回合形态）。
  const head = text.replace(/^【对主人说】\s*/, '');
  const m = /【(等你|知会)】\s*/.exec(head);
  if (!m) return { tier: 'info', body: text };
  const tier: RelayTier = m[1] === '等你' ? 'waiting' : 'info';
  const body = head.slice(m.index + m[0].length);
  return { tier, body: body.trim() === '' ? head : body };
}
export function relayCount(turns: NoticeTurn[], readIds: string[], dismissedIds: string[] = []): { waiting: number; info: number } {
  let waiting = 0;
  let info = 0;
  for (const turn of turns) {
    if (turn.role !== 'butler' || turn.origin !== 'event') continue;
    if (dismissedIds.includes(cardIdOf(turn)) || readIds.includes(cardIdOf(turn))) continue;
    if (relayTierOf(turn.text).tier === 'waiting') waiting += 1;
    else info += 1;
  }
  return { waiting, info };
}
const CHANNEL_CLASS: Record<string, string> = { wake: '', group: 'group', review: 'review' };

function timeOf(at: string): string {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
}

export function ButlerNoticeRail({
  turns,
  readIds,
  onMarkRead,
  onQuickSend,
  dismissedIds = [],
  onDismissRead,
}: {
  turns: NoticeTurn[];
  /** 已读卡片 id 集合（调用方持久化）。 */
  readIds: string[];
  onMarkRead: (id: string) => void;
  /** 快捷回复：quote=卡片摘要（服务端附进 prompt）,words=主人净话。 */
  onQuickSend?: (quote: string, words: string) => void;
  /** 主人手动清掉的卡 id（owner 2026-12-06「看了不需要回复的可以关掉,顶部加清除已读」）。 */
  dismissedIds?: string[];
  onDismissRead?: (ids: string[]) => void;
}) {
  const events = turns
    .filter((turn) => turn.role === 'butler' && turn.origin === 'event')
    .filter((turn) => !dismissedIds.includes(cardIdOf(turn)))
    .reverse(); // 最新在上
  const clearable = events.filter((turn) => readIds.includes(cardIdOf(turn))).map(cardIdOf);
  const unread = events.filter((turn) => !readIds.includes(cardIdOf(turn))).length;
  // 分档计数（owner 2026-12-12）:红的是等主人的,蓝的是知会——主人先处理红。
  const tiers = relayCount(turns, readIds, dismissedIds);
  /** 展开的卡（本组件内的展开态;已读持久化归调用方）。展开时整栏变宽（owner 2026-12-06
   *  「点击消息后应该变宽一点,不然主人没法读」）。 */
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');

  const toggle = (id: string) => {
    setOpenId((current) => (current === id ? null : id));
    if (!readIds.includes(id)) onMarkRead(id);
  };

  /** 按需求分组（owner 2026-12-06「相同需求的消息放一个大 group,group 标题就是需求名」）：
   *  events 已最新在上,组的插入序 = 首卡序 = 新组在上;无归属的落「未归属」组。 */
  const groups: { name: string; turns: NoticeTurn[] }[] = [];
  const byKey = new Map<string, { name: string; turns: NoticeTurn[] }>();
  for (const turn of events) {
    const key = turn.req ?? '';
    let group = byKey.get(key);
    if (!group) {
      group = { name: turn.reqTitle || turn.req || '未归属', turns: [] };
      byKey.set(key, group);
      groups.push(group);
    }
    group.turns.push(turn);
  }

  return (
    <div className={`ib-notice-rail${openId ? ' open' : ''}`} aria-label="管家消息">
      <div className="ib-notice-h">
        <b>管家消息</b>
        <span className="n" data-count>{unread > 0 ? `${unread} 未读` : '都读过了'}</span>
        {tiers.waiting > 0 && <span className="n wait" data-wait>🔴 等你 {tiers.waiting}</span>}
        {clearable.length > 0 && onDismissRead && (
          <button
            type="button"
            className="clear"
            data-clear-read
            title="把已读的卡片从栏里清掉（未读的保留）"
            onClick={() => onDismissRead(clearable)}
          >
            清除已读
          </button>
        )}
      </div>
      <div className="ib-notice-body">
        {events.length === 0 && <div className="ib-notice-empty">有事我会卡片通知您；想问什么随时在下面说。</div>}
        {groups.map((group) => {
          const groupUnread = group.turns.filter((turn) => !readIds.includes(cardIdOf(turn))).length;
          return (
            <div key={group.name} className="ib-notice-grp">
              <div className="ib-notice-grp-h">
                <b>{group.name}</b>
                <span>{group.turns.length} 条{groupUnread > 0 ? ` · ${groupUnread} 未读` : ''}</span>
              </div>
              {group.turns.map((turn) => {
          const id = cardIdOf(turn);
          const open = openId === id;
          const isUnread = !readIds.includes(id);
          return (
            <div
              key={id}
              className={`ncard${isUnread ? ' unread' : ''}${open ? ' open' : ''}${relayTierOf(turn.text).tier === 'waiting' ? ' is-waiting' : ''}`}
              role="button"
              tabIndex={0}
              onClick={() => toggle(id)}
              onKeyDown={(event) => { if ((event.key === 'Enter' || event.key === ' ') && event.target === event.currentTarget) { event.preventDefault(); toggle(id); } }}
            >
              <div className="top">
                <span className={`k ${CHANNEL_CLASS[turn.channel ?? ''] ?? ''}`}>{CHANNEL_WORD[turn.channel ?? ''] ?? '消息'}</span>
                {(() => { const { tier } = relayTierOf(turn.text); return tier === 'waiting' ? <span className="k wait" data-tier="waiting">等你</span> : null; })()}
                <span className="t">{timeOf(turn.at)}</span>
                {isUnread && <span className="dot" />}
              </div>
              {/* 正文走 markdown 渲染器（owner 2026-12-06「消息内容也要用 markdown 渲染器」）:
                  与对话同款 chatMarkdownHtml 净化渲染,粗体/列表/链接就地成型。 */}
              <div className="txt" dangerouslySetInnerHTML={{ __html: chatMarkdownHtml(relayTierOf(turn.text).body) }} />
              {open && onQuickSend && (
                <div className="quick-reply" data-quick onClick={(event) => event.stopPropagation()}>
                  <input
                    value={draft}
                    placeholder="就这条回复管家…（自动带上卡片引用）"
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' && draft.trim()) { onQuickSend(turn.text, draft.trim()); setDraft(''); }
                    }}
                  />
                  <button
                    type="button"
                    data-quick-send
                    disabled={!draft.trim()}
                    onClick={() => { if (draft.trim()) { onQuickSend(turn.text, draft.trim()); setDraft(''); } }}
                  >
                    发送
                  </button>
                  <button
                    type="button"
                    className="q"
                    title="引用到主输入框"
                    onClick={() => {
                      const main = document.querySelector<HTMLInputElement>('.ib-butler-input, .chat-foot input, textarea');
                      if (main) { main.value = `关于「${turn.text.slice(0, 24)}…」：`; main.focus(); }
                    }}
                  >
                    引
                  </button>
                </div>
              )}
            </div>
          );
        })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
