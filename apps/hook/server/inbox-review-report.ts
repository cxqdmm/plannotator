import { getPlannotatorDataDir } from "@plannotator/shared/data-dir";
import { readInboxRegistry } from "@plannotator/shared/inbox/registry";

/**
 * 独立 annotate 门控页的裁决回传（dev 2026-12-16）：
 * worker agent 自己起 `plannotator annotate <doc> --gate` 打开评审页时，主人在页面上点
 * 「通过 / 退回」只通过 CLI stdout 回到那个 agent，Inbox 的需求交付物裁决与签字台的
 * request-review 审批单都收不到——于是签字台一直挂着已批过的送审。
 *
 * 门控 annotate 退出时按目标文件绝对路径把裁决报给本机在跑的 Inbox（loopback + registry
 * bearer token 的 control 路由），由 Inbox 匹配交付物落 审阅裁决 事件并销审批。
 * 由 Inbox 自己 spawn 的评审子进程带 PLANNOTATOR_INBOX_REVIEW_CHILD=1，不走这里
 * （它的 stdout 由 review 路由捕获后落账并送达需求会话线程）。
 */
export interface ReviewVerdictReport {
  ref: string;
  decision: "approved" | "annotated";
  annotationCount?: number;
}

export interface ReviewVerdictReportOptions {
  dataDir?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export async function reportReviewVerdictToInbox(
  report: ReviewVerdictReport,
  options: ReviewVerdictReportOptions = {},
): Promise<boolean> {
  if (process.env.PLANNOTATOR_INBOX_REVIEW_CHILD === "1") return false;
  if (!report.ref.trim()) return false;
  const dataDir = options.dataDir ?? getPlannotatorDataDir();
  const entry = readInboxRegistry(dataDir);
  if (!entry) return false;
  const doFetch = options.fetchImpl ?? fetch;
  try {
    const response = await doFetch(`http://127.0.0.1:${entry.port}/api/inbox/control/review-verdict`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${entry.token}` },
      body: JSON.stringify(report),
      signal: AbortSignal.timeout(options.timeoutMs ?? 1500),
    });
    return response.ok;
  } catch {
    // 没有 Inbox 在跑 / 超时：独立 annotate 的裁决仍照常从 stdout 回到调用者，这里只是尽力补记。
    return false;
  }
}
