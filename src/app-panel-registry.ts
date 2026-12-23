/** app-panel-registry.ts — 应用板块登记表（AppDockLayout 与 AppTopShell 共读的唯一真相源） */
import { WORKBENCH_PANELS } from './workbench-panel-types.ts'

export type AppPanelPlacement = 'left' | 'right' | 'bottom' | 'top' | 'center'
export type AppPanelZone = 'left' | 'right' | 'bottom' | 'center'

export type AppPanelKind =
  | 'board' | 'library' | 'packages' | 'market' | 'genes' | 'logs' | 'port-bus'
  | 'inspector' | 'settings' | 'browser' | 'drawer' | 'dock' | 'workbench'

export interface AppPanelSpec {
  /** 编号（登记表内唯一） */
  id: string
  /** 界面标题（与现有 DOM 文案逐字一致） */
  title: string
  /** 所在栏位 */
  placement: AppPanelPlacement
  /** 最小宽度（像素，可选） */
  minWidth?: number
  /** 最小高度（像素，可选） */
  minHeight?: number
  /** 面板类别 */
  kind: AppPanelKind
  /** 应用态停靠区对应的节点类型（仅 board 类） */
  blockType?: string
  /** 组件或落点说明（可选） */
  component?: string
  /** 悬浮说明 / 口径备注（可选） */
  description?: string
}

export interface AppPanelRegistryIssue {
  index: number
  id?: string
  field?: string
  reason: 'duplicate-id' | 'missing-id' | 'missing-title' | 'missing-placement' | 'missing-kind' | 'invalid-placement' | 'invalid-min-size'
  message: string
}

export const APP_PLACEMENTS: readonly AppPanelPlacement[] = ['left', 'right', 'bottom', 'top', 'center']

/** 位置文案：停靠区 ZONE_LABEL 与顶栏栏位钮共用这一份 */
export const APP_PLACEMENT_LABELS: Readonly<Record<AppPanelPlacement, string>> = {
  left: '左侧栏',
  right: '右侧栏',
  bottom: '中栏底部',
  top: '顶栏',
  center: '中栏',
}

/** 停靠区四栏文案（与旧 ZONE_LABEL 逐字一致） */
export const APP_ZONE_LABELS: Readonly<Record<AppPanelZone, string>> = {
  left: APP_PLACEMENT_LABELS.left,
  center: APP_PLACEMENT_LABELS.center,
  right: APP_PLACEMENT_LABELS.right,
  bottom: APP_PLACEMENT_LABELS.bottom,
}

/** 停靠区固定三列顺序 */
export const APP_RAIL_ZONES: readonly ('left' | 'center' | 'right')[] = ['left', 'center', 'right']

/** 停靠占位面板最小尺寸（与旧注入值一致） */
export const APP_PANEL_MIN_WIDTH_DEFAULT = 80
export const APP_PANEL_MIN_HEIGHT_DEFAULT = 80

/** dockview 组件名：面板类别 → 组件标识 */
export const APP_PANEL_COMPONENTS = { board: 'node-panel', rail: 'rail-panel' } as const

const SHELL_PANELS: readonly AppPanelSpec[] = [
  { id: 'node-library', title: '节点库', placement: 'left', minWidth: 180, kind: 'library', component: 'ui-NodeLibraryPanel.vue', description: '节点模式左侧栏：全部节点 / 蓝图 / 工作流 / 节点包' },
  { id: 'node-packages', title: '节点包', placement: 'left', minWidth: 180, kind: 'packages', component: 'ui-NodePackagesPanel.vue', description: '节点库内「节点包」页（本地包 + 远程市场）' },
  { id: 'market', title: '市场', placement: 'left', minWidth: 180, kind: 'market', component: 'ui-MarketPanel.vue', description: '节点包市场（并入节点包页的远程市场）' },
  { id: 'blueprints', title: '蓝图', placement: 'left', minWidth: 180, kind: 'library', description: '节点库「蓝图」页' },
  { id: 'workflows', title: '工作流', placement: 'left', minWidth: 180, kind: 'library', description: '节点库「工作流」页' },
  { id: 'right-inspector', title: '右侧属性', placement: 'right', minWidth: 240, kind: 'inspector', component: 'ui-RightPanel.vue', description: '统一右侧属性面板（参数 / 信息 / 设置）' },
  { id: 'port-bus', title: '端口总线', placement: 'right', kind: 'port-bus', component: 'ui-PortBusPanel.vue', description: '属性栏与节点浮窗共用的总线二次调整' },
  { id: 'genes', title: '基因', placement: 'right', minWidth: 240, kind: 'genes', component: 'ui-GenesPanel.vue', description: '经验基因库共享展示面板' },
  { id: 'logs', title: '日志', placement: 'top', minWidth: 240, minHeight: 160, kind: 'logs', component: 'ui-LogPanel.vue', description: '全壳统一日志查看器' },
  { id: 'settings', title: '设置', placement: 'top', kind: 'settings', component: 'SettingsModal.vue', description: '全局设置浮窗' },
  { id: 'browser', title: '浏览器', placement: 'top', kind: 'browser', component: 'ui-ShellBrowserView.vue', description: '人与 Agent 共用，已装 Browser extension 插件' },
  { id: 'right-drawer', title: '信息', placement: 'right', minWidth: 280, kind: 'drawer', component: 'ui-AppRightDrawer.vue', description: '右侧导航抽屉（上下文 / 画布统计）' },
  { id: 'stash-dock', title: '暂存区', placement: 'bottom', minHeight: 80, kind: 'dock', component: 'ui-StashDock.vue', description: '编辑态底部 Dock：没入栏的板块存放在这里' },
]

const BOARD_PANELS: readonly AppPanelSpec[] = [
  { id: 'sidebar-left', title: '对话列表', placement: 'left', kind: 'board', blockType: 'sidebar-left', description: '新建、选择和删除当前聊天工作流的对话' },
  { id: 'group-sidebar', title: '频道', placement: 'left', kind: 'board', blockType: 'group-sidebar', description: '管理聊天频道并输出当前选择的频道' },
  { id: 'chat-dialog', title: '对话栏', placement: 'center', kind: 'board', blockType: 'chat-dialog', description: '展示当前会话的消息流' },
  { id: 'chat-output', title: '聊天输出', placement: 'center', kind: 'board', blockType: '聊天输出', description: '显示 LLM 回复' },
  { id: 'chat-input', title: '输入栏', placement: 'bottom', minHeight: 150, kind: 'board', blockType: 'chat-input', description: '输入消息、附加图片并发送' },
  { id: 'assistant-info', title: '助手信息', placement: 'right', kind: 'board', blockType: 'assistant-info', description: '显示和编辑当前聊天工作流的助手信息' },
  { id: 'skills', title: '技能面板', placement: 'right', kind: 'board', blockType: '技能面板', description: '读取技能注册表并送入 LLM' },
  { id: 'group-settings', title: '频道设置', placement: 'right', kind: 'board', blockType: 'group-settings', description: '设置当前频道的名称、成员、网络与工具权限' },
  { id: 'platform-panel', title: '社交平台', placement: 'right', kind: 'board', blockType: 'platform-panel', description: '维护当前工作流启用的社交平台' },
  { id: 'schedule-panel', title: '任务计划', placement: 'right', kind: 'board', blockType: 'schedule-panel', description: '维护当前工作流的任务计划与完成状态' },
  { id: 'task-monitor', title: '任务审阅', placement: 'right', kind: 'board', blockType: 'task-monitor', description: '显示当前会话的消息、工具调用与运行轨迹' },
  { id: 'assistant', title: '助手节点', placement: 'center', kind: 'board', blockType: 'assistant', description: '配置助手名称、身份与签名' },
  { id: 'canvas-board', title: '画布', placement: 'center', kind: 'board', blockType: 'canvas-board', description: '自由画布板块' },
]

const WORKBENCH_PANEL_SPECS: readonly AppPanelSpec[] = Object.values(WORKBENCH_PANELS).map((spec) => ({
  id: spec.id,
  title: spec.label,
  placement: 'center' as const,
  kind: 'workbench' as const,
  component: 'workbench-panels.ts',
}))

export const APP_PANEL_REGISTRY: readonly AppPanelSpec[] = [...SHELL_PANELS, ...BOARD_PANELS, ...WORKBENCH_PANEL_SPECS]

export const APP_PANEL_IDS: readonly string[] = APP_PANEL_REGISTRY.map((p) => p.id)

const BY_ID = new Map<string, AppPanelSpec>(APP_PANEL_REGISTRY.map((p) => [p.id, p]))

export function getAppPanel(id: string): AppPanelSpec | undefined {
  return BY_ID.get(String(id || ''))
}

/** 校验板块登记表：编号重复 / 必填缺失 / 非法位置 / 非法最小尺寸 → 返回错误列表（空 = 合规） */
export function validateAppPanelRegistry(list: unknown): AppPanelRegistryIssue[] {
  const issues: AppPanelRegistryIssue[] = []
  if (!Array.isArray(list)) {
    issues.push({ index: -1, reason: 'missing-id', message: '登记表必须是数组' })
    return issues
  }
  const seen = new Map<string, number>()
  list.forEach((raw, index) => {
    const item = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
    const id = typeof item.id === 'string' ? item.id.trim() : ''
    if (!id) {
      issues.push({ index, field: 'id', reason: 'missing-id', message: `第 ${index} 条缺少编号 id` })
    } else if (seen.has(id)) {
      issues.push({ index, id, field: 'id', reason: 'duplicate-id', message: `编号重复：${id}（首次出现在第 ${seen.get(id)} 条）` })
    } else {
      seen.set(id, index)
    }
    const title = typeof item.title === 'string' ? item.title.trim() : ''
    if (!title) issues.push({ index, id, field: 'title', reason: 'missing-title', message: `${id || `第 ${index} 条`} 缺少标题 title` })
    if (item.placement === undefined || item.placement === null || item.placement === '') {
      issues.push({ index, id, field: 'placement', reason: 'missing-placement', message: `${id || `第 ${index} 条`} 缺少位置 placement` })
    } else if (!APP_PLACEMENTS.includes(item.placement as AppPanelPlacement)) {
      issues.push({ index, id, field: 'placement', reason: 'invalid-placement', message: `${id || `第 ${index} 条`} 位置非法：${String(item.placement)}` })
    }
    const kind = typeof item.kind === 'string' ? item.kind.trim() : ''
    if (!kind) issues.push({ index, id, field: 'kind', reason: 'missing-kind', message: `${id || `第 ${index} 条`} 缺少类别 kind` })
    for (const field of ['minWidth', 'minHeight'] as const) {
      const v = item[field]
      if (v !== undefined && v !== null && (typeof v !== 'number' || !Number.isFinite(v) || v <= 0)) {
        issues.push({ index, id, field, reason: 'invalid-min-size', message: `${id || `第 ${index} 条`} ${field} 必须为正数：${String(v)}` })
      }
    }
  })
  return issues
}
