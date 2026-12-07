/**
 * Token 用量（owner 2026-12-07「没法了解到管家消耗的 token…列表列出每次调用的输入输出
 * token，然后有一个总的」）：设置区只读一段——合计一行大数 + 最近轮次列表（新的在前），
 * 每轮带口径（对话/唤醒）。数据源 tokens.jsonl（服务端 /butler/tokens），每轮一条。
 */
import { useEffect, useState } from 'react';
import { inboxApi } from '../api';

interface UsageRow {
  at: string;
  origin: 'chat' | 'wake';
  input: number;
  output: number;
  reasoning: number;
  cacheRead: number;
  cacheWrite: number;
}

const k = (n: number): string => (n >= 10000 ? `${(n / 1000).toFixed(1)}k` : String(n));
const timeOf = (iso: string): string => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
};

export function ButlerTokens() {
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [total, setTotal] = useState<UsageRow | null>(null);
  const [count, setCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = () => {
      void inboxApi
        .butlerTokens()
        .then((answer) => {
          setRows(answer.turns);
          setTotal({ at: '', origin: 'chat', ...answer.total });
          setCount(answer.count);
          setError(null);
        })
        .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)));
    };
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, []);

  const fmt = (row: UsageRow | null) => (row ? `${k(row.input)} / ${k(row.output)}` : '—');

  return (
    <section className="ib-butler-switch" aria-label="Token 用量">
      <div className="ib-butler-switch-head">
        <b>Token 用量</b>
        <span>每轮调用的输入/输出；合计是全部轮次的总账</span>
      </div>
      {error && (
        <p className="ib-butler-ap-error" role="alert">
          {error}
        </p>
      )}
      <div className="ib-butler-switch-row">
        <span className="ib-butler-switch-name">
          合计（输入 / 输出）
          <small>{rows ? `共 ${count} 轮 · 推理 ${total ? k(total.reasoning) : '—'} · 缓存读 ${total ? k(total.cacheRead) : '—'}` : '…'}</small>
        </span>
        <span className="ib-butler-switch-name ib-tok-total">{fmt(total)}</span>
      </div>
      {rows && rows.length > 0 && (
        <table className="ib-tok-table">
          <thead>
            <tr>
              <th>时间</th>
              <th>口径</th>
              <th>输入</th>
              <th>输出</th>
              <th>推理</th>
              <th>缓存读</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, 30).map((row, index) => (
              <tr key={`${row.at}-${index}`}>
                <td>{timeOf(row.at)}</td>
                <td>{row.origin === 'chat' ? '对话' : '唤醒'}</td>
                <td>{k(row.input)}</td>
                <td>{k(row.output)}</td>
                <td>{k(row.reasoning)}</td>
                <td>{k(row.cacheRead)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {rows && rows.length === 0 && <p className="ib-butler-switch-note">还没有记账：管家下一次回话就会开始记。</p>}
    </section>
  );
}
