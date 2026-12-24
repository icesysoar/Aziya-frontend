// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { mount } from '@vue/test-utils';
import { defineComponent } from 'vue';
import { buildNodeErrorElement, nodeErrorDataOfNode } from './node-error-view.ts';
import { renderNodeTile } from './node-tile-view.ts';
import { NodePagePanel, setNodeContentHost } from './node-content.ts';
import { getMissingNodeComponent } from './node-error-card.ts';
import { plateGeometry } from './node-shape-registry.ts';
import { clearNodeErrorText, clearNodeRuntime, setNodeErrorText, setNodeRuntime, setNodeStatus } from './core-execution-status.ts';

const REPO = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(REPO, 'src', f), 'utf8');

const SAMPLE = {
  kind: 'runtime' as const,
  kindLabel: '节点执行失败',
  nodeTitle: 'file1',
  nodeType: 'common/seed',
  message: 'Unable to open file "E:/weixin/1.fbx"',
};

afterEach(() => {
  clearNodeRuntime('p-err');
  clearNodeErrorText('p-err');
  setNodeStatus('p-err', '');
  document.body.innerHTML = '';
});

function walk(node: any, out: any[] = []): any[] {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) { node.forEach((n) => walk(n, out)); return out; }
  if (node.props || node.type) out.push(node);
  if (node.children) walk(node.children, out);
  return out;
}
const classOf = (n: any) => String(n?.props?.class || '');

describe('报错显示标准：底层三角 / 按钮切分线 / 统一错误视图 / 两模式同步', () => {
  it('红三角在节点最底层（z-index < 0），不压牌面但露在外侧仍可点', () => {
    const skin = read('node-houdini-node-skin.css');
    const m = skin.match(/\.alpha-node__tile-error\s*\{([^}]*)\}/);
    const z = m![1].match(/z-index:\s*(-?\d+)/);
    expect(z).toBeTruthy();
    expect(Number(z![1])).toBeLessThan(0);
    expect(skin).toContain('cursor: pointer');
  });

  it('扇形菜单报错节点信息格显示红底三角；正常节点仍为 i', () => {
    const bar = read('node-title-bar.ts');
    expect(bar).toContain('ICON_ERROR_TRI');
    expect(bar).toContain('nodeHasErrorState');
    expect(bar).toMatch(/danger:\s*infoErr/);
    const css = read('node-alpha-node-layout-fix.css');
    expect(css).toMatch(/\.sel-ring__slot--danger\[data-key="info"\][^{]*\{[^}]*--sel-icon-color:\s*var\(--an-ring-icon-info\)/);
    expect(css).toMatch(/\.sel-ring__slot--danger\[data-key="info"\]\s*\.sel-ring__sector\s*\{[^}]*fill:\s*var\(--an-ring-info\)[^}]*stroke:\s*var\(--an-error-badge\)/);
  });

  it('牌切分线来自旗标按钮多边形内边界（plateGeo.cuts），没有手画竖条纹', () => {
    const layout = read('node-alpha-node-layout-fix.css');
    expect(layout).toMatch(/\.alpha-node__plate-cut\s*\{[^}]*stroke:\s*var\(--an-tile-cut/);
    expect(layout).not.toContain('alpha-node__plate-stripes');
    const tile = read('node-tile-view.ts');
    expect(tile).toContain("class: 'alpha-node__plate-cut'");
    expect(tile).not.toContain("class: 'alpha-node__plate-stripes'");
    const w = mount(defineComponent({
      render: () => renderNodeTile('cut1', null, { id: 'cut1', data: {}, selected: false }),
    }));
    const cuts = w.findAll('.alpha-node__plate .alpha-node__plate-cut');
    expect(cuts.length).toBe(1);
    const d = cuts[0].attributes('d') || '';
    expect(d.match(/M/g)?.length).toBe(plateGeometry('rect').cuts.length);
    expect(w.find('.alpha-node__plate-stripes').exists()).toBe(false);
  });

  it('统一错误视图：整张只有一枚三角、仅一枚复制给 Agent 按钮、无 Houdini Node Info 双三角/折叠/假按钮', () => {
    const el = buildNodeErrorElement(SAMPLE);
    expect(el.classList.contains('an-node-error')).toBe(true);
    expect(el.getAttribute('data-kind')).toBe('runtime');
    expect(el.querySelectorAll('.an-error-tri').length).toBe(1);
    expect(el.querySelector('.an-node-info')).toBeNull();
    expect(el.querySelectorAll('button').length).toBe(1);
    expect(el.querySelector('.an-node-error__copy')?.textContent).toBe('复制给 Agent');
    expect(el.querySelector('.an-node-error__kind')?.textContent).toBe('节点执行失败');
    expect(el.querySelector('.an-node-error__node strong')?.textContent).toBe('file1');
    expect(el.querySelector('.an-node-error__node-type')?.textContent).toBe('common/seed');
    expect(el.querySelector('.an-node-error__message')?.textContent).toBe(SAMPLE.message);
    expect(el.querySelector('.an-node-error__hint')).toBeNull();
    expect(el.textContent).not.toContain('Last Cook Time');
    expect(el.textContent).not.toContain('Click to edit');
    expect(el.textContent).not.toContain('Aziya');
  });

  it('三类报错文案各不相同：missing 带身份与处理建议，runtime 带原文，failed 给无详情兜底', () => {
    const missing = buildNodeErrorElement({
      kind: 'missing', kindLabel: '节点加载失败', nodeTitle: 'demo.missing/node',
      message: '找不到这个节点的定义：对应的节点包可能没安装、没启用，或加载失败。',
      hint: '装好对应节点包，或在「节点包」里确认已启用；修好后重载工作流即可恢复。',
    });
    expect(missing.getAttribute('data-kind')).toBe('missing');
    expect(missing.querySelectorAll('.an-error-tri').length).toBe(1);
    expect(missing.querySelector('.an-node-error__hint-text')?.textContent).toContain('节点包');

    setNodeRuntime('p-err', { status: 'error', cookCount: 1, revision: 1, cached: false });
    const failedData = nodeErrorDataOfNode({ id: 'p-err', type: 'common/seed', data: { title: '种子' } });
    expect(failedData?.kind).toBe('failed');
    expect(failedData?.kindLabel).toBe('节点运行失败');
    expect(failedData?.message).toContain('没有记录到更详细的错误原因');

    setNodeErrorText('p-err', 'boom');
    const runtimeData = nodeErrorDataOfNode({ id: 'p-err', type: 'common/seed', data: { title: '种子' } });
    expect(runtimeData?.kind).toBe('runtime');
    expect(runtimeData?.kindLabel).toBe('节点执行失败');
    expect(runtimeData?.message).toBe('boom');
  });

  it('缺节点瓦片保持普通瓦片造型与按钮：旗标四槽可点、双击开节点页、形状/状态类同普通节点', () => {
    const comp = getMissingNodeComponent('demo.missing/node');
    const render = comp.setup({ id: 'm-flag', data: { nodeType: 'demo.missing/node' }, selected: false }, {} as any);
    const nodes = walk((render as any)());
    const root = nodes.find((n) => classOf(n).split(/\s+/).includes('an-missing-node'));
    expect(root).toBeTruthy();
    expect(classOf(root)).toContain('alpha-node--app-form');
    expect(classOf(root)).toContain('alpha-node--compact');
    const flags = nodes.find((n) => classOf(n).split(/\s+/).includes('alpha-node__plate-flags'));
    expect(flags).toBeTruthy();
    const polys = (flags.children as any[]).filter((c) => classOf(c).includes('alpha-node__plate-flag'));
    expect(polys.length).toBe(4);
    expect(polys.every((p) => classOf(p).includes('alpha-node__plate-flag--clickable'))).toBe(true);
    // 点击旗标槽 0 -> 走统一事件桥（bypass）
    const toggled: any[] = [];
    const onToggle = (e: Event) => toggled.push((e as CustomEvent).detail);
    window.addEventListener('alpha-node-flag-toggle', onToggle);
    const target = document.createElementNS('http://www.w3.org/2000/svg', 'polygon');
    target.setAttribute('data-slot', '0');
    flags.props.onClick({ target, stopPropagation() {} });
    window.removeEventListener('alpha-node-flag-toggle', onToggle);
    expect(toggled).toEqual([{ nodeId: 'm-flag', flag: 'bypass' }]);
    // 双击瓦片开节点页
    const opened: any[] = [];
    const onOpen = (e: Event) => opened.push((e as CustomEvent).detail);
    window.addEventListener('alpha-node-page-open', onOpen);
    const tileNode = nodes.find((n) => classOf(n).split(/\s+/).includes('alpha-node__tile'));
    tileNode.props.onDblclick({ stopPropagation() {} });
    window.removeEventListener('alpha-node-page-open', onOpen);
    expect(opened[0]?.nodeId).toBe('m-flag');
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
    expect(html).not.toContain('an-node-error');
    expect(html).not.toContain('找不到这个节点的定义');
  });

  it('应用模式（嵌入式）对未注册节点显示统一错误视图，不是白板', () => {
    setNodeContentHost({ getNodeDef: () => null });
    const w = mount(NodePagePanel, {
      props: { node: { id: 'ghost-1', type: 'demo.missing/node', data: { label: 'ghost-1' } }, embedded: true },
    });
    const html = w.html();
    expect(html).toContain('an-node-error');
    expect(html).toContain('data-kind="missing"');
    expect(html).toContain('找不到这个节点的定义');
    expect(w.findAll('.an-error-tri').length).toBe(1);
    expect(html).not.toContain('node-content__placeholder');
    expect(html).not.toContain('an-node-info');
  });

  it('报错视图写明具体哪里报错/哪里找不到：定位字段 + 节点标识 + 所属包 + 具体类型', () => {
    const data = nodeErrorDataOfNode(
      { id: 'demo.missing/probe_1', type: 'demo.missing/probe', data: {} },
      'ghost',
      true,
    )!;
    expect(data.kind).toBe('missing');
    expect(data.origin).toContain('节点注册表');
    expect(data.nodeId).toBe('demo.missing/probe_1');
    expect(data.packageName).toBe('demo.missing');
    expect(data.message).toContain('节点类型「demo.missing/probe」');
    expect(data.message).toContain('没有在当前已加载的节点包中注册');
    expect(data.hint).toContain('节点包「demo.missing」');
    const el = buildNodeErrorElement(data);
    const meta = [...el.querySelectorAll('.an-node-error__meta-row')].map((r) => r.textContent);
    expect(meta.some((t) => t?.includes('报错位置') && t.includes('节点注册表'))).toBe(true);
    expect(meta.some((t) => t?.includes('节点标识') && t.includes('demo.missing/probe_1'))).toBe(true);
    expect(meta.some((t) => t?.includes('所属节点包') && t.includes('demo'))).toBe(true);
    expect(el.querySelectorAll('.an-error-tri').length).toBe(1);
  });

  it('右侧属性栏对报错节点显示统一错误视图而不是“无输入”', () => {
    const rp = read('ui-RightPanel.vue');
    expect(rp).toContain("import { nodeErrorDataOfNode");
    expect(rp).toContain('NodeErrorView');
    expect(rp).toContain('rightNodeError');
    expect(rp).toContain('class="rsp-nodeerror"');
    expect(rp).toMatch(/!rightNodeError/);
  });

  it('运行时错误在节点页/应用面板显示完整原文且只有一枚三角', () => {
    setNodeContentHost({ getNodeDef: (t: string) => (t === 'demo.missing/probe' ? { name: 'Probe' } : null) });
    setNodeRuntime('p-err', { status: 'error', cookCount: 2, revision: 1, cached: false, duration: 0.03 });
    setNodeErrorText('p-err', 'Unable to open file "E:/weixin/1.fbx"\nline2');
    const w = mount(NodePagePanel, {
      props: { node: { id: 'p-err', type: 'demo.missing/probe', data: { label: 'file1' } }, embedded: true },
    });
    expect(w.findAll('.an-node-error').length).toBe(1);
    expect(w.findAll('.an-error-tri').length).toBe(1);
    expect(w.find('.an-node-error__message').text()).toContain('Unable to open file');
    expect(w.find('.an-node-error__message').text()).toContain('line2');
    expect(w.findAll('button').length).toBe(1);
    expect(w.find('.an-node-error__copy').text()).toBe('复制给 Agent');
  });
});
