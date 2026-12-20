/**
 * agent-hooks.ts — Agent 钩子注册表（对齐 Trae Hooks：触发时机 + 自然语言指令）
 * ============================================================================
 * 用户在设置页「钩子」区块配置自动化规则：Agent 运行到特定时机（回复前 / 回复后 /
 * 工具调用前 / 工具调用后）时，启用的钩子指令会自动注入对话，智能体据此执行额外动作。
 *
 * 口径：
 *   - 单一真相源 = localStorage `openaziya.agentHooks`（JSON 数组）；键已登记进
 *     user-settings.ts 的 USER_SYNC_KEYS → 写后自动上盘 data/user-settings.json。
 *   - 模块级 ref 单例（与 skills.ts 同风格），设置页与执行器共用同一份数据。
 *   - Node / 无 localStorage 环境：所有读口返回空数组，写口静默跳过（同 user-settings 兜底口径），
 *     绝不抛错阻断对话链。
 *   - 消费方只有浏览器侧 llmCallExecutor（call-llm.ts）；群聊后端 Node 循环读不到
 *     浏览器存储，v1 不覆盖（不造假实现）。
 * ============================================================================
 */

import { ref } from 'vue'
import { pushUserSettingsKey } from '../../../src/core-user-settings.ts'
export type HookTrigger = 'before_reply' | 'after_reply' | 'before_tool' | 'after_tool'

export interface AgentHook {
  id: string
  /** 默认「钩子 N」，可编辑 */
  name: string
  trigger: HookTrigger
  /** 自然语言指令（Trae 语义：触发时作为消息送进对话） */
  instruction: string
  /** 仅工具钩子：逗号分隔工具名过滤；空 = 匹配所有工具 */
  toolNames?: string
  enabled: boolean
  createdAt: number
  updatedAt: number
}

const STORAGE_KEY = 'openaziya.agentHooks'

export const TRIGGER_LABELS: Record<HookTrigger, string> = {
  before_reply: '智能体回复前',
  after_reply: '智能体回复后',
  before_tool: '工具调用前',
  after_tool: '工具调用后',
}

const TRIGGER_ORDER: HookTrigger[] = ['before_reply', 'before_tool', 'after_tool', 'after_reply']

function isHookTrigger(v: unknown): v is HookTrigger {
  return v === 'before_reply' || v === 'after_reply' || v === 'before_tool' || v === 'after_tool'
}

/** 读盘容错：坏 JSON / 缺字段 / 未知触发时机一律剔除，不抛错 */
function loadHooks(): AgentHook[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const arr = raw ? JSON.parse(raw) : []
    if (!Array.isArray(arr)) return []
    const out: AgentHook[] = []
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue
      const h = item as Partial<AgentHook>
      if (!isHookTrigger(h.trigger)) continue
      if (typeof h.instruction !== 'string' || !h.instruction.trim()) continue
      out.push({
        id: String(h.id || ''),
        name: String(h.name || ''),
        trigger: h.trigger,
        instruction: h.instruction,
        toolNames: typeof h.toolNames === 'string' ? h.toolNames : '',
        enabled: h.enabled !== false,
        createdAt: Number(h.createdAt) || 0,
        updatedAt: Number(h.updatedAt) || 0,
      })
    }
    return out
  } catch {
    return []
  }
}

const hooks = ref<AgentHook[]>(loadHooks())

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(hooks.value))
  } catch {
    /* 隐私模式静默（内存内生效即可） */
  }
  // 白名单键上盘（user-settings.ts USER_SYNC_KEYS 已登记；600ms 防抖合并连续编辑）
  pushUserSettingsKey('openaziya.agentHooks')
}

function newId(): string {
  return `hk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

/** 列出全部钩子（触发时机构序：回复前 → 工具前 → 工具后 → 回复后） */
export function listHooks(): AgentHook[] {
  return [...hooks.value].sort(
    (a, b) => TRIGGER_ORDER.indexOf(a.trigger) - TRIGGER_ORDER.indexOf(b.trigger) || a.createdAt - b.createdAt,
  )
}

export function addHook(input: { name?: string; trigger: HookTrigger; instruction: string; toolNames?: string; enabled?: boolean }): AgentHook | null {
  const instruction = String(input?.instruction || '').trim()
  if (!isHookTrigger(input?.trigger) || !instruction) return null
  const now = Date.now()
  const hook: AgentHook = {
    id: newId(),
    name: String(input.name || '').trim() || `钩子 ${hooks.value.length + 1}`,
    trigger: input.trigger,
    instruction,
    toolNames: String(input.toolNames || '').trim(),
    enabled: input.enabled !== false,
    createdAt: now,
    updatedAt: now,
  }
  hooks.value = [...hooks.value, hook]
  persist()
  return hook
}

export function updateHook(id: string, patch: Partial<Pick<AgentHook, 'name' | 'trigger' | 'instruction' | 'toolNames' | 'enabled'>>): boolean {
  const at = hooks.value.findIndex((h) => h.id === id)
  if (at < 0) return false
  const cur = hooks.value[at]
  const next: AgentHook = { ...cur, updatedAt: Date.now() }
  if (typeof patch.name === 'string' && patch.name.trim()) next.name = patch.name.trim()
  if (isHookTrigger(patch.trigger)) next.trigger = patch.trigger
  if (typeof patch.instruction === 'string' && patch.instruction.trim()) next.instruction = patch.instruction.trim()
  if (typeof patch.toolNames === 'string') next.toolNames = patch.toolNames.trim()
  if (typeof patch.enabled === 'boolean') next.enabled = patch.enabled
  hooks.value = hooks.value.map((h, i) => (i === at ? next : h))
  persist()
  return true
}

export function removeHook(id: string): void {
  hooks.value = hooks.value.filter((h) => h.id !== id)
  persist()
}

export function setHookEnabled(id: string, enabled: boolean): void {
  updateHook(id, { enabled })
}

/**
 * 执行器查询口：某时机下应注入的钩子（启用 + 指令非空；工具钩子按 toolNames 精确匹配）。
 * toolNames 为空 = 匹配所有工具；逗号分隔多工具名时精确比对（不做模糊匹配，免得
 * `run` 误中 `run_python`）。
 */
export function hooksForPhase(trigger: HookTrigger, toolName?: string): AgentHook[] {
  return hooks.value.filter((h) => {
    if (!h.enabled || h.trigger !== trigger) return false
    if (!h.instruction.trim()) return false
    if (trigger === 'before_tool' || trigger === 'after_tool') {
      const names = String(h.toolNames || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean)
      if (names.length && (!toolName || !names.includes(toolName))) return false
    }
    return true
  })
}
