// node-mode-slots.ts — 节点模式/右键上下文/槽位的单一注册表：包只在官方槽位内贡献条目（前缀隔离、删包即净），契约闸与运行时共读同一份判据
export type NodeMode = 'observe' | 'edit' | 'cook'
export type MenuContext = 'node' | 'edge' | 'pane'
export type MenuItemKind = 'action' | 'submenu' | 'link'

export const NODE_MODES: readonly NodeMode[] = ['observe', 'edit', 'cook']
export const MENU_CONTEXTS: readonly MenuContext[] = ['node', 'edge', 'pane']
export const MENU_ITEM_KINDS: readonly MenuItemKind[] = ['action', 'submenu', 'link']

export interface MenuSlot {
  id: string
  label: string
  modes: readonly NodeMode[]
}

const ALL_MODES: readonly NodeMode[] = NODE_MODES
const EDIT_ONLY: readonly NodeMode[] = ['edit']
const EDIT_COOK: readonly NodeMode[] = ['edit', 'cook']
const EDIT_OBSERVE: readonly NodeMode[] = ['edit', 'observe']
const COOK_OBSERVE: readonly NodeMode[] = ['cook', 'observe']

export const MENU_SLOTS: Readonly<Record<MenuContext, readonly MenuSlot[]>> = {
  node: [
    { id: 'navigate', label: '导航与下钻', modes: ALL_MODES },
    { id: 'product', label: '产物', modes: COOK_OBSERVE },
    { id: 'clipboard', label: '复制与克隆', modes: EDIT_ONLY },
    { id: 'structure', label: '结构变换', modes: EDIT_ONLY },
    { id: 'params', label: '参数', modes: EDIT_ONLY },
    { id: 'flags', label: '旗标', modes: EDIT_COOK },
    { id: 'execute', label: '执行', modes: EDIT_COOK },
    { id: 'custom', label: '扩展', modes: ALL_MODES },
  ],
  edge: [
    { id: 'connection', label: '连线操作', modes: EDIT_OBSERVE },
    { id: 'custom', label: '扩展', modes: ALL_MODES },
  ],
  pane: [
    { id: 'selection', label: '选区动作', modes: EDIT_ONLY },
    { id: 'create', label: '创建', modes: EDIT_OBSERVE },
    { id: 'layout', label: '布局', modes: EDIT_ONLY },
    { id: 'io', label: '导入导出', modes: ALL_MODES },
    { id: 'custom', label: '扩展', modes: ALL_MODES },
  ],
}

export function isNodeMode(v: unknown): v is NodeMode {
  return typeof v === 'string' && (NODE_MODES as readonly string[]).includes(v)
}
export function isMenuContext(v: unknown): v is MenuContext {
  return typeof v === 'string' && (MENU_CONTEXTS as readonly string[]).includes(v)
}
export function isMenuItemKind(v: unknown): v is MenuItemKind {
  return typeof v === 'string' && (MENU_ITEM_KINDS as readonly string[]).includes(v)
}

export function findSlot(context: MenuContext, slot: string): MenuSlot | null {
  return (MENU_SLOTS[context] || []).find((s) => s.id === String(slot || '').trim()) || null
}
export function isKnownSlot(context: MenuContext, slot: string): boolean {
  return !!findSlot(context, slot)
}
export function slotsFor(mode: NodeMode, context: MenuContext): MenuSlot[] {
  return (MENU_SLOTS[context] || []).filter((s) => s.modes.includes(mode))
}
export function officialSlots(): Array<{ context: MenuContext; slots: MenuSlot[] }> {
  return MENU_CONTEXTS.map((context) => ({ context, slots: [...MENU_SLOTS[context]] }))
}

export interface MenuContributionInput {
  word: string
  context: MenuContext
  slot: string
  kind: MenuItemKind
  label: string
  modes?: readonly NodeMode[]
  nodeTypes?: readonly string[]
}
export interface MenuContribution extends MenuContributionInput {
  pkg: string
  at: number
}

export function validateMenuContribution(pkg: string, input: unknown): string[] {
  const errors: string[] = []
  const p = String(pkg || '').trim()
  if (!p) errors.push('缺少包 id')
  if (!input || typeof input !== 'object' || Array.isArray(input)) return [...errors, '菜单贡献必须是对象']
  const c = input as Record<string, unknown>
  const word = String(c.word || '').trim()
  if (!word) errors.push('缺少贡献词 word')
  else if (!word.startsWith(p + '.')) errors.push(`菜单贡献词必须带包前缀：${p}.<名字>（收到 ${word}）`)
  if (!isMenuContext(c.context)) errors.push('context 必须是 node/edge/pane 之一')
  const slot = String(c.slot || '').trim()
  if (!slot) errors.push('缺少槽位 slot')
  else if (isMenuContext(c.context) && !isKnownSlot(c.context, slot)) errors.push(`槽位 ${slot} 不在 ${c.context} 的官方槽位表`)
  if (!isMenuItemKind(c.kind)) errors.push('kind 必须是 action/submenu/link 之一')
  if (typeof c.label !== 'string' || !c.label.trim()) errors.push('label 必须是非空字符串')
  if (c.modes !== undefined) {
    if (!Array.isArray(c.modes) || !c.modes.every(isNodeMode)) errors.push('modes 必须是节点模式数组')
    else if (isMenuContext(c.context) && isKnownSlot(c.context, slot)) {
      const allowed = findSlot(c.context, slot)!.modes
      const beyond = (c.modes as NodeMode[]).filter((m) => !allowed.includes(m))
      if (beyond.length) errors.push(`modes 超出槽位 ${slot} 的可见模式：${beyond.join('/')}`)
    }
  }
  if (c.nodeTypes !== undefined && (!Array.isArray(c.nodeTypes) || !c.nodeTypes.every((t) => typeof t === 'string' && !!t.trim()))) errors.push('nodeTypes 必须是非空字符串数组')
  return errors
}

const contributions = new Map<string, MenuContribution>()

export function registerMenuContribution(pkg: string, input: MenuContributionInput): () => void {
  const p = String(pkg || '').trim()
  const errors = validateMenuContribution(p, input)
  if (errors.length) throw new Error(errors.join('；'))
  const word = String(input.word).trim()
  const entry: MenuContribution = { ...input, word, pkg: p, at: Date.now() }
  contributions.set(word, entry)
  return () => { if (contributions.get(word) === entry) contributions.delete(word) }
}

export function menuContributionsFor(mode: NodeMode, context: MenuContext, nodeType?: string): MenuContribution[] {
  return [...contributions.values()]
    .filter((c) => c.context === context)
    .filter((c) => (c.modes || findSlot(context, c.slot)?.modes || []).includes(mode))
    .filter((c) => !nodeType || !c.nodeTypes || c.nodeTypes.includes(nodeType))
    .sort((a, b) => a.at - b.at)
}
export function listMenuContributions(): MenuContribution[] {
  return [...contributions.values()].sort((a, b) => b.at - a.at)
}
export function unregisterMenuContributionsByPkg(pkg: string): number {
  const p = String(pkg || '').trim()
  let n = 0
  for (const [word, c] of [...contributions.entries()]) {
    if (c.pkg === p) { contributions.delete(word); n++ }
  }
  return n
}
