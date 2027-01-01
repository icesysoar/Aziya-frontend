import { checkShellAutomationArgs, isShellAutomationCommand, SHELL_AUTOMATION_TOOLS, SHELL_AUTOMATION_VERSION, type ShellAutomationCommand, type StatusStripPlacement } from './shell-automation-contract.ts'
import { restartReportOf } from './shell-restart-handshake.ts'
import { SHELL_PACKAGE_CONTRACT_VERSION } from './shell-contract-version.ts'
import { topologicalSort } from './core-execution-engine.ts'
import { checkWorkflowEdges, type PortTable } from './node-graph-contract.ts'
// 只读查询命令的真相源：能力注册表 + 包档位（shell_node_def / shell_pkg_info）
import { getNodeCapability, listNodeCapabilities, boardCapabilitiesReady } from './node-capability.ts'
import { listTempWidgets } from './node-widget-temp.ts'
// 作者底座只读查询（第 4 步）：槽位/能力缺口/积木目录，与闸共读同一批真源
import { officialSlots, listMenuContributions } from './node-mode-slots.ts'
import { allCapabilityGaps, listCapabilityReviews } from './node-capability-requests.ts'
import { listBlockDefs, listOfficialBlocks } from './node-block-catalog.ts'
import { nodePackagesMode } from './node-package-host.ts'
import { executionLogs, nodeStatus, nodeErrorText, nodeRuntime, outputsOf } from './core-execution-status.ts'
// B01 固定 8 状态判据（与节点瓦片、运行条共用同一份）
import { resolveNodeGraphStatus } from './node-graph-status.ts'
// 后端地址单一真源：隔离实例由 preload 注入 window.__ICESY_CONFIG__，渲染层 process.env.MOCK_PORT 恒为空对象
import { resolveConfig } from './core-connection-config.ts'

declare const __APP_VERSION__: string
const APP_VERSION = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : ''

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
  updateNode: (input: { nodeId: string; widgets?: Record<string, unknown>; position?: { x: number; y: number }; boardOnly?: boolean }) => void
  removeNode: (nodeId: string) => void
  setNodeEnabled: (input: { nodeId: string; enabled: boolean }) => void
  portsOf: (input: { nodeId?: string; type?: string }) => {
    id: string | null
    type: string
    outputs: Array<{ name: string; portType: string; handle: string }>
    inputs: Array<{ name: string; portType: string; required: boolean; handle: string }>
  }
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
  resizePanel: (input: { panel: string; width?: number; height?: number }) => Promise<{ panel: string; width: number | null; height: number | null; rect: { x: number; y: number; w: number; h: number } | null }>
  resetLayout: () => { stashedNodes?: string[] | null; participantCount?: number; panelCount?: number } | void
  setStatusStrip: (input: { panel?: string; placement: StatusStripPlacement }) => Promise<Array<{ panel: string; placement: StatusStripPlacement; visible: boolean; rect: { x: number; y: number; w: number; h: number } | null }>>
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
  // 2026-12-14 包作者体感修正：type_unverifiable = 端点无端口契约**核不了**（壳内置的 用户输入/LLM调用 等都没有契约表），是"看不见"不是"错了" —— 系统其余判定（锁计数按 kind !== 'type_unverifiable' 数）早把它排除在硬错外，verify 的 ok 也对齐；否则内置页面一开 verify 永远红，作者建的图再对也拿到 ok:false，误判成自己的包坏了
  const HARD = new Set(['node_id_missing', 'duplicate_node', 'node_type_missing', 'source_port_missing', 'target_port_missing', 'node_missing', 'duplicate_edge', 'cycle'])
  const errors = issues.filter((i) => HARD.has(i.kind))
  const warnings = issues.filter((i) => !HARD.has(i.kind))
  return {
    ok: errors.length === 0,
    errorCount: errors.length,
    warningCount: warnings.length,
    nodeCount: snapshot.nodes.length,
    edgeCount: snapshot.edges.length,
    topologicalOrder: sorted.order,
    errors,
    warnings,
    issues,
  }
}

/* UI 自动化：直接操作壳窗口里的可见元素；只在渲染层执行（后端 bundle 不跑这条路径），定位只认本窗口 DOM */
function uiVisible(el: Element): boolean {
  const rect = (el as HTMLElement).getBoundingClientRect()
  if (rect.width <= 1 || rect.height <= 1) return false
  const style = getComputedStyle(el)
  return style.visibility !== 'hidden' && style.display !== 'none' && style.pointerEvents !== 'none'
}

function uiDescribe(el: Element): Record<string, unknown> {
  const rect = (el as HTMLElement).getBoundingClientRect()
  return {
    tag: el.tagName.toLowerCase(),
    text: (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 120),
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    w: Math.round(rect.width),
    h: Math.round(rect.height),
  }
}

function uiTargetsOf(args: Record<string, unknown>): Element[] {
  const selector = typeof args.selector === 'string' ? args.selector.trim() : ''
  const text = typeof args.text === 'string' ? args.text.trim() : ''
  if (selector) {
    try {
      return Array.from(document.querySelectorAll(selector)).filter(uiVisible)
    } catch { throw new Error(`无效 selector：${selector}`) }
  }
  const candidates = document.querySelectorAll('button, [role="button"], a, .dv-tab, .wf-tab, [class*="btn"], label, summary, input[type="checkbox"], [onclick]')
  const hits = Array.from(candidates).filter((el) => uiVisible(el) && (el.textContent || '').trim().includes(text))
  const exact = hits.filter((el) => (el.textContent || '').trim() === text)
  const pool = exact.length ? exact : hits
  return pool.filter((el) => !pool.some((other) => other !== el && el.contains(other)))
}

function uiClick(args: Record<string, unknown>): Record<string, unknown> {
  const targets = uiTargetsOf(args)
  if (!targets.length) throw new Error('没有可见元素命中（用 shell_ui_read 先看界面上有什么）')
  const index = typeof args.index === 'number' && Number.isFinite(args.index) ? Math.floor(args.index) : 0
  const el = targets[index] as HTMLElement | undefined
  if (!el) throw new Error(`index 越界：命中 ${targets.length} 个可见元素，index=${index}`)
  const rect = el.getBoundingClientRect()
  const point = { bubbles: true, cancelable: true, clientX: rect.x + rect.width / 2, clientY: rect.y + rect.height / 2 }
  el.dispatchEvent(new PointerEvent('pointerdown', point))
  el.dispatchEvent(new MouseEvent('mousedown', point))
  el.dispatchEvent(new PointerEvent('pointerup', point))
  el.dispatchEvent(new MouseEvent('mouseup', point))
  el.click()
  return { clicked: uiDescribe(el), matches: targets.length, index }
}

function uiRead(args: Record<string, unknown>): Record<string, unknown> {
  const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(Math.max(Math.floor(args.limit), 1), 100) : 20
  const selector = typeof args.selector === 'string' ? args.selector.trim() : ''
  if (selector) {
    let all: Element[]
    try { all = Array.from(document.querySelectorAll(selector)) } catch { throw new Error(`无效 selector：${selector}`) }
    const visible = all.filter(uiVisible)
    return { selector, total: all.length, visible: visible.length, items: visible.slice(0, limit).map(uiDescribe) }
  }
  const buttons = Array.from(document.querySelectorAll('button, [role="button"], .dv-tab, .wf-tab')).filter(uiVisible).map(uiDescribe)
  return {
    title: document.title,
    text: (document.body?.innerText || '').replace(/[ \t]+/g, ' ').slice(0, 3000),
    buttons: buttons.slice(0, limit),
  }
}

function uiDispatch(el: Element, type: string, init: Record<string, unknown>, kind: 'event' | 'input' | 'keyboard' = 'event'): Event {
  const globalScope = globalThis as unknown as Record<string, unknown>
  const ctorName = kind === 'keyboard' ? 'KeyboardEvent' : kind === 'input' ? 'InputEvent' : 'Event'
  const Ctor = typeof globalScope[ctorName] === 'function'
    ? (globalScope[ctorName] as new (t: string, i?: Record<string, unknown>) => Event)
    : null
  const event = Ctor
    ? new Ctor(type, init)
    : Object.assign(Object.create(null) as Record<string, unknown>, { type, bubbles: true, cancelable: true, ...init }) as unknown as Event
  el.dispatchEvent(event)
  return event
}

function uiSetNativeValue(el: Element, value: string): void {
  const tag = el.tagName.toLowerCase()
  const scope = globalThis as unknown as Record<string, unknown>
  const proto = tag === 'textarea'
    ? (scope.HTMLTextAreaElement as { prototype?: object } | undefined)?.prototype
    : tag === 'input'
      ? (scope.HTMLInputElement as { prototype?: object } | undefined)?.prototype
      : undefined
  const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : undefined
  if (desc?.set) desc.set.call(el, value)
  else (el as unknown as { value: string }).value = value
}

function uiEditableOf(el: Element): HTMLElement | null {
  const tag = el.tagName.toLowerCase()
  if (tag === 'textarea') return el as HTMLElement
  if (tag === 'input') {
    const type = String((el as HTMLInputElement).type || 'text').toLowerCase()
    const nonText = ['checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'image', 'range', 'color', 'hidden']
    return nonText.includes(type) ? null : (el as HTMLElement)
  }
  if ((el as HTMLElement).isContentEditable || el.getAttribute('contenteditable') === 'true' || el.getAttribute('contenteditable') === '') return el as HTMLElement
  return null
}

function uiTypeTargetOf(args: Record<string, unknown>): HTMLElement {
  const selector = typeof args.selector === 'string' ? args.selector.trim() : ''
  let base: Element | null = null
  if (selector) {
    try { base = document.querySelector(selector) } catch { throw new Error(`无效 selector：${selector}`) }
    if (!base) throw new Error(`selector 未命中任何元素：${selector}`)
  } else if (typeof args.x === 'number' && Number.isFinite(args.x) && typeof args.y === 'number' && Number.isFinite(args.y)) {
    base = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(args.x, args.y) : null
    if (!base) throw new Error(`坐标 (${args.x}, ${args.y}) 未命中任何元素`)
  } else {
    base = document.activeElement
  }
  if (!base) throw new Error('没有可键入的目标：请给 selector 或 x/y 坐标，或先聚焦一个输入框')
  const direct = uiEditableOf(base)
  if (direct) return direct
  const nested = typeof base.querySelector === 'function' ? base.querySelector('input, textarea, [contenteditable="true"], [contenteditable]') : null
  if (nested) { const hit = uiEditableOf(nested); if (hit) return hit }
  const up = typeof base.closest === 'function' ? base.closest('input, textarea, [contenteditable="true"], [contenteditable]') : null
  if (up) { const hit = uiEditableOf(up); if (hit) return hit }
  throw new Error(`目标元素不可键入（需 input/textarea/contenteditable）：${base.tagName.toLowerCase()}`)
}

function uiType(args: Record<string, unknown>): Record<string, unknown> {
  const text = typeof args.text === 'string' ? args.text : ''
  if (!text) throw new Error('text 不能为空')
  const clear = args.clear === true
  const submit = args.submit === true
  const el = uiTypeTargetOf(args)
  if ((el as HTMLInputElement).disabled || el.getAttribute('disabled') !== null) throw new Error('目标输入框被禁用（disabled），无法键入')
  if ((el as HTMLInputElement).readOnly || el.getAttribute('readonly') !== null) throw new Error('目标输入框只读（readonly），无法键入')
  try { el.focus() } catch { /* 聚焦失败不阻断后续事件派发 */ }
  const tag = el.tagName.toLowerCase()
  const contentEditable = tag !== 'input' && tag !== 'textarea'
  if (contentEditable) {
    const prev = String(el.textContent || '')
    if (clear && prev) uiDispatch(el, 'input', { bubbles: true, cancelable: false, inputType: 'deleteContentBackward', data: null }, 'input')
    el.textContent = (clear ? '' : prev) + text
    uiDispatch(el, 'input', { bubbles: true, cancelable: false, inputType: 'insertText', data: text }, 'input')
    uiDispatch(el, 'change', { bubbles: true }, 'event')
  } else {
    const current = String((el as HTMLInputElement).value ?? '')
    if (clear && current) uiDispatch(el, 'input', { bubbles: true, cancelable: false, inputType: 'deleteContentBackward', data: null }, 'input')
    uiSetNativeValue(el, (clear ? '' : current) + text)
    uiDispatch(el, 'input', { bubbles: true, cancelable: false, inputType: 'insertText', data: text }, 'input')
    uiDispatch(el, 'change', { bubbles: true }, 'event')
  }
  let submitted = false
  if (submit) {
    const keyInit = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }
    const down = uiDispatch(el, 'keydown', keyInit, 'keyboard')
    submitted = true
    if (!down.defaultPrevented) {
      uiDispatch(el, 'keypress', keyInit, 'keyboard')
      const form = typeof el.closest === 'function' ? el.closest('form') as HTMLFormElement | null : null
      if (form && typeof form.requestSubmit === 'function') {
        try { form.requestSubmit() } catch { /* requestSubmit 失败时回退到手动 submit 事件 */ if (typeof form.dispatchEvent === 'function') form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })) }
      } else if (form && typeof form.dispatchEvent === 'function') {
        form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
      }
    }
    uiDispatch(el, 'keyup', keyInit, 'keyboard')
  }
  return { ok: true, typed: text.length, submitted, target: uiDescribe(el) }
}

async function invokeCommand(command: ShellAutomationCommand, rawArgs: unknown): Promise<unknown> {
  const errors = checkShellAutomationArgs(command, rawArgs)
  if (errors.length) throw new Error(errors.join('；'))
  const args = (rawArgs || {}) as Record<string, unknown>

  if (command === 'shell_shell_restart') {
    const electron = (window as unknown as { electron?: { shellRestart?: () => Promise<{ ok: boolean; installed: boolean }> } }).electron
    if (!electron?.shellRestart) throw new Error('当前环境未提供壳重启接口：请在 Electron 应用壳内调用（Web 预览态无此能力）')
    const res = await electron.shellRestart()
    const verdict = restartReportOf(res)
    return { ...verdict, base: 'http://127.0.0.1:8201', reason: args.reason == null ? null : String(args.reason) }
  }
  if (command === 'shell_capabilities') {
    return {
      version: SHELL_AUTOMATION_VERSION,
      shellVersion: APP_VERSION,
      contractVersion: SHELL_PACKAGE_CONTRACT_VERSION,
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
  if (command === 'shell_app_panel_resize') {
    const result = await needApp().resizePanel({
      panel: String(args.panel),
      width: args.width == null ? undefined : Number(args.width),
      height: args.height == null ? undefined : Number(args.height),
    })
    return { ...result, ...changed() }
  }
  if (command === 'shell_app_layout_reset') { const info = needApp().resetLayout(); return { ...(info || {}), ...changed() } }
  if (command === 'shell_app_status_strip') {
    const panelArg = args.panel == null ? undefined : String(args.panel)
    const items = await needApp().setStatusStrip({ panel: panelArg, placement: args.placement as StatusStripPlacement })
    return panelArg ? { ...(items[0] || {}), ...changed() } : { results: items, ...changed() }
  }

  if (command === 'shell_git_status' || command === 'shell_git_log') {
    const sid = String(args.sessionId || '').trim()
    if (!sid) throw new Error('sessionId 不能为空：Git 工具以当前对话绑定的文件夹为作用域')
    const qs = new URLSearchParams({ sessionId: sid })
    if (args.cwd != null) qs.set('path', String(args.cwd))
    if (command === 'shell_git_log' && args.limit != null) qs.set('limit', String(Math.max(1, Math.min(50, Math.floor(Number(args.limit) || 10)))))
    // 装机态窗口是 file:// 协议，相对 fetch 会落到 file:///api —— 必须+127.0.0.1 绝对地址；dev 态走 vite 代理保持相对
    const isFile = typeof window !== 'undefined' && window.location.protocol === 'file:'
    const base = typeof window === 'undefined' || isFile ? `http://127.0.0.1:${Number(process.env.MOCK_PORT) || 8201}` : ''
    const apiPath = command === 'shell_git_status' ? '/api/agent/git-status' : '/api/agent/git-log'
    const res = await fetch(`${base}${apiPath}?${qs.toString()}`, { method: 'GET', headers: { accept: 'application/json' } })
    const body = await res.json().catch(() => ({})) as Record<string, unknown>
    if (!res.ok || body.ok === false) throw new Error(String(body.message || body.error || `Git 接口 HTTP ${res.status}`))
    return body
  }

  if (command === 'shell_widget_temp_list') {
    const list = listTempWidgets()
    return { count: list.length, results: list.map((w) => ({ word: w.word, pkg: w.pkg, title: w.title || null, registeredAt: w.at || null })) }
  }

  if (command === 'shell_slot_slots') {
    return { official: officialSlots(), contributions: listMenuContributions().map((c) => ({ ...c })) }
  }

  if (command === 'shell_capability_gaps') {
    return { gaps: allCapabilityGaps(), reviews: listCapabilityReviews() }
  }

  if (command === 'shell_block_catalog') {
    return { defs: listBlockDefs().map((d) => ({ ...d })), enabled: listOfficialBlocks() }
  }

  if (command === 'shell_review_run') {
    // 一律取连接配置真源（Electron 注入 / dev URL / 默认），不硬编码 8201、也不读渲染层不可见的 process.env.MOCK_PORT；
    // 隔离实例（非 8201）过去因打向 8201 直接 Failed to fetch，自审闸形同虚设。
    const rbase = resolveConfig().httpBase.replace(/\/+$/, '')
    // 命令数校验在服务端自助完成：服务端读 AGENTS.md 声明数与真表长度比。
    // 旧版这里把两个参数都填 SHELL_AUTOMATION_TOOLS.length（自比较假闸，永远相等）——已移除，
    // 避免前端传的「声明数」冒充真实声明（shell-review-checks.ts 是真判据）。
    const rres = await fetch(`${rbase}/api/agent/review`, { headers: { accept: 'application/json' } })
    const rbody = await rres.json().catch(() => ({})) as Record<string, unknown>
    if (!rres.ok) throw new Error(String(rbody.message || rbody.error || `审核接口 HTTP ${rres.status}`))
    return rbody
  }

  if (command === 'shell_ui_click') return uiClick(args)
  if (command === 'shell_ui_read') return uiRead(args)
  if (command === 'shell_ui_type') return uiType(args)

  if (command === 'shell_node_def') {
    const type = String(args.type || '').trim()
    const cap = getNodeCapability(type)
    if (!cap) throw new Error(`未注册的节点类型：${type || '（空）'}。可用类型见 shell_node_catalog`)
    return toPlain({
      type,
      title: cap.canvas?.title ?? null,
      category: cap.canvas?.category ?? null,
      icon: cap.canvas?.icon ?? null,
      color: cap.canvas?.color ?? null,
      description: cap.canvas?.description ?? null,
      deprecated: cap.deprecated ?? null,
      widgets: cap.canvas?.widgets ?? {},
      ports: cap.canvas?.ports ?? {},
      defaults: cap.data?.defaults ?? {},
      layout: cap.usage?.layout ?? {},
      terminal: cap.canvas?.terminal ?? null,
      chatRole: cap.chat?.role ?? null,
    })
  }
  if (command === 'shell_pkg_info') {
    const types = listNodeCapabilities()
    const nameOf = (t: string): string => {
      try { return String((window as unknown as { __NODE_PKG_NAME?: (t: string) => string }).__NODE_PKG_NAME?.(t) || t) } catch { return t }
    }
    const items = types.map((t) => {
      const cap = getNodeCapability(t)
      const l = cap?.usage?.layout || {}
      return {
        type: t,
        pkg: nameOf(t),
        title: cap?.canvas?.title ?? null,
        category: cap?.canvas?.category ?? null,
        zone: (l as { zone?: string }).zone || null,
        standalone: (l as { standalone?: boolean }).standalone ?? null,
        deprecated: !!(cap && cap.deprecated),
      }
    })
    // 2026-12-14 包作者反馈口：只列已装载类型 = 被拦的包在返回里**隐形**，作者查不到自己错在哪；这里把最近一次扫盘的契约阻断（slug+逐条原因）与装载失败一并带回 —— 被拦的包不在 types 里，但必须在这张清单里
    const last = (window as unknown as { __aziyaLastRescan?: { blocked?: Array<{ slug: string; errors: string[] }>; failed?: Array<{ slug: string; error: string }> } }).__aziyaLastRescan
    const blocked = Array.isArray(last?.blocked) ? last.blocked.map((b) => ({ slug: String(b.slug), errors: Array.isArray(b.errors) ? b.errors.map(String) : [] })) : []
    const failed = Array.isArray(last?.failed) ? last.failed.map((f) => ({ slug: String(f.slug), error: String(f.error || '') })) : []
    return { packagesMode: nodePackagesMode(), registryReady: boardCapabilitiesReady(), typeCount: types.length, types: items, blockedCount: blocked.length, blocked, failedCount: failed.length, failed }
  }
  if (command === 'shell_logs_recent') {
    // 2026-12-14 Agent 免开关读报错（用户拍板）：节点运行错（noteNodeOutcome）与包契约阻断/装载失败都默认落事件日志；这里给 Agent 同一份 —— level=error 一条命令拿到全部失败现场，不用开 DevTools 也不用翻文件
    const all = Array.isArray(executionLogs.value) ? executionLogs.value : []
    const level = String(args.level || '')
    const limit = Math.max(1, Math.min(200, Number(args.limit) || 50))
    const filtered = level ? all.filter((l) => l?.level === level) : all
    return { total: filtered.length, returned: Math.min(limit, filtered.length), logs: filtered.slice(-limit).map((l) => ({ ts: l.ts, level: l.level, type: l.type, nodeId: l.nodeId || null, page: l.page || null, message: l.message })) }
  }
  if (command === 'shell_ui_screenshot') {
    // 2026-12-14 开发者工具面：Agent 一条命令截主窗（PNG dataURL）—— 布局/视觉问题自己看，不再找用户要截图；通道在 preload 窄面（shell:capture-page → 主进程 capturePage）
    const cap = (window as unknown as { __aziyaShellCapture?: { page: () => Promise<{ ok: boolean; error?: string; w?: number; h?: number; dataUrl?: string }> } }).__aziyaShellCapture
    if (!cap?.page) throw new Error('截屏通道未就绪（preload 是旧版）—— 重启壳后再试')
    return await cap.page()
  }
  if (command === 'shell_node_inspect') {
    // 2026-12-14 节点级调试口：右侧属性面板那一格报错（错因/状态/最近输出）给 Agent 同一份 —— 包作者不用点选节点，Agent 一条命令看单颗节点的失败现场
    const id = String(args.nodeId || '')
    if (!id) throw new Error('nodeId 必填')
    const canvas = needCanvas()
    const snap = toPlain(canvas.snapshot()) as { nodes?: Array<Record<string, unknown> & { id: string; type: string }> }
    const node = (snap.nodes || []).find((n) => n.id === id) || null
    // B01：status 回传固定 8 状态（等待/运行/完成/错误/停止/缓存/冻结/绕过），原状态另存 statusRaw/runtimeStatus
    const rawStatus = nodeStatus.value.get(id) || null
    const runtimeInfo = nodeRuntime.value.get(id) || null
    const nodeData = node ? ((node as { data?: Record<string, unknown> }).data || null) : null
    const status = node
      ? resolveNodeGraphStatus({ data: nodeData, runStatus: rawStatus, runtime: runtimeInfo, errorText: nodeErrorText.value.get(id) || null })
      : null
    return {
      nodeId: id,
      exists: !!node,
      node: node ? { type: node.type, widgets: (node as { widgets?: unknown }).widgets ?? null, title: (node as { title?: unknown }).title ?? null } : null,
      status,
      statusRaw: rawStatus,
      runtimeStatus: runtimeInfo?.status || null,
      error: nodeErrorText.value.get(id) || null,
      outputs: outputsOf(id),
    }
  }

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
      ...(typeof args.boardOnly === 'boolean' ? { boardOnly: args.boardOnly } : {}),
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
  if (command === 'shell_node_ports') {
    const nodeId = typeof args.nodeId === 'string' && args.nodeId.trim() ? String(args.nodeId.trim()) : undefined
    const type = typeof args.type === 'string' && args.type.trim() ? String(args.type.trim()) : undefined
    return canvas.portsOf({ nodeId, type })
  }
  if (command === 'shell_edge_chain') {
    const ids = (args.nodeIds as string[]).map((x) => String(x).trim())
    const edges: Array<{ source: string; target: string; edgeId: string }> = []
    for (let i = 0; i < ids.length - 1; i++) {
      const a = canvas.portsOf({ nodeId: ids[i] })
      const b = canvas.portsOf({ nodeId: ids[i + 1] })
      const src = a.outputs.length === 1 ? a.outputs[0].handle : ''
      const requiredInputs = b.inputs.filter((p) => p.required)
      const tgt = requiredInputs.length === 1 ? requiredInputs[0].handle : (b.inputs.length === 1 ? b.inputs[0].handle : '')
      if (!src || !tgt) throw new Error(`串联第 ${i + 1}→${i + 2} 段端口不唯一，请改用 shell_edge_connect 并显式给 handle：${ids[i]} 输出 [${a.outputs.map((p) => p.handle).join('、') || '无'}] → ${ids[i + 1]} 输入 [${b.inputs.map((p) => p.handle).join('、') || '无'}]`)
      const edgeId = canvas.connect({ source: ids[i], target: ids[i + 1], sourceHandle: src, targetHandle: tgt })
      edges.push({ source: ids[i], target: ids[i + 1], edgeId })
    }
    return { edges, count: edges.length, ...changed() }
  }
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
  if (command === 'shell_graph_export') {
    const snapshot = toPlain(canvas.snapshot()) as ShellGraphSnapshot
    const graph = { nodes: snapshot.nodes || [], edges: snapshot.edges || [] }
    const pretty = args.pretty === true
    return {
      schema: 'aziya-shell-graph-export/v1',
      version: SHELL_AUTOMATION_VERSION,
      workflow: snapshot.workflow ?? null,
      graph,
      json: JSON.stringify(graph, null, pretty ? 2 : 0),
      ...changed(),
    }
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
