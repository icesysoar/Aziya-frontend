// node-ring-geometry.ts — 节点环浮窗（Houdini 21 GraphFlyout）的几何真源。
// 旧环的扇形、底座（圆盘/紫芯/灰帽/灰点）、外缘指示条都只读这一份数，不再在组件里另算。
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
//    图标中心半径 130.5（0.765W）、五枚 40° 扇区（四旗 45/135/225/315 + 信息 270，指南针角）。

export const RING_FLYOUT = {
  /** 圆盘半径（牌宽单位） */
  discRadius: 0.497,
  /** 紫芯半径 */
  coreRadius: 0.342,
  /** 扇区带内径 / 外径（半径，牌宽单位） */
  innerRadius: 0.63,
  outerRadius: 0.9,
  /** 外缘指示条厚度（牌宽单位） */
  stripWidth: 0.032,
  /** 图标中心半径（= (innerRadius + outerRadius) / 2） */
  iconRadius: 0.765,
  /** 图标外框边长（牌宽单位；原版实测图标约 0.15W 高） */
  iconSize: 0.155,
  /** 每枚扇区角宽 */
  sectorDeg: 40,
  blendFlagOn: 0.78,
  blendFlagOff: 0.95,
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

/** 灰帽：一根轻微下弯的圆头粗弧（不是直胶囊） */
export const RING_CAP: RingCapGeometry = (() => {
  const capW = 0.819;
  const topY = -0.272;
  const radius = 1.474;
  const endX = 0.362;
  const endY = Number((topY + radius - Math.sqrt(radius * radius - endX * endX)).toFixed(3));
  return { topY, endX, endY, radius, strokeWidth: 0.0965, width: capW };
})();

/** 灰点：牌下方的小圆 */
export const RING_DOT = { cx: 0, cy: 0.278, r: 0.0468 } as const;

/** 灰帽圆弧路径：把牌宽单位换成屏幕像素（cx/cy 为环心，unit = 1 牌宽对应的像素数） */
export function ringCapPath(cx: number, cy: number, unit: number): string {
  const c = RING_CAP;
  const f = (v: number) => Number(v.toFixed(2));
  return `M${f(cx - c.endX * unit)} ${f(cy + c.endY * unit)}`
    + ` A${f(c.radius * unit)} ${f(c.radius * unit)} 0 0 1 ${f(cx + c.endX * unit)} ${f(cy + c.endY * unit)}`;
}
