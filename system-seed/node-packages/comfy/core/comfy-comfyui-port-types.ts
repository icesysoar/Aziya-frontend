/**
 * comfyui-port-types.ts — ComfyUI 端口类型体系接入（nodes-06-1）
 * ============================================================================
 * 职责：把 ComfyUI 的七类媒体端口类型（MODEL/CLIP/VAE/LATENT/IMAGE/CONDITIONING/MASK）
 *       以「扩展类型表」方式接入既有强类型端口体系（port-types.js），并提供
 *       ComfyUI RETURN_TYPES → 可连线端口 的解析（供 nodes-06-2 转译器消费）。
 *
 * 设计（设计师 2026-09-05 技术路线 + 2026-09-14 细化裁决）：
 *   - **表驱动扩展，不重写 port-types**：本文件独立于 `engines/`，运行时把七类注入
 *     共享注册表 `PORT_TYPES` → `getPortColor` / `getPortShape` / `checkCompatible`
 *     自动对七类生效，**零改动 port-types.js**（V3 侵入面控制；亦规避 ui-10 锁历史冲突）。
 *   - **兼容矩阵首版保守**：同名互连、跨类拒绝（`COMFY_COMPAT` 表驱动；后续按 core-03-2
 *     调研结论增补引擎侧特例，如 MASK↔IMAGE）。
 *   - **颜色一律走 token**（防硬编码色值，ui-10 token 化口径）；token 定义见
 *     `src/node-editor/alpha-design-tokens.css` 的 `--an-type-datatype-*` 族（暗/亮双档）。
 *   - **zone 首版全 main**，不引入 overlay/main 分区（06-1 细化裁决 2）。
 *   - **未知类型降级 `STRING` + 标记**（06-1 细化裁决 1/4；STRING 恒为合法端口类型）。
 */

import { PORT_TYPES } from '../../../src/node-port-types.ts'
/** ComfyUI 媒体端口类型（2026-10-01 七类→十类：+采样链 NOISE/SAMPLER/SIGMAS；同日多参链再 +AUDIO/VIDEO；提示词 LLM 本地链再 +QWENLLAMA；数组顺序即节点库展示序） */
export const COMFY_PORT_TYPES = [
  'MODEL',
  'CLIP',
  'VAE',
  'LATENT',
  'IMAGE',
  'CONDITIONING',
  'MASK',
  'NOISE',
  'SAMPLER',
  'SIGMAS',
  'AUDIO',
  'VIDEO',
  'QWENLLAMA',
  // TE-Speed VOSR2 放大那一段的两枚自有句柄（参照物第五组「VOSR2-图像放大」的三颗之间互连）。
  // 必须在这里登记而不是只在复刻表里写类型名：能力包 schema 的合法端口域是
  // `validPorts()` = PORT_TYPES 实时键 ∪ 别名档，而 PORT_TYPES 由 registerComfyPortTypes() 从本表注入
  // —— 漏了这一条的表现为**整包装载失败**（2026-10-10 实测：`canvas.ports.output.model 类型非法`）。
  'TE_SPEED_VOSR2_MODEL',
  'TE_SPEED_VOSR2_SETTINGS',
] as const

export type ComfyPortType = (typeof COMFY_PORT_TYPES)[number]

/** 端口形状（与 port-types.js 的 getPortShape 取值域一致） */
export type ComfyPortShape = 'rect' | 'circle' | 'diamond'

/** 四族（唯一判据在 port-types.ts 的 PORT_FAMILIES，这里只借用类型名） */
export type PortFamily = 'V' | 'R' | 'S' | 'K'

/**
 * 端口元数据：颜色 token / 形状 / 中文标签。
 * 形状语义：loader 类资源（MODEL/CLIP/VAE）= circle；
 *           中间张量（LATENT/CONDITIONING + 采样链 NOISE/SAMPLER/SIGMAS）= diamond；像素数据（IMAGE/MASK）= rect。
 */
export const COMFY_PORT_META: Record<ComfyPortType, { family: PortFamily; color: string; shape: ComfyPortShape; label: string }> = {
  MODEL: { family: 'R',  color: 'var(--an-type-datatype-model)', shape: 'circle', label: '模型' },
  CLIP: { family: 'R',  color: 'var(--an-type-datatype-clip)', shape: 'circle', label: '文本编码器' },
  VAE: { family: 'R',  color: 'var(--an-type-datatype-vae)', shape: 'circle', label: 'VAE' },
  LATENT: { family: 'V',  color: 'var(--an-type-datatype-latent)', shape: 'diamond', label: '潜空间张量' },
  IMAGE: { family: 'V',  color: 'var(--an-type-datatype-image)', shape: 'rect', label: '图像' },
  CONDITIONING: { family: 'V',  color: 'var(--an-type-datatype-conditioning)', shape: 'diamond', label: '条件' },
  MASK: { family: 'V',  color: 'var(--an-type-datatype-mask)', shape: 'rect', label: '遮罩' },
  NOISE: { family: 'V',  color: 'var(--an-type-datatype-noise)', shape: 'diamond', label: '噪声' },
  SAMPLER: { family: 'V',  color: 'var(--an-type-datatype-sampler)', shape: 'diamond', label: '采样器' },
  SIGMAS: { family: 'V',  color: 'var(--an-type-datatype-sigmas)', shape: 'diamond', label: '步长序列' },
  AUDIO: { family: 'V',  color: 'var(--an-type-datatype-audio)', shape: 'rect', label: '音频' },
  VIDEO: { family: 'V',  color: 'var(--an-type-datatype-video)', shape: 'rect', label: '视频' },
  QWENLLAMA: { family: 'R',  color: 'var(--an-type-datatype-qwenllama)', shape: 'circle', label: 'Qwen模型' },
  // loader 类资源 ⇒ circle（与 MODEL/CLIP/VAE 同形）；色 token 在两档主题里各有一条，见 alpha-design-tokens.css
  TE_SPEED_VOSR2_MODEL: { family: 'R',  color: 'var(--an-type-datatype-te_speed_vosr2_model)', shape: 'circle', label: 'VOSR2模型' },
  TE_SPEED_VOSR2_SETTINGS: { family: 'R',  color: 'var(--an-type-datatype-te_speed_vosr2_settings)', shape: 'circle', label: 'VOSR2设置' },
}

/**
 * 类型兼容矩阵（表驱动）：`源类型 → 允许连接的目标类型列表`。
 * 首版规则（06-1 验收 V2）：**同名互连、跨类拒绝**（如 IMAGE↔LATENT 拒）。
 * ⚠️ 引擎侧特例（由 core-03-2 调研校准）在此增补即可，无需改 port-types.js ——
 * 例：若后续确认某引擎允许 MASK 直连 IMAGE，则把 MASK 改成 ['MASK', 'IMAGE']。
 */
export const COMFY_COMPAT: Record<ComfyPortType, ComfyPortType[]> = {
  MODEL: ['MODEL'],
  CLIP: ['CLIP'],
  VAE: ['VAE'],
  LATENT: ['LATENT'],
  IMAGE: ['IMAGE'],
  CONDITIONING: ['CONDITIONING'],
  MASK: ['MASK'],
  NOISE: ['NOISE'],
  SAMPLER: ['SAMPLER'],
  SIGMAS: ['SIGMAS'],
  AUDIO: ['AUDIO'],
  VIDEO: ['VIDEO'],
  QWENLLAMA: ['QWENLLAMA'],
  // 同名互连、跨类拒绝 —— 与整张表同一条口径，不给这两型开特例
  TE_SPEED_VOSR2_MODEL: ['TE_SPEED_VOSR2_MODEL'],
  TE_SPEED_VOSR2_SETTINGS: ['TE_SPEED_VOSR2_SETTINGS'],
}

/** media 端口的 widget_type（06-1 细化裁决 4：对齐现有 widget_type 枚举取 `combo`） */
const COMFY_MEDIA_WIDGET_TYPE = 'combo'

/**
 * ComfyUI 标量类型 → 既有端口类型（06-1 细化裁决 1：标量走**别名**即时映射）。
 * 别名域 = `node-def-schema` 的 EXTRA_VALID_PORTS（INT/NUMBER/BOOLEAN/BOOL…），
 * 故 INT→INT、BOOLEAN→BOOLEAN 保真；**FLOAT 无同名别名 → 归 `NUMBER`**（数值语义等价）。
 * STRING 为 PORT_TYPES 表内唯一标量端口，原样保留。
 */
export const COMFY_SCALAR_TO_PORT: Record<string, string> = {
  STRING: 'STRING',
  INT: 'INT',
  FLOAT: 'NUMBER',
  NUMBER: 'NUMBER',
  BOOLEAN: 'BOOLEAN',
  BOOL: 'BOOLEAN',
}

/** 标量端口 widget_type（与 nodes-06-2 细化裁决 3 一致：数值/文本走 text） */
const COMFY_SCALAR_WIDGET_TYPE = 'text'

/** 未知 ComfyUI 类型的降级端口类型（恒合法，且带 `degraded` 标记便于上层告警） */
const COMFY_FALLBACK_PORT = 'STRING'

/** 是否为 ComfyUI 七类媒体端口类型之一 */
function isComfyPortType(t: unknown): t is ComfyPortType {
  return typeof t === 'string' && (COMFY_PORT_TYPES as readonly string[]).includes(t)
}

/**
 * ComfyUI 类型名 → 我们可连线端口（nodes-06-1 V4；nodes-06-2 转译器消费）。
 * 解析顺序：七类媒体 → 标量别名 → 未知降级 STRING 并打 `degraded` 标记。
 * @param comfyType ComfyUI RETURN_TYPES / INPUT_TYPES 中的类型名（大小写不敏感）
 */

// ─── 注册 / 注销（注入共享 PORT_TYPES，零改 port-types.js）────────────────────

type PortTypeEntry = { color: string; shape: string; castTo: string[] }

/** 共享注册表的放宽视图（port-types.js 为存量 JS，其字面量类型不暴露可写签名） */
const registry = PORT_TYPES as unknown as Record<string, PortTypeEntry>

/** 由本模块登记过的类型（供 unregister 精确回滚，避免误删他人类型） */
const ownRegistered: ComfyPortType[] = []

/** 持有者票数：`register` 记一票、`unregister` 退一票，**退到 0 才真删**。
 *
 *  为什么要有这一格（2026-10-25 实证，用户报「节点接口消失 / 工作流跑不起来」）：
 *  四个族（compositor / krea2-blueprint / minimax-h3-blueprint / qwen21-blueprint）各自在
 *  `apply()` 里 `registerComfyPortTypes()` 一次、并在 scope 里 `unregisterComfyPortTypes()`
 *  一次。旧实现把「谁登记过」记成一根**全局**数组 ⇒ 任何一个族卸载时都把七类从共享 `PORT_TYPES`
 *  里删光，其余族的节点立刻「输入端口类型非法: IMAGE」—— 端口从画布上消失、编译期报错。
 *  「本模块登记过」是模块级事实，不是调用方级事实；要按调用方回滚就只能记票数。 */
let holdCount = 0

/**
 * 把七类注入共享 `PORT_TYPES`（幂等；不覆盖已存在的同名类型）。
 * 注入后 `getPortColor` / `getPortShape` / `checkCompatible` / `checkConnectionRules`
 * 对七类即时生效，无需改动 port-types.js。
 * 应在应用启动时调用一次 (CanvasPanel 挂载后、读节点定义前)。
 */
export function registerComfyPortTypes(): void {
  holdCount++
  for (const t of COMFY_PORT_TYPES) {
    const already = registry[t] !== undefined
    if (already && !ownRegistered.includes(t)) continue // 他人已占用同名类型 → 不覆盖
    const meta = COMFY_PORT_META[t]
    registry[t] = {
      color: meta.color,
      shape: meta.shape,
      // 自身同名由 checkCompatible 的 exact match 承担，故 castTo 只放矩阵里的「异类特例」
      castTo: COMFY_COMPAT[t].filter((x) => x !== t),
    }
    if (!ownRegistered.includes(t)) ownRegistered.push(t)
  }
}

/** 回滚一次 `registerComfyPortTypes()`：**还持有票数的调用方不受影响**（票数退到 0 才真删）。
 *
 *  旧口径「按模块记一笔归属」在多方持有时是错的（见 `holdCount` 那段）：先注册的一方会被
 *  后卸载的一方连坐。这里只递减一票，删表留到最后一个持有者走。 */
export function unregisterComfyPortTypes(): void {
  holdCount = Math.max(0, holdCount - 1)
  if (holdCount > 0) return
  for (const t of ownRegistered) delete registry[t]
  ownRegistered.length = 0
}
