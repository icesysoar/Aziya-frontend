/* node-shape-map.ts —— **节点类型 → 牌形状** 的映射表（Houdini `*.nodeshapes` 对齐）
 * ============================================================================
 * 为什么要有这张表（2026-11-30 审计的 D1 断链）：
 *   `node-shapes.generated.ts` 里 36 个形状的**数据**早就齐了（逐点自 Houdini 真文件生成），
 *   但 `node-shape-registry.ts` 的 `shapeForNodeType()` 写着 `void type` 后 `return 'rect'` ——
 *   Houdini 那 221 条 `default.nodeshapes` 映射**一条都没接**。
 *   结果：36 种形状的数据在内存里躺着，**0 个消费者**；全仓所有节点都画成 rect。
 *
 * 照 Houdini 的做法抄（知识库 09 章）：
 *   ① 映射表是**数据**，不是代码 —— 本文件就是那张表，可直接读、可直接改。
 *   ② **形状是语义载体**，不是随机装饰：
 *        tilted       普通节点的默认形状（Houdini 命中 39 个，最高频）
 *        tabbed_left 有子层/分组语义的节点（32 个）
 *        trapezoid_down 有流向方向（下=输出侧，25 个）
 *        cigar       合并/混合类（Houdini 的 merge/blend 全用它）
 *        diamond     分支/选择类（Houdini 的 switch 全用它）
 *        clipped_left 输出/导出类（Houdini 的 rop / output 全用它）
 *        pointy      端点类
 *   ③ **每种形状都要有消费者**：不能接了 tilted 却把 tabbed_left 晾着 ——
 *      那不是「先做一部分」，那是「同一套表有两种长相」。
 *
 * 本仓的形状分工（照 Houdini 的语义，按 Aziya 的节点类别定）：
 *   · 数据源/装载类（load-image / unet-loader / clip-loader …）→ tabbed_left
 *       （Houdini 对等物：Sop/file、Sop/fbx、Sop/rop_* —— 实测全是 tabbed_left / clipped_left）
 *   · 输出/保存类（save-image / save）→ clipped_left
 *       （Houdini 对等物：Dop/output、Lop/usdrender_rop、Sop/rop_alembic —— 全是 clipped_left）
 *   · 合并/汇聚类（merge / combine）→ cigar
 *   · 分支/选择类（switch / select）→ diamond
 *   · 其余普通节点 → tilted（Houdini 的默认形状）
 *
 * 覆盖策略（照 Houdini 的优先级链，见 09 章 §4）：
 *   1. **精确类型名**命中 → 用它
 *   2. **族前缀通配**（`prefix/*`）命中 → 用它
 *   3. 都没命中 → **族默认形状**（DEFAULT_SHAPE_BY_PREFIX），再兜底 rect
 * ============================================================================
 */

import { assetTypeStem } from './shell-asset-version.ts'

/** 本仓已接入的形状名（必须都在 node-shapes.generated.ts 的 NODE_SHAPES 里，否则运行时回落 rect） */
export const SHAPE_TILTED = 'tilted'
export const SHAPE_TABBED_LEFT = 'tabbed_left'
export const SHAPE_TRAPEZOID_DOWN = 'trapezoid_down'
export const SHAPE_CIGAR = 'cigar'
export const SHAPE_DIAMOND = 'diamond'
export const SHAPE_CLIPPED_LEFT = 'clipped_left'
export const SHAPE_POINTY = 'pointy'

/**
 * 精确类型名 → 形状。
 *
 * ⚠ 键名是**本仓的类型 id**（不是 Houdini 的 `Sop/xxx`）—— 两边节点体系不同源，
 *   直接抄 Houdini 的 221 条会一条都命中不了（这也是当初那支脚本写 `void type` 的原因：
 *   照抄表接进来也是全回落 rect 的空表，不如先不接）。
 *   这里按**语义**重新分配：哪个节点该长什么样，看它是什么角色。
 */
export const EXACT_SHAPE_BY_TYPE: Readonly<Record<string, string>> = {
  // ── 壳内置核心节点：合并 → cigar ──
  // 一手证据：Houdini 21.0.440 houdini/default.nodeshapes:54 = ["Sop/merge", "cigar"]
  // （不是按语义猜的——本机原文件逐字命中；cigar 几何数据在 node-shapes.generated.ts 已是逐点 1:1）
  '合并': SHAPE_CIGAR,
  // ── C05a：manifest 可用包节点（核心节点 + 样例包）逐型显式登记，不靠族兜底 ──
  '几何源': SHAPE_TABBED_LEFT,   // 数据源/装载语义（同 Houdini Sop/file）
  '分裂': SHAPE_TILTED,          // 普通计算（一进多出，形状按普通节点）
  '循环': SHAPE_TILTED,          // 子图容器（普通节点默认形状）
  'example.hello': SHAPE_TILTED, // 样板包节点（v2 点号类型前缀，显式登记）

  // ── C05b：D02/D03 真实新包（点号类型无斜杠，前缀兜底不命中，逐型显式登记）──
  // 语义照 Houdini：数据源→tabbed_left、合并→cigar、取值/过滤→diamond、其余计算/子图容器→tilted
  'pure.date-format': SHAPE_TILTED,
  'pure.text-template': SHAPE_TILTED,
  'pure.json-pick': SHAPE_DIAMOND,
  'subtext.clean': SHAPE_TILTED,
  'subtext.merge': SHAPE_CIGAR,
  'subtext.flow': SHAPE_TILTED,
  'subjson.pick': SHAPE_DIAMOND,
  'subjson.map': SHAPE_TILTED,
  'subjson.flow': SHAPE_TILTED,
  'subarray.source': SHAPE_TABBED_LEFT,
  'subarray.filter': SHAPE_DIAMOND,
  'subarray.merge': SHAPE_CIGAR,
  'subarray.flow': SHAPE_TILTED,

  // ── T6/T8/T12：决策循环 + 通用 Agent 资产 + 24 个 util.* 纯函数工具包逐型显式登记 ──
  '决策循环': SHAPE_TILTED,
  'shell.agent': SHAPE_TILTED,
  'util.array-chunk': SHAPE_TILTED,
  'util.array-flatten': SHAPE_TILTED,
  'util.array-group': SHAPE_TILTED,
  'util.array-range': SHAPE_TILTED,
  'util.array-sort': SHAPE_TILTED,
  'util.array-uniq': SHAPE_TILTED,
  'util.base64-codec': SHAPE_TILTED,
  'util.date-add': SHAPE_TILTED,
  'util.date-diff': SHAPE_TILTED,
  'util.hash-text': SHAPE_TILTED,
  'util.json-diff': SHAPE_TILTED,
  'util.json-flatten': SHAPE_TILTED,
  'util.json-merge': SHAPE_TILTED,
  'util.json-sort-keys': SHAPE_TILTED,
  'util.num-clamp': SHAPE_TILTED,
  'util.num-round': SHAPE_TILTED,
  'util.num-stats': SHAPE_TILTED,
  'util.text-case': SHAPE_TILTED,
  'util.text-pad': SHAPE_TILTED,
  'util.text-replace': SHAPE_TILTED,
  'util.text-split': SHAPE_TILTED,
  'util.text-stats': SHAPE_TILTED,
  'util.text-trim': SHAPE_TILTED,
  'util.url-build': SHAPE_TILTED,

  // ── 数据源 / 装载类 → tabbed_left（Houdini: Sop/file、Sop/fbx）
  'comfyui-nodes/load-image': SHAPE_TABBED_LEFT,
  'comfyui-nodes/clip-loader': SHAPE_TABBED_LEFT,
  'comfyui-nodes/lora-loader-model-only': SHAPE_TABBED_LEFT,
  'minimax-h3/clip-loader': SHAPE_TABBED_LEFT,
  'minimax-h3/unet-loader': SHAPE_TABBED_LEFT,
  'minimax-h3/vae-loader': SHAPE_TABBED_LEFT,
  'minimax-h3/lora-loader': SHAPE_TABBED_LEFT,
  'minimax-h3/reference-image': SHAPE_TABBED_LEFT,
  'qwen21/unet-loader': SHAPE_TABBED_LEFT,
  'qwen21/clip-loader': SHAPE_TABBED_LEFT,
  'qwen21/vae-loader': SHAPE_TABBED_LEFT,
  'common/seed': SHAPE_TABBED_LEFT,

  // ── 输出 / 保存类 → clipped_left（Houdini: Dop/output、Sop/rop_alembic）
  'comfyui-nodes/save-image': SHAPE_CLIPPED_LEFT,
  'minimax-h3/save': SHAPE_CLIPPED_LEFT,
  'qwen21/output-image': SHAPE_CLIPPED_LEFT,

  // ── 分支 / 选择类 → diamond（Houdini: Sop/switch、Dop/switch、Object/switcher）
  'minimax-h3/ksampler-select': SHAPE_DIAMOND,
  'minimax-h3/resolution-select': SHAPE_DIAMOND,

  // ── 端点类 → pointy（Houdini: 端点语义）
  'minimax-h3/create-video': SHAPE_POINTY,
  'comfyui-nodes/create-video': SHAPE_POINTY,

  // ── WQ 真实多口节点 → 弧线形状（试跑。Houdini 语义：cigar=合并/混合、diamond=分支/选择）
  //    memory：5 入 3 出，把 round_result/reject_delta/exclude_delta/decision/digging_batch 汇聚进来 → cigar
  //    gate：1 入 3 出，一路闸门分出三路 → diamond
  //    scope：4 入 2 出，按范围挑数据 → diamond
  'wq/memory': SHAPE_CIGAR,
  'wq/gate': SHAPE_DIAMOND,
  'wq/scope': SHAPE_DIAMOND,

  // ── 覆盖面补全（2026-12-17）：LEGACY_TYPE_NAMES 迁移目标里真实存在、但原先只靠族前缀兜底的 18 型。
  //    形状语义照 Houdini（loader→tabbed_left / output→clipped_left / switch→diamond / 普通→tilted）。
  'comfyui-nodes/basic-scheduler': SHAPE_TILTED,
  'comfyui-nodes/comfy-math-expression': SHAPE_TILTED,
  'comfyui-nodes/empty-latent-image': SHAPE_TILTED,
  'comfyui-nodes/image-scale-to-total-pixels': SHAPE_TILTED,
  'comfyui-nodes/ksampler-select': SHAPE_DIAMOND,
  'comfyui-nodes/primitive-float': SHAPE_TILTED,
  'comfyui-nodes/random-noise': SHAPE_TILTED,
  'comfyui-nodes/resolution-selector': SHAPE_TILTED,
  'comfyui-nodes/save-video': SHAPE_CLIPPED_LEFT,
  'comfyui-nodes/unet-loader': SHAPE_TABBED_LEFT,
  'comfyui-nodes/vae-decode': SHAPE_TILTED,
  'comfyui-nodes/vae-decode-audio': SHAPE_TILTED,
  'comfyui-nodes/vae-loader': SHAPE_TABBED_LEFT,
  'prompt-enhancer/enhancer': SHAPE_TILTED,
  'prompt-enhancer/qwen-infer': SHAPE_TILTED,
  'prompt-enhancer/qwen-loader': SHAPE_TABBED_LEFT,
  'prompt-enhancer/text': SHAPE_TILTED,
  'prompt-enhancer/text-display': SHAPE_TILTED,

  // ── WQ 其余 11 型（register.js 有真实定义）：按角色分形状，同样不自动启锚点。
  'wq/alphas-db': SHAPE_TABBED_LEFT,   // 数据库/存储 → 装载族
  'wq/data-source': SHAPE_TABBED_LEFT, // 数据源 → 装载族
  'wq/digging': SHAPE_TILTED,          // 挖掘引擎 → 普通计算
  'wq/harden': SHAPE_TILTED,           // 稳健审计 → 普通计算
  'wq/hypothesis': SHAPE_TILTED,       // 假设生成 → 普通计算
  'wq/launcher': SHAPE_CLIPPED_LEFT,   // 开局指挥/启动 → 输出族
  'wq/pyramid': SHAPE_TILTED,          // 库内优选 → 普通计算
  'wq/repair': SHAPE_TILTED,           // 归因修复 → 普通计算
  'wq/strategy': SHAPE_TILTED,         // 表达式储存器 → 普通计算
  'wq/submit': SHAPE_CLIPPED_LEFT,     // 提交舱 → 输出族
  'wq/vault': SHAPE_TABBED_LEFT,       // 表达式储存器 → 装载族
}

/**
 * 族前缀 → 默认形状（`prefix/*` 通配那一层）。
 * 键是类型 id 的第一段（`comfyui-nodes/load-image` → `comfyui-nodes`）。
 */
export const DEFAULT_SHAPE_BY_PREFIX: Readonly<Record<string, string>> = {
  'comfyui-nodes': SHAPE_TILTED,
  'minimax-h3': SHAPE_TILTED,
  'qwen21': SHAPE_TILTED,
  'common': SHAPE_TILTED,
  'media-io': SHAPE_TILTED,
  'prompt-enhancer': SHAPE_TILTED,
  'krea2': SHAPE_TILTED,
}

/** 兜底：所有表都没命中时的形状。**不再是 rect** —— rect 是「没规划过」的形状，
 *  Houdini 的默认形状是 tilted（39/221 命中，最高频）。留 rect 兜底 = 承认「这块没规划」。 */
export const FALLBACK_SHAPE = SHAPE_TILTED

/**
 * 按类型名查形状。**不校验形状名是否存在** —— 校验在 node-shape-registry.ts 那层做
 * （它手里有 NODE_SHAPES，非法形状名回落 rect 不会炸画布）。
 *
 * @param type 节点类型 id（如 `comfyui-nodes/load-image`）
 * @returns 形状名
 */
/** 该类型是否精确登记了形状（形状表覆盖面判据；端口锚点 2026-12-18 起全形状启用，无白名单）。 */
export function isExplicitShapeType(type: unknown): boolean {
  return typeof type === 'string' && Object.prototype.hasOwnProperty.call(EXACT_SHAPE_BY_TYPE, type)
}

export function shapeForType(type: unknown): string {
  if (typeof type !== 'string' || !type) return FALLBACK_SHAPE
  const exact = EXACT_SHAPE_BY_TYPE[type]
  if (exact) return exact
  // 版本后缀不参与外观判定（Houdini：同一算子的不同版本外观一致）→ 回落干名再查一次
  const stem = assetTypeStem(type)
  if (stem !== type) {
    const byBase = EXACT_SHAPE_BY_TYPE[stem]
    if (byBase) return byBase
  }
  const slash = type.indexOf('/')
  if (slash > 0) {
    const prefix = type.slice(0, slash)
    const byPrefix = DEFAULT_SHAPE_BY_PREFIX[prefix]
    if (byPrefix) return byPrefix
  }
  return FALLBACK_SHAPE
}
