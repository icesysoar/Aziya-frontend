// shell-asset-variants.ts — Houdini 式资产变体/参数预设（M4-b）：同一资产的不同配置一键切换，而不是每次手搭。
import { AGENT_BOARD_CATALOG, SHELL_AGENT_TYPE, SHELL_AGENT_VERSION, createShellAgentWorkflow, shellAgentDef, type ShellAgentWorkflowOpts } from './shell-agent-asset.ts'
import { assetTypeStem, isValidAssetType, isValidAssetVersion, parseAssetRef } from './shell-asset-version.ts'

/** 一份资产变体：绑定某个资产类型（可带 ::版本），预置它的板块与 widget 值。 */
export interface AssetVariant {
  id: string
  name: string
  description?: string
  assetType: string
  assetVersion?: string
  boards?: readonly string[]
  widgetValues: Record<string, unknown>
}

function agentWidgetKeys(): Set<string> {
  const def = shellAgentDef()
  const opt = (def.input as any)?.optional || {}
  return new Set(Object.keys(opt).filter((k) => Array.isArray(opt[k]) && (opt[k][1]?.widget_type || '') !== 'none'))
}

/** 校验变体声明；返回空串表示合法，否则返回人读的判红理由。 */
export function validateAssetVariant(raw: unknown): string {
  const v = (raw || {}) as AssetVariant
  const id = String(v.id || '').trim()
  const name = String(v.name || '').trim()
  if (!id) return '变体 id 不能为空'
  if (!name) return '变体 name 不能为空'
  if (!isValidAssetType(v.assetType)) return `变体 ${id} 的 assetType 非法：${String(v.assetType)}`
  if (v.assetVersion != null && !isValidAssetVersion(v.assetVersion)) return `变体 ${id} 的 assetVersion 非法：${String(v.assetVersion)}`
  const widgetValues = v.widgetValues
  if (widgetValues != null && (typeof widgetValues !== 'object' || Array.isArray(widgetValues))) return `变体 ${id} 的 widgetValues 必须是对象`
  if (assetTypeStem(v.assetType) !== SHELL_AGENT_TYPE) return ''
  const boards = v.boards
  if (boards != null && (!Array.isArray(boards) || boards.length === 0)) return `变体 ${id} 的 boards 必须是非空数组`
  if (boards) {
    for (const b of boards) if (!(String(b) in AGENT_BOARD_CATALOG)) return `变体 ${id} 引用了未登记板块：${String(b)}`
  }
  const allowed = agentWidgetKeys()
  for (const k of Object.keys(widgetValues || {})) {
    if (!allowed.has(k)) return `变体 ${id} 声明了 shell.agent 未提供的参数：${k}`
  }
  return ''
}

/** 资产变体注册表：按类型干名索引，版本不相同的变体互不串用。 */
export class AssetVariantRegistry {
  private readonly items: AssetVariant[] = []
  private readonly ids = new Set<string>()

  /** 登记一份变体；返回空串表示成功，否则返回理由（重复 id 判红）。 */
  register(variant: AssetVariant): string {
    const err = validateAssetVariant(variant)
    if (err) return err
    const id = String(variant.id).trim()
    if (this.ids.has(id)) return `变体 id 重复：${id}`
    const ref = parseAssetRef(variant.assetType)
    const normalized: AssetVariant = { ...variant, id, name: String(variant.name).trim(), assetType: ref?.base ?? variant.assetType }
    this.items.push(normalized)
    this.ids.add(id)
    return ''
  }

  /** 列出某资产可用的变体；assetVersion 给出时过滤掉声明了其他版本的变体（未声明版本的变体通配）。 */
  list(assetType: string, assetVersion?: string): AssetVariant[] {
    const stem = assetTypeStem(assetType)
    const ver = assetVersion ?? parseAssetRef(assetType)?.version ?? ''
    return this.items.filter((v) => {
      if (assetTypeStem(v.assetType) !== stem) return false
      if (v.assetVersion && ver && v.assetVersion !== ver) return false
      return true
    })
  }

  /** 按 id 取某资产的变体；不存在或版本不匹配返回 null。 */
  get(assetType: string, variantId: string, assetVersion?: string): AssetVariant | null {
    const id = String(variantId || '').trim()
    if (!id) return null
    return this.list(assetType, assetVersion).find((v) => v.id === id) ?? null
  }
}

/** 把变体参数落到节点副本上（不改原对象）：只动 widgetValues / variantId / assetVersion，身份与连线一概不碰。 */
export function applyAssetVariant<T extends { id?: string; type?: string; data?: Record<string, any> }>(node: T, variant: AssetVariant): T {
  const err = validateAssetVariant(variant)
  if (err) throw new Error(err)
  const data = { ...(node.data || {}) }
  const widgetValues = { ...(data.widgetValues || {}), ...(variant.widgetValues || {}) }
  if (variant.boards) widgetValues.boards = variant.boards.join(',')
  data.widgetValues = widgetValues
  data.variantId = variant.id
  if (variant.assetVersion) data.assetVersion = variant.assetVersion
  return { ...node, data }
}

/** 节点当前所用变体 id（未应用过为空串）。 */
export function variantOfNode(node: { data?: Record<string, any> | null } | null | undefined): string {
  return String(node?.data?.variantId || '')
}

// 壳内置通用 Agent 资产的三种变体：板块全部取自 AGENT_BOARD_CATALOG，参数全部取自 shellAgentDef，不含业务色值或私有 token
export const SHELL_AGENT_VARIANTS: readonly AssetVariant[] = [
  {
    id: 'agent.research',
    name: '研究型 Agent',
    description: '多轮检索与上下文归纳，配对话列表/上下文/文档板块',
    assetType: SHELL_AGENT_TYPE,
    assetVersion: SHELL_AGENT_VERSION,
    boards: ['conversation-list', 'chat', 'engine', 'context', 'docs'],
    widgetValues: { goal: '先收集资料再归纳结论', maxIterations: 5, budgetMs: 0 },
  },
  {
    id: 'agent.writing',
    name: '写作型 Agent',
    description: '按大纲起草与修订文稿，配编辑器与执行改动板块',
    assetType: SHELL_AGENT_TYPE,
    assetVersion: SHELL_AGENT_VERSION,
    boards: ['chat', 'engine', 'editor', 'review'],
    widgetValues: { goal: '按大纲起草并修订文稿', maxIterations: 3, budgetMs: 0 },
  },
  {
    id: 'agent.coding',
    name: '代码型 Agent',
    description: '读代码、改动并验证，配资源管理器/git/编辑器/终端板块',
    assetType: SHELL_AGENT_TYPE,
    assetVersion: SHELL_AGENT_VERSION,
    boards: ['explorer', 'git', 'editor', 'terminal', 'chat', 'engine', 'review'],
    widgetValues: { goal: '读代码、改动并验证', maxIterations: 4, budgetMs: 0 },
  },
]

/** 默认变体表（含壳内置资产的全部变体）。 */
export function defaultAssetVariantRegistry(): AssetVariantRegistry {
  const reg = new AssetVariantRegistry()
  for (const v of SHELL_AGENT_VARIANTS) reg.register(v)
  return reg
}

/** 按变体创建单颗 shell.agent 工作流；variantId 不在默认表里返回 null（不猜、不静默套别的）。 */
export function createShellAgentVariantWorkflow(opts: ShellAgentWorkflowOpts, variantId: string): Record<string, unknown> | null {
  const variant = defaultAssetVariantRegistry().get(SHELL_AGENT_TYPE, variantId, SHELL_AGENT_VERSION)
  if (!variant) return null
  const wf = createShellAgentWorkflow(opts)
  const nodes = Array.isArray(wf.nodes) ? (wf.nodes as any[]) : []
  if (nodes.length !== 1) return null
  return { ...wf, nodes: [applyAssetVariant(nodes[0], variant)] }
}
