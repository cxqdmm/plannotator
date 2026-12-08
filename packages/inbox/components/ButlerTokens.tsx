/**
 * Token 用量（owner 2026-12-07「没法了解到管家消耗的 token…列表列出每次调用的输入输出
 * token」；2026-12-08「我需要记录的是每一轮的输入输出，不需要总的」——只列每轮，不聚合。
 * 服务端差分入账：usage 事件是会话累计快照，本轮 = 相邻差分；重启后首轮无基线记 0）。
 * 设置区只读一段——最近轮次列表（新的在前），每轮带口径（对话/唤醒）。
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
  const [count, setCount] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = () => {
      void inboxApi
        .butlerTokens()
        .then((answer) => {
          setRows(answer.turns);
          setCount(answer.count);
          setError(null);
        })
        .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)));
    };
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, []);

  return (
    <section className="ib-butler-switch" aria-label="Token 用量">
      <div className="ib-butler-switch-head">
        <b>Token 用量</b>
        <span>{rows ? `每轮的输入/输出 · 共 ${count} 轮` : '每轮的输入/输出'}</span>
      </div>
      {error && (
        <p className="ib-butler-ap-error" role="alert">
          {error}
        </p>
      )}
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
