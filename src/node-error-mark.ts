import { h, type VNode } from 'vue';

/**
 * Houdini 21 大错误徽标（Large Error Badge）—— 独立一枚红色圆角三角 + 黑粗感叹号。
 *
 * 源码依据（本机 Houdini 21.0.440，2026-12-24 实读）：
 * - `houdini/config/Icons/SVGIcons.index!NETVIEW_error_badge_large.svg`（16×16）：
 *   外轮廓 path 来自该文件原文；感叹号实拍为粗竖条 + 方点。
 * - `toolkit/include/OPUI/OPUI_GraphBadge.h`：`BADGEVIS_LARGE` / `theErrorPref`。
 * - `houdini/config/NodeGraphCommon.inc:166-172`：`GraphLargeBadgeSize 1.0` /
 *   `GraphLargeBadgeLeftShift -0.2` / `GraphLargeBadgeTopShift 0.0`。
 * - `houdini/config/NodeGraphDark.inc`：`GraphErrorBadgeDot 1.00 0.00 0.00`。
 * - 用户实拍（2026-12-24）：实心珊瑚红三角 `#e75d63`（122×113 px），黑色粗竖条
 *   `x=52..69 y=26..60` + 方点 `x=53..68 y=79..95`；牌左前独立一层，与原图标无关。
 *
 * 颜色走壳令牌：三角底 `--an-error-badge`，感叹号 `--an-error-badge-fg`。
 */
export const ERROR_TRIANGLE_PATH =
  'm 8.875,1.5234375 6,11.0000005 c 0.182293,0.328126 0.177084,0.656248 -0.01563,0.984375 ' +
  '-0.08854,0.151042 -0.209635,0.270832 -0.363281,0.359375 C 14.342447,13.95573 14.177084,14 14,14 ' +
  'L 2,14 C 1.8229158,14 1.6575528,13.95573 1.5039062,13.867188 1.3502596,13.778645 ' +
  '1.2291671,13.658855 1.140625,13.507813 0.9479157,13.179686 0.94270742,12.851564 1.125,12.523438 ' +
  'l 6,-11.0000005 C 7.2135421,1.3619784 7.3359367,1.2343755 7.4921875,1.140625 ' +
  '7.6484383,1.0468745 7.8177074,1 8,1 8.1822926,1 8.3515617,1.0468745 8.5078125,1.140625 ' +
  '8.6640633,1.2343755 8.7864579,1.3619784 8.875,1.5234375 l 0,0 z';
/** 把原版 16×16 轮廓（三角 x=1..15, y=1..14）等比铺满实拍 122×113 盒 */
export const ERROR_TRIANGLE_TRANSFORM = 'translate(-8.6 -8.75) scale(8.7)';
export const ERROR_TRIANGLE_VIEWBOX = '0 0 122 113';

/** 感叹号（实拍像素坐标，viewBox 122×113） */
const BAR = { x: 52, y: 26, width: 18, height: 35, rx: 1.5 };
const DOT = { x: 53, y: 79, width: 16, height: 17, rx: 1 };

export function renderErrorTriangleSvg(className = ''): VNode {
  return h('svg', {
    class: ['an-error-tri', className].filter(Boolean).join(' '),
    viewBox: ERROR_TRIANGLE_VIEWBOX,
    'aria-hidden': 'true',
    focusable: 'false',
  }, [
    h('path', { class: 'an-error-tri__bg', d: ERROR_TRIANGLE_PATH, transform: ERROR_TRIANGLE_TRANSFORM }),
    h('rect', { class: 'an-error-tri__fg', ...BAR }),
    h('rect', { class: 'an-error-tri__fg', ...DOT }),
  ]);
}

/** 原生 DOM 版（Node Info 浮窗里的三角图标用；节点瓦片用上面的 VNode 版，同一几何）。 */
export function createErrorTriangleSvg(size = 14): SVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'an-error-tri');
  svg.setAttribute('viewBox', ERROR_TRIANGLE_VIEWBOX);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  const bg = document.createElementNS(ns, 'path');
  bg.setAttribute('class', 'an-error-tri__bg');
  bg.setAttribute('d', ERROR_TRIANGLE_PATH);
  bg.setAttribute('transform', ERROR_TRIANGLE_TRANSFORM);
  const bar = document.createElementNS(ns, 'rect');
  bar.setAttribute('class', 'an-error-tri__fg');
  for (const [k, v] of Object.entries(BAR)) bar.setAttribute(k, String(v));
  const dot = document.createElementNS(ns, 'rect');
  dot.setAttribute('class', 'an-error-tri__fg');
  for (const [k, v] of Object.entries(DOT)) dot.setAttribute(k, String(v));
  svg.append(bg, bar, dot);
  return svg;
}
