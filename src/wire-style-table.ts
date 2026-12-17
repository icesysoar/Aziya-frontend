/**
 * wire-style-table.ts — 连线样式独立表（Houdini `default.wirestyles` 对齐，2026-12-16）
 * ============================================================================
 * 目标条款：「连线走独立样式表（可为空），颜色随主题换」。
 *
 * 为什么要独立成表：此前连线的全部样式（stroke / 宽度 / 虚线 / 长线渐隐 / 选中淡化）
 * 都写死在 node-houdini-edge.ts 的 setup 里 —— 换一种线型就要改渲染代码，违反"外观即数据"。
 * 本文件把"某类连线长什么样"抽成一张**可为空**的查表：
 *   · 默认表为空 ⇒ 消费侧全部回落内建默认 ⇒ 零视觉变化（现状单色青绿 + 红虚线不改）。
 *   · 加一种线型 = 往表里加一行，渲染代码不动。
 *   · 颜色只写**语义 token 名**（如 `wire.accent` / `error`），不写 #rgb / rgb() / var()；
 *     经 wireStyleVar() 拼 `var(--an-<token>)` ⇒ 换主题自动跟随，画布不写死色。
 *
 * 边界（用户规矩）：
 *   · 几何（皮带绕轮路径 / 半径联动）仍归 node-houdini-edge.ts，本表只管"线的样式"不管"线的走向"。
 *   · 失败可见：表里引用了不存在的 token 不静默吞色 —— wireStyleVar 只按名拼，token 是否
 *     定义由 CSS 层负责（与 --an-* 唯一真相源一致）；非法 dash 值原样透传，不硬造。
 * ============================================================================
 */

/** 一条连线样式：颜色走语义 token 名；mismatch 分支覆盖正常分支。 */
export interface WireStyle {
  /** 语义色 token 名（如 `wire.accent` / `error`），拼 `var(--an-<token>)`；禁写色值。 */
  colorToken?: string
  /** 描边宽度 px。 */
  width?: number
  /** 虚线阵（如 `5 3`）；不填 = 实线。 */
  dashArray?: string
  /** 类型不匹配时的覆盖样式（部分覆盖：只给要改的字段）。 */
  mismatch?: Pick<WireStyle, 'colorToken' | 'width' | 'dashArray'>
}

/** 样式表：键 = 节点/边类型 id，支持 `族/*` 通配（精确优先）。默认空。 */
export const WIRE_STYLE_TABLE: Record<string, WireStyle> = {}

/**
 * Houdini `config/*.wirestyles` 原文镜像（实读本机 Houdini 21.0.440，2026-12-17）。
 * 三档的 `data` 逐字对齐原文件——默认档原文就是空数组，空是插件式设计的「关」，
 * 不是没接线的欠账；`rounded` / `roundedh` 是可选主题档，原文只给通配/族规则。
 *
 * 本仓的默认表 WIRE_STYLE_TABLE 仍为空，与 Houdini `default.wirestyles` 一致。
 * 这里的三档是**数据真相源 + 测试锁**，防止以后有人按想象编一个「Houdini 默认线型」。
 * Houdini 原生的线型名 `rounded` 在本仓没有对应字段（本仓出线已是圆角皮带几何），
 * 故只镜像不映射——不编造不存在的字段。
 */
export interface HoudiniWireStyleTheme {
  name: string
  data: ReadonlyArray<readonly [string, string]>
}
export const HOUDINI_WIRE_STYLE_THEMES: {
  default: HoudiniWireStyleTheme
  rounded: HoudiniWireStyleTheme
  roundedh: HoudiniWireStyleTheme
} = {
  default: { name: 'Default Wire Style Theme', data: [] },
  rounded: { name: 'Rounded Wire Style Theme', data: [['*', 'rounded']] },
  roundedh: { name: 'Rounded Wire Style in VOPs Theme', data: [['Vop', 'rounded']] },
}

/**
 * 从 Houdini 原生主题档查某类型的线型名：精确 → 族前缀 → `*`（不用本仓查表，只读镜像）。
 * default 档恒 null；rounded 档恒 `'rounded'`；roundedh 档仅 `Vop` 族命中。
 */
export function wireShapeFor(theme: keyof typeof HOUDINI_WIRE_STYLE_THEMES, type: string): string | null {
  const data = HOUDINI_WIRE_STYLE_THEMES[theme].data
  const exact = data.find(([key]) => key === type)
  if (exact) return exact[1]
  const slash = type.indexOf('/')
  if (slash > 0) {
    const wildcard = data.find(([key]) => key === type.slice(0, slash + 1) + '*')
    if (wildcard) return wildcard[1]
  }
  const all = data.find(([key]) => key === '*')
  return all ? all[1] : null
}

/** 合并后的样式：字段缺省为 null，消费侧据此回落内建默认。 */
export interface ResolvedWireStyle {
  colorToken: string | null
  width: number | null
  dashArray: string | null
}

/** 查表：精确 → 族前缀通配 → null。不校验 token 是否定义（那是 CSS 层的事）。 */
export function wireStyleFor(type: unknown): WireStyle | null {
  if (typeof type !== 'string' || !type) return null
  const exact = WIRE_STYLE_TABLE[type]
  if (exact) return exact
  const slash = type.indexOf('/')
  if (slash > 0) {
    const wildcard = WIRE_STYLE_TABLE[type.slice(0, slash + 1) + '*']
    if (wildcard) return wildcard
  }
  return WIRE_STYLE_TABLE['*'] || null
}

/** 取某条边的颜色 token 名；mismatch=true 时优先取 mismatch 分支。 */
export function wireStrokeToken(type: unknown, mismatch: boolean): string | null {
  const s = wireStyleFor(type)
  if (!s) return null
  return (mismatch ? s.mismatch?.colorToken : undefined) ?? s.colorToken ?? null
}

/** 取描边宽度；mismatch 分支优先。 */
export function wireStrokeWidth(type: unknown, mismatch: boolean): number | null {
  const s = wireStyleFor(type)
  if (!s) return null
  return (mismatch ? s.mismatch?.width : undefined) ?? s.width ?? null
}

/** 取虚线阵；mismatch 分支优先。 */
export function wireDashArray(type: unknown, mismatch: boolean): string | null {
  const s = wireStyleFor(type)
  if (!s) return null
  return (mismatch ? s.mismatch?.dashArray : undefined) ?? s.dashArray ?? null
}

/**
 * 语义 token 名 → CSS var：`wire.accent` → `var(--an-wire-accent)`。
 * 点号是分段的视觉约定，转 CSS 时统一成连字符。
 */
export function wireStyleVar(token: string): string {
  return `var(--an-${token.replace(/\./g, '-')})`
}

/**
 * 合并某条边在 normal / mismatch 两态下的样式；空表 ⇒ 全 null ⇒ 消费侧保留内建默认。
 * 本函数不碰 DOM/CSS，纯数据。
 */
export function resolveWireStyle(type: unknown, mismatch: boolean): ResolvedWireStyle {
  return {
    colorToken: wireStrokeToken(type, mismatch),
    width: wireStrokeWidth(type, mismatch),
    dashArray: wireDashArray(type, mismatch),
  }
}
