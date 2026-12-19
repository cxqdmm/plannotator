/**
 * 数字化工厂（owner 2026-12-09「管家界面变成数字化工厂」→ 12-10「卡通 Q 版俯视 + 游戏的体验」）：
 * 需求卡=工单箱 / 执行会话=工人 / 管家=工头猫头鹰 / 待审批=签字台 / 交付物=出货带上的箱子 /
 * token=电表 / 轨迹=电报 / 归档=仓库。整页是一块会动的场景（scene/），HUD 与面板盖在上面。
 *
 * 这个文件只做接线：取数（useFactoryData / useRequirements）、把数据变成视图（model.ts）、
 * 把变化变成演出（diffViews → 场景）、面板开关。画在 scene/，零件在 FactoryPanels / FactoryHud。
 * 数据全走既有 API，现有管家页一字未动。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQueryClient } from '@tanstack/react-query';
import { inboxApi, type InboxButlerOwnerChatQueueItem } from '../api';
import { putList, useListModel } from '../data/queries/list';
import { putThread } from '../data/queries/thread';
import { useRequirements } from '../requirements/useRequirements';
import { subscribeRequirementFrames } from '../requirements/frames';
import { EmbeddedThread } from '../requirements/EmbeddedThread';
import { cardIdOf, relayCount, relayTierOf, type NoticeTurn } from '../components/ButlerNoticeRail';
import { archiveRequirement, startCodeReview } from '../requirements/api';
import { FactoryScene } from './FactoryScene';
import { ActionModal, FactoryHud, OrdersPanel, ProgressPanel, type ActionBucket, type Banner } from './FactoryHud';
import { buildView, diffViews, type FactoryView, type FxEvent } from './model';
import { PANEL_META, type PanelKey } from './panels';
import { computeProgress, type Progress } from './progress';
import { useFactoryData } from './useFactoryData';
import { ChatPanel, ConfigPanel, DossierPanel, DlvPanel, IntakePanel, PowerPanel, ReviewPanel, ShipPanel, TracePanel, WaitingPanel, WatchdogPanel, timeWord, type ChatTurn, type FctProcess, type DlvEntry, type ModeAction } from './FactoryPanels';
import type { FactoryWorld } from './scene/world';
import './factory.css';

const POP_ICON: Partial<Record<PanelKey, string>> = {
  foreman: '🦉', intake: '🏷', review: '✅', dossier: '📄', dlv: '📦',
  ship: '🏬', watchdog: '🐕', trace: '📜', board: '📊', config: '⚙', orders: '📋', progress: '🏆',
  waiting: '📮',
};

/** 留言摘要：剥掉 markdown 记号 + 压成一行，截到 max 字（木牌上显示）。 */
function plainExcerpt(text: string, max: number): string {
  const plain = text
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`>#]+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > max ? `${plain.slice(0, max)}…` : plain;
}

const SEEN_KEY = 'plannotator-factory-seen-achievements';
const MUTE_KEY = 'plannotator-factory-muted';

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* 存不上就算了（私模式等） */
  }
}

export function FactoryApp() {
  // 工厂页复用的工坊件（EmbeddedThread / RequirementSessions / useListModel）都从 context 拿
  // QueryClient。不自带 Provider（dev 2026-12-16「会话回复不实时」根因）：此前这里自建了一个
  // 隔离的 QueryClient，主窗的全局事件管线（SSE → applyStreamRecord）喂的是主 client——工厂
  // 弹出的会话框读的是本地缓存，worker 的回复永远要刷新页面才见。摘掉影子 Provider，让子树
  // 直接继承 InboxApp 的主 client，SSE 事件即实时落进工厂的会话框（与收件箱同一份缓存）。
  return <FactoryPage />;
}

function FactoryPage() {
  const qc = useQueryClient();
  // 会话行（工坊同源 useListModel）：会话名。
  const list = useListModel(qc);
  const rowsByThread = useMemo(() => {
    const rows = [...(list?.sections ?? []).flatMap((section) => section.threads), ...(list?.snoozed ?? []), ...(list?.pins ?? [])];
    // 已归档的会话不算活跃工人（归档后代理又写回来的 back_from_archive 仍算活跃）。
    const archived = (row: unknown): boolean => {
      const value = row as { resolved_at?: unknown; back_from_archive?: unknown } | null;
      return typeof value?.resolved_at === "string" && value.resolved_at !== "" && value.back_from_archive !== true;
    };
    return new Map(rows.filter((row) => !archived(row)).map((row) => [row.thread_id, row]));
  }, [list]);
  // 需求挂着的线程里，只有仍在活跃列表的是工人；归档/删除的会话（列表里没有）不画在需求旁。
  // list 还没读到（null）时传 null：按旧行为先画出来，别让页面刚打开时工人闪没。
  const activeThreadIds = useMemo(() => (list ? new Set(rowsByThread.keys()) : null), [list, rowsByThread]);
  // 需求（帧实时）：阶段 / 会话归属 / 交付物。
  // 工厂页自带的 QueryClient 里没有主窗那份会话列表：进页读一次 + 随核心轮询重读
  // （owner 2026-12-11「工人在干活却一直显示睡觉」——busy 来自列表行,只读一次的话
  // 工人开干后场景永远拿旧值;挂进 5 秒轮询,睡/醒跟着真实会话走）。
  useEffect(() => {
    let alive = true;
    const readList = () => void inboxApi.list().then((model) => {
      if (alive) putList(qc, model);
    }).catch(() => {});
    readList();
    const timer = setInterval(readList, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [qc]);
  const { requirements, archived } = useRequirements(true, subscribeRequirementFrames);
  // 线程 → 人话标题（owner 2026-12-19「看门狗裸奔 msg_ id 看不懂」）：需求标题优先，退回会话行的名字。
  const threadTitle = useMemo(() => {
    const byThread = new Map<string, string>();
    for (const row of rowsByThread.values()) if (row.subject?.trim()) byThread.set(row.thread_id, row.subject.trim());
    for (const r of requirements ?? []) for (const t of r.threads ?? []) byThread.set(t, r.title);
    return byThread;
  }, [rowsByThread, requirements]);

  const { data, reloadCore } = useFactoryData();
  const worldRef = useRef<FactoryWorld | null>(null);
  /** 功能面板弹层的滚动容器：换面板/换需求时滚回顶部（从档案底部跳电报时不至于落到半截）。 */
  const popcardRef = useRef<HTMLDivElement | null>(null);

  /* ── 厂长热线：对话引擎（owner 2026-12-11「要有流式对话效果,思考/工具调用都要展示」——
      与管家工作台同款:live 累积思考与工具帧,回答落地后过程收起挂到轮次上）── */
  const [noticeTurns, setNoticeTurns] = useState<NoticeTurn[]>([]);
  const [chatTurns, setChatTurns] = useState<ChatTurn[]>([]);
  // 当前正在流式的那一轮（服务端消费后开始回答；排队中的在主人在排队列表里）。
  const [chatStreaming, setChatStreaming] = useState<{ token: number; text: string; process: FctProcess } | null>(null);
  // 服务端排队中的主任消息（消费掉即消失；轮询 /butler/busy 同步）。
  const [chatQueue, setChatQueue] = useState<InboxButlerOwnerChatQueueItem[]>([]);
  const [chatError, setChatError] = useState<string | null>(null);
  const chatToken = useRef(0);
  const chatStreamingRef = useRef(false);
  useEffect(() => {
    chatStreamingRef.current = chatStreaming !== null;
  }, [chatStreaming]);
  const chatLoaded = useRef(false);
  // 历史指纹（末条时间 + 条数）:截尾 60 条后长度不再变,轮询合并必须按指纹判新——
  // 旧的「长度变长才更新」在长历史下永不触发,等你卡转了信箱也不显示（owner 2026-12-13 现场修）。
  const lastHistoryFp = useRef('');
  const applyHistory = useCallback((history: NoticeTurn[]) => {
    lastHistoryFp.current = `${history.length}|${history.at(-1)?.at ?? ''}`;
    setNoticeTurns(history);
    setChatTurns(history.map((h) => ({ role: h.role, text: h.text, ...(h.files && h.files.length > 0 ? { files: h.files } : {}), origin: h.origin })));
  }, []);
  const refreshHistory = useCallback(async (force = false) => {
    const answer = await inboxApi.butlerHistory().catch(() => null);
    if (!answer) return;
    const history = (answer.history ?? []).slice(-60);
    const fp = `${history.length}|${history.at(-1)?.at ?? ''}`;
    if (!force && fp === lastHistoryFp.current) return;
    applyHistory(history);
  }, [applyHistory]);
  const loadChat = useCallback(() => {
    if (chatLoaded.current) return;
    chatLoaded.current = true;
    void refreshHistory(true);
  }, [refreshHistory]);
  useEffect(() => {
    loadChat();
  }, [loadChat]);
  // 与管家工作台同一节奏的历史对齐:每 5 秒对一次,按指纹判新;正在流式的不动。
  useEffect(() => {
    const timer = setInterval(() => {
      if (chatStreamingRef.current) return;
      void refreshHistory();
    }, 5000);
    return () => clearInterval(timer);
  }, [refreshHistory]);
  // 空闲滴答:每 30 秒重估一次猫头鹰形态（工作台同款:闲满 10 分钟打盹）。
  const [presenceTick, setPresenceTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setPresenceTick((v) => v + 1), 30_000);
    return () => clearInterval(timer);
  }, []);
  // 管家实时忙碌 + 排队列表（owner 2026-12-13 / 12-17）:轮询服务端真信号——
  // 别的页面/终端发起的回合与事件批处理本页看不见；排队列表以服务端为准（消费即消失）。
  const [butlerBusyLive, setButlerBusyLive] = useState(false);
  const refreshBusy = useCallback(async () => {
    const answer = await inboxApi.butlerBusy().catch(() => null);
    if (!answer) return;
    // 只在真变化时 setState：轮询每秒一次，无变化不触发整页重渲。
    const busy = answer.busy === true;
    setButlerBusyLive((cur) => (cur === busy ? cur : busy));
    setChatQueue((cur) => {
      const next = answer.queue ?? [];
      if (cur.length === next.length && cur.every((entry, i) => entry.id === next[i]!.id)) return cur;
      return next;
    });
  }, []);
  useEffect(() => {
    void refreshBusy();
    const timer = setInterval(() => { void refreshBusy(); }, 1000);
    return () => clearInterval(timer);
  }, [refreshBusy]);
  const chatSend = (text: string, files: { name: string; mime: string; data: string }[] = [], quote?: string) => {
    const message = text.trim();
    if (!message && files.length === 0) return;
    loadChat();
    setChatError(null);
    const token = ++chatToken.current;
    const settle = async (failure?: unknown) => {
      const answer = await inboxApi.butlerHistory().catch(() => null);
      if (answer) applyHistory((answer.history ?? []).slice(-60));
      if (failure !== undefined) setChatError(failure instanceof Error ? failure.message : String(failure));
      setChatStreaming((cur) => (cur && cur.token === token ? null : cur));
      void refreshBusy();
    };
    void inboxApi.butlerChatStream(message, {
      onQueued: (item) => {
        setChatQueue((cur) => (cur.some((entry) => entry.id === item.id) ? cur : [...cur, item]));
        void refreshBusy();
      },
      onStarted: (serverId) => {
        if (serverId) setChatQueue((cur) => cur.filter((entry) => entry.id !== serverId));
        setChatStreaming({ token, text: '', process: { reasoning: '', tools: [] } });
        void refreshHistory(true);
      },
      onDelta: (delta) => setChatStreaming((cur) => (cur && cur.token === token ? { ...cur, text: cur.text + delta } : cur)),
      onReasoning: (delta) =>
        setChatStreaming((cur) =>
          cur && cur.token === token ? { ...cur, process: { ...cur.process, reasoning: cur.process.reasoning + delta } } : cur,
        ),
      onTool: (tool) =>
        setChatStreaming((cur) =>
          cur && cur.token === token
            ? {
                ...cur,
                process: {
                  ...cur.process,
                  tools: [...cur.process.tools.filter((each) => each.id !== tool.id), { id: tool.id, name: tool.name, input: tool.input }],
                },
              }
            : cur,
        ),
      onToolResult: (result) =>
        setChatStreaming((cur) =>
          cur && cur.token === token
            ? {
                ...cur,
                process: {
                  ...cur.process,
                  tools: cur.process.tools.map((each) => (result.id !== null && each.id !== result.id ? each : { ...each, result: result.text })),
                },
              }
            : cur,
        ),
    }, files, quote).then(() => settle(), (cause: unknown) => settle(cause));
  };
  const chatStop = () => {
    void inboxApi.butlerStop();
  };

  /* ── 留言签：已读 / 清除与管家工作台同一对键（ib-butler-cards-*），两个页面读一本已读账 ── */
  const [noticeRead, setNoticeRead] = useState<string[]>(() => readJson('ib-butler-cards-read', []));
  const [noticeDismissed, setNoticeDismissed] = useState<string[]>(() => readJson('ib-butler-cards-dismissed', []));
  const markNoticeRead = (id: string) =>
    setNoticeRead((cur) => {
      const next = [...cur, id].slice(-200);
      writeJson('ib-butler-cards-read', next);
      return next;
    });
  // 单卡移除（等你留言用）:已读只消红点,回复完/点了不用回才把这张卡移走。
  const dismissNoticeCard = (id: string) =>
    setNoticeDismissed((cur) => {
      const next = [...cur, id].slice(-400);
      writeJson('ib-butler-cards-dismissed', next);
      return next;
    });
  // 送审类留言与签字台去重（owner 2026-12-17「已经作为评审发给主人了，等你中还会再发，不合理」）：
  // 审批本身就是决策面——需求挂着待批 request-review 时，「已送审等裁决」这类复读留言
  // 不再进等你（计数/面板/机器人徽章一起消）；真提问（要路径/名字/选择）不受影响。
  const reviewPendingReqs = useMemo(() => {
    const set = new Set<string>();
    for (const approval of data.approvals?.approvals.pending ?? []) {
      if (approval.action === 'request-review' && approval.detail.requirement) set.add(approval.detail.requirement);
    }
    return set;
  }, [data.approvals]);
  const noticeTurnsVisible = useMemo(() => {
    return noticeTurns.filter((turn) => {
      if (turn.role !== 'butler' || turn.origin !== 'event' || !turn.req) return true;
      if (!reviewPendingReqs.has(turn.req)) return true;
      return relayTierOf(turn.text).tier !== 'waiting' || !/送审|审批|裁决|拍板|签字台|评审/.test(turn.text);
    });
  }, [noticeTurns, reviewPendingReqs]);
  // 等你留言按需求分组（owner 2026-12-15「等你留言应该放在需求上/需求园圃上」）:
  // 最新在前;每个需求算条数 + 最新一条摘要,挂在各自需求木牌上（点开 WaitingPanel 看全文/回复）。
  const waitingByReq = useMemo(() => {
    const map = new Map<string, { count: number; read: number; excerpt: string }>();
    for (const turn of noticeTurnsVisible) {
      if (turn.role !== 'butler' || turn.origin !== 'event') continue;
      if (noticeDismissed.includes(cardIdOf(turn))) continue;
      const { tier, body } = relayTierOf(turn.text);
      if (tier !== 'waiting' || !turn.req) continue;
      const excerpt = plainExcerpt(body, 22);
      const unread = !noticeRead.includes(cardIdOf(turn));
      const entry = map.get(turn.req) ?? { count: 0, read: 0, excerpt: '' };
      if (unread) {
        entry.count += 1;
        entry.excerpt = excerpt; // 最新未读的摘要（历史按时间升序:后出现的覆盖前条）
      } else {
        entry.read += 1;
        if (entry.count === 0) entry.excerpt = excerpt; // 没有未读时用已读摘要
      }
      map.set(turn.req, entry);
    }
    return map;
  }, [noticeTurnsVisible, noticeRead, noticeDismissed]);
  const tiers = relayCount(noticeTurnsVisible, noticeRead, noticeDismissed);

  /* ── 视图：原始数据 → 场景画什么；两次视图的差 → 演出 ── */
  const foremanText = useMemo(() => chatTurns.filter((turn) => turn.role === 'butler').at(-1)?.text.trim() ?? '', [chatTurns]);
  // 猫头鹰形态的数据源（管家工作台同款口径 owner 2026-11-28）:最后一轮对话的时间戳,
  // 闲满 10 分钟=打盹。presenceTick 只是让这个 useMemo 每 30 秒重算一次 Date.now()。
  const lastTurnAt = noticeTurns.at(-1)?.at ?? null;
  const idleForMs = lastTurnAt ? Date.now() - Date.parse(lastTurnAt) : 0;
  // 忙碌口径换成服务端真信号（本页流式 / 服务端回合在跑 / 主任消息排队）,打盹只在真闲时出现。
  const foremanBusyLive = chatStreaming !== null || butlerBusyLive || chatQueue.length > 0;
  const foremanSleeping = !foremanBusyLive && lastTurnAt !== null && idleForMs > 10 * 60_000;
  const view = useMemo(
    () =>
      buildView({
        ledger: data.ledger,
        queue: data.queue,
        groups: data.groups,
        approvals: data.approvals,
        trace: data.trace,
        tokens: data.tokens,
        requirements,
        rowsByThread,
        activeThreadIds,
        foremanText,
        foremanWaiting: tiers.waiting,
        foremanInfo: tiers.info,
        foremanBusy: foremanBusyLive,
        foremanSleeping,
        waitingByReq,
      }),
    [data, requirements, rowsByThread, activeThreadIds, foremanText, noticeTurns, noticeRead, noticeDismissed, foremanBusyLive, foremanSleeping, presenceTick, waitingByReq],
  );
  const prevView = useRef<FactoryView | null>(null);
  useEffect(() => {
    if (!view) return;
    const events = diffViews(prevView.current, view);
    prevView.current = view;
    if (events.length > 0) worldRef.current?.fx(events);
  }, [view]);

  /* ── 成长：经验 / 等级 / 成就全部现算；升级与新成就弹横幅、放礼花 ── */
  const today = new Date().toDateString();
  const progress = useMemo(
    () =>
      computeProgress({
        requirements: [...(requirements ?? []), ...(archived ?? [])],
        running: view?.running ?? 0,
        sessions: view?.tokens.sessions ?? 0,
        decidedToday: (data.approvals?.approvals.decided ?? []).filter((entry) => entry.decided_at && new Date(entry.decided_at).toDateString() === today).length,
        now: new Date(),
      }),
    // today 跨天时才要重算。
    [requirements, archived, data.approvals, view?.running, view?.tokens.sessions, today],
  );
  const [banners, setBanners] = useState<Banner[]>([]);
  const prevProgress = useRef<Progress | null>(null);
  useEffect(() => {
    // 需求还没读到时的空进度不算「上一刻」：否则数据一到就误报升级。
    if (requirements === null) return;
    const prev = prevProgress.current;
    prevProgress.current = progress;
    const seen = new Set(readJson<string[]>(SEEN_KEY, []));
    const fresh = progress.achievements.filter((entry) => entry.unlocked && !seen.has(entry.id));
    // 首次加载不补弹：已经到手的成就直接记成见过。
    if (!prev) {
      if (fresh.length > 0) writeJson(SEEN_KEY, [...seen, ...fresh.map((entry) => entry.id)]);
      return;
    }
    const events: FxEvent[] = [];
    const next: Banner[] = [];
    let id = Date.now();
    if (progress.level > prev.level) {
      events.push({ kind: 'levelup', level: progress.level, title: progress.title });
      next.push({ id: id++, kind: 'levelup', text: `升级！Lv.${progress.level} · ${progress.title}` });
    }
    for (const entry of fresh) {
      events.push({ kind: 'trophy', name: entry.name, icon: entry.icon });
      next.push({ id: id++, kind: 'trophy', text: `解锁成就 · ${entry.name}` });
    }
    if (fresh.length > 0) writeJson(SEEN_KEY, [...seen, ...fresh.map((entry) => entry.id)]);
    if (events.length > 0) {
      worldRef.current?.fx(events);
      setBanners((cur) => [...cur, ...next]);
    }
  }, [progress, requirements]);
  useEffect(() => {
    if (banners.length === 0) return;
    const timer = setTimeout(() => setBanners((cur) => cur.slice(1)), 4500);
    return () => clearTimeout(timer);
  }, [banners]);

  /* ── 选中 / 行动区 / 面板 ── */
  const [selectedReq, setSelectedReq] = useState<string | null>(null);
  const selected = view?.crates.find((crate) => crate.req === selectedReq) ?? null;
  const actions = useMemo(() => {
    const map = new Map<string, ActionBucket>();
    const ensure = (req: string): ActionBucket => {
      let bucket = map.get(req);
      if (!bucket) {
        bucket = { req, title: view?.crates.find((crate) => crate.req === req)?.title ?? req, queue: [], groups: [] };
        map.set(req, bucket);
      }
      return bucket;
    };
    for (const item of data.queue) if (item.req) ensure(item.req).queue.push(item);
    for (const group of data.groups) ensure(group.req).groups.push(group);
    return map;
  }, [data.queue, data.groups, view]);
  const selectedAction = selectedReq ? actions.get(selectedReq) ?? null : null;
  const [actionModal, setActionModal] = useState<ActionBucket | null>(null);

  const [panel, setPanel] = useState<PanelKey | null>(null);
  const [panelReq, setPanelReq] = useState<string | null>(null);
  // 签字台里的审阅台开合（dev 2026-12-16）：审阅台是面板内部状态,场景暂停要跟着它走。
  useEffect(() => {
    if (panel && popcardRef.current) popcardRef.current.scrollTop = 0;
  }, [panel, panelReq]);
  const [sessionThread, setSessionThread] = useState<string | null>(null);
  const [engine, setEngine] = useState<'claude-code' | 'opencode' | null>(null);
  const [approvalBusy, setApprovalBusy] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<{ lead: string; id: number } | null>(null);
  const toast = (lead: string) => setToastMsg({ lead, id: Date.now() });
  useEffect(() => {
    if (!toastMsg) return;
    const timer = setTimeout(() => setToastMsg(null), 4200);
    return () => clearTimeout(timer);
  }, [toastMsg]);

  // 交付物面板的「只看一张单」过滤：带 req（点桌角小箱子 / 选中卡的交付物钮）只看那张单，
  // 不带（HUD 的 📦）看全厂。
  const [dlvReq, setDlvReq] = useState<string | null>(null);
  const [traceFocus, setTraceFocus] = useState<string | null>(null);
  const openPanel = useCallback((key: PanelKey, req?: string) => {
    if (key === 'config') void inboxApi.butlerEngine().then((answer) => setEngine(answer.engine)).catch(() => {});
    if (key === 'dlv') setDlvReq(req ?? null);
    if (key === 'trace') setTraceFocus(req ?? null);
    setPanelReq(req ?? null);
    setPanel(key);
  }, []);
  /** 场景里点到的去处（buildings 的 OpenKey / 'thread'）。 */
  const openFromScene = useCallback((key: string, id?: string) => {
    if (key === 'thread') {
      if (id) setSessionThread(id);
      return;
    }
    if (key === 'archive') {
      // 桌旁的「入仓」按钮（owner 2026-12-11:已完成的单,桌旁直达）。
      if (id) {
        void archiveRequirement(id).finally(() => {
          reloadCore();
          toast('已入仓（归档）');
        });
      }
      return;
    }
    openPanel(key as PanelKey, id);
  }, [openPanel]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      if (sessionThread) setSessionThread(null);
      else if (actionModal) setActionModal(null);
      else if (panel) setPanel(null);
      else if (selectedReq) setSelectedReq(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sessionThread, actionModal, panel, selectedReq]);

  /* ── 签字（批阅台原件的完整签法：此后一律 / 项目 / 工人 / 备注）── */
  const decideApproval = async (id: string, decision: 'approve' | 'deny' | 'ignore', always: boolean, projectId?: string | null, agent?: string | null, note?: string) => {
    if (approvalBusy) return;
    setApprovalBusy(id);
    try {
      await inboxApi.butlerApprovalDecide(id, {
        decision,
        ...(always ? { always: true } : {}),
        ...(projectId !== undefined ? { project_id: projectId } : {}),
        ...(agent !== undefined ? { agent } : {}),
        ...(note && note.trim() ? { note: note.trim() } : {}),
      });
      reloadCore();
    } catch (cause) {
      toast(`签字没成：${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      setApprovalBusy(null);
    }
  };

  /* ── 配电箱 ── */
  const setMode = (action: ModeAction, mode: 'ask' | 'auto') => {
    void inboxApi.butlerApprovalSettings(action, mode).then(reloadCore).catch(() => toast('规则没存上，再试一次'));
  };
  const saveEngine = (next: 'claude-code' | 'opencode') => {
    void inboxApi.butlerEngineSave(next).then((answer) => setEngine(answer.engine)).catch(() => toast('机型没切上，再试一次'));
  };
  const clearMemory = (tier: 'conversation' | 'ledger' | 'all') => {
    const names = { conversation: '清对话记忆', ledger: '清需求台账', all: '全部清空' } as const;
    if (!window.confirm(`${names[tier]}不可恢复，确定执行？`)) return;
    void inboxApi.butlerDataClearMemory(tier).then(() => {
      toast(`${names[tier]}完成`);
      if (tier === 'conversation' || tier === 'all') {
        chatLoaded.current = false;
        setChatTurns([]);
        loadChat();
      }
    }).catch(() => toast('检修没执行成功'));
  };

  /* ── 派生 ── */
  const pending = data.approvals?.approvals.pending ?? [];
  const active = useMemo(() => (data.ledger ?? []).filter((row) => !row.archived && row.stage !== 'done'), [data.ledger]);
  const archivedRows = useMemo(() => (data.ledger ?? []).filter((row) => row.archived), [data.ledger]);
  const doneRows = useMemo(() => (data.ledger ?? []).filter((row) => !row.archived && row.stage === 'done'), [data.ledger]);
  const runningCount = useMemo(() => active.reduce((sum, row) => sum + (row.running || 0), 0), [active]);
  const lastReview = useMemo(() => {
    for (let i = data.trace.length - 1; i >= 0; i--) if (data.trace[i].type === 'review') return data.trace[i];
    return null;
  }, [data.trace]);
  // 全厂交付物聚合（出货带面板的数据源）：工坊同源 deliverables，新在前。
  const dlvEntries = useMemo<DlvEntry[]>(
    () =>
      (requirements ?? [])
        .flatMap((r) => (r.deliverables ?? []).map((d) => ({ ...d, reqTitle: r.title, reqId: r.id })))
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1)),
    [requirements],
  );
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setClock(new Date()), 10000);
    return () => clearInterval(timer);
  }, []);
  const clockText = `${String(clock.getHours()).padStart(2, '0')}:${String(clock.getMinutes()).padStart(2, '0')}`;

  const [muted, setMuted] = useState(() => readJson<boolean>(MUTE_KEY, false));
  const toggleMute = () =>
    setMuted((cur) => {
      const next = !cur;
      writeJson(MUTE_KEY, next);
      return next;
    });

  return (
    <div className="fct-root">
      <FactoryScene
        view={view}
        selected={selectedReq}
        muted={muted}
        paused={panel !== null || sessionThread !== null || actionModal !== null}
        onSelect={setSelectedReq}
        onOpen={openFromScene}
        onReady={(world) => {
          worldRef.current = world;
        }}
      />

      <FactoryHud
        view={view}
        progress={progress}
        selected={selected}
        action={selectedAction}
        clock={clockText}
        muted={muted}
        banners={banners}
        onOpen={openPanel}
        onSelect={setSelectedReq}
        onCodeReview={(req) => {
          toast('正在起代码评审页…');
          void startCodeReview(req).then((outcome) => {
            if (!outcome.ok) { toast(`代码评审没能打开：${outcome.error}`); return; }
            if (outcome.answer.url) window.open(outcome.answer.url, '_blank', 'noreferrer');
          });
        }}
        onArchive={(req) => {
          if (!window.confirm('把这张工单归档入库？未完成的也可以归档。')) return;
          void archiveRequirement(req).finally(() => {
            reloadCore();
            toast('已归档入库');
            setSelectedReq(null);
          });
        }}
        onOpenActions={() => {
          if (selectedAction) setActionModal(selectedAction);
        }}
        onToggleMute={toggleMute}
        onResetCamera={() => worldRef.current?.resetCamera()}
      />

      {/* 功能面板弹层 */}
      {panel && createPortal(
        <div className="fct-pop" onClick={(e) => { if (e.target === e.currentTarget) setPanel(null); }}>
          <div ref={popcardRef} className={`fct-popcard pn-inbox${panel === 'review' ? ' wide' : ''}${panel === 'dlv' ? ' dlv' : ''}${panel !== 'review' && panel !== 'dlv' ? ' grass' : ''}${panel === 'dossier' || panel === 'trace' ? ' fresh' : ''}${panel === 'foreman' ? ' chat fct-skin' : ''}`}>
            <div className="fct-pophead">
              <span className="pop-plaque">
                <i className="pop-ico" aria-hidden="true">{POP_ICON[panel] ?? '📋'}</i>
                <h2>{PANEL_META[panel].t}</h2>
              </span>
              <button type="button" className="fct-popclose" onClick={() => setPanel(null)} title="关闭（Esc）" aria-label="关闭">✕</button>
            </div>
            <div className="fct-popbody">
              {panel === 'foreman' && (
                <ChatPanel
                  turns={chatTurns}
                  streaming={chatStreaming ? { text: chatStreaming.text, process: chatStreaming.process } : null}
                  busy={foremanBusyLive}
                  queued={chatQueue}
                  error={chatError}
                  onSend={chatSend}
                  onStop={chatStop}
                  mentions={(view?.crates ?? []).filter((crate) => crate.station !== 'store').map((crate) => ({ id: crate.req, title: crate.title }))}
                />
              )}
              {panel === 'intake' && (
                <IntakePanel
                  recent={[...data.trace].reverse()}
                  onSend={(text) => {
                    chatSend(text, []);
                    setPanel('foreman');
                  }}
                />
              )}
              {panel === 'review' && (
                <ReviewPanel
                  model={data.approvals}
                  error={data.approvalsError}
                  busy={approvalBusy}
                  onDecide={(id, decision, always, projectId, agent, note) => void decideApproval(id, decision, always, projectId, agent, note)}
                  onRefresh={reloadCore}
                />
              )}
              {panel === 'waiting' && panelReq && (
                <WaitingPanel
                  req={panelReq}
                  title={view?.crates.find((crate) => crate.req === panelReq)?.title ?? panelReq}
                  turns={noticeTurnsVisible}
                  readIds={noticeRead}
                  onMarkRead={markNoticeRead}
                  onDismissCard={dismissNoticeCard}
                  onQuickSend={(quote, words) => {
                    chatSend(words, [], quote);
                    toast('已回复管家');
                  }}
                  dismissedIds={noticeDismissed}
                />
              )}
              {panel === 'dossier' && panelReq && (
                <DossierPanel req={panelReq} entries={data.trace} onOpenTrace={(req) => openPanel('trace', req)} />
              )}
              {panel === 'dlv' && (
                <>
                  {dlvReq && (
                    <div className="fct-dlvfilter">
                      <span className="fct-dlvfilter-ico" aria-hidden="true">🌱</span>
                      <div className="fct-dlvfilter-txt">
                        <small>只看这张需求结的果</small>
                        <b>{view?.crates.find((crate) => crate.req === dlvReq)?.title ?? dlvReq}</b>
                      </div>
                      <button type="button" className="fct-dlv-all" onClick={() => setDlvReq(null)}>看全厂</button>
                    </div>
                  )}
                  <DlvPanel entries={dlvReq ? dlvEntries.filter((entry) => entry.reqId === dlvReq) : dlvEntries} onToast={toast} />
                </>
              )}
              {panel === 'ship' && (
                <ShipPanel
                  done={doneRows.map((row) => ({ req: row.req, title: row.title, stage: row.stage }))}
                  archived={archivedRows.map((row) => ({ req: row.req, title: row.title, stage: row.stage }))}
                  onDossier={(req) => openPanel('dossier', req)}
                />
              )}
              {panel === 'watchdog' && (
                <WatchdogPanel
                  entries={data.trace}
                  titleOf={(t) => {
                    const exact = threadTitle.get(t);
                    if (exact) return exact;
                    for (const [id, title] of threadTitle) if (id.startsWith(t)) return title; // 旧电报里截断的 id 前缀
                    return null;
                  }}
                  onOpenThread={(t) => setSessionThread(t)}
                />
              )}
              {panel === 'trace' && (
                <TracePanel
                  entries={data.trace}
                  rows={data.ledger ?? []}
                  focusReq={traceFocus}
                  onOpenDossier={(req) => openPanel('dossier', req)}
                />
              )}
              {panel === 'board' && (
                <>
                  <span className="fct-fntag">承载：台账 + 审批 + 会话实时（GET /butler/*，每次现查）</span>
                  <div className="fct-mrow"><span className="grow">待厂长批示</span><b className="fct-amber">{pending.length} 件</b></div>
                  <div className="fct-mrow"><span className="grow">在跑工人</span><b className="fct-green">{runningCount} 位</b></div>
                  {lastReview && (
                    <div className="fct-mrow">
                      <span className="grow">最近回顾巡检</span>
                      <small>{timeWord(lastReview.at)} · {lastReview.summary}</small>
                    </div>
                  )}
                  {active.map((row) => (
                    <div key={row.req} className="fct-mrow">
                      <span className="grow">{row.title}</span>
                      <small>{row.live?.working ? '在出活' : row.running > 0 ? `${row.running} 会话活着` : '停着'}</small>
                    </div>
                  ))}
                  {active.length === 0 && <p className="fct-fnnote">线上没有工单。</p>}
                </>
              )}
              {panel === 'config' && (
                <>
                  <PowerPanel tokens={data.tokens} />
                    <ConfigPanel auto={data.approvals?.auto ?? null} engine={engine} onMode={setMode} onEngine={saveEngine} onClearMemory={clearMemory} onDeleteRequirement={reloadCore} onToast={toast} />
                </>
              )}
              {panel === 'orders' && (
                <OrdersPanel
                  view={view}
                  onPick={(req) => {
                    setSelectedReq(req);
                    worldRef.current?.focus(req);
                    setPanel(null);
                  }}
                />
              )}
              {panel === 'progress' && <ProgressPanel progress={progress} />}
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* 行动区弹框 */}
      {actionModal && createPortal(
        <ActionModal
          action={actionModal}
          onClose={() => setActionModal(null)}
          onOpenReq={(req) => {
            setActionModal(null);
            openPanel('dossier', req);
          }}
          onOpenApprovals={() => {
            setActionModal(null);
            openPanel('review');
          }}
        />,
        document.body,
      )}

      {/* 会话直播（ThreadPane 需要主窗样式作用域：pn-inbox 壳） */}
      {sessionThread && createPortal(
        <div className="fct-pop" onClick={(e) => { if (e.target === e.currentTarget) setSessionThread(null); }}>
          <div className="fct-threadcard">
            <div className="pn-inbox">
            <EmbeddedThread
              threadId={sessionThread}
              requirement={null}
              onClose={() => setSessionThread(null)}
              onChanged={() => {
                void inboxApi.thread(sessionThread).then((read) => putThread(qc, sessionThread, read));
              }}
            />
            </div>
          </div>
        </div>,
        document.body,
      )}

      {toastMsg && <div className="fct-toast">{toastMsg.lead}</div>}
    </div>
  );
}
