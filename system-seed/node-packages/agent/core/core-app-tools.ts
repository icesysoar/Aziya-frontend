/**
 * app-tools.ts — 「操作本应用壳」的 Agent 工具面（app_* 族：直接读写**渲染层状态** —— 切工作流页签、改节点 widget 值）
 * 与 page_command（page-tools.ts）别混，两者都「驱动应用自己」但落点不同：那件打后端**既有 REST 端点**、落点在数据面（Alpha 库 / 配额 / 标签条），执行在后端 ⇒ 接管控制器与本机助手都能用。
 * 本族的状态面在后端进程里根本不存在 ⇒ **只能由渲染层宿主执行**：工具表在两个进程各一份（渲染层 agent-loop.ts:225 直接 tool.execute(args, ctx)，后端 routes-llm.ts:124 用 createAgentTools()），凡「摸 Vue store / window」的实现只在渲染层那份能工作。
 * **每件都配一个 bridge_* 动作**，经 appBridgeHost 转发到渲染层执行 —— 外部接管（agent-takeover / takeover-registry）是本项目主场景，必须也能用；没有桥接层 ⇒ 外部 Agent 调 app_* 诚实报「宿主未注册」。
 * 权限口径（与既有铁律的关系，务必读完再改）：全部 dangerous: true ⇒ 只走 runtime/agent/tool-perms.ts 那道现有闸门（会话批准 ∧ 档案 tools.allow ∧ 可审计到 agentId），**不新造一套审批**。
 * **一律不标 requiresNetwork** —— 这些是纯本地行为，标了会被「允许联网」开关顺手摘掉（tool-perms.ts:114 记着 run_python 只跑 os.path.exists 就被拦的实测教训；本地件不该被联网闸误伤）。
 * app_set_node_param 走 B 方案闸门（docs/decision-node-param-boundary-20261004.md）：**工作区有未保存改动（isDirty）时拒绝写入**并说清怎么解 —— 用户在场时 Agent 不能覆盖，不在场时允许。
 * 这条**收窄而非推翻** 2026-09-26 拍板的 B1 铁律「只读 + 运行，机器盲写会毁掉人正在画的画布」，只把它可判定的部分落地。
 * 判据零新增实现 —— isDirty 已在 use-workflow-tabs 导出并跟踪 widget 值变化（canvas-panel.ts:631-643 deep watch → markDirty）。
 */
import type { AgentTool } from '../../tool/core/tool-registry.ts'
import { readout, structuredToolResult } from '../../../src/core-structured-result.ts'
// 设置浮窗的开合位（主窗内全屏浮层）；后端进程没有 window，调用前必须先判宿主
import { openAuxPanel } from '../../../src/core-app-aux.ts'
/** 渲染层宿主：真正摸画布状态的执行面（由 App.vue/CanvasPanel 侧注册） */
export interface AppShellHost {
  /** 当前状态读面 */
  readState(): AppStateSnapshot
  /** 切工作流页签 */
  switchWorkflow(workflowType: string): Promise<void>
  /**
   * 改一个节点的 widget 值。
   * 宿主**必须**自己判「工作区是否有未保存改动」，脏时拒并抛错（错误文案即给用户看的那句）。
   * 返回 `{ changed:false }` 表示值本来就等于目标值（不算失败，也不假装写成功）。
   */
  setNodeParam(nodeId: string, widgetKey: string, value: unknown): { changed: boolean }
}

/** 状态读面的返回形状（字段即返回体，宿主必须按此填） */
export interface AppStateSnapshot {
  /** 当前页签 id（= workflow-storage 的桶名，如 chat / node-editor） */
  page: string
  /** 当前页签下的工作流类型名（切工作流的入参用它） */
  activeWorkflow?: string
  /** 开了哪些页签 */
  tabs?: string[]
  /** 画布节点数 / 连线数（未载入时 0） */
  nodeCount: number
  edgeCount: number
  /** 画布是否有未保存改动（B 方案闸门的判据） */
  dirty: boolean
  /** 画布同步时间戳（0 = 从未同步过） */
  graphAt?: number
  /** 节点清单摘要：id / type / 位置（不含 data，避免把整个 widget 灌进上下文） */
  nodes?: Array<{ id: string; type: string; position?: { x: number; y: number } }>
}

let host: AppShellHost | null = null

/** 注册渲染层宿主（传 null 注销 —— 测试/降级用，与 page-tools 同形状） */
export function registerAppShellHost(h: AppShellHost | null): void {
  host = h
}

function needHost(): AppShellHost {
  // §1.6：未登记宿主 = **诚实抛错**，不返回一句「已执行」的假成功。
  // 特别地：外部接管走这条时拿到的是本错误 —— 这是正确行为，不是缺陷。
  if (!host) {
    throw new Error(
      '应用壳宿主未注册（本进程摸不到画布状态 —— 你可能在后端进程或未挂载画布的页面里调用）。' +
      '请改用 app_bridge 系列动作（经后端转发到渲染层执行）',
    )
  }
  return host
}

/** 页面名归一：只放行已知页签名，杜绝把任意字符串当页签切（page-tools 约束①的同一条纪律） */
function pageOf(raw: unknown): string {
  const s = String(raw ?? '').trim()
  if (!s) throw new Error('page 不能为空（切工作流必须给出目标页签，如 chat / node-editor）')
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(s)) {
    throw new Error(`page 形状不对：只允许字母数字下划线连字符（收到「${s}」）`)
  }
  return s
}

/** nodeId / widgetKey 的形状校验 —— 两者都要进 DOM 侧属性查询与消息体，形状不设限就会被拿来乱探 */
function idOf(raw: unknown, what: string): string {
  const s = String(raw ?? '').trim()
  if (!s) throw new Error(`${what} 不能为空`)
  if (s.length > 128) throw new Error(`${what} 过长（${s.length}>128 字符）`)
  return s
}

// ─── app_read_state ────────────────────────────────────────────────────────

const appReadStateTool: AgentTool = {
  name: 'app_read_state',
  description:
    '读本应用当前状态：所在页签、当前工作流名、画布节点/连线数、**是否有未保存改动**、节点清单摘要。' +
    '判断依据：app_set_node_param 在「有未保存改动」时会拒绝写入，所以**改参数前先读一次 state.dirty**；' +
    'dirty=true 说明人正在这张图上改，先让他保存或撤销。返回结构位 `structured`，按字段读。',
  parameters: { type: 'object', properties: {}, required: [] },
  // 只读件仍标 dangerous：它会暴露工作流名/节点结构，且与 app_* 其余件保持同一闸门口径。
  // ⚠️ 刻意**不标** requiresNetwork：纯本地读，不该被「允许联网」开关摘掉。
  dangerous: true,
  async execute() {
    const snap = needHost().readState()
    const data = {
      page: snap.page,
      activeWorkflow: snap.activeWorkflow ?? null,
      tabs: snap.tabs ?? [],
      nodeCount: Number(snap.nodeCount || 0),
      edgeCount: Number(snap.edgeCount || 0),
      dirty: snap.dirty === true,
      graphAt: Number(snap.graphAt || 0),
      nodes: snap.nodes ?? [],
    }
    const line = `当前在「${data.page}」页签`
      + `（工作流 ${data.activeWorkflow ?? '（无）'}，画布 ${data.nodeCount} 节点 / ${data.edgeCount} 连线）`
      + (data.dirty ? '；⚠️ 有未保存改动，Agent 此时不能改参数' : '；无未保存改动，可改参数')
    return { ...structuredToolResult('读取应用状态', data, line), data }
  },
}

// ─── app_get_canvas_state ──────────────────────────────────────────────────

const appGetCanvasStateTool: AgentTool = {
  name: 'app_get_canvas_state',
  description:
    '读画布实时图（window.__NODE_GRAPH 的只读视图）：完整节点（含 data/widget 值）与连线。' +
    '与 app_read_state 的分工：那个是**摘要**（不含 data，省上下文），这个是**全量**。' +
    '要看某个节点的参数当前是什么值，用本件；只想知道能不能改，用 app_read_state 更快。',
  parameters: { type: 'object', properties: {}, required: [] },
  dangerous: true,
  async execute() {
    const snap = needHost().readState()
    // 全量图从 window.__NODE_GRAPH 取（CanvasPanel 的 deep watch 维护，深拷贝、无循环引用）。
    // 宿主没提供节点 data 时诚实话少，而不是编一份空数组冒充「画布是空的」。
    const g = typeof window !== 'undefined' ? window.__NODE_GRAPH : undefined
    if (!g || !Array.isArray(g.nodes)) {
      throw new Error(
        '画布图尚未同步（window.__NODE_GRAPH 为空）—— 可能节点编辑器还没打开，' +
        '或刚切换页签还没载入完。先调 app_read_state 看 nodeCount，或让用户打开节点编辑器页签。',
      )
    }
    const data = {
      page: snap.page,
      dirty: snap.dirty === true,
      graphAt: Number(window.__NODE_GRAPH_AT || 0),
      nodes: g.nodes,
      edges: Array.isArray(g.edges) ? g.edges : [],
    }
    const line = `画布图：${data.nodes.length} 节点 / ${data.edges.length} 连线`
      + `（页签 ${data.page}${data.dirty ? '，有未保存改动' : ''}）`
    return { ...structuredToolResult('读取画布实时图', data, line), data }
  },
}

// ─── app_switch_workflow ───────────────────────────────────────────────────

const appSwitchWorkflowTool: AgentTool = {
  name: 'app_switch_workflow',
  description:
    '切到另一个工作流（页签内的工作流：把当前图保存、载入目标图）。' +
    '入参 page=目标页签（默认当前页签），workflow=目标工作流类型名。' +
    '**切换会先保存当前工作流**，所以不会丢你在旧图上的改动；但如果旧图有未保存改动且保存失败，会抛错而不是硬切。' +
    '改属性前若 app_read_state 报 dirty=true，先让用户保存或撤销，别指望本件能带过去。',
  parameters: {
    type: 'object',
    properties: {
      workflow: { type: 'string', description: '目标工作流类型名（从 app_read_state 的 tabs / app_read_state 的 activeWorkflow 拿）' },
      page: { type: 'string', description: '目标页签（可省 = 当前页签）' },
    },
    required: ['workflow'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const workflow = idOf(args?.workflow, 'workflow')
    const page = args?.page != null && String(args.page).trim() !== '' ? pageOf(args.page) : undefined
    const h = needHost()
    // 切之前先读一次，回报「切到了哪里」——否则模型只能看到一句「已切换」，
    // 无法证明真的切了（AC21 的口径）。
    const before = h.readState()
    await h.switchWorkflow(workflow)
    const after = h.readState()
    const data = {
      from: before.activeWorkflow ?? null,
      to: after.activeWorkflow ?? null,
      page: after.page,
      pageRequested: page ?? before.page,
      nodeCount: Number(after.nodeCount || 0),
      edgeCount: Number(after.edgeCount || 0),
      dirty: after.dirty === true,
      // 切完仍指向原页 ⇒ 切换没生效（如目标名不存在但宿主没抛错）。要如实点出来。
      landed: after.activeWorkflow === workflow,
    }
    const line = data.landed
      ? `已切到工作流「${data.to}」（${data.nodeCount} 节点 / ${data.edgeCount} 连线）`
      : `请求切到「${workflow}」，但当前页签仍显示「${data.to}」—— 目标名可能不存在，请核对 app_read_state 的 tabs`
    return { ...structuredToolResult('切换工作流', data, line), data }
  },
}

// ─── app_set_node_param ────────────────────────────────────────────────────

const appSetNodeParamTool: AgentTool = {
  name: 'app_set_node_param',
  description:
    '改一个节点上某个参数（widget）的值 —— 走属性面板同一条通道（update-widget 契约），不是模拟鼠标点击。' +
    '**会写工作流文档**，因此有一条在场闸：**该工作流有未保存改动（人正在这张图上编辑）时拒绝写入**，' +
    '返回错误并告诉你怎么解（保存/撤销后再试，或让用户切到别的页签）。' +
    '动笔前先调 app_read_state 看 dirty：true 就别试，省一轮失败。' +
    '值本来就等于目标值时不报错，但会告诉你 changed=false（没写任何东西）。',
  parameters: {
    type: 'object',
    properties: {
      nodeId: { type: 'string', description: '目标节点 id（从 app_get_canvas_state 的 nodes[].id 拿）' },
      widget: { type: 'string', description: '参数名（widget key，属性面板上显示的字段名，如 prompt / width / steps）' },
      value: { description: '目标值（按参数类型给字符串/数字/布尔/对象）' },
    },
    required: ['nodeId', 'widget'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const nodeId = idOf(args?.nodeId, 'nodeId')
    const widget = idOf(args?.widget, 'widget')
    if (!('value' in (args || {}))) throw new Error('value 不能为空（要改成什么必须说清；传 null 也算给了值）')
    const value = args?.value
    const h = needHost()

    // B 方案闸门判据在这里落地。**宿主负责判 dirty 并抛错**（它才知道自己有没有未保存改动）；
    // 工具层不自己猜 —— 这里再实现一份判据就是第二真相源。
    let out: { changed: boolean }
    try {
      out = h.setNodeParam(nodeId, widget, value)
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      // 把拒绝理由原样带到用户面前（别再包一层"执行失败"把原因吃掉）
      throw new Error(`改参数被拒：${msg}`, { cause: e })
    }
    const after = h.readState()
    const data = {
      nodeId,
      widget,
      changed: out?.changed === true,
      dirty: after.dirty === true,
      nodeCount: Number(after.nodeCount || 0),
    }
    const line = data.changed
      ? `已把节点 ${nodeId} 的「${widget}」改成新值${data.dirty ? '（工作流现有未保存改动，记得让人保存）' : ''}`
      : `节点 ${nodeId} 的「${widget}」本来就是这个值，没写任何东西（不算失败）`
    return { ...structuredToolResult('设置节点参数', data, line), data }
  },
}

// ─── app_open_settings ─────────────────────────────────────────────────────

type ShellExtensionsApi = {
  shellExtensionsList?: () => Promise<Array<{ dir: string; name: string; version: string; enabled: boolean; loaded: boolean }>>
  shellExtensionsEnable?: (dir: string) => Promise<{ ok: boolean; error?: string }>
  shellExtensionsDisable?: (dir: string, removeDir?: boolean) => Promise<{ ok: boolean; error?: string }>
}

function shellExtensionsApi(): ShellExtensionsApi {
  const w = (typeof window !== 'undefined' ? window : undefined) as unknown as { electron?: ShellExtensionsApi } | undefined
  if (!w?.electron?.shellExtensionsList) {
    // §1.6：不在桌面壳里就如实说，不假装列出 0 个插件
    throw new Error('当前运行环境没有壳浏览器 IPC（非桌面壳调试态）—— 请经 app_bridge 在主窗执行本件')
  }
  return w.electron
}

const appOpenSettingsTool: AgentTool = {
  name: 'app_open_settings',
  description:
    '打开本应用的「设置」浮窗（主窗内全屏浮层，不另开独立窗口）。' +
    '设置在浮窗里要做什么仍需点按 —— 本件只负责把门打开。扩展管理请用 app_extensions。',
  parameters: { type: 'object', properties: {}, required: [] },
  dangerous: true,
  async execute() {
    // 后端进程没有渲染层（window 不存在）⇒ 如实要求经 app_bridge 在主窗执行，不假装打开了
    if (typeof window === 'undefined') {
      throw new Error('当前运行环境没有渲染层（后端进程）—— 请经 app_bridge 在主窗执行')
    }
    // 2026-11-12：与顶栏 / 画布 ⚙ 同一个开合位（components/app-aux.ts），不再经 Electron IPC 开独立窗。
    openAuxPanel('settings')
    return { ...structuredToolResult('打开设置', { ok: true }, '已打开「设置」浮窗'), data: { ok: true } }
  },
}

// ─── app_extensions ────────────────────────────────────────────────────────

const appExtensionsTool: AgentTool = {
  name: 'app_extensions',
  description:
    '管理壳内「AI 浏览器」的 Chrome 扩展：list=列出（含 enabled/loaded 两态）/ enable=启用 / disable=停用 / remove=停用并删目录。' +
    '读写的是主进程 shell-extensions IPC（与设置页「扩展」面板同一条口），不是另开一套。' +
    '启用新目录后 loaded=false 说明要重启壳或先停再启；只在桌面壳渲染层可用（经 app_bridge 转发）。',
  parameters: {
    type: 'object',
    properties: {
      op: { type: 'string', description: 'list / enable / disable / remove' },
      dir: { type: 'string', description: '扩展目录（enable/disable/remove 必填；list 可省）' },
    },
    required: ['op'],
  },
  dangerous: true,
  async execute(args: Record<string, unknown>) {
    const api = shellExtensionsApi()
    const op = String(args?.op || 'list').trim()
    const dir = String(args?.dir || '').trim()
    if (op === 'list') {
      const rows = await api.shellExtensionsList!()
      const list = Array.isArray(rows) ? rows : []
      const line = list.length
        ? `壳浏览器扩展 ${list.length} 个：` + list.map((r) => `${r.name} v${r.version}（${r.enabled ? (r.loaded ? '已启用·已装载' : '已启用·待重启') : '已停用'}）`).join('；')
        : '壳浏览器还没有装扩展（这是查过的空，不是没查）'
      return { ...structuredToolResult('读取浏览器扩展', { rows: list }, line), data: { rows: list } }
    }
    if (op !== 'enable' && op !== 'disable' && op !== 'remove') {
      throw new Error(`未知 op「${op}」。可用：list / enable / disable / remove`)
    }
    if (!dir) throw new Error('dir 不能为空（要操作哪个扩展目录必须说清）')
    const r = op === 'enable'
      ? await api.shellExtensionsEnable!(dir)
      : await api.shellExtensionsDisable!(dir, op === 'remove')
    if (r && r.ok === false) throw new Error(`${op} 失败：${String(r.error || '主进程未给原因')}`)
    const verb = op === 'enable' ? '已启用' : op === 'disable' ? '已停用' : '已移除'
    return { ...structuredToolResult('管理浏览器扩展', { op, dir, ok: true }, `${verb}扩展目录 ${dir}`), data: { op, dir, ok: true } }
  },
}

/** 同族工具名册（宿主侧注册桥接时用，避免另抄一份名单） */
export const APP_TOOL_NAMES = ['app_read_state', 'app_get_canvas_state', 'app_switch_workflow', 'app_set_node_param', 'app_open_settings', 'app_extensions'] as const

export const appTools: AgentTool[] = [
  appReadStateTool,
  appGetCanvasStateTool,
  appSwitchWorkflowTool,
  appSetNodeParamTool,
  appOpenSettingsTool,
  appExtensionsTool,
]

// ─── app_bridge（跨进程转发口，给后端进程那份工具表用）──────────────────────

/**
 * 后端进程注入的桥接执行口（由路由侧 `registerAppBridgeHost` 注入）。
 * 未注册时 `app_bridge` **诚实抛错**——外部 Agent 拿到的就是「桥接未接上」，
 * 而不是一句假成功（§1.6）。与 `needHost()` 是同一纪律。
 */
export interface AppBridgeHost {
  /**
   * 送一个动作到渲染层执行并等回结果。
   * `by` = 发起这次动作的助手 id（多人同时在接管时执行窗按它查那一位的色档；空 = 匿名，
   * 执行窗就不猜是谁的，环与条留中性色）。
   */
  submitAndWait(action: string, args: Record<string, unknown>, by?: string): Promise<{ ok: boolean; result?: unknown; error?: string }>
}

let bridgeHost: AppBridgeHost | null = null

/** 路由侧注册桥接执行口（传 null 注销） */
export function registerAppBridgeHost(h: AppBridgeHost | null): void {
  bridgeHost = h
}

const appBridgeTool: AgentTool = {
  name: 'app_bridge',
  description:
    '把一个「操作本应用壳」的动作转发给**渲染层**执行（你在后端进程，摸不到画布状态时用这件）。' +
    '动作名取 app_* 四件之一：' + APP_TOOL_NAMES.join(' / ') + '。' +
    '本工具只做转发 —— 真正的执行发生在渲染层，所以在场闸（人正在编辑时不能改参数）' +
    '和错误文案都由那边出，你拿到的就是 app_* 本体的返回。渲染层没接上桥接时会明确报错。',
  parameters: {
    type: 'object',
    properties: {
      action: { type: 'string', description: '要转发的动作名：' + APP_TOOL_NAMES.join(' | ') },
      args: { type: 'object', description: '动作参数（形状与同名 app_* 工具一致）' },
    },
    required: ['action'],
  },
  dangerous: true,
  // 转发明等一次渲染层回程，给足超时（渲染层轮询 1s 一跳 + 执行时间）。
  deadlineMs: 30_000,
  async execute(args: Record<string, unknown>, ctx?: { agentId?: unknown }) {
    if (!bridgeHost) {
      throw new Error('应用壳桥接未接上（本进程没有转发执行口）—— 直接调同名 app_* 工具试试；' +
        '若你在后端进程，app_* 会报「宿主未注册」，那种场合需要桥接生效')
    }
    const action = String(args?.action || '').trim()
    if (!APP_TOOL_NAMES.includes(action as never)) {
      throw new Error(`未知动作「${action}」。可转发：${APP_TOOL_NAMES.join(' / ')}`)
    }
    // 带上「是哪位助手的动作」：多人同时在接管时，执行窗要按这一格查那一位的色档，
    // 不能拿「第一个在接管的」凑 —— 那样后一位的环会亮成前一位的颜色。
    const by = String(ctx?.agentId || '').trim()
    const out = await bridgeHost.submitAndWait(action, (args?.args || {}) as Record<string, unknown>, by)
    if (!out.ok) {
      // 桥接侧失败（渲染层没接上/超时/动作抛错）—— 错误原文带回，不二次包装吃掉原因。
      throw new Error(`桥接执行「${action}」失败：${String(out.error || '未知原因')}`)
    }
    return { text: '桥接 ' + action + '｜' + readout((out.result || {}) as Record<string, unknown>), result: out.result }
  },
}

export const appBridgeTools: AgentTool[] = [appBridgeTool]
