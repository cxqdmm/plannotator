/**
 * 管家行为电报的「动态上下文」解析（owner 2026-12-15「不知道管家的动态上下文是什么」）：
 * 服务端处理一轮时把注入给管家的需求上下文原文（【需求上下文】…）存进 trace 的 context 字段；
 * 旧记录没有 context，就从 detail（喂给管家的完整提示词）里抽那一段兜底。
 *
 * 纯函数（无 React）：把那段给模型读的分行文字解析成结构化小节，页面画成好读的卡片。
 */
import type { InboxButlerTraceEntry } from '../api';

/** 今天的短时间：今天给钟点，往年月日都给。 */
export function timeWord(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const now = new Date();
  const hm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`;
  const sameDay = at.toDateString() === now.toDateString();
  if (sameDay) return hm;
  const md = `${at.getMonth() + 1}-${at.getDate()}`;
  return at.getFullYear() === now.getFullYear() ? `${md} ${hm}` : `${at.getFullYear()}-${md} ${hm}`;
}

export interface TraceContextDlv {
  id: string;
  verdict: string;
  kind: string;
  title: string;
  by: string;
  time: string;
  approval: string | null;
  ref: string;
}

export interface TraceContextApproval {
  id: string;
  action: string;
  actionLabel: string;
  title: string;
  time: string;
}

export interface TraceContextSession {
  label: string;
  host: string;
  status: string;
  busy: 'busy' | 'idle' | 'unknown';
}

export interface TraceContextTodo {
  kind: 'owner' | 'butler' | 'session' | 'ledger-owner' | 'ledger-session' | 'ledger-butler';
  tag: string;
  text: string;
}

export interface TraceContextTimeline {
  time: string;
  text: string;
}

export interface ParsedTraceContext {
  /** 真 = 标准【需求上下文】段；假 = 别的动态原文（台账指针 / chat digest / 旧提示词）。 */
  isSnapshot: boolean;
  title: string;
  req: string;
  stage: string;
  priority: string;
  locked: boolean;
  archived: boolean;
  changesRaw: string;
  changeItems: { no: string; open: boolean; what: string }[];
  deliverables: TraceContextDlv[];
  approvals: TraceContextApproval[];
  sessions: TraceContextSession[];
  todos: TraceContextTodo[];
  timeline: TraceContextTimeline[];
  lastReview: string;
  warnings: string[];
  leftover: string[];
}

const ACTION_WORD: Record<string, string> = {
  'create-requirement': '立卡',
  'update-requirement': '改卡',
  'launch-session': '开工',
  'stop-session': '停工',
  'set-stage': '换站',
  'request-review': '送审',
  'annotate-deliverable': '登记交付物',
  'register-project': '登记项目',
  'record-review': '落回顾',
  'record-change': '记变更',
};

const TODO_PREFIX: { prefix: string; kind: TraceContextTodo['kind']; tag: string }[] = [
  { prefix: '等你：', kind: 'owner', tag: '等你' },
  { prefix: '管家：', kind: 'butler', tag: '管家' },
  { prefix: '等会话：', kind: 'session', tag: '等会话' },
  // 旧快照原文（兼容以前存下的动态上下文）
  { prefix: '实时·等你：', kind: 'owner', tag: '实时·等你' },
  { prefix: '实时·管家：', kind: 'butler', tag: '实时·管家' },
  { prefix: '台账·等你：', kind: 'ledger-owner', tag: '台账·等你' },
  { prefix: '台账·等会话：', kind: 'ledger-session', tag: '台账·等会话' },
  { prefix: '台账·管家：', kind: 'ledger-butler', tag: '台账·管家' },
  { prefix: '管家待办：', kind: 'butler', tag: '管家' },
  { prefix: '台账·等管家：', kind: 'ledger-butler', tag: '台账·管家' },
];

export function parseTraceContext(raw: string): ParsedTraceContext {
  const text = (raw ?? '').replace(/\r\n/g, '\n').trim();
  const lines = text.split('\n');
  const empty: ParsedTraceContext = {
    isSnapshot: false,
    title: '',
    req: '',
    stage: '',
    priority: '',
    locked: false,
    archived: false,
    changesRaw: '',
    changeItems: [],
    deliverables: [],
    approvals: [],
    sessions: [],
    todos: [],
    timeline: [],
    lastReview: '',
    warnings: [],
    leftover: [],
  };
  const head = /^【需求上下文】《([\s\S]*)》[（(]([^（）()]+)[）)]\s*$/.exec(lines[0] ?? '');
  if (!head) {
    return { ...empty, isSnapshot: false, leftover: lines.filter((line) => line.trim()) };
  }
  const parsed: ParsedTraceContext = { ...empty, isSnapshot: true, title: head[1].trim(), req: head[2].trim() };
  type State = 'none' | 'deliverables' | 'approvals' | 'sessions' | 'todos' | 'timeline';
  let state: State = 'none';

  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      state = 'none';
      continue;
    }
    // 节标题（非 `- ` 开头）
    if (!trimmed.startsWith('- ')) {
      if (trimmed.startsWith('阶段：')) {
        for (const part of trimmed.split(' · ')) {
          if (part.startsWith('阶段：')) parsed.stage = part.slice(3).trim();
          else if (part.startsWith('优先级：')) parsed.priority = part.slice(4).trim();
          else if (part.startsWith('卡已锁')) parsed.locked = true;
          else if (part.startsWith('已归档')) parsed.archived = true;
        }
        state = 'none';
        continue;
      }
      if (trimmed.startsWith('变更：')) {
        parsed.changesRaw = trimmed.slice(3).trim();
        parsed.changeItems = parsed.changesRaw
          .split('；')
          .map((chunk) => /^R(\d+)(未决|已消化)[（(]([\s\S]*)[）)]$/.exec(chunk.trim()))
          .filter((m): m is RegExpExecArray => m !== null)
          .map((m) => ({ no: m[1], open: m[2] === '未决', what: m[3].trim() }));
        state = 'none';
        continue;
      }
      if (/^交付物（\d+）：$/.test(trimmed)) {
        state = 'deliverables';
        continue;
      }
      if (/^挂着的审批（\d+）：$/.test(trimmed)) {
        state = 'approvals';
        continue;
      }
      if (/^活会话（\d+）：$/.test(trimmed)) {
        state = 'sessions';
        continue;
      }
      if (trimmed === '待处理：') {
        state = 'todos';
        continue;
      }
      if (/^最近进展（\d+ 条/.test(trimmed)) {
        state = 'timeline';
        continue;
      }
      if (trimmed.startsWith('上次回顾：')) {
        parsed.lastReview = trimmed.slice(5).trim();
        state = 'none';
        continue;
      }
      if (trimmed.startsWith('⚠')) {
        parsed.warnings.push(trimmed);
        state = 'none';
        continue;
      }
      parsed.leftover.push(trimmed);
      state = 'none';
      continue;
    }

    const item = trimmed.slice(2).trim();
    if (state === 'deliverables') {
      if (item === '（无）') continue;
      const m = /^(.*?)｜(.*?)｜\[(.*?)\]《([\s\S]*)》｜by (.*?)｜(\d{1,2}:\d{2})(?:｜审批 ([^｜]*))?｜ref: ([\s\S]*)$/.exec(item);
      if (m) {
        parsed.deliverables.push({ id: m[1], verdict: m[2], kind: m[3], title: m[4], by: m[5], time: m[6], approval: m[7] ?? null, ref: m[8] });
      } else {
        parsed.leftover.push(trimmed);
      }
      continue;
    }
    if (state === 'approvals') {
      const m = /^([^｜]+)｜([^｜]+)｜([\s\S]*)｜(\d{1,2}:\d{2})$/.exec(item);
      if (m) {
        parsed.approvals.push({ id: m[1], action: m[2], actionLabel: ACTION_WORD[m[2]] ?? m[2], title: m[3], time: m[4] });
      } else {
        parsed.leftover.push(trimmed);
      }
      continue;
    }
    if (state === 'sessions') {
      const m = /^([\s\S]*)（([^（）]*)）· (.*)$/.exec(item);
      if (m) {
        const status = m[3].trim();
        parsed.sessions.push({
          label: m[1],
          host: m[2],
          status,
          busy: status === '在出活' ? 'busy' : status === '闲置' ? 'idle' : 'unknown',
        });
      } else {
        parsed.leftover.push(trimmed);
      }
      continue;
    }
    if (state === 'todos') {
      const known = TODO_PREFIX.find((entry) => item.startsWith(entry.prefix));
      if (known) {
        parsed.todos.push({ kind: known.kind, tag: known.tag, text: item.slice(known.prefix.length) });
      } else {
        parsed.todos.push({ kind: 'owner', tag: '等你', text: item });
      }
      continue;
    }
    if (state === 'timeline') {
      const m = /^(\d{1,2}:\d{2}) ([\s\S]*)$/.exec(item);
      if (m) parsed.timeline.push({ time: m[1], text: m[2] });
      else parsed.timeline.push({ time: '', text: item });
      continue;
    }
    parsed.leftover.push(trimmed);
  }
  return parsed;
}

/** 取一条电报的动态上下文：优先新字段 context，旧记录从 detail 的【需求上下文】段抽。 */
export function contextTextOf(entry: InboxButlerTraceEntry): { text: string; source: 'stored' | 'legacy' | 'none' } {
  if (entry.context && entry.context.trim()) return { text: entry.context.trim(), source: 'stored' };
  const detail = entry.detail ?? '';
  const at = detail.indexOf('【需求上下文】');
  if (at < 0) return { text: '', source: 'none' };
  const rest = detail.slice(at);
  const cut = rest.search(/\n(?:请处理这一组事件|对主人开口)/);
  const text = (cut >= 0 ? rest.slice(0, cut) : rest).trim();
  return text ? { text, source: 'legacy' } : { text: '', source: 'none' };
}

/** 取一条电报喂给管家的事件行：优先结构化 events，旧记录从 detail 的「未处理事件」段抽。 */
export function eventsOf(entry: InboxButlerTraceEntry): string[] {
  if (Array.isArray(entry.events) && entry.events.length > 0) return entry.events.filter((line) => typeof line === 'string' && line.trim());
  const detail = entry.detail ?? '';
  const header = /未处理事件 \d+ 条[^\n]*\n/.exec(detail);
  if (!header) return [];
  const tail = detail.slice(header.index + header[0].length).replace(/\r\n/g, '\n');
  const out: string[] = [];
  for (const line of tail.split('\n')) {
    if (!line.startsWith('- ')) break;
    out.push(line.slice(2));
  }
  return out;
}
