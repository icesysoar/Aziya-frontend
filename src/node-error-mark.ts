import { h, type VNode } from 'vue';

/**
 * Houdini 错误节点的红色三角形感叹号（大型错误徽标）。
 *
 * 依据（本机 Houdini 21.0.440 + 用户实拍 2026-12-24）：
 * - `houdini/help/network.zip!badges.txt`：Large 档「Show a large version of the badge behind the node.
 *   This is to make important badges (such as errors) more prominent and easier to spot zoomed out.」
 * - `houdini/config/NodeGraphCommon.inc:166-172`：`GraphLargeBadgeSize 1.0`、`GraphLargeBadgeLeftShift -0.2`、
 *   `GraphLargeBadgeTopShift 0.0` —— 大徽标比行内小点大得多，并往节点左侧偏。
 * - `houdini/bin/libOPUI.dll`：`NETVIEW_error_badge_large`、`GraphErrorBadgeDot`、`badgeerror`。
 * - 实拍与用户纠偏（2026-12-24）：红色圆角三角 + 感叹号是节点**后方**单独一枚大徽标，
 *   从牌左缘探出；与牌中央原有「I」图标没有关联，原图标保持不变；点击三角打开 Node Info。
 *
 * 颜色走壳令牌：三角底 = `--an-error`，感叹号 = `--an-card`（暗底黑、亮底白）。
 */
export const ERROR_TRIANGLE_PATH = 'M24 6 L44 41 L4 41 Z';

export function renderErrorTriangleSvg(className = ''): VNode {
  return h('svg', {
    class: ['an-error-tri', className].filter(Boolean).join(' '),
    viewBox: '0 0 48 48',
    'aria-hidden': 'true',
    focusable: 'false',
  }, [
    h('path', { class: 'an-error-tri__bg', d: ERROR_TRIANGLE_PATH }),
    h('rect', { class: 'an-error-tri__fg', x: 21.6, y: 17, width: 4.8, height: 14, rx: 2.4 }),
    h('circle', { class: 'an-error-tri__fg', cx: 24, cy: 36, r: 2.8 }),
  ]);
}

/** 原生 DOM 版（Node Info 浮窗里的三角图标用；节点瓦片用上面的 VNode 版，同一几何）。 */
export function createErrorTriangleSvg(size = 14): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'an-error-tri');
  svg.setAttribute('viewBox', '0 0 48 48');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  const bg = document.createElementNS(ns, 'path');
  bg.setAttribute('class', 'an-error-tri__bg');
  bg.setAttribute('d', ERROR_TRIANGLE_PATH);
  const bar = document.createElementNS(ns, 'rect');
  bar.setAttribute('class', 'an-error-tri__fg');
  bar.setAttribute('x', '21.6');
  bar.setAttribute('y', '17');
  bar.setAttribute('width', '4.8');
  bar.setAttribute('height', '14');
  bar.setAttribute('rx', '2.4');
  const dot = document.createElementNS(ns, 'circle');
  dot.setAttribute('class', 'an-error-tri__fg');
  dot.setAttribute('cx', '24');
  dot.setAttribute('cy', '36');
  dot.setAttribute('r', '2.8');
  svg.append(bg, bar, dot);
  return svg;
}
