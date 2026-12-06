/**
 * HTML 材料预览的本地图片水合（owl-ink 案,owner 2026-12-06「审阅主人看不到图片」）：
 * 交付 HTML 里的相对路径图片（<img src="owl-ink-final.svg">）指向交付物文件夹里的
 * 兄弟文件——iframe 预览的 CSP（img-src data: blob:）与沙箱让它们必空白。水合 =
 * 预览前按 /content?file= 把相对引用逐个换成 data URI,CSP/沙箱语义不动。
 * DOM-gated: runs under DOM_TESTS=1 (happy-dom), mocked fetch; real routes never run.
 */
import { act } from 'react';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createRoot, type Root } from 'react-dom/client';

const hasDom = typeof document !== 'undefined';
const { DeliverableMaterial } = (hasDom ? await import('./components/DeliverableMaterial') : {}) as typeof import('./components/DeliverableMaterial');

const SVG_DATA = 'data:image/svg+xml;base64,PHN2Zy8+';
let filesAnswered: string[] = [];

/** fetch 应答表:/content 对 owl-ink-final.svg 给 {image:dataURI},html 本体给 {text,html:true}。 */
const fakeFetch = (url: string | URL): Promise<Response> => {
  const u = String(url);
  filesAnswered.push(u.split('?')[1] ?? u.split('/').at(-1) ?? u);
  const isSvg = u.includes('file=owl-ink-final.svg');
  const body = isSvg
    ? { image: SVG_DATA }
    : { text: '<div class="cell"><img src="owl-ink-final.svg" width="256" height="256"></div>', html: true, total_chars: 96, eof: true };
  return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } }));
};

let root: Root | null = null;
let host: HTMLElement | null = null;
let savedFetch: typeof fetch;

beforeEach(() => {
  if (!hasDom) return;
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
  savedFetch = globalThis.fetch;
  filesAnswered = [];
  globalThis.fetch = fakeFetch as unknown as typeof fetch;
});
afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  root = null;
  host?.remove();
  host = null;
  if (savedFetch) globalThis.fetch = savedFetch;
});

test('html 预览把相对图片引用水合成 data URI（兄弟文件经 /content?file= 取回）', async () => {
  if (!hasDom) return;
  await act(async () => {
    root!.render(<DeliverableMaterial requirementId="req_1" deliverableId="dlv_1" size="desk" file="ink-page.html" name="ink-page.html" sizeHint={200} />);
  });
  // 等水合完成（html 读取 + 兄弟图片取回,全在 mock fetch 上）
  await act(async () => { await new Promise((r2) => setTimeout(r2, 30)); });
  const frame = host!.querySelector('iframe');
  expect(frame).toBeTruthy();
  const srcdoc = frame!.getAttribute('srcdoc') ?? '';
  // 图片已内联为 data URI,相对引用被替换（不再有指向 404 的 src）
  expect(srcdoc).toContain(SVG_DATA);
  expect(srcdoc).not.toContain('src="owl-ink-final.svg"');
  // 只取了缺的那张:水合 fetch 了兄弟文件一次
  expect(filesAnswered.some((u) => u.includes('file=owl-ink-final.svg'))).toBe(true);
});
