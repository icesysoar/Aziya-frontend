import { checkShellAutomationArgs, isShellAutomationCommand, SHELL_AUTOMATION_TOOLS, SHELL_AUTOMATION_VERSION, type ShellAutomationCommand } from './shell-automation-contract.ts'
import { topologicalSort } from './core-execution-engine.ts'
import { checkWorkflowEdges, type PortTable } from './node-graph-contract.ts'

export interface ShellGraphSnapshot {
  workflow?: string
  page?: string
  dirty?: boolean
  nodes: Array<Record<string, unknown> & { id: string; type: string }>
  edges: Array<Record<string, unknown> & { id: string; source: string; target: string }>
}

export interface ShellNodeCatalogEntry {
  type: string
  title?: string
  category?: string
  inputs: Array<{ name: string; type?: string; required?: boolean }>
  outputs: Array<{ name: string; type?: string }>
  widgets: Record<string, unknown>
}

export interface ShellCanvasAutomationHost {
  snapshot: () => ShellGraphSnapshot
  catalog: (query?: string) => ShellNodeCatalogEntry[]
  addNode: (input: { type: string; x?: number; y?: number; widgets?: Record<string, unknown> }) => string
  updateNode: (input: { nodeId: string; widgets?: Record<string, unknown>; position?: { x: number; y: number } }) => void
  removeNode: (nodeId: string) => void
  setNodeEnabled: (input: { nodeId: string; enabled: boolean }) => void
  connect: (input: { source: string; target: string; sourceHandle?: string; targetHandle?: string }) => string
  disconnect: (edgeId: string) => void
  run: (input: { targetIds?: string[] }) => unknown
  save: () => unknown
  undo: () => void
  redo: () => void
}

export interface ShellWorkflowAutomationHost {
  list: () => Array<{ id: string; name?: string; active?: boolean }>
  open: (workflow: string) => Promise<void> | void
  current: () => string
}

/** 应用态（dockview 工作区）宿主：挪块 / 调列宽 / 恢复默认布局 */
export interface ShellAppAutomationHost {
  moveBlock: (input: { nodeId: string; zone: 'left' | 'right' | 'main' | 'bottom' }) => void
  resizeColumn: (input: { column: 'left' | 'right' | 'main'; width: number }) => void
  resetLayout: () => void
}

let canvasHost: ShellCanvasAutomationHost | null = null
let workflowHost: ShellWorkflowAutomationHost | null = null
let appHost: ShellAppAutomationHost | null = null
let revision = 0

export function registerShellCanvasAutomationHost(host: ShellCanvasAutomationHost | null): void {
  canvasHost = host
  if (!host) return
  revision++
}

export function registerShellWorkflowAutomationHost(host: ShellWorkflowAutomationHost | null): void {
  workflowHost = host
}

export function registerShellAppAutomationHost(host: ShellAppAutomationHost | null): void {
  appHost = host
}

function toPlain(value: unknown, depth = 0, seen = new WeakSet<object>()): unknown {
  if (value === null || value === undefined) return value ?? null
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value
  if (typeof value === 'function' || typeof value === 'symbol' || typeof value === 'bigint') return String(value)
  if (depth > 10) return '[Truncated]'
  if (typeof Window !== 'undefined' && value instanceof Window) return '[Window]'
  if (typeof Node !== 'undefined' && value instanceof Node) return '[Node]'
  if (typeof Element !== 'undefined' && value instanceof Element) return '[Element]'
  if (typeof value !== 'object') return String(value)
  if (seen.has(value)) return '[Circular]'
  seen.add(value)
  if (Array.isArray(value)) return value.map((item) => toPlain(item, depth + 1, seen))
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (key === '__vueParent' || key === '__v_skip' || key === '_raw' || key === '_value') continue
    out[key] = toPlain(item, depth + 1, seen)
  }
  return out
}

function needCanvas(): ShellCanvasAutomationHost {
  if (!canvasHost) throw new Error('画布自动化宿主未挂载：请先打开节点编辑器并等待工作流载入')
  return canvasHost
}

function needWorkflow(): ShellWorkflowAutomationHost {
  if (!workflowHost) throw new Error('工作流自动化宿主未挂载：请先打开 Aziya 主窗口')
  return workflowHost
}

function needApp(): ShellAppAutomationHost {
  if (!appHost) throw new Error('应用工作区自动化宿主未挂载：请先进入应用态工作区')
  return appHost
}

function changed(): { ok: true; revision: number } {
  revision++
  return { ok: true, revision }
}

function verifyGraph(snapshot: ShellGraphSnapshot, catalog: ShellNodeCatalogEntry[]) {
  const issues: Array<{ kind: string; detail: string }> = []
  const ids = new Set<string>()
  for (const node of snapshot.nodes) {
    if (!node.id) issues.push({ kind: 'node_id_missing', detail: '节点缺少 id' })
    if (ids.has(node.id)) issues.push({ kind: 'duplicate_node', detail: `节点 id 重复：${node.id}` })
    ids.add(node.id)
    if (!node.type) issues.push({ kind: 'node_type_missing', detail: `节点 ${node.id} 缺少 type` })
  }
  const table: PortTable = {}
  for (const entry of catalog) {
    table[entry.type] = {
      input: entry.inputs.map((port) => port.name),
      output: entry.outputs.map((port) => port.name),
      src: 'shell-node-catalog',
    }
  }
  for (const issue of checkWorkflowEdges(snapshot, 'canvas', table)) issues.push({ kind: issue.kind, detail: issue.detail })
  const sorted = topologicalSort(snapshot.nodes, snapshot.edges)
  for (const nodeId of sorted.cycle) issues.push({ kind: 'cycle', detail: `节点参与循环依赖：${nodeId}` })
  return {
    ok: issues.length === 0,
    nodeCount: snapshot.nodes.length,
    edgeCount: snapshot.edges.length,
    topologicalOrder: sorted.order,
    issues,
  }
}

async function invokeCommand(command: ShellAutomationCommand, rawArgs: unknown): Promise<unknown> {
  const errors = checkShellAutomationArgs(command, rawArgs)
  if (errors.length) throw new Error(errors.join('；'))
  const args = (rawArgs || {}) as Record<string, unknown>

  if (command === 'shell_capabilities') {
    return {
      version: SHELL_AUTOMATION_VERSION,
      commands: SHELL_AUTOMATION_TOOLS.map((tool) => tool.name),
      canvasMounted: !!canvasHost,
      workflowMounted: !!workflowHost,
      appMounted: !!appHost,
      workflow: workflowHost ? workflowHost.current() : null,
      revision,
    }
  }
  if (command === 'shell_workflow_list') return { workflows: needWorkflow().list(), current: needWorkflow().current() }
  if (command === 'shell_workflow_open') {
    const workflow = String(args.workflow)
    await needWorkflow().open(workflow)
    return { workflow: needWorkflow().current(), requested: workflow, ...changed() }
  }
  if (command === 'shell_batch') {
    const operations = args.operations as Array<{ command: string; args?: Record<string, unknown> }>
    const stopOnError = args.stopOnError !== false
    const results: Array<{ command: string; ok: boolean; result?: unknown; error?: string }> = []
    for (const operation of operations) {
      if (!isShellAutomationCommand(operation.command)) throw new Error(`未知命令：${operation.command}`)
      if (operation.command === 'shell_batch') throw new Error('shell_batch 不允许嵌套')
      try {
        results.push({ command: operation.command, ok: true, result: await invokeCommand(operation.command, operation.args || {}) })
      } catch (error) {
        results.push({ command: operation.command, ok: false, error: error instanceof Error ? error.message : String(error) })
        if (stopOnError) break
      }
    }
    return { results, ok: results.every((result) => result.ok), revision }
  }

  if (command === 'shell_app_block_move') {
    needApp().moveBlock({ nodeId: String(args.nodeId), zone: args.zone as 'left' | 'right' | 'main' | 'bottom' })
    return { nodeId: String(args.nodeId), zone: args.zone, ...changed() }
  }
  if (command === 'shell_app_column_resize') {
    needApp().resizeColumn({ column: args.column as 'left' | 'right' | 'main', width: Number(args.width) })
    return { column: args.column, width: Number(args.width), ...changed() }
  }
  if (command === 'shell_app_layout_reset') { needApp().resetLayout(); return changed() }

  const canvas = needCanvas()
  if (command === 'shell_snapshot') return toPlain(canvas.snapshot())
  if (command === 'shell_node_catalog') return { nodes: canvas.catalog(String(args.query || '')) }
  if (command === 'shell_node_add') {
    const id = canvas.addNode({
      type: String(args.type),
      ...(typeof args.x === 'number' ? { x: args.x } : {}),
      ...(typeof args.y === 'number' ? { y: args.y } : {}),
      ...(args.widgets && typeof args.widgets === 'object' && !Array.isArray(args.widgets) ? { widgets: args.widgets as Record<string, unknown> } : {}),
    })
    return { nodeId: id, ...changed() }
  }
  if (command === 'shell_node_update') {
    if (args.position && (!Number.isFinite(Number((args.position as { x?: unknown }).x)) || !Number.isFinite(Number((args.position as { y?: unknown }).y)))) throw new Error('position.x/y 必须是有限数字')
    canvas.updateNode({
      nodeId: String(args.nodeId),
      ...(args.widgets && typeof args.widgets === 'object' && !Array.isArray(args.widgets) ? { widgets: args.widgets as Record<string, unknown> } : {}),
      ...(args.position && typeof args.position === 'object' && !Array.isArray(args.position)
        ? { position: { x: Number((args.position as { x?: unknown }).x), y: Number((args.position as { y?: unknown }).y) } }
        : {}),
    })
    return { nodeId: String(args.nodeId), ...changed() }
  }
  if (command === 'shell_node_remove') { canvas.removeNode(String(args.nodeId)); return { nodeId: String(args.nodeId), ...changed() } }
  if (command === 'shell_node_enable') {
    canvas.setNodeEnabled({ nodeId: String(args.nodeId), enabled: args.enabled === true })
    return { nodeId: String(args.nodeId), enabled: args.enabled === true, ...changed() }
  }
  if (command === 'shell_edge_connect') {
    const edgeId = canvas.connect({
      source: String(args.source),
      target: String(args.target),
      ...(typeof args.sourceHandle === 'string' ? { sourceHandle: args.sourceHandle } : {}),
      ...(typeof args.targetHandle === 'string' ? { targetHandle: args.targetHandle } : {}),
    })
    return { edgeId, ...changed() }
  }
  if (command === 'shell_edge_disconnect') { canvas.disconnect(String(args.edgeId)); return { edgeId: String(args.edgeId), ...changed() } }
  if (command === 'shell_run') {
    const targetIds = Array.isArray(args.targetIds) ? args.targetIds.filter((value): value is string => typeof value === 'string' && !!value) : undefined
    return canvas.run(targetIds?.length ? { targetIds } : {})
  }
  if (command === 'shell_save') return canvas.save()
  if (command === 'shell_undo') { canvas.undo(); return changed() }
  if (command === 'shell_redo') { canvas.redo(); return changed() }
  if (command === 'shell_verify') {
    const snapshot = canvas.snapshot()
    return verifyGraph(snapshot, canvas.catalog())
  }
  throw new Error(`未实现命令：${command}`)
}

export async function invokeShellAutomation(command: unknown, args: unknown): Promise<{ ok: true; command: string; result: unknown }> {
  if (!isShellAutomationCommand(command)) throw new Error(`未知壳自动化命令：${String(command)}`)
  return { ok: true, command, result: await invokeCommand(command, args) }
}

export function installShellAutomationApi(): void {
  const api = {
    version: SHELL_AUTOMATION_VERSION,
    commands: SHELL_AUTOMATION_TOOLS.map((tool) => tool.name),
    invoke: invokeShellAutomation,
  }
  ;(window as unknown as { __aziyaAutomation?: typeof api }).__aziyaAutomation = api
}

export function shellAutomationSnapshotForLog(): Record<string, unknown> {
  return {
    version: SHELL_AUTOMATION_VERSION,
    canvasMounted: !!canvasHost,
    workflowMounted: !!workflowHost,
    appMounted: !!appHost,
    workflow: workflowHost?.current() || null,
    revision,
  }
}
