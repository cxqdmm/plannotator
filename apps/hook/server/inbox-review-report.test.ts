import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeInboxRegistry } from "@plannotator/shared/inbox/registry";
import { reportReviewVerdictToInbox } from "./inbox-review-report";

let dataDir = "";
const savedChildFlag = process.env.PLANNOTATOR_INBOX_REVIEW_CHILD;

beforeEach(() => {
  dataDir = join(tmpdir(), `plannotator-review-report-${crypto.randomUUID()}`);
  mkdirSync(join(dataDir, "inbox"), { recursive: true });
  delete process.env.PLANNOTATOR_INBOX_REVIEW_CHILD;
});
afterEach(() => {
  if (savedChildFlag === undefined) delete process.env.PLANNOTATOR_INBOX_REVIEW_CHILD;
  else process.env.PLANNOTATOR_INBOX_REVIEW_CHILD = savedChildFlag;
  rmSync(dataDir, { recursive: true, force: true });
});

function writeRegistry() {
  writeInboxRegistry(dataDir, {
    v: 1,
    pid: process.pid,
    port: 59710,
    url: "http://localhost:59710/",
    version: "dev",
    token: "tok_0123456789abcdef0123456789abcdef",
    serverSession: "ses_1",
    startedAt: new Date().toISOString(),
  });
}

describe("reportReviewVerdictToInbox", () => {
  test("POSTs the verdict by file path to the running Inbox control route with the registry bearer token", async () => {
    writeRegistry();
    const calls: { url: string; init: RequestInit }[] = [];
    const ok = await reportReviewVerdictToInbox(
      { ref: "C:\\Users\\x\\docs\\sdk.md", decision: "approved", annotationCount: 0 },
      {
        dataDir,
        fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
          calls.push({ url: String(url), init: init ?? {} });
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }) as typeof fetch,
      },
    );
    expect(ok).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("http://127.0.0.1:59710/api/inbox/control/review-verdict");
    expect(calls[0]!.init.method).toBe("POST");
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer tok_0123456789abcdef0123456789abcdef");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ ref: "C:\\Users\\x\\docs\\sdk.md", decision: "approved", annotationCount: 0 });
  });

  test("skips when no Inbox registry exists or when inside an Inbox-spawned review child", async () => {
    let called = 0;
    const fetchImpl = (async () => {
      called += 1;
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    expect(await reportReviewVerdictToInbox({ ref: "x.md", decision: "approved" }, { dataDir, fetchImpl })).toBe(false);
    writeRegistry();
    process.env.PLANNOTATOR_INBOX_REVIEW_CHILD = "1";
    expect(await reportReviewVerdictToInbox({ ref: "x.md", decision: "approved" }, { dataDir, fetchImpl })).toBe(false);
    expect(called).toBe(0);
  });

  test("swallows transport failures: the standalone CLI verdict still reaches its caller", async () => {
    writeRegistry();
    const fetchImpl = (async () => {
      throw new Error("ECONNREFUSED");
    }) as typeof fetch;
    expect(await reportReviewVerdictToInbox({ ref: "x.md", decision: "annotated", annotationCount: 2 }, { dataDir, fetchImpl })).toBe(false);
  });
});
