// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { mount } from '@vue/test-utils';
import { buildNodeInfoElement, nodeHasErrorState } from './node-info.ts';
import { NodePagePanel, setNodeContentHost } from './node-content.ts';
import { clearNodeErrorText, clearNodeRuntime, setNodeErrorText, setNodeRuntime, setNodeStatus } from './core-execution-status.ts';

const REPO = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(REPO, 'src', f), 'utf8');

const SAMPLE = {
  title: 'subdivide1',
  type: 'Subdivide',
  rows: [{ severity: 'error' as const, message: 'Invalid source /obj/geo1/file1' }],
  stats: [{ label: 'Last Cook Time', value: '0.03ms' }],
};

afterEach(() => {
  clearNodeRuntime('p-err');
  clearNodeErrorText('p-err');
  setNodeStatus('p-err', '');
  document.body.innerHTML = '';
});

describe('三轮修正：三角最底层 / 扇形错误图标 / 应用面板标准内容与两态同步', () => {
  it('红三角在节点最下层（z-index 低于牌面 0），不再压住节点牌', () => {
    const skin = read('node-houdini-node-skin.css');
    const m = skin.match(/\.alpha-node__tile-error\s*\{([^}]*)\}/);
    expect(m).toBeTruthy();
    const z = m![1].match(/z-index:\s*(-?\d+)/);
    expect(z).toBeTruthy();
    expect(Number(z![1])).toBeLessThan(0);
  });

  it('扇形菜单信息格在节点报错时显示红色三角图标（Houdini 原版），正常节点仍是 i', () => {
    const bar = read('node-title-bar.ts');
    expect(bar).toContain('ICON_ERROR_TRI');
    expect(bar).toContain('nodeHasErrorState');
    expect(bar).toMatch(/danger:\s*infoErr/);
    const css = read('node-alpha-node-layout-fix.css');
    expect(css).toMatch(/\.sel-ring__slot--danger[^{]*\{[^}]*--sel-icon-color:\s*var\(--an-error-badge-fg\)/);
    expect(css).toMatch(/\.sel-ring__slot--danger[^{]*\.sel-ring__sector\s*\{[^}]*fill:\s*var\(--an-error-badge\)/);
    setNodeRuntime('p-err', { status: 'error', cookCount: 1, revision: 1, cached: false });
    expect(nodeHasErrorState({ id: 'p-err', type: 'common/seed', data: {} })).toBe(true);
    expect(nodeHasErrorState({ id: 'p-ok', type: 'common/seed', data: {} })).toBe(false);
  });

  it('Node Info 标准内容不出现关不掉的摆设按钮（关闭×、三圆钮、假 User Data、假注释）', () => {
    const el = buildNodeInfoElement(SAMPLE);
    expect(el.querySelector('.an-node-info__bar-top')).toBeNull();
    expect(el.querySelector('.an-node-info__close')).toBeNull();
    expect(el.querySelector('.an-node-info__toolbar')).toBeNull();
    expect(el.querySelector('.an-node-info__toolbtn')).toBeNull();
    expect(el.querySelector('.an-node-info__userdata')).toBeNull();
    expect(el.querySelector('.an-node-info__comment')).toBeNull();
    expect(el.textContent).not.toContain('Click to edit');
    expect(el.textContent).not.toContain('Aziya');
    // 剩下的唯一按钮是能真正折叠/展开错误分组的标题条
    const buttons = [...el.querySelectorAll('button')];
    expect(buttons.length).toBe(1);
    expect(buttons[0].classList.contains('an-node-info__section-head')).toBe(true);
  });

  it('应用模式（嵌入式 NodePagePanel）对未注册节点同样显示报错，而不是白板', () => {
    setNodeContentHost({ getNodeDef: () => null });
    const w = mount(NodePagePanel, {
      props: {
        node: { id: 'ghost-1', type: 'demo.missing/node', data: { label: 'ghost-1' } },
        embedded: true,
      },
    });
    const html = w.html();
    expect(html).toContain('an-node-info');
    expect(html).toContain('找不到这个节点的定义');
    expect(html).not.toContain('node-content__placeholder');
  });

  it('正常节点（带 data.nodeType 身份字段）不被误判成缺节点报错', () => {
    setNodeContentHost({ getNodeDef: (t: string) => (t === 'common/seed' ? { name: 'Seed', input: { required: {}, optional: {} }, input_order: {} } : null) });
    const w = mount(NodePagePanel, {
      props: {
        node: { id: 'ok-1', type: 'common/seed', data: { nodeType: 'common/seed', title: '种子', widgetValues: {} } },
        embedded: true,
      },
    });
    const html = w.html();
    expect(html).not.toContain('an-node-info');
    expect(html).not.toContain('找不到这个节点的定义');
  });

  it('应用面板里错误分组折叠真正生效（内容区与箭头同步），不靠 innerHTML 丢监听', async () => {
    setNodeRuntime('p-err', { status: 'error', cookCount: 2, revision: 1, cached: false, duration: 0.03 });
    setNodeErrorText('p-err', 'Unable to open file "E:/weixin/1.fbx"');
    const w = mount(NodePagePanel, {
      props: { node: { id: 'p-err', type: 'demo.missing/probe', data: { label: 'file1' } }, embedded: true },
    });
    const head = w.find('.an-node-info__section-head');
    expect(head.exists()).toBe(true);
    const body = w.find('.an-node-info__section-body');
    expect((body.element as HTMLElement).hidden).toBe(false);
    await head.trigger('click');
    expect((w.find('.an-node-info__section-body').element as HTMLElement).hidden).toBe(true);
    expect(w.find('.an-node-info__caret').text()).toBe('▸');
    await head.trigger('click');
    expect((w.find('.an-node-info__section-body').element as HTMLElement).hidden).toBe(false);
    expect(w.find('.an-node-info__caret').text()).toBe('▾');
  });
});
