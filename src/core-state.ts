/**
 * runtime/workbench/state.ts — Super Agent 工作台状态形状
 * ----------------------------------------------------------------------------
 * 形状只住这里（session-store.ts 的 `workbench` / `setWorkbench` / `workbenchOf`
 * 共读同一份，禁止在别处另造）。当前承载「需求草稿 + 影子判定记录」两类轻量字段，
 * 时间戳统一走 `.at`。
 *
 * 注：本文件是补回被漏提交的类型依赖（session-store.ts:37 的 import 指向一个
 * 从未落库的文件）。形状按唯一消费者推导；后续若工作台面板产出更丰富字段在此扩展，
 * 调用方无需改动。
 */

export interface WorkbenchDraft {
  /** 需求草稿最近一次更新时刻（ms 或 ISO 串） */
  at?: number | string
  /** 结构化档位：structured = 整理出了结构化需求；text-only = 只留原文 */
  status?: 'structured' | 'text-only'
  /** 用户原句（草稿始终留着它，结构化失败也不丢用户的话） */
  rawText?: string
  /** 结构化规格（structured 时有；text-only 时为 null/缺省） */
  spec?: unknown
  /** 降级原因（text-only 时记为什么没结构化） */
  reason?: string
}

export interface WorkbenchJudgment {
  /** 某条影子判定记录的产出时刻（ms 或 ISO 串） */
  at?: number | string
  /** 当时的闸门档（shadow / enforce）—— 供「开关前后行为一致」对账 */
  mode?: string
  /** 判定结论（pass / revise），只取决于需求本身，与闸门档无关 */
  verdict?: string
  /** 需求结构化档位（structured / text-only） */
  requirementStatus?: string
}

/**
 * 影子判定记录（判定器自身产物 + 元数据）。stub 期仅保证类型可被 appendJudgment/
 * digestOf/logJudgment 透传；真实现落盘时扩字段即可，调用方无需改。
 */
export interface WorkbenchJudgmentRecord extends WorkbenchJudgment {
  [key: string]: unknown
}

export interface WorkbenchState {
  /** 需求草稿（可选：尚未起草时为 undefined） */
  requirement?: WorkbenchDraft
  /** 影子判定记录列表（必填：至少为空数组） */
  judgments: WorkbenchJudgment[]
}

/**
 * 追加一条判定记录到状态（返回新状态，不原地改；stub 期等价于 append）。
 * 调用方（useTempVoice）拿到结果后交给 session-store 的 setWorkbench 落盘。
 */
export function appendJudgment(
  state: WorkbenchState | null | undefined,
  judgment: WorkbenchJudgment,
): WorkbenchState {
  return {
    requirement: state?.requirement,
    judgments: [...(state?.judgments ?? []), judgment],
  }
}

/**
 * 稳定哈希（stub）：把输入对象序列化成可比较的字符串，用于 specId / 去重键。
 * 不是安全哈希，只作「同输入同输出」的确定性键。
 */
export function digestOf(obj: Record<string, unknown> | null | undefined): string {
  if (obj == null) return ''
  return Buffer.from(JSON.stringify(obj, null, 0)).toString('base64url').slice(0, 16)
}
