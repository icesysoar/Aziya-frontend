/**
 * model-roles.ts — 模型角色分工判据（吸收 IcesyAgent VisionBridge 映射语义，不搬代码）。
 * 一张映射表 + 一个查找函数；每个角色可点名一个模型，空缺 = 回落全局缺省模型
 * （行为零变：一格没配时全仓模型选择与今天逐字节相同）。
 * 例外：intake 空缺时先挑盘上最小本地模型（用户 2026-10-26「接待员要跑得快」），
 * 判据在 temp-session.ts 的 pickIntakeModel。
 * 存储：default-model.json 的 roles 格；消费：execLlm 对占位名查表，显式点名不越权。
 * 零 I/O、零时钟，判据只住这一份（§0 硬规则 2）。
 */

/**
 * 占位模型名谓词（**唯一一份**，2026-10-31 从 mock/llm-runtime.ts 提升到这里）。
 * ============================================================================
 * 这些名字**不是「人点名要的那个」** —— 它们是各调用点没指定模型时随手填的占位，
 * 于是走缺省/角色映射逻辑。为什么提升到 lib：
 *   · llm-runtime 用它判「要不要查角色表」；
 *   · 知识库节点用同一把尺判「人到底点没点名模型」（节点默认值就是 'gpt-4o'，
 *     不认这把尺就会把占位名当成真模型名硬打出去 —— 那是「我以为在用本地模型，其实在打云端」）。
 * 两处各写一份 ⇒ 迟早漂移（多认一个名字，角色表就再也查不到了）。
 */
export function isPlaceholderModelName(model: unknown): boolean {
  if (!model) return true
  const m = String(model)
  return m === 'gpt-4o' || m === 'claude'
}

export const MODEL_ROLES = ['chat', 'tool', 'macro', 'vision', 'intake'] as const

export type ModelRole = (typeof MODEL_ROLES)[number]

/** 显示名（中文界面原词；英文面/键名不动） */
export const MODEL_ROLE_LABEL: Record<ModelRole, string> = {
  chat: '对话',
  tool: '小工具',
  macro: '大工具',
  vision: '视觉',
  intake: '需求理解',
}

/** 这一行干嘛用的（设置页下拉旁的提示；措辞单点在这里） */
export const MODEL_ROLE_HINT: Record<ModelRole, string> = {
  chat: '日常聊天回复用的模型（省 token 选轻的）',
  tool: '蒸馏记忆 / 摘要 / 结构化小活用的模型',
  macro: '跑大工程 / 长任务主力输出用的模型',
  vision: '看图识图用的多模态模型',
  intake: '宠物对话里那位接待员用的模型 —— 听得快、答得短优先；空着就自动挑盘上最小的本地模型',
}

export type RoleMapping = Partial<Record<ModelRole, string>>

/** 归一：只认四个合法角色键、值须是非空**字符串**（数字/对象一律丢——模型名不会是数字）；多余键丢弃（不静默带上第二套真相源） */
export function normalizeRoleMapping(raw: unknown): RoleMapping {
  const out: RoleMapping = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!(MODEL_ROLES as readonly string[]).includes(k)) continue
    if (typeof v !== 'string') continue
    const model = v.trim()
    if (model) out[k as ModelRole] = model
  }
  return out
}

/** 查表：这一格配了就用它；没配 = 回落 fallback（调用方传全局缺省/空，空映射时行为零变） */
export function resolveRoleModel(mapping: RoleMapping, role: string, fallback = ''): string {
  if (!(MODEL_ROLES as readonly string[]).includes(role)) return fallback
  return String(mapping[role as ModelRole] || '').trim() || fallback
}
