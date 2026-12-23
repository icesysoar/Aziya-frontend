/**
 * node-type-color.ts — 节点类型 → Houdini 类型色 的查表层（Houdini `default.nodecolors` 对齐）。
 * ============================================================================
 * 为什么要有这层（2026-12-16 审计 G1）：
 *   node-color-map.ts 的 211 条色值逐点来自 Houdini 21.0.440 的 default.nodecolors，
 *   但除自身与测试外**零消费者**（grep 实证）——画布上每颗节点的图标色都来自包自己声明的
 *   `data.color` / def.color；包没声明就是中性灰。
 *   形状链（node-shape-map → node-shape-registry → node-tile-view）已跑通，本文件照它的
 *   「精确类型 → 族前缀默认 → 兜底」三级链做颜色，让 211 条表有真消费者。
 *
 * 边界（用户 v25 裁定，硬约束）：
 *   · 本表只供 **--node-color（图标/端口点色）** 兜底，**绝不碰 --node-bg（板体底色）**。
 *     板体素板、唯一染色源是双层菜单第二排 data.bgColor；谁把类型色写进板体就是绕开裁定。
 *   · 色值只从 NODE_COLOR_MAP 取（Houdini 原文件逐点镜像），本文件不写任何色值字面量。
 *   · 优先级：用户拾色板选的图标色(data.color) > 包声明 def.color > Houdini 类型色 > null
 *     （null 交给 CSS 的中性灰兜底，不硬造颜色）。优先级是原型观察项，不先拍板。
 *
 * 语义分工（照 Houdini 09/10 章）：与 node-shape-map.ts 用同一套节点角色分类——
 *   装载/数据源 → Sop/file（黄）；输出/保存 → Sop/rop_*（粉）；分支/选择 → Sop/switch（浅绿）；
 *   其余按族默认 Sop/null（灰蓝）。形状与颜色读同一语义，不各说各话。
 * ============================================================================
 */
import { NODE_COLOR_MAP, nodeColorOf } from './node-color-map.ts'
import { assetTypeStem } from './shell-asset-version.ts'

/** 本仓类型 id → Houdini 类型全名（精确命中优先）。键与 node-shape-map.ts 的 EXACT_SHAPE_BY_TYPE 同语义。 */
export const EXACT_HOUDINI_KEY_BY_TYPE: Readonly<Record<string, string>> = {
  // C05a：manifest 可用包节点由壳颜色表派生（合并按 Houdini default.nodecolors 无条目，保持中性灰）
  '几何源': 'Sop/file',
  '分裂': 'Sop/null',
  '循环': 'Sop/null',
  'example.hello': 'Sop/null',
  // C05b：D02/D03 真实新包显式登记（与形状表同语义）；subtext.merge / subarray.merge 不登记
  //（Houdini default.nodecolors 原表无 merge 条目 → 与核心「合并」一致保持中性灰，不硬造色）
  'pure.date-format': 'Sop/null',
  'pure.text-template': 'Sop/null',
  'pure.json-pick': 'Sop/switch',
  'subtext.clean': 'Sop/null',
  'subtext.flow': 'Sop/null',
  'subjson.pick': 'Sop/switch',
  'subjson.map': 'Sop/null',
  'subjson.flow': 'Sop/null',
  'subarray.source': 'Sop/file',
  'subarray.filter': 'Sop/switch',
  'subarray.flow': 'Sop/null',
  // T6/T8/T12：决策循环 + 通用 Agent 资产 + 24 个 util.* 纯函数工具包显式登记（普通计算 → Sop/null）
  '决策循环': 'Sop/null',
  'shell.agent': 'Sop/null',
  'util.array-chunk': 'Sop/null',
  'util.array-flatten': 'Sop/null',
  'util.array-group': 'Sop/null',
  'util.array-range': 'Sop/null',
  'util.array-sort': 'Sop/null',
  'util.array-uniq': 'Sop/null',
  'util.base64-codec': 'Sop/null',
  'util.date-add': 'Sop/null',
  'util.date-diff': 'Sop/null',
  'util.hash-text': 'Sop/null',
  'util.json-diff': 'Sop/null',
  'util.json-flatten': 'Sop/null',
  'util.json-merge': 'Sop/null',
  'util.json-sort-keys': 'Sop/null',
  'util.num-clamp': 'Sop/null',
  'util.num-round': 'Sop/null',
  'util.num-stats': 'Sop/null',
  'util.text-case': 'Sop/null',
  'util.text-pad': 'Sop/null',
  'util.text-replace': 'Sop/null',
  'util.text-split': 'Sop/null',
  'util.text-stats': 'Sop/null',
  'util.text-trim': 'Sop/null',
  'util.url-build': 'Sop/null',
  // 装载/数据源 → file（与形状 tabbed_left 同一批节点）
  'comfyui-nodes/load-image': 'Sop/file',
  'comfyui-nodes/clip-loader': 'Sop/file',
  'comfyui-nodes/lora-loader-model-only': 'Sop/file',
  'minimax-h3/clip-loader': 'Sop/file',
  'minimax-h3/unet-loader': 'Sop/file',
  'minimax-h3/vae-loader': 'Sop/file',
  'minimax-h3/lora-loader': 'Sop/file',
  'minimax-h3/reference-image': 'Sop/file',
  'qwen21/unet-loader': 'Sop/file',
  'qwen21/clip-loader': 'Sop/file',
  'qwen21/vae-loader': 'Sop/file',
  // 输出/保存 → rop_*（与形状 clipped_left 同一批节点）
  'comfyui-nodes/save-image': 'Sop/rop_alembic',
  'minimax-h3/save': 'Sop/rop_alembic',
  'qwen21/output-image': 'Sop/rop_alembic',
  // 分支/选择 → switch（与形状 diamond 同一批节点）
  'minimax-h3/ksampler-select': 'Sop/switch',
  'minimax-h3/resolution-select': 'Sop/switch',
}

/** 族前缀 → Houdini 类型全名（本仓族与 Houdini 族不同源，按角色语义对齐）。 */
export const HOUDINI_KEY_BY_PREFIX: Readonly<Record<string, string>> = {
  'comfyui-nodes': 'Sop/null',
  'minimax-h3': 'Sop/null',
  'qwen21': 'Sop/null',
  'common': 'Sop/null',
  'media-io': 'Sop/file',
  'prompt-enhancer': 'Sop/null',
  'krea2': 'Sop/null',
}

/** 未知类型的兜底 Houdini key；null = 不染色，交给 CSS 中性灰（不是硬造一个色）。 */
export const FALLBACK_HOUDINI_KEY: string | null = null

/**
 * 按本仓类型取 Houdini 类型色（rgb() 字符串）；没登记返回 null。
 * 只查 NODE_COLOR_MAP，不写色值。
 */
export function nodeTypeColorOf(type: unknown): string | null {
  if (typeof type !== 'string' || !type) return null
  const exact = EXACT_HOUDINI_KEY_BY_TYPE[type]
  if (exact && NODE_COLOR_MAP[exact]) return nodeColorOf(exact)
  // 版本后缀不参与配色判定（Houdini：同一算子的不同版本同色）→ 回落干名再查一次
  const stem = assetTypeStem(type)
  if (stem !== type) {
    const byBase = EXACT_HOUDINI_KEY_BY_TYPE[stem]
    if (byBase && NODE_COLOR_MAP[byBase]) return nodeColorOf(byBase)
  }
  const slash = type.indexOf('/')
  if (slash > 0) {
    const byPrefix = HOUDINI_KEY_BY_PREFIX[type.slice(0, slash)]
    if (byPrefix && NODE_COLOR_MAP[byPrefix]) return nodeColorOf(byPrefix)
  }
  if (FALLBACK_HOUDINI_KEY && NODE_COLOR_MAP[FALLBACK_HOUDINI_KEY]) return nodeColorOf(FALLBACK_HOUDINI_KEY)
  return null
}

export interface ResolveNodeColorArgs {
  /** 用户在双层拾色板第一排选的图标色（props.data.color） */
  declaredColor?: unknown
  /** 包声明的节点类型色（def.color） */
  defColor?: unknown
  /** 本仓节点类型 id */
  type?: unknown
}

/**
 * 图标色的单一真相源：用户选色 > 包声明色 > Houdini 类型色 > null。
 * 只在 --node-color 上消费；返回 null 时 CSS 用 --an-muted 兜底。
 */
export function resolveNodeColor(args: ResolveNodeColorArgs): string | null {
  const declared = typeof args.declaredColor === 'string' ? args.declaredColor.trim() : ''
  if (declared) return declared
  const def = typeof args.defColor === 'string' ? args.defColor.trim() : ''
  if (def) return def
  return nodeTypeColorOf(args.type)
}
