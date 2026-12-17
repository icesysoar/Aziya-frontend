// sys-check-contributions.ts — 闸门「声明层」检查的单一出处：包经 ctx.registerSlot / ctx.declareCapability
// 声明的菜单槽位与能力，在装载前由这里核对。契约闸脚本(sys-check-shell-package.ts)与单测共读这一份，
// 判据本体仍只用 node-mode-slots / node-capability-requests 两份现成真源，不在本文件另造规则。
//
// 两种红：
//   ① 格式越界（槽位不在官方表 / 词没带包前缀 / kind 非法 / 能力 key 形状错）→ errors
//   ② 官方未提供该能力（缺口，格式合法但不可用）→ gaps，判红并写明申请入口与当前状态
// 复用现成模块但不碰它们的全局注册表：闸只做判定，不 register（登记是运行时的事，第 3 步才接）。
import { validateMenuContribution } from './node-mode-slots.ts'
import {
  validateCapabilityRequest,
  assessCapability,
  capabilityKey,
  CAPABILITY_APPLY_ENTRY,
  type CapabilityRequest,
  type CapabilityAssessment,
} from './node-capability-requests.ts'

export interface DeclaredContributions {
  slots?: readonly unknown[]
  capabilities?: readonly unknown[]
}

export interface ContributionCheck {
  /** 格式越界，逐条判红 */
  errors: string[]
  /** 官方未提供（缺口），判红并附申请入口与状态 */
  gaps: CapabilityAssessment[]
}

/** 把缺口转成闸门可读的一行：key + 状态 + 缺什么 + 到哪申请 */
export function gapMessage(gap: CapabilityAssessment): string {
  return `${capabilityKey(gap)} [${gap.status}] 壳未提供：${gap.reason || gap.key}；申请：${gap.applyEntry || CAPABILITY_APPLY_ENTRY}`
}

/**
 * 核对一份包的声明。纯函数：无全局注册、无副作用（assessCapability 只读官方目录种子）。
 * @param pkg 包 id（菜单贡献词必须带此前缀）
 */
export function checkDeclaredContributions(pkg: string, decl: DeclaredContributions): ContributionCheck {
  const errors: string[] = []
  const gaps: CapabilityAssessment[] = []

  for (let i = 0; i < (decl.slots?.length || 0); i++) {
    const errs = validateMenuContribution(pkg, decl.slots![i])
    for (const msg of errs) errors.push(`菜单贡献 #${i + 1}：${msg}`)
  }

  for (let i = 0; i < (decl.capabilities?.length || 0); i++) {
    const raw = decl.capabilities![i]
    const errs = validateCapabilityRequest(raw)
    if (errs.length) {
      for (const msg of errs) errors.push(`能力声明 #${i + 1}：${msg}`)
      continue
    }
    const req = raw as CapabilityRequest
    const a = assessCapability(req)
    if (!a.available) gaps.push(a)
  }

  return { errors, gaps }
}

/** 闸门输出用：把两块结果并成一个错误数组（顺序：格式越界在前，缺口在后） */
export function contributionErrors(check: ContributionCheck): string[] {
  return [...check.errors, ...check.gaps.map(gapMessage)]
}
