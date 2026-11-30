/**
 * 管家（approval "butler" 一期）：the Inbox's digital butler. Its owl lives in
 * the sidebar brand (left of "Plannotator Inbox") and opens — with the entry
 * animation — the full-screen butler view: the butler's avatar up top, the
 * dialog at the bottom. The brain is the daemon's butler chat route (the
 * configured model with the butler persona; history persists in the butler folder).
 */
import { useEffect, useRef, useState } from 'react';
import { copyTextToClipboard } from '@plannotator/ui/utils/clipboard';
import { isImeCompositionKey } from '@plannotator/ui/utils/commentSubmitKey';
import { Tip } from '@plannotator/ui/components/inbox-thread/Tip';
import { Icon } from '../icons';
import { inboxApi, type InboxButlerApprovalsModel, type InboxButlerLedgerRow } from '../api';

import { ButlerApprovals, ButlerAuthSettings } from './ButlerApprovals';
import { ButlerLedger } from './ButlerLedger';
import { ButlerTrace } from './ButlerTrace';
import { LiveDuty } from './LiveDuty';
import { ButlerCharacter, type ButlerMood } from './ButlerCharacter';
import { ButlerRichText } from './ButlerCards';
import { cardReplyOf } from './butler-card-protocol';
import { BUTLER_FILE_MAX_BYTES, BUTLER_FILE_MAX_COUNT } from '@plannotator/core/inbox-types';



/** 回复卡底部的时间（今天只报时分，跨天带日期）。 */
function butlerTimeOf(at: string): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  const sameDay = date.toDateString() === new Date().toDateString();
  return sameDay
    ? date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

interface ButlerTurn {
  at: string;
  role: 'you' | 'butler';
  text: string;
  files?: string[];
}

/** 待发送的附件：已读成 data URL，发送时原样上交（服务端按字节落盘 + 图片内联）。 */
interface PendingFile {
  id: string;
  name: string;
  mime: string;
  data: string;
}

export function Butler({ open: openProp, onOpenChange }: { open?: boolean; onOpenChange?: (open: boolean) => void } = {}) {
  // 开着不由内存丢（owner 2026-11-25「管家是一个单独的页面…现在一刷新就不见了」）：
  // 传入 open/onOpenChange 时由路由管（#butler，App 写地址），否则本地内存（旧行为）。
  const [openState, setOpenState] = useState(false);
  const open = openProp ?? openState;
  const setOpen = (value: boolean | ((current: boolean) => boolean)) => {
    const next = typeof value === 'function' ? value(open) : value;
    if (onOpenChange) onOpenChange(next);
    else setOpenState(next);
  };
  const [turns, setTurns] = useState<ButlerTurn[]>([]);
  const [draft, setDraft] = useState('');
  // 输入框的基础功能（owner 2026-11-25「关键的输入框的基础功能…图片文件等等」）：
  // 附件挑选/粘贴即读成 data URL 待发，超限当场拒绝；发送与文字一起走 chat 路由。
  const [pendingFiles, setPendingFiles] = useState<PendingFile[]>([]);
  const [compoError, setCompoError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const compoRef = useRef<HTMLTextAreaElement>(null);
  const [pending, setPending] = useState(false);
  const [sessionCopy, setSessionCopy] = useState<'idle' | 'busy' | 'copied' | 'failed'>('idle');
  // 形态即状态（owner 2026-11-28「用猫头鹰的形态来描述，别用绿点」）：会话探活
  // （null=还没探到；探活的 GET /butler/session 在服务端只是读缓存/续接，失败即不可用）
  // 与空闲计时的滴答。空闲阈值：最后一轮对话 10 分钟前。
  const [sessionLive, setSessionLive] = useState<boolean | null>(null);
  const [, setPresenceTick] = useState(0);
  /**
   * 这一轮的「过程」（owner 2026-11-26「看不到管家的思考过程和工具调用」）：模型的思考增量
   * 与工具调用，只属于正在进行的这一轮；历史里只存正文，所以下一轮开始时清空。
   */
  const [live, setLive] = useState<{ reasoning: string; tools: ButlerToolCall[] }>({ reasoning: '', tools: [] });
  const listRef = useRef<HTMLDivElement>(null);
  /** 概览列的计数（owner 2026-11-27 选定 B 布局：三块 + 前三件需求；行带完整台账行）。 */
  /** 全量活跃台账行（等你清单与新交付物徽标的数据源；概览行点击定位台账用）。 */
  const [ledgerRows, setLedgerRows] = useState<InboxButlerLedgerRow[]>([]);
  // 台账抽屉的定位（owner 2026-11-28 联动）：点概览行直达详情。
  const [ledgerPick, setLedgerPick] = useState<string | null>(null);
  /** header 上的刷新（owner 2026-11-28「刷新也放在 header 上」）：计数变化即触发台账重读。 */
  const [ledgerReload, setLedgerReload] = useState(0);
  // 新产物（owner 2026-11-28「有新的产物也有提示」）：看过台账详情即记下时点，
  // 之后最新一笔晚于它的就是「新」——需求行小点 + 台账按钮徽标。存 localStorage 跨会话。
  const [delivSeen, setDelivSeen] = useState<string | null>(() => {
    try { return localStorage.getItem('ib-butler-deliv-seen'); } catch { return null; }
  });
  const markDelivSeen = () => {
    const nowIso = new Date().toISOString();
    try { localStorage.setItem('ib-butler-deliv-seen', nowIso); } catch { /* 隐私模式等写不进就算了 */ }
    setDelivSeen(nowIso);
  };
  const openLedgerOf = (req: string | null) => {
    setLedgerPick(req);
    setSection('ledger');
  };
  const delivUnseen = ledgerRows.some((row) => (row.deliverables ?? 0) > 0 && row.deliverable_at && (!delivSeen || row.deliverable_at > delivSeen));
  const loadedRef = useRef(false);
  /**
   * 左侧菜单 + 右侧内容（owner 2026-11-27「改成 inbox 主页的风格，分成菜单和右侧内容
   * 区域」）：`section` 是菜单选中的一栏——对话、审批、台账；配置是菜单底部的一个入口，
   * 点开内容区整体换成配置。对话常驻为默认一栏。
   */
  const [section, setSection] = useState<'chat' | 'approvals' | 'ledger' | 'trace' | 'live' | 'config'>('chat');
  // PROTOTYPE（throwaway，owner 2026-11-30「回复卡样式丑，给几版对比，学豆包」）：
  // 回复卡样式四版（d=现状卡 / a=豆包无框头像 / b=软底左描条 / c=头部信息条），
  // 经 #butler&variant= 切换 + 底部悬浮条 + ←/→。选定后折回胜者、删除其余与切换条。
  const [replyVariant, setReplyVariant] = useState(() => (typeof window === 'undefined' ? 'd' : /[?&]variant=(\w+)/.exec(window.location.hash)?.[1]?.toLowerCase() ?? 'd'));
  useEffect(() => {
    if (!open) return;
    const onHash = () => setReplyVariant(/[?&]variant=(\w+)/.exec(window.location.hash)?.[1]?.toLowerCase() ?? 'd');
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, [open]);
  const [approvalsModel, setApprovalsModel] = useState<InboxButlerApprovalsModel | null>(null);
  const [approvalsError, setApprovalsError] = useState<string | null>(null);
  /** The Inbox's projects, for the card's project picker in the approval tab. */
  const [projects, setProjects] = useState<{ id: string; name: string; root: string }[]>([]);
  /** 这台收件箱能开的 agent（新建会话同一份），建卡审批选默认执行 agent 用。 */
  const [agents, setAgents] = useState<{ agent: string; name: string }[]>([]);
  const [approvalBusy, setApprovalBusy] = useState<string | null>(null);
  const approvalsPending = approvalsModel?.approvals.pending.length ?? 0;

  /** 审批页签的数据：打开时与每 5 秒读一次；决定/开关后再读。 */
  const loadApprovals = () => {
    void inboxApi
      .butlerApprovals()
      .then((answer) => {
        if (!answer || !answer.approvals || !Array.isArray(answer.approvals.pending)) throw new Error('审批数据读不出来。');
        setApprovalsModel(answer);
        setApprovalsError(null);
      })
      .catch((error: unknown) => {
        setApprovalsError(error instanceof Error ? error.message : String(error));
      });
  };

  useEffect(() => {
    if (!open) return;
    loadApprovals();
    void inboxApi.projectsList().then((answer) => setProjects(answer.projects ?? [])).catch(() => setProjects([]));
    void inboxApi.composeSessions().then((model) => setAgents((model.launch?.agents ?? []).map((entry) => ({ agent: entry.agent, name: entry.name })))).catch(() => setAgents([]));
    const timer = setInterval(loadApprovals, 5000);
    return () => clearInterval(timer);
  }, [open]);

  const decideApproval = async (id: string, decision: 'approve' | 'deny', always: boolean, projectId?: string | null, agent?: string | null, note?: string) => {
    if (approvalBusy) return;
    setApprovalBusy(id);
    setApprovalsError(null);
    try {
      await inboxApi.butlerApprovalDecide(id, {
        decision,
        ...(always ? { always: true } : {}),
        ...(projectId !== undefined ? { project_id: projectId } : {}),
        ...(agent !== undefined ? { agent } : {}),
        ...(note && note.trim() ? { note: note.trim() } : {}),
      });
      loadApprovals();
    } catch (error) {
      setApprovalsError(error instanceof Error ? error.message : String(error));
    } finally {
      setApprovalBusy(null);
    }
  };

  const setApprovalMode = async (action: 'create-requirement' | 'update-requirement' | 'launch-session' | 'archive-requirement' | 'stop-session' | 'set-stage', mode: 'ask' | 'auto') => {
    setApprovalsError(null);
    try {
      await inboxApi.butlerApprovalSettings(action, mode);
      loadApprovals();
    } catch (error) {
      setApprovalsError(error instanceof Error ? error.message : String(error));
    }
  };

  // ESC 收整页（与全屏面板的其它入口一致）。
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);
  // PROTOTYPE：←/→ 切换回复卡样式（输入框聚焦时不拦）。
  useEffect(() => {
    if (!open) return;
    const onCycle = (event: KeyboardEvent) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      const target = event.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      const order = ['d', 'a', 'b', 'c'];
      const at = order.indexOf(replyVariant);
      const next = order[(at + (event.key === 'ArrowLeft' ? -1 : 1) + order.length) % order.length];
      window.location.hash = `#butler&variant=${next}`;
    };
    window.addEventListener('keydown', onCycle);
    return () => window.removeEventListener('keydown', onCycle);
  }, [open, replyVariant]);

  // 打开时读历史（一次；此后本地追加），并探一次会话是否可用（猫头鹰在不在枝头）。
  useEffect(() => {
    if (!open || loadedRef.current) return;
    loadedRef.current = true;
    void inboxApi.butlerHistory().then((answer) => setTurns(answer.history ?? [])).catch(() => setTurns([]));
    void inboxApi.butlerSession().then(() => setSessionLive(true)).catch(() => setSessionLive(false));
  }, [open]);
  // 空闲滴答：页面开着时每 30 秒重估一次形态（闲满 10 分钟，猫头鹰趴下打盹）。
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => setPresenceTick((v) => v + 1), 30_000);
    return () => clearInterval(timer);
  }, [open]);

  // 事件唤醒（doc/管家-事件机制设计 §8.1）：管家自己开口说的话由服务端写进历史，
  // 这一页开着时每 5 秒对齐一次，主人当场看到「设计稿已交付，等你审阅」。
  // 正在流式的自己那条不动（pending），否则以服务端历史为准。
  useEffect(() => {
    if (!open) return;
    const timer = setInterval(() => {
      if (pending) return;
      void inboxApi
        .butlerHistory()
        .then((answer) => {
          const history = answer.history ?? [];
          setTurns((current) => (history.length > current.length ? history : current));
        })
        .catch(() => {});
    }, 5000);
    return () => clearInterval(timer);
  }, [open, pending]);

  // 概览列（B 布局）的台账计数：打开时与每 5 秒对一次，和对话历史同一节奏。
  // 全量活跃行另存（等你清单、新交付物徽标都从这里读），概览只摆前 3 条。
  useEffect(() => {
    if (!open) return;
    const load = () => {
      void inboxApi
        .butlerLedger()
        .then((answer) => {
          const active = (answer?.ledgers ?? []).filter((row) => !row.archived);
          setLedgerRows(active);
        })
        .catch(() => {});
    };
    load();
    const timer = setInterval(load, 5000);
    return () => clearInterval(timer);
  }, [open]);

  // 新消息/流式追加时滚到底。
  useEffect(() => {
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [turns, pending, open]);

  // 卡片自己报高度后，若列表本来贴着底部就继续贴底（M2：卡片加载不把视线甩走）。
  useEffect(() => {
    if (!open) return;
    const onCardResize = () => {
      const list = listRef.current;
      if (!list) return;
      if (list.scrollHeight - list.scrollTop - list.clientHeight < 120) list.scrollTop = list.scrollHeight;
    };
    window.addEventListener('butler:card-resize', onCardResize);
    return () => window.removeEventListener('butler:card-resize', onCardResize);
  }, [open]);

  const send = async () => {
    const message = draft.trim();
    if ((!message && pendingFiles.length === 0) || pending) return;
    setDraft('');
    const files = pendingFiles;
    setPendingFiles([]);
    await sendText(message, files);
  };

  /** 真正发一轮：输入框与卡片回话（「来自卡片：…」）共用同一条路径。 */
  const sendText = async (message: string, files: PendingFile[] = []) => {
    if (pending) return;
    setCompoError(null);
    setTurns((current) => [...current, { at: new Date().toISOString(), role: 'you', text: message, ...(files.length ? { files: files.map((file) => file.name) } : {}) }]);
    setPending(true);
    setLive({ reasoning: '', tools: [] });
    // 流式（v3，owner 2026-11-25「像 web 版一样」）：管家的回复随增量生长。
    const streamAt = new Date().toISOString();
    setTurns((current) => [...current, { at: streamAt, role: 'butler', text: '' }]);
    try {
      const reply = await inboxApi.butlerChatStream(
        message || `（发来了 ${files.length} 个附件）`,
        {
          onDelta: (delta) => {
            setTurns((current) => {
              const next = [...current];
              const last = next[next.length - 1]!;
              next[next.length - 1] = { ...last, text: last.text + delta };
              return next;
            });
          },
          onReasoning: (delta) => setLive((current) => ({ ...current, reasoning: current.reasoning + delta })),
          onTool: (tool) =>
            setLive((current) => ({
              ...current,
              tools: [...current.tools.filter((each) => each.id !== tool.id), { id: tool.id, name: tool.name, input: tool.input }],
            })),
          onToolResult: (result) =>
            setLive((current) => ({
              ...current,
              tools: current.tools.map((each) => (result.id !== null && each.id !== result.id ? each : { ...each, result: result.text })),
            })),
        },
        files.map((file) => ({ name: file.name, mime: file.mime, data: file.data })),
      );
      setTurns((current) => {
        const next = [...current];
        const last = next[next.length - 1]!;
        next[next.length - 1] = { ...last, at: new Date().toISOString(), text: reply };
        return next;
      });
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      setTurns((current) => {
        const next = [...current];
        const last = next[next.length - 1]!;
        return last.role === 'butler' && last.text === ''
          ? [...next.slice(0, -1), { ...last, text: `（管家没能回答：${why}）` }]
          : [...next, { at: new Date().toISOString(), role: 'butler' as const, text: `（管家没能回答：${why}）` }];
      });
    } finally {
      setPending(false);
    }
  };

  /** 右上角：复制「在终端打开管家会话」的命令（首点会先把会话起好）。 */
  const copySession = async () => {
    if (sessionCopy === 'busy') return;
    setSessionCopy('busy');
    try {
      const answer = await inboxApi.butlerSession();
      const ok = await copyTextToClipboard(answer.command);
      setSessionCopy(ok ? 'copied' : 'failed');
    } catch {
      setSessionCopy('failed');
    }
    setTimeout(() => setSessionCopy('idle'), 1800);
  };

  /** 粘贴事件里的文件（截图直接贴进来）。 */
  const takePastedFiles = (event: { clipboardData?: { files?: FileList | null } }): File[] => Array.from(event.clipboardData?.files ?? []);

  /** 挑选/粘贴的附件进待发区：数量与大小当场把关，读成 data URL（发送时原样上交）。 */
  const addFiles = (list: File[]) => {
    if (list.length === 0) return;
    const reasons: string[] = [];
    const accepted: File[] = [];
    for (const file of list) {
      if (pendingFiles.length + accepted.length >= BUTLER_FILE_MAX_COUNT) {
        reasons.push(`附件最多 ${BUTLER_FILE_MAX_COUNT} 个。`);
        break;
      }
      if (file.size > BUTLER_FILE_MAX_BYTES) {
        reasons.push(`「${file.name}」超过 ${Math.round(BUTLER_FILE_MAX_BYTES / 1024 / 1024)} MB，没收。`);
        continue;
      }
      accepted.push(file);
    }
    if (reasons.length > 0) setCompoError(reasons.join(' '));
    if (accepted.length === 0) return;
    void Promise.all(
      accepted.map(
        (file) =>
          new Promise<PendingFile>((done, fail) => {
            const reader = new FileReader();
            reader.onload = () => done({ id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, name: file.name || '未命名', mime: file.type || 'application/octet-stream', data: String(reader.result ?? '') });
            reader.onerror = () => fail(reader.error ?? new Error(`「${file.name}」读不出来。`));
            reader.readAsDataURL(file);
          }),
      ),
    )
      .then((read) => {
        setPendingFiles((current) => [...current, ...read].slice(0, BUTLER_FILE_MAX_COUNT));
        setCompoError(null);
      })
      .catch((why: unknown) => setCompoError(why instanceof Error ? why.message : String(why)));
  };

  const dropFile = (id: string) => setPendingFiles((current) => current.filter((file) => file.id !== id));

  /** 打断管家正在流式的回复（owner 2026-11-27「类似 interrupt 功能」）：服务端 abort，
   *  SSE 会以 done+stopped 帧收尾，已生成的部分保留在对话里。 */
  // 实况面板顶部的全局三数（概览列收敛后由实况承担）。


  const stopStream = () => {
    void inboxApi.butlerStop().catch(() => {});
  };


  // 猫头鹰的形态（owner 2026-11-28）：睁眼立在枝头=在线；闲满 10 分钟趴下打盹=空闲；
  // 会话探活失败=不在枝头（不可用）。说话时扑翅（working），复制命令的欢呼（happy）
  // 只盖过站姿，不盖过忙碌与不可用。
  const lastTurnAt = turns.length ? turns[turns.length - 1]!.at : null;
  const idleForMs = lastTurnAt ? Date.now() - Date.parse(lastTurnAt) : 0;
  const presence: ButlerMood = sessionLive === false ? 'gone' : lastTurnAt && idleForMs > 10 * 60_000 ? 'sleep' : 'idle';
  const owlMood: ButlerMood = pending ? 'working' : presence === 'gone' ? 'gone' : sessionCopy === 'copied' ? 'happy' : presence;
  const owlTitle = pending
    ? '管家在线 · 正在说话'
    : presence === 'gone'
      ? '管家会话不可用'
      : presence === 'sleep'
        ? '管家打盹中 · 有一阵子没说话了'
        : '管家在线';
  // 待批按需求归属（owner 2026-11-28「状态也要体现到需求卡上」）：审批单自带目标需求。
  const pendingByReq = new Map<string, number>();
  const totalsNeedYou = ledgerRows.reduce((sum, row) => sum + row.waiting, 0);
  const totalsRunning = ledgerRows.reduce((sum, row) => sum + (row.live?.sessions ?? 0), 0);
  const totalsPending = approvalsPending;
  for (const approval of approvalsModel?.approvals.pending ?? []) {
    const req = approval.detail.requirement;
    if (req) pendingByReq.set(req, (pendingByReq.get(req) ?? 0) + 1);
  }
  const pendingByReqRecord = Object.fromEntries(pendingByReq);

  return (
    <>
      {open && (
        <div className="ib-butler-pane" role="dialog" aria-label="管家">
          {/* 第一列菜单（owner 2026-11-27「猫头鹰图标和对话按钮去掉；概览内容放菜单下方」）：
              审批/台账 + 概览统计 + 底部 配置/终端。对话是常驻页，不设按钮。 */}
          <nav className="ib-butler-nav" aria-label="管家面板">
            <div className="ib-butler-nav-group" role="tablist" aria-label="管家视图">
              <button type="button" className="ib-butler-navbtn" role="tab" aria-selected={section === 'approvals'} data-on={section === 'approvals'} onClick={() => setSection(section === 'approvals' ? 'chat' : 'approvals')}>
                <Icon name="checkCircle" size={15} />
                审批
                {approvalsPending > 0 && <span className="ib-butler-railbadge">{approvalsPending}</span>}
              </button>
              <button type="button" className="ib-butler-navbtn" role="tab" aria-selected={section === 'ledger'} data-on={section === 'ledger'} onClick={() => setSection(section === 'ledger' ? 'chat' : 'ledger')}>
                <Icon name="book" size={15} />
                台账
                {delivUnseen && <span className="ib-butler-raildot" title="有新交付物" />}
              </button>
              <button type="button" className="ib-butler-navbtn" role="tab" aria-selected={section === 'trace'} data-on={section === 'trace'} onClick={() => setSection(section === 'trace' ? 'chat' : 'trace')}>
                <Icon name="map" size={15} />
                行为
              </button>
              <button type="button" className="ib-butler-navbtn" role="tab" aria-selected={section === 'live'} data-on={section === 'live'} onClick={() => setSection(section === 'live' ? 'chat' : 'live')}>
                <Icon name="play" size={15} />
                实况
              </button>
            </div>
            <div className="ib-butler-nav-foot">
              <button
                type="button"
                className="ib-butler-navbtn"
                role="tab"
                aria-selected={section === 'config'}
                data-on={section === 'config'}
                onClick={() => setSection(section === 'config' ? 'chat' : 'config')}
              >
                <Icon name="settings" size={15} />
                配置
              </button>
              <Tip content="复制在终端打开管家会话的命令">
                <button
                  type="button"
                  className="ib-butler-navbtn ib-butler-nav-ico"
                  aria-label="复制管家会话的终端命令"
                  data-butler-session-copy={sessionCopy}
                  onClick={() => void copySession()}
                >
                  <Icon name={sessionCopy === 'copied' ? 'check' : 'terminal'} size={15} />
                </button>
              </Tip>
            </div>
          </nav>
          {/* 对话常驻；审批/台账/配置从右侧抽屉盖上来。 */}
          <div className="ib-butler-content">
            <div className="ib-butler-chat" data-empty={turns.length === 0 && !pending ? '' : undefined}>
              {/* 猫头鹰悬浮在对话区顶部中间（owner 2026-11-28「ib-butler-top 太占地方，去掉，
                  avatar 悬浮在顶部中间就够了，关闭按钮也去掉」）：不占布局高度，内容从它身下
                  滚过；空场时隐藏——首屏那只 192 的大猫头鹰才是主角。 */}
              {!(turns.length === 0 && !pending) && (
                <span className="ib-butler-avatar" title={owlTitle} aria-hidden="true">
                  <ButlerCharacter size={112} mood={owlMood} />
                </span>
              )}
                <div className="ib-butler-list" ref={listRef}>
                  {turns.length === 0 && !pending ? (
                    <div className="ib-butler-hero">
                      <span className="ib-butler-hero-badge">
                        <ButlerCharacter size={192} mood={sessionCopy === 'copied' ? 'happy' : 'idle'} />
                      </span>
                      <h2 className="ib-butler-hero-word">{butlerGreeting()}</h2>
                      <p className="ib-butler-hero-sub">我盯着每件事的进展，有动静会先说；真正动手，从需求卡片开启会话。</p>
                      <div className="ib-butler-ideas">
                        {BUTLER_IDEAS.map((idea) => (
                          <button
                            key={idea}
                            type="button"
                            className="ib-butler-idea"
                            onClick={() => {
                              setDraft(idea);
                              compoRef.current?.focus();
                            }}
                          >
                            {idea}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <>
                      {turns.map((turn, index) => {
                        // 管家的话按 markdown 画（ui 的净化渲染；流式中仍在长的最后一条保持纯文本，
                        // 完成的那一刻成格式化——不做逐增量重排）。
                        const streaming = pending && index === turns.length - 1 && turn.role === 'butler';
                        const showProcess = index === turns.length - 1 && turn.role === 'butler' && (live.reasoning !== '' || live.tools.length > 0);
                        const inner = (
                          <>
                            {showProcess && <ButlerProcess reasoning={live.reasoning} tools={live.tools} streaming={streaming || pending} answered={turn.text !== ''} />}
                            {turn.files && turn.files.length > 0 && (
                              <span className="ib-butler-files" aria-label="附件">
                                <Icon name="clip" size={12} /> {turn.files.join('、')}
                              </span>
                            )}
                            {turn.role === 'butler' ? (
                              <ButlerRichText text={turn.text} streaming={streaming} onCardMessage={(text) => void sendText(text)} />
                            ) : cardReplyOf(turn.text) !== null ? (
                              // 卡片按钮回话：不是主人打字，用专门的标记画（M2）。
                              <span className="ib-butler-cardreply">
                                <Icon name="checkCircle" size={12} />
                                {cardReplyOf(turn.text)}
                              </span>
                            ) : (
                              turn.text
                            )}
                          </>
                        );
                        const foot = (
                          <span className="ib-butler-msg-foot">
                            <Icon name="clock" size={11} />
                            管家 · {butlerTimeOf(turn.at)}
                          </span>
                        );
                        // PROTOTYPE：a/b/c 三版新样式；走默认（d）= 现状卡。
                        if (turn.role === 'butler' && replyVariant === 'a') {
                          return (
                            <div key={`${turn.at}-${index}`} className="ib-butler-msg ib-bp-a">
                              <span className="ib-bp-avatar" aria-hidden="true">管</span>
                              <div className="ib-bp-a-main">
                                {inner}
                                <span className="ib-bp-meta">
                                  <Icon name="clock" size={11} /> 管家 · {butlerTimeOf(turn.at)}
                                  <button type="button" className="ib-bp-act" aria-label="复制回复" onClick={() => void copyTextToClipboard(turn.text)}>
                                    <Icon name="copy" size={12} />
                                  </button>
                                </span>
                              </div>
                            </div>
                          );
                        }
                        if (turn.role === 'butler' && replyVariant === 'b') {
                          return (
                            <div key={`${turn.at}-${index}`} className="ib-butler-msg ib-bp-b">
                              <span className="ib-bp-head">
                                <b>管家</b>
                                <span className="ib-bp-time"><Icon name="clock" size={11} /> {butlerTimeOf(turn.at)}</span>
                              </span>
                              {inner}
                            </div>
                          );
                        }
                        if (turn.role === 'butler' && replyVariant === 'c') {
                          return (
                            <div key={`${turn.at}-${index}`} className="ib-butler-msg ib-bp-c">
                              <span className="ib-bp-head">
                                <span className="ib-bp-avatar" aria-hidden="true">管</span>
                                <b>管家</b>
                                <span className="ib-bp-time"><Icon name="clock" size={11} /> {butlerTimeOf(turn.at)}</span>
                              </span>
                              {inner}
                              <button type="button" className="ib-bp-copy" aria-label="复制回复" onClick={() => void copyTextToClipboard(turn.text)}>
                                <Icon name="copy" size={12} /> 复制
                              </button>
                            </div>
                          );
                        }
                        return (
                          <div key={`${turn.at}-${index}`} className={`ib-butler-msg ib-butler-msg-${turn.role}`}>
                            {inner}
                            {turn.role === 'butler' && foot}
                          </div>
                        );
                      })}
                      {pending && (
                        <div className="ib-butler-msg ib-butler-msg-butler ib-butler-typing" aria-label="管家正在回复">
                          <span className="ib-butler-dots" aria-hidden="true">
                            <i />
                            <i />
                            <i />
                          </span>
                        </div>
                      )}
                    </>
                  )}
                </div>
                <div className="ib-butler-inputrow">
                  {compoError && (
                    <p className="ib-butler-compoerr" role="alert">{compoError}</p>
                  )}
                  <div className="ib-butler-compo">
                    {pendingFiles.length > 0 && (
                      <div className="ib-butler-chips" aria-label="待发送附件">
                        {pendingFiles.map((file) => (
                          <span key={file.id} className="ib-butler-chip">
                            <Icon name={file.mime.startsWith('image/') ? 'artifacts' : 'doc'} size={12} />
                            <span className="ib-butler-chip-name" dir="auto">{file.name}</span>
                            <button type="button" className="ib-butler-chip-x" aria-label={`移除附件 ${file.name}`} onClick={() => dropFile(file.id)}>
                              <Icon name="x" size={10} />
                            </button>
                          </span>
                        ))}
                      </div>
                    )}
                    <div className="ib-butler-entry">
                      <Tip content="添加附件（图片、文件）">
                        <button type="button" className="ib-butler-add" aria-label="添加附件" onClick={() => fileInputRef.current?.click()}>
                          <Icon name="clip" size={16} />
                        </button>
                      </Tip>
                      <textarea
                        ref={compoRef}
                        className="ib-butler-input"
                        rows={2}
                        dir="auto"
                        placeholder="对管家说点什么…（可粘贴图片）"
                        value={draft}
                        disabled={pending}
                        onChange={(event) => setDraft(event.target.value)}
                        onPaste={(event) => {
                          const files = takePastedFiles(event);
                          if (files.length > 0) {
                            event.preventDefault();
                            addFiles(files);
                          }
                        }}
                        onKeyDown={(event) => {
                          const enter = event.key === 'Enter';
                          if (enter) event.stopPropagation();
                          if (isImeCompositionKey(event) || !enter) return;
                          if (event.shiftKey) return;
                          event.preventDefault();
                          if (!pending) void send();
                        }}
                      />
                      <button
                        type="button"
                        className="ib-butler-send"
                        aria-label={pending ? '停止' : '发送'}
                        onClick={() => (pending ? stopStream() : void send())}
                        disabled={!pending && !draft.trim() && pendingFiles.length === 0}
                      >
                        {pending ? <ButlerStopGlyph /> : <ButlerSendGlyph />}
                      </button>
                    </div>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="ib-butler-fileinput"
                    aria-hidden="true"
                    tabIndex={-1}
                    onChange={(event) => {
                      addFiles(Array.from(event.target.files ?? []));
                      event.target.value = '';
                    }}
                  />
                </div>
              </div>
              <aside className="ib-butler-side" data-open={section !== 'chat'} aria-hidden={section === 'chat'} aria-label={section === 'config' ? '配置' : section === 'trace' ? '行为' : section === 'live' ? '实况' : section === 'ledger' ? '台账' : '审批'}>
                <div className="ib-butler-side-inner">
                  <header className="ib-butler-side-head">
                    <div>
                      {section !== 'trace' && section !== 'ledger' && section !== 'live' && <span className="ib-butler-side-kicker">{section === 'config' ? 'SETTINGS' : 'APPROVALS'}</span>}
                      {/* 台账详情：返回箭头进大标题（owner 2026-11-28「放 header 大标题前面加个返回箭头」）。 */}
                      {section === 'ledger' && ledgerPick ? (
                        <h2 className="is-back">
                          <button type="button" className="ib-butler-led-backbtn" onClick={() => setLedgerPick(null)} aria-label="返回全部台账">
                            <Icon name="chevL" size={15} />
                          </button>
                          <span>{ledgerRows.find((row) => row.req === ledgerPick)?.title ?? '台账'}</span>
                        </h2>
                      ) : (
                        <h2>{section === 'config' ? '配置' : section === 'trace' ? '行为' : section === 'live' ? '实况' : section === 'ledger' ? '台账' : '待批事项'}</h2>
                      )}
                    </div>
                    <div className="ib-butler-side-acts">
                      {section === 'ledger' && (
                        <Tip content="刷新">
                          <button type="button" className="ib-iconbtn" onClick={() => setLedgerReload((v) => v + 1)} aria-label="刷新台账">
                            <Icon name="restart" size={14} />
                          </button>
                        </Tip>
                      )}
                      <Tip content="收起">
                        <button type="button" className="ib-iconbtn" onClick={() => setSection('chat')} aria-label="收起侧栏">
                          <Icon name="x" />
                        </button>
                      </Tip>
                    </div>
                  </header>
                  <div className="ib-butler-side-body">
                    {section === 'approvals' && (
                      <ButlerApprovals
                        model={approvalsModel}
                        projects={projects}
                        onProjectsChanged={setProjects}
                        agents={agents}
                        error={approvalsError}
                        busy={approvalBusy}
                        onDecide={(id, decision, always, projectId, agent, note) => void decideApproval(id, decision, always, projectId, agent, note)}
                        onRefresh={loadApprovals}
                      />
                    )}
                    {section === 'trace' && <ButlerTrace open={section === 'trace'} rows={ledgerRows} />}
                    {section === 'live' && <LiveDuty rows={ledgerRows} totals={{ needYou: totalsNeedYou, running: totalsRunning, pending: totalsPending }} pendingByReq={pendingByReqRecord} delivSeen={delivSeen} onOpenReq={openLedgerOf} onOpenApprovals={() => setSection('approvals')} />}
                    {section === 'ledger' && (
                      <ButlerLedger
                        open={section === 'ledger'}
                        pick={ledgerPick}
                        onPick={setLedgerPick}
                        reload={ledgerReload}
                        onOpenDetail={markDelivSeen}
                      />
                    )}
                    {section === 'config' && (
                      <ButlerAuthSettings
                        model={approvalsModel}
                        error={approvalsError}
                        onMode={(action, mode) => void setApprovalMode(action, mode)}
                      />
                    )}
                  </div>
                </div>
              </aside>
          </div>
          {/* PROTOTYPE：切换条随原型删除，不设生产门（本收件箱只跑生产构建，门上就看不见了）。 */}
          {open && (
            <div className="ib-bp-bar" aria-label="回复卡样式原型切换">
              <button type="button" aria-label="上一版" onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))}>←</button>
              <span>{{ d: 'D · 现状卡', a: 'A · 豆包无框', b: 'B · 软底描条', c: 'C · 头部信息卡' }[replyVariant] ?? replyVariant}</span>
              <button type="button" aria-label="下一版" onClick={() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }))}>→</button>
            </div>
          )}
        </div>
      )}
    </>
  );
}

/** 一轮里的工具调用（过程视图用；历史不存）。 */
interface ButlerToolCall {
  id: string;
  name: string;
  input: Record<string, unknown>;
  result?: string;
}

/**
 * 一轮对话的过程（owner 2026-11-26「看不到管家的思考过程和工具调用」）：可折叠的「思考」，
 * 加上每次工具调用的名字、输入摘要与结果。回答开始出现后「思考」自动收起；下一轮开始时整块清空。
 */
function ButlerProcess({ reasoning, tools, streaming, answered }: { reasoning: string; tools: ButlerToolCall[]; streaming: boolean; answered: boolean }) {
  return (
    <div className="ib-butler-proc">
      {reasoning !== '' && (
        <details className="ib-butler-think" open={!answered}>
          <summary>
            <span className="ib-butler-proc-k">思考</span>
            <span className="ib-butler-proc-n">{streaming && !answered ? '正在想…' : `${reasoning.length} 字`}</span>
          </summary>
          <div className="ib-butler-think-body">{reasoning}</div>
        </details>
      )}
      {tools.length > 0 && (
        <div className="ib-butler-tools">
          {tools.map((tool) => (
            <details key={tool.id} className="ib-butler-tool" data-done={tool.result !== undefined}>
              <summary>
                <span className="ib-butler-tool-name">{tool.name}</span>
                <span className="ib-butler-tool-arg">{butlerToolArg(tool.input)}</span>
                <span className="ib-butler-tool-state">{tool.result === undefined ? (streaming ? '运行中' : '已结束') : '完成'}</span>
              </summary>
              {tool.result !== undefined && <pre className="ib-butler-tool-out">{tool.result.slice(0, 2000)}</pre>}
            </details>
          ))}
        </div>
      )}
    </div>
  );
}

/** 工具输入的一行摘要：常见字段优先，否则 JSON 截断。 */
function butlerToolArg(input: Record<string, unknown>): string {
  for (const key of ['command', 'path', 'filePath', 'file_path', 'pattern', 'query', 'url', 'description']) {
    const value = input[key];
    if (typeof value === 'string' && value.trim()) return value.length > 90 ? `${value.slice(0, 90)}…` : value;
  }
  const json = JSON.stringify(input);
  return json.length > 90 ? `${json.slice(0, 90)}…` : json;
}

/** 时辰问候：管家开口的第一句。 */
function butlerGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return '夜深了，管家在。';
  if (hour < 11) return '早上好。';
  if (hour < 13) return '中午好。';
  if (hour < 18) return '下午好。';
  return '晚上好。';
}

/** 起步的建议（点一下填进输入框）：都是管家真的做得到的事。 */
const BUTLER_IDEAS: readonly string[] = ['现在什么情况？', '帮我把一个想法整理成需求', '计划评审是怎么用的？', '代码评审的结论会去哪里？'];

/** 停止键的方块（打断正在流式的回复）。 */
function ButlerStopGlyph() {
  return (
    <svg className="ib-ic" width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <rect x="6" y="6" width="12" height="12" rx="2.5" fill="currentColor" />
    </svg>
  );
}

/** 发送键的回车箭头（会话流同款）。 */
function ButlerSendGlyph() {
  return (
    <svg className="ib-ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M19 5v6a4 4 0 0 1-4 4H5" />
      <path d="M9 11l-4 4 4 4" />
    </svg>
  );
}
