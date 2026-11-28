/**
 * load-tools-tool.ts — `load_tools`：按需装载场景工具
 * ============================================================================
 * 工具瘦身的另一半：常驻集之外的场景组（浏览器/桌面/工作流/…）默认不发给模型，
 * 由模型在读清楚任务后自己装载。语义与 DSH 的 deferred tool loading 同类，
 * 但**不依赖具体模型/供应商**：装载就是往本轮循环的工具数组里追加 schema。
 *
 * 两条硬约束：
 *   1. 总量受调用方给的绝对预算约束（window 再大也不许无限膨胀）；
 *   2. 装不下时**先卸掉上一次装载的那一组**（同一时刻只保留一个场景组），
 *      并在回包里点名卸了谁 —— 不静默丢弃，模型知道自己现在手里有什么。
 */
import type { AgentTool } from '../../tool/core/tool-registry.ts'
import {
  availableGroupKeys,
  renderGroupCatalog,
  toolGroupOf,
  toolSchemaTokens,
  type ToolGroupKey,
} from '../../tool/core/tool-exposure.ts'
export interface LoadToolsOptions {
  /** 本轮没有直接下发的工具（可装载全集） */
  deferred: AgentTool[]
  /** 本轮循环正在使用的工具数组（同一个引用；装载 = 往它里面 push） */
  active: AgentTool[]
  /** 工具 schema 的绝对 token 预算；0/省略 = 不设限 */
  budgetTokens?: number
}

const LOAD_TOOLS_NAME = 'load_tools'

export function createLoadToolsTool(opts: LoadToolsOptions): AgentTool {
  const deferredByName = new Map<string, AgentTool>()
  for (const t of opts.deferred) if (t?.name && !deferredByName.has(t.name)) deferredByName.set(t.name, t)
  const catalogText = renderGroupCatalog(opts.deferred)
  const groupKeys = availableGroupKeys(opts.deferred)
  const budget = Math.max(0, Number(opts.budgetTokens) || 0)

  /** 由本工具装载进来的工具名（卸载时只动这些，不碰常驻集） */
  const loadedNames: string[] = []

  const activeNames = () => new Set(opts.active.map((t) => t.name))

  const evictLoaded = (): string[] => {
    if (!loadedNames.length) return []
    const drop = new Set(loadedNames)
    for (let i = opts.active.length - 1; i >= 0; i--) {
      if (drop.has(opts.active[i].name)) opts.active.splice(i, 1)
    }
    const removed = loadedNames.slice()
    loadedNames.length = 0
    return removed
  }

  const fits = (extra: AgentTool[]): boolean => {
    if (!budget) return true
    return toolSchemaTokens([...opts.active, ...extra]) <= budget
  }

  return {
    name: LOAD_TOOLS_NAME,
    description:
      'Load scenario tools that are not in your current tool list. Your default list is the lean core set; ' +
      'browser/desktop/workflow/media/node-package tools are intentionally not sent until you ask for them. ' +
      'Call this with { group } to load a whole scenario, or { tools: [names] } to load specific tools. ' +
      'Only one scenario group stays loaded at a time: loading another group unloads the previous one (the reply names what was unloaded). ' +
      'Load before you need the tool — do not claim a capability you have not loaded.\n\n' +
      'Available groups:\n' +
      (catalogText || '- (none: every tool is already resident)'),
    parameters: {
      type: 'object',
      properties: {
        group: {
          type: 'string',
          description: 'Scenario group key to load.',
          ...(groupKeys.length ? { enum: groupKeys } : {}),
        },
        tools: {
          type: 'array',
          items: { type: 'string' },
          description: 'Exact tool names to load (use when you know the name but not its group).',
        },
      },
    },
    async execute(args: Record<string, unknown>) {
      const group = typeof args.group === 'string' ? args.group.trim() as ToolGroupKey : ''
      const askedNames = Array.isArray(args.tools)
        ? (args.tools as unknown[]).map((x) => String(x || '').trim()).filter(Boolean)
        : []

      if (!group && !askedNames.length) {
        return {
          __isError: true,
          __text: `ERROR: load_tools needs { group } or { tools }. Available groups:\n${catalogText || '(none)'}`,
        }
      }
      if (group && !groupKeys.includes(group)) {
        return {
          __isError: true,
          __text: `ERROR: unknown group "${group}". Available groups:\n${catalogText || '(none)'}`,
        }
      }

      const wanted: AgentTool[] = []
      const unknown: string[] = []
      if (group) {
        for (const t of deferredByName.values()) if (toolGroupOf(t.name) === group) wanted.push(t)
        if (!wanted.length) unknown.push(group)
      }
      for (const name of askedNames) {
        const t = deferredByName.get(name)
        if (t) wanted.push(t)
        else unknown.push(name)
      }

      const already = activeNames()
      const alreadyLoaded = wanted.filter((t) => already.has(t.name)).map((t) => t.name)
      const candidates = Array.from(new Map(wanted.map((t) => [t.name, t])).values())
        .filter((t) => !already.has(t.name))

      if (!candidates.length) {
        if (alreadyLoaded.length) {
          return { __text: `Already loaded: ${alreadyLoaded.join(', ')}. No new tool was added.` }
        }
        return {
          __isError: true,
          __text: `ERROR: nothing matched.${unknown.length ? ` Unknown: ${unknown.join(', ')}.` : ''} Available groups:\n${catalogText || '(none)'}`,
        }
      }

      // 装不下就先卸上一次装载的场景组（同一时刻只留一个场景组）
      let evicted: string[] = []
      if (!fits(candidates)) evicted = evictLoaded()

      const added: string[] = []
      const skipped: string[] = []
      for (const t of candidates) {
        if (!fits([t])) {
          skipped.push(t.name)
          continue
        }
        opts.active.push(t)
        loadedNames.push(t.name)
        added.push(t.name)
      }

      const lines: string[] = []
      lines.push(added.length
        ? `Loaded ${added.length} tool(s): ${added.join(', ')}.`
        : 'No tool could be loaded: the tool budget is full.')
      if (evicted.length) lines.push(`Unloaded previous scenario group: ${evicted.join(', ')}.`)
      if (alreadyLoaded.length) lines.push(`Already loaded: ${alreadyLoaded.join(', ')}.`)
      if (skipped.length) lines.push(`Skipped (over budget): ${skipped.join(', ')}.`)
      if (unknown.length) lines.push(`Unknown (ignored): ${unknown.join(', ')}.`)
      lines.push('They are available from the next step of this same turn.')
      if (skipped.length) lines.push('Finish the current step, or load a smaller set.')
      return { __text: lines.join('\n') }
    },
  }
}
