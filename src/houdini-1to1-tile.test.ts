// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { renderErrorTriangleSvg, ERROR_TRIANGLE_PATH } from './node-error-mark.ts';
import { buildNodeInfoElement } from './node-info.ts';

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

  it('牌按 Houdini 竖条纹形制绘制，名字右侧大字 + 下方蓝色参数摘要', () => {
    const tile = read('node-tile-view.ts');
    expect(tile).toContain('alpha-node__plate-stripes');
    expect(tile).toContain('alpha-node__tile-summary');
    const layout = read('node-alpha-node-layout-fix.css');
    expect(layout).toMatch(/\.alpha-node__plate-stripes\s*\{[^}]*stroke:\s*var\(--an-tile-stripe\)/);
    expect(layout).toMatch(/\.alpha-node__tile-summary\s*\{[^}]*color:\s*var\(--an-node-summary\)/);
  });

  it('Node Info 按原版排版：路径、44px 大图标、灰底折叠条、两列统计；无摆设按钮', () => {
    const el = buildNodeInfoElement({
      title: 'subdivide1',
      type: 'Subdivide (subdivide1)',
      path: '/obj/geo1/',
      rows: [{ severity: 'error', message: 'Invalid source /obj/geo1/file1' }],
      stats: [
        { label: 'Last Cook Time', value: '0.03ms' },
        { label: 'Total Cooks', value: '2' },
      ],
    });
    expect(el.querySelector('.an-node-info__path')?.textContent).toBe('/obj/geo1/');
    expect(el.querySelector('.an-node-info__icon')).toBeTruthy();
    expect(el.querySelector('.an-node-info__toolbar')).toBeNull();
    expect(el.querySelector('.an-node-info__close')).toBeNull();
    expect(el.querySelector('.an-node-info__bar-top')).toBeNull();
    expect(el.querySelector('.an-node-info__section-head')?.classList.contains('an-node-info__bar')).toBe(true);
    expect(el.querySelector('.an-node-info__userdata')).toBeNull();
    expect(el.querySelector('.an-node-info__comment')).toBeNull();
    expect(el.querySelectorAll('.an-node-info__stat').length).toBe(2);
    const skin = read('node-houdini-node-skin.css');
    expect(skin).toMatch(/\.an-node-info__icon\s*\{[^}]*width:\s*44px/);
    expect(skin).toMatch(/\.an-node-info__section-head\.an-node-info__bar\s*\{[^}]*background:\s*var\(--an-nodeinfo-bar\)/);
  });
});
