// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { renderErrorTriangleSvg, ERROR_TRIANGLE_PATH } from './node-error-mark.ts';
import { buildNodeErrorElement } from './node-error-view.ts';

const REPO = path.resolve(__dirname, '..');
const read = (f: string) => fs.readFileSync(path.join(REPO, 'src', f), 'utf8');

/** Houdini 21.0.440 SVGIcons.index!NETVIEW_error_badge_large.svg 外轮廓 path 的特征坐标 */
const ORIG_TRI_SIG = '8.875,1.5234375';

describe('Houdini 21 节点牌 1:1 还原（2026-12-24 实拍 + 原版源码）', () => {
  it('大错误三角用原版 NETVIEW_error_badge_large.svg 轮廓，感叹号按实拍粗竖条+方点', () => {
    expect(ERROR_TRIANGLE_PATH).toContain(ORIG_TRI_SIG);
    const svg = renderErrorTriangleSvg();
    expect(svg.props?.viewBox).toBe('0 0 122 113');
    const children = svg.children as any[];
    expect(children[0].props?.class).toBe('an-error-tri__bg');
    expect(children[0].props?.d).toContain(ORIG_TRI_SIG);
    const fg = children.filter((c) => String(c.props?.class).includes('an-error-tri__fg'));
    expect(fg.length).toBe(2);
    expect(fg[0].type).toBe('rect');
    expect(fg[1].type).toBe('rect');
    expect(Number(fg[0].props?.width)).toBeGreaterThanOrEqual(16);
    expect(Number(fg[0].props?.height)).toBeGreaterThanOrEqual(30);
  });

  it('大三角是独立层、按牌 110×33 等比换算 99×87 并压在牌左前，与原图标不重叠', () => {
    const skin = read('node-houdini-node-skin.css');
    expect(skin).toMatch(/\.alpha-node__tile-error\s*\{[^}]*left:\s*-72px[^}]*top:\s*-34\.5px[^}]*width:\s*99px[^}]*height:\s*87px[^}]*z-index:\s*-1/);
    expect(skin).toMatch(/\.an-error-tri__bg\s*\{[^}]*fill:\s*var\(--an-error-badge\)/);
    expect(skin).toMatch(/\.an-error-tri__fg\s*\{[^}]*fill:\s*var\(--an-error-badge-fg\)/);
    const layout = read('node-alpha-node-layout-fix.css');
    expect(layout).toContain('--an-error-badge: #e75d63');
    expect(layout).toContain('--an-node-summary: #76a8e1');
  });

  it('牌切分线按旗标按钮多边形内边界绘制，名字右侧大字 + 下方参数摘要', () => {
    const tile = read('node-tile-view.ts');
    expect(tile).toContain('alpha-node__plate-cut');
    expect(tile).not.toContain('alpha-node__plate-stripes');
    expect(tile).toContain('alpha-node__tile-summary');
    const layout = read('node-alpha-node-layout-fix.css');
    expect(layout).toMatch(/\.alpha-node__plate-cut\s*\{[^}]*stroke:\s*var\(--an-tile-cut/);
    expect(layout).toMatch(/\.alpha-node__tile-summary\s*\{[^}]*color:\s*var\(--an-node-summary\)/);
  });

  it('报错视图按壳标准：一枚 28px 三角 + 类别标题 + 节点身份 + 报错信息，仅一枚复制给 Agent 按钮、无统计/双三角', () => {
    const el = buildNodeErrorElement({
      kind: 'runtime',
      kindLabel: '节点执行失败',
      nodeTitle: 'subdivide1',
      nodeType: 'Subdivide',
      message: 'Invalid source /obj/geo1/file1',
    });
    expect(el.classList.contains('an-node-error')).toBe(true);
    expect(el.querySelectorAll('.an-error-tri').length).toBe(1);
    expect(el.querySelector('.an-node-error__kind')?.textContent).toBe('节点执行失败');
    expect(el.querySelector('.an-node-error__node')?.textContent).toContain('subdivide1');
    expect(el.querySelector('.an-node-error__message')?.textContent).toContain('Invalid source');
    expect(el.querySelectorAll('button').length).toBe(1);
    expect(el.querySelector('.an-node-error__copy')?.textContent).toBe('复制给 Agent');
    expect(el.querySelector('.an-node-info')).toBeNull();
    expect(el.textContent).not.toContain('Last Cook Time');
    const layout = read('node-alpha-node-layout-fix.css');
    expect(layout).toMatch(/\.an-node-error__icon\s*\{[^}]*width:\s*28px/);
    expect(layout).toMatch(/\.an-node-error__body\s*\{[^}]*border-left:\s*3px solid var\(--an-error-badge\)/);
  });
});
