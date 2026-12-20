// merge-outer-ring.ts — 合并节点外圈（Houdini 21 选中节点时绕牌一圈的径向浮窗 GraphFlyout）几何。
// 纯函数、零 DOM 依赖：视图层 node-tile-view 只按这里给的路径/坐标拼 SVG，单测直接验数。
//
// 一手真源（本机 Houdini 21.0.440）：
//  - config/NodeGraphCommon.inc:58-67  GraphFlyoutBackgroundBlendFlagOn 0.78 / FlagOff 0.95、
//    GraphFlyoutOuterRadius 0.9、GraphFlyoutInnerRadiusScale 0.7、GraphFlyoutRegionAlpha 0.8
//  - config/NodeGraphDark.inc:118-123  浮窗底 BLACK、GraphFlyoutEdgeFlagOff GREY(0.3)、GraphFlyoutInfo GREY(0.1)
//  - config/NodeShapeFlags/sop.json    槽 0 bypass / 1 lock / 2 template / 3 display
//  - config/NodeShapes/cigar.json      牌宽 = 1 单位（本模块所有长度均以牌宽为单位）
//  - 原版截图 clipboard-2026-12-20T15-06-43-251Z-d105df3f.png（Sop/merge 选中态，牌宽 171px）测量：
//    盘半径 85（0.497W）、紫芯半径 58（0.342W）、灰帽圆弧宽 140 顶中线上移 46.5（-0.272W）、
//    灰点 Ø16 中心下移 47.5（+0.278W）、指示条厚 5.5（0.032W）、
//    图标中心半径 130.5（0.765W）、五枚 40° 扇区（四旗 45/135/225/315，信息 180）。

export type RingFlagStateKey = 'display' | 'bypass' | 'lock' | 'template';

export interface RingFlagSpec {
  slot: 0 | 1 | 2 | 3;
  stateKey: RingFlagStateKey;
  angleDeg: number;
}

/** 原版浮窗外圈度量（单位 = 牌宽；角度为数学角：0° 在右、逆时针为正） */
export const RING_FLYOUT = {
  outerRadius: 0.9,
  innerRadiusScale: 0.7,
  innerRadius: 0.63,
  sectorDeg: 40,
  stripWidth: 0.032,
  blendFlagOn: 0.78,
  blendFlagOff: 0.95,
  iconRadius: 0.765,
} as const;

export interface RingCapGeometry {
  /** 弧顶中心线 y（牌宽单位，环心为 0，向上为负） */
  topY: number;
  /** 端点中心 x / y（左右对称） */
  endX: number;
  endY: number;
  /** 圆弧半径（圆心在环心下方 topY + radius） */
  radius: number;
  /** 描边粗细（圆头端点） */
  strokeWidth: number;
  width: number;
}
export interface RingDotGeometry { cx: number; cy: number; r: number }
export interface RingLayerGeometry {
  discRadius: number;
  coreRadius: number;
  cap: RingCapGeometry;
  dot: RingDotGeometry;
}

/** 圆盘 / 紫芯 / 灰帽 / 灰点（比例来自原版截图测量，牌宽 171px） */
export const RING_LAYERS: RingLayerGeometry = (() => {
  const capW = 0.819;
  const topY = -0.272;
  const radius = 1.474;
  const endX = 0.362;
  const endY = Number((topY + radius - Math.sqrt(radius * radius - endX * endX)).toFixed(3));
  return {
    discRadius: 0.497,
    coreRadius: 0.342,
    cap: { topY, endX, endY, radius, strokeWidth: 0.0965, width: capW },
    dot: { cx: 0, cy: 0.278, r: 0.0468 },
  };
})();

/** 灰帽圆弧路径：原版是一根轻微下弯的圆头粗弧（不是直胶囊），单位 = 牌宽 */
export function ringCapPath(): string {
  const c = RING_LAYERS.cap;
  return `M${-c.endX},${c.endY}A${c.radius} ${c.radius} 0 0 1 ${c.endX},${c.endY}`;
}

export const RING_INFO_ANGLE_DEG = 180;

/** 四旗槽在浮窗里的方位（原版截图：右上 display / 左上 bypass / 左下 lock / 右下 template） */
export const RING_FLAG_SPECS: readonly RingFlagSpec[] = [
  { slot: 3, stateKey: 'display', angleDeg: 45 },
  { slot: 0, stateKey: 'bypass', angleDeg: 135 },
  { slot: 1, stateKey: 'lock', angleDeg: 225 },
  { slot: 2, stateKey: 'template', angleDeg: 315 },
];

const round3 = (n: number): number => Number(n.toFixed(3)) + 0;

/** 极坐标 → SVG 坐标（y 向下取反）；保留 3 位小数 */
export function ringPolar(radius: number, angleDeg: number): { x: number; y: number } {
  const a = (angleDeg * Math.PI) / 180;
  return { x: round3(radius * Math.cos(a)), y: round3(-radius * Math.sin(a)) };
}

/** 环形扇区路径（外弧顺时针/逆时针按屏幕坐标：角度递增 = 屏幕上逆时针 = sweep 0；内弧回程 sweep 1） */
export function annularSectorPath(rIn: number, rOut: number, a0: number, a1: number): string {
  const o0 = ringPolar(rOut, a0);
  const o1 = ringPolar(rOut, a1);
  const i1 = ringPolar(rIn, a1);
  const i0 = ringPolar(rIn, a0);
  const R = round3(rOut);
  const r = round3(rIn);
  return `M${o0.x},${o0.y}A${R} ${R} 0 0 0 ${o1.x},${o1.y}L${i1.x},${i1.y}A${r} ${r} 0 0 1 ${i0.x},${i0.y}Z`;
}

export interface RingArcStrip { rIn: number; rOut: number; a0: number; a1: number; path: string }

export interface RingWedgeGeometry {
  kind: 'flag' | 'info';
  slot: 0 | 1 | 2 | 3 | null;
  stateKey: RingFlagStateKey | 'info';
  angleDeg: number;
  a0: number;
  a1: number;
  cx: number;
  cy: number;
  fill: RingArcStrip;
  strip: RingArcStrip | null;
}

function wedgeOf(kind: 'flag' | 'info', slot: 0 | 1 | 2 | 3 | null, stateKey: RingFlagStateKey | 'info', angleDeg: number): RingWedgeGeometry {
  const half = RING_FLYOUT.sectorDeg / 2;
  const a0 = angleDeg - half;
  const a1 = angleDeg + half;
  const rIn = RING_FLYOUT.innerRadius;
  const rOut = RING_FLYOUT.outerRadius;
  const c = ringPolar(RING_FLYOUT.iconRadius, angleDeg);
  if (kind === 'info') {
    return {
      kind, slot, stateKey, angleDeg, a0, a1, cx: c.x, cy: c.y,
      fill: { rIn, rOut, a0, a1, path: annularSectorPath(rIn, rOut, a0, a1) },
      strip: null,
    };
  }
  const fillOut = round3(rOut - RING_FLYOUT.stripWidth);
  return {
    kind, slot, stateKey, angleDeg, a0, a1, cx: c.x, cy: c.y,
    fill: { rIn, rOut: fillOut, a0, a1, path: annularSectorPath(rIn, fillOut, a0, a1) },
    strip: { rIn: fillOut, rOut, a0, a1, path: annularSectorPath(fillOut, rOut, a0, a1) },
  };
}

/** 五枚扇区按原版方位排好：45 display、135 bypass、180 信息、225 lock、315 template */
export function ringWedges(): RingWedgeGeometry[] {
  return [
    wedgeOf('flag', 3, 'display', 45),
    wedgeOf('flag', 0, 'bypass', 135),
    wedgeOf('info', null, 'info', RING_INFO_ANGLE_DEG),
    wedgeOf('flag', 1, 'lock', 225),
    wedgeOf('flag', 2, 'template', 315),
  ];
}

/** 旗标扇区底色着色强度：亮 = 1 − 0.78 = 0.22、灭 = 1 − 0.95 = 0.05（叠在黑底上） */
export function ringFlagBlendAlpha(on: boolean): number {
  return 1 - (on ? RING_FLYOUT.blendFlagOn : RING_FLYOUT.blendFlagOff);
}

/** 旗标颜色一律走现有 --an-flag-* 令牌；槽 1 亮软锁时用软锁色 */
export function ringFlagColorVar(stateKey: RingFlagStateKey, token: string | null): string {
  const key = token === 'softlock' ? 'softlock' : stateKey;
  return `var(--an-flag-${key})`;
}

/** 锁旗（雪花）路径：六向辐条 + 每向两枚 ±50° 短叉；单位同牌宽 */
function snowflakePath(): string {
  const parts: string[] = [];
  for (let k = 0; k < 6; k++) {
    const a = (k * 60 * Math.PI) / 180;
    const dx = Math.cos(a);
    const dy = Math.sin(a);
    parts.push(`M0,0L${round3(dx * 0.06)},${round3(dy * 0.06)}`);
    for (const s of [1, -1]) {
      const b = a + (s * 50 * Math.PI) / 180;
      const bx = dx * 0.034;
      const by = dy * 0.034;
      parts.push(`M${round3(bx)},${round3(by)}L${round3(bx + Math.cos(b) * 0.024)},${round3(by + Math.sin(b) * 0.024)}`);
    }
  }
  return parts.join('');
}

export const RING_SNOWFLAKE_PATH = snowflakePath();
