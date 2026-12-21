// node-ring-geometry.ts — 节点环浮窗（Houdini 21 GraphFlyout）的几何真源。
// 旧环的扇形、底座（圆盘/紫芯）、外缘指示条都只读这一份数，不再在组件里另算。
//
// 一手真源（本机 Houdini 21.0.440）：
//  - config/NodeGraphCommon.inc:58-67  GraphFlyoutBackgroundBlendFlagOn 0.78 / FlagOff 0.95、
//    GraphFlyoutOuterRadius 0.9、GraphFlyoutInnerRadiusScale 0.7、GraphFlyoutRegionAlpha 0.8
//  - config/NodeGraphDark.inc:118-123  浮窗底 BLACK、GraphFlyoutEdgeFlagOff GREY(0.3)、GraphFlyoutInfo GREY(0.1)
//  - config/NodeGraphDark.inc:64 / NodeGraphLight.inc:63  GraphDisplayHighlight #44679A / #37547D
//  - config/NodeGraphDark.inc:66 / NodeGraphLight.inc:65  GraphRenderHighlight #9273CB
//  - config/NodeShapeFlags/sop.json    槽 0 bypass / 1 lock / 2 template / 3 display
//  - config/NodeShapes/cigar.json      牌宽 = 1 单位（本模块所有长度均以牌宽为单位）
//  - 原版截图 clipboard-2026-12-20T15-06-43-251Z-d105df3f.png（Sop/merge 选中态，牌宽 171px）测量：
//    盘直径 85（0.497W，本模块存半径 0.2485）、紫芯直径 58.5（0.342W，半径 0.171）、
//    指示条厚 5.5（0.032W）、图标中心半径 130.5（0.765W）、五枚 40° 扇区（四旗 45/135/225/315 +
//    信息 180，指南针角）。（原版截图里的灰帽/灰点是节点自带的输入长条与输出点，属于接口，
//    不在浮窗底座里；底座只画圆盘 + 紫芯。）

export const RING_FLYOUT = {
  /** 圆盘半径（牌宽单位；原版盘直径 85/171 = 0.497W，半径 = 0.497/2；= GraphDisplayHighlight 高亮圆） */
  discRadius: 0.497 / 2,
  /** 紫芯半径（原版紫芯直径 58.5/171 = 0.342W，半径 = 0.342/2；= GraphRenderHighlight 高亮圆） */
  coreRadius: 0.342 / 2,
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
