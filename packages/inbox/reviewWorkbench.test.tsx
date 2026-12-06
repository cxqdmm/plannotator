/**
 * 审阅工作台（doc/审阅工作台-spec.md）：DeliverableMaterial 的读法分支（md 渲染 /
 * html 双视图 / 图片直显 / 目录计数 / 截断标志）与 ReviewWorkbench 的台面（文件栏 /
 * 门控入口显隐 / Esc 关闭）。Everything under mocked fetch; the real routes never run.
 *
 * DOM-gated: runs under DOM_TESTS=1 (happy-dom), from tests/dom-test-list.txt.
 */
import { act } from 'react';
import { afterEach, beforeEach, expect, test } from 'bun:test';
import { createRoot, type Root } from 'react-dom/client';

const hasDom = typeof document !== 'undefined';
const { DeliverableMaterial } = (hasDom ? await import('./components/DeliverableMaterial') : {}) as typeof import('./components/DeliverableMaterial');
const { ReviewWorkbench } = (hasDom ? await import('./components/ReviewWorkbench') : {}) as typeof import('./components/ReviewWorkbench');

let root: Root | null = null;
let host: HTMLElement | null = null;
let savedFetch: typeof fetch;
/** 本测试的应答表：/files 与 /content 各一条（按 includes 匹配 URL）。 */
let filesAnswer: unknown = { root: 'file', files: [] };
let contentAnswer: unknown = {};
/** content 收到的查询串（断言 ?file= 与 full 传没传对）。 */
let contentQuery: string[] = [];

beforeEach(() => {
  if (!hasDom) return;
  savedFetch = globalThis.fetch;
  filesAnswer = { root: 'file', files: [] };
  contentAnswer = {};
  contentQuery = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const path = String(input);
    if (path.includes('/files')) return Response.json(filesAnswer as Record<string, unknown>);
    if (path.includes('/content')) {
      contentQuery.push(path.split('?')[1] ?? '');
      return Response.json(contentAnswer as Record<string, unknown>);
    }
    return Response.json({});
  }) as typeof fetch;
});

afterEach(() => {
  if (!hasDom) return;
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  globalThis.fetch = savedFetch;
});

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function render(ui: React.ReactNode) {
  host = document.createElement('div');
  document.body.appendChild(host);
  act(() => {
    root = createRoot(host!);
    root.render(ui);
  });
  await settle();
}

if (hasDom) {
  test('卡上 md 素材直渲成净化 HTML；截断带「进工作台读全文」标志', async () => {
    contentAnswer = { text: '# 人物与角色\n\n正文段落', truncated: true, total_chars: 5000 };
    await render(<DeliverableMaterial requirementId='req_1' deliverableId='dlv_1' size='card' name='figure-characters.md' />);
    expect(host!.querySelector('.ib-dlvmat-md')).not.toBeNull();
    expect(host!.querySelector('.ib-dlvmat-md')!.textContent).toContain('人物与角色');
    // 卡上无 full 参数（200KB 档由服务端定）。
    expect(contentQuery[0]).toBe('');
    expect(host!.querySelector('.ib-dlvmat-note')!.textContent).toContain('工作台');
  });

  test('html 素材默认预览（sandbox iframe），切「源码」出等宽原文', async () => {
    contentAnswer = { text: '<html><head><title>t</title></head><body><p>hi</p></body></html>', html: true };
    await render(<DeliverableMaterial requirementId='req_1' deliverableId='dlv_1' size='card' name='page.html' />);
    const frame = host!.querySelector('iframe.ib-dlvmat-frame')!;
    expect(frame).not.toBeNull();
    expect(frame.getAttribute('sandbox')).toBe('');
    // srcdoc 注入了 CSP（脚本与网络双双掐断）。
    expect(frame.getAttribute('srcdoc')).toContain('Content-Security-Policy');
    await act(async () => (host!.querySelectorAll<HTMLButtonElement>('.ib-dlvmat-views button')[1]!).click());
    await settle();
    expect(host!.querySelector('.ib-dlvmat-pre')!.textContent).toContain('<p>hi</p>');
  });

  test('图片直显不回归；目录 ref 给文件数与进台指引；二进制给兜底文案', async () => {
    contentAnswer = { image: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' };
    await render(<DeliverableMaterial requirementId='req_1' deliverableId='dlv_1' size='card' />);
    expect(host!.querySelector('img.ib-butler-ap-material-img')).not.toBeNull();

    contentAnswer = { error: '这份交付物是文件夹，用 /files 列出里面的文件。', code: 'is_directory' };
    filesAnswer = { root: 'dir', files: [{ path: 'SKILL.md', name: 'SKILL.md', size: 10, dir: false }, { path: 'references', name: 'references', size: 0, dir: true }, { path: 'references/figures.md', name: 'figures.md', size: 10, dir: false }] };
    await render(<DeliverableMaterial requirementId='req_1' deliverableId='dlv_2' size='card' />);
    expect(host!.querySelector('.ib-butler-ap-material-hint')!.textContent).toContain('2 个文件');

    contentAnswer = { binary: true };
    await render(<DeliverableMaterial requirementId='req_1' deliverableId='dlv_3' size='card' />);
    expect(host!.querySelector('.ib-butler-ap-material-hint')!.textContent).toContain('二进制');
  });

  test('工作台：目录交付出文件栏并可切换（?file= 点名读），门控入口不给目录', async () => {
    filesAnswer = {
      root: 'dir',
      files: [
        { path: 'SKILL.md', name: 'SKILL.md', size: 600, dir: false },
        { path: 'references', name: 'references', size: 0, dir: true },
        { path: 'references/figures.md', name: 'figures.md', size: 6600, dir: false },
      ],
    };
    contentAnswer = { text: '# SKILL', total_chars: 6 };
    const closed: number[] = [];
    await render(
      <ReviewWorkbench
        requirementId='req_1'
        deliverableId='dlv_1'
        title='svg-icons 成品'
        kindLabel='文件'
        refPath='C:/kit/svg-icons'
        onClose={() => closed.push(1)}
        onGateReview={() => {}}
      />,
    );
    // 文件栏两项（目录行不算按钮），默认选中第一个文件。
    expect(document.body.querySelectorAll('.ib-workbench-file').length).toBe(2);
    expect(document.body.querySelector('.ib-workbench-file.on')!.textContent).toContain('SKILL.md');
    expect(contentQuery.at(-1)).toContain('file=SKILL.md');
    expect(contentQuery.at(-1)).toContain('full=1');
    // 目录型不给门控入口（服务端 /review 只吃单文档）。
    expect(document.body.querySelector('.ib-workbench-gate')).toBeNull();
    // 切到第二个文件：重新点名读。
    await act(async () => (document.body.querySelectorAll<HTMLButtonElement>('.ib-workbench-file')[1]!).click());
    await settle();
    expect(contentQuery.at(-1)).toContain(encodeURIComponent('references/figures.md'));
    // Esc 关台。
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(closed).toEqual([1]);
  });

  test('工作台：单文档交付无文件栏、门控入口在场；点「门控评审页」走回调', async () => {
    filesAnswer = { root: 'file', files: [{ path: 'figure-characters.md', name: 'figure-characters.md', size: 6600, dir: false }] };
    contentAnswer = { text: '# 人物', total_chars: 4 };
    let gated = 0;
    await render(
      <ReviewWorkbench
        requirementId='req_1'
        deliverableId='dlv_1'
        title='人物图标方法'
        kindLabel='文件'
        refPath='C:/kit/figure-characters.md'
        onClose={() => {}}
        onGateReview={() => {
          gated += 1;
        }}
      />,
    );
    expect(document.body.querySelector('.ib-workbench-rail')).toBeNull();
    expect(contentQuery.at(-1)).toBe('full=1'); // 文件型不点名，直接读 ref 本体
    expect(document.body.querySelector('.ib-workbench-gate')).not.toBeNull();
    await act(async () => (document.body.querySelector<HTMLButtonElement>('.ib-workbench-gate')!).click());
    expect(gated).toBe(1);
  });
}
