/**
 * agent-activity-labels.ts — 「Agent 当前正在操作哪里」的界面文案（纯函数，单一出处）。
 * 三类来源分开说：内部助手 / 外部 MCP 调用 / 接管者；外部调用永不显示 machine 或「接管操作中」。
 * 单节点调试没有工作流页上下文，如实写「单节点调试 · 类型」，不冒充某张图。
 * 旧后端没有 actorKind 字段时按 source + actor 回退推断，兼容旧响应。
 */
import type { AssistantActivityState } from '../node-packages/agent/core/composable-use-assistant-activity.ts'

export type ActivityKind = 'agent' | 'external' | 'takeover'

/** 来源判定：新后端读 actorKind；旧后端按 source/actor 回退 */
export function activityKindOf(a: Partial<AssistantActivityState>): ActivityKind {
  if (a.actorKind === 'agent' || a.actorKind === 'external' || a.actorKind === 'takeover') return a.actorKind
  if (a.source === 'takeover') return 'takeover'
  const actor = String(a.actor || '').trim()
  return actor && actor !== 'machine' ? 'agent' : 'external'
}

/** 来源标签（给独立胶囊/无障碍文本用） */
export function activitySourceLabel(kind: ActivityKind): string {
  if (kind === 'takeover') return '接管操作中'
  if (kind === 'agent') return '内部助手'
  return '外部 MCP 调用'
}

/** 操作者简短名：内部助手取可读名（没有才退回 id）；外部调用用固定明确文案 */
export function activityOperatorName(a: Partial<AssistantActivityState>): string {
  const kind = activityKindOf(a)
  if (kind === 'takeover') return String(a.controllerName || '接管者')
  if (kind === 'external') return '外部 MCP 调用'
  const actor = String(a.actor || '').trim()
  return String(a.agentName || '').trim() || actor || '未命名助手'
}

/** 目标：工作流页 + 当前节点；单节点调试如实标注，不显示 null */
export function activityTargetLabel(a: Partial<AssistantActivityState>): string {
  const page = String(a.page || '').trim()
  const nodeType = String(a.nodeType || '').trim()
  if (page) return nodeType ? `${page} · 节点 ${nodeType}` : page
  return nodeType ? `单节点调试 · ${nodeType}` : '单节点调试'
}

/** 一条活动的完整提示文案 */
export function activityTitle(a: Partial<AssistantActivityState>): string {
  const kind = activityKindOf(a)
  if (kind === 'takeover') {
    const controller = String(a.controllerName || '接管者')
    const target = String(a.agentName || a.actor || '助手')
    const tool = String(a.tool || '').trim()
    return `接管操作中：${controller} → ${target}${tool ? ` · ${tool}` : ''}`
  }
  const target = activityTargetLabel(a)
  const tool = String(a.tool || '').trim()
  const suffix = tool ? ` · ${tool}` : ''
  if (kind === 'external') return `外部 MCP 调用 正在操作 ${target}${suffix}`
  return `内部助手 ${activityOperatorName(a)} 正在操作 ${target}${suffix}`
}

export interface PageActivitySummary {
  /** 同一页上同时活动的条数（多位并行时一位不顶掉另一位） */
  count: number
  /** 最近一条的接管色档（没有档位 = null，画面用中性 token） */
  tone: number | null
  /** 圆点/胶囊的悬浮标题：单人=完整说明；多人=数量 + 全部明细 */
  title: string
}

/** 同一页的多条活动汇总：单人返回其标题，多人带数量并列出每一条，不让后一位把前一位抹掉 */
export function summarizePageActivities(list: Array<Partial<AssistantActivityState>>): PageActivitySummary | null {
  const acts = (Array.isArray(list) ? list : []).filter((a) => a && a.active)
  if (!acts.length) return null
  const last = acts[acts.length - 1]
  let tone: number | null = null
  for (let i = acts.length - 1; i >= 0; i--) {
    const t = Number(acts[i].tone)
    if (Number.isFinite(t) && t > 0) { tone = t; break }
  }
  const title = acts.length === 1
    ? activityTitle(last)
    : `共 ${acts.length} 位进行中：${acts.map((a) => activityTitle(a)).join('；')}`
  return { count: acts.length, tone, title }
}
