// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { defineComponent } from 'vue';
import { mount } from '@vue/test-utils';
import { renderNodeTile } from './node-tile-view.ts';
import { NodePagePanel } from './node-content.ts';
import { setNodeErrorText, setNodeRuntime, setNodeStatus } from './core-execution-status.ts';

const REPO = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(REPO, 'src', f), 'utf8');

describe('报错进应用面板（撤浮窗）+ 牌面浅线/三角层级修正', () => {
  it('点红三角与 MMB 都不再弹 Node Info 浮窗，而是打开节点应用面板', () => {
    const tile = read('node-tile-view.ts');
    expect(tile).not.toMatch(/openNodeInfo\(/);
    expect(tile).toContain("alpha-node-page-open");
  });

  it('红三角层级在节点最底层（低于牌面 0），牌与图标压在它上面', () => {
    const skin = read('node-houdini-node-skin.css');
    const m = skin.match(/\.alpha-node__tile-error\s*\{([^}]*)\}/);
    expect(m).toBeTruthy();
    const z = m![1].match(/z-index:\s*(-?\d+)/);
    expect(z).toBeTruthy();
    expect(Number(z![1])).toBeLessThan(0);
  });

  it('牌切分线由旗标按钮内边界现算（plateGeo.cuts），不画手写竖条纹', () => {
    const layout = read('node-alpha-node-layout-fix.css');
    const cut = layout.match(/\.alpha-node__plate-cut\s*\{([^}]*)\}/);
    expect(cut).toBeTruthy();
    expect(cut![1]).toMatch(/stroke:\s*var\(--an-tile-cut/);
    expect(layout).not.toContain('alpha-node__plate-stripes');
    const tile = read('node-tile-view.ts');
    expect(tile).toContain("class: 'alpha-node__plate-cut'");
    expect(tile).not.toContain("class: 'alpha-node__plate-stripes'");
  });

  it('出错节点的应用面板渲染壳统一错误视图而不是空白卡/Houdini Node Info', () => {
    setNodeStatus('err-panel', 'error');
    setNodeErrorText('err-panel', 'Unable to open file "E:/weixin/1.fbx"');
    setNodeRuntime('err-panel', { status: 'error', cookCount: 2, revision: 1, cached: false, duration: 0.03 });
    const w = mount(NodePagePanel, {
      props: {
        node: { id: 'err-panel', type: 'demo.missing/probe', data: { label: 'file1', status: 'error' } },
        embedded: true,
      },
    });
    const html = w.html();
    expect(html).toContain('an-node-error');
    expect(html).toContain('节点执行失败');
    expect(html).toContain('Unable to open file');
    expect(w.findAll('.an-error-tri').length).toBe(1);
    expect(html).not.toContain('an-node-info');
    expect(html).not.toContain('Last Cook Time');
    expect(w.findAll('button').length).toBe(1);
    expect(w.find('.an-node-error__copy').text()).toBe('复制给 Agent');
    expect(html).not.toContain('alpha-node-page__icon-svg');
    expect(w.find('.alpha-node-page__head').exists()).toBe(false);
  });

  it('按数据类型分蓝色/黄色标注被调用数据', () => {
    const layout = read('node-alpha-node-layout-fix.css');
    expect(layout).toContain('--an-node-summary-type:');
    const w = mount(defineComponent({
      render: () => renderNodeTile('sum1', null, { id: 'sum1', data: { summary: 'Depth: 1, 1.fbx' }, selected: false }),
    }));
    expect(w.find('.alpha-node__tile-summary--value')?.text()).toContain('Depth: 1');
    expect(w.find('.alpha-node__tile-summary--type')?.text()).toContain('1.fbx');
  });

  it('牌 SVG 实渲染：切分线条数 = 旗标按钮几何 cuts，无竖条纹', () => {
    const w = mount(defineComponent({
      render: () => renderNodeTile('cut1', null, { id: 'cut1', data: {}, selected: false }),
    }));
    const cuts = w.findAll('.alpha-node__plate-cut');
    expect(cuts.length).toBe(1);
    expect((cuts[0].attributes('d') || '').match(/M/g)?.length).toBe(4);
    expect(w.find('.alpha-node__plate-stripes').exists()).toBe(false);
  });
});
