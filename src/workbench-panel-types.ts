/**
 * workbench-panel-types.ts —— Agent 工作台「面板参数类型」的官方面（壳唯一真相源）
 * ============================================================================
 * 为什么要有这一格：节点参数控件目录（UI_TYPES）只覆盖表单控件（文本/下拉/数值/开关…），
 * 没有“面板骨架”这一级，于是 Agent 工作台这类节点只能在包里自绘 DOM + 注入巨量 CSS
 * （trae-workflow：335 个私有类、23 个私有变量、422 处样式引用 → 闸 DS-03 判红 23 条）。
 * 本目录是包作者可选的**官方面板类型**：包只传业务数据/状态/动作，骨架与样式归壳。
 *
 * 三层家法（与控件目录 UI_TYPES、图标目录同一套）：
 *   ① 官方面板目录（本文件）——壳维护，包只选用，渲染函数在 workbench-panels.ts；
 *   ② 临时面板注册（后续，照 registerWidget 的形状：词必须带 `<包id>.` 前缀，够数审核升级）；
 *   ③ 契约词表（PACKAGE-CONTRACT.md）——写包的人看得到。
 *
 * 字段宪法（与 SPEC.md 一致）：
 *   · 参数只放业务数据 / 语义枚举 / 回调；**不放** class / style / 颜色 / 尺寸 / 任意 HTML 插槽；
 *   · 统一状态 `WorkbenchPanelState`；统一动作 `WorkbenchAction`（id + label/icon，壳画按钮，回调给包）；
 *   · 明暗 / 高对比 / 色盲主题、密度、间距由壳的 `--an-*` token 与 workbench-panels.css 决定。
 */

export type WorkbenchPanelId = 'workbench.sourceControl' | 'workbench.editor'

export type WorkbenchPanelState = 'loading' | 'ready' | 'empty' | 'error'

/** 顶部视图切换（源代码管理 / 资源管理器 / 任务…） */
export interface WorkbenchViewTab {
  id: string
  label: string
  icon?: string
  badge?: string | number
  active?: boolean
}

/** 通用动作：壳负责按钮外观（primary/danger/disabled/active），包只收回调 id */
export interface WorkbenchAction {
  id: string
  label?: string
  icon?: string
  title?: string
  /** 键帽提示（编辑器空态等，如 `Ctrl+U`），壳画成键帽，包不写 kbd HTML */
  shortcut?: string
  primary?: boolean
  danger?: boolean
  disabled?: boolean
  active?: boolean
}

export interface WorkbenchBranch {
  name: string
  state?: 'clean' | 'changes' | 'conflict' | 'detached'
  ahead?: number
  behind?: number
}

export type SourceControlFileStatus = 'M' | 'A' | 'D' | 'R' | '?' | 'C' | 'U'

export interface SourceControlItem {
  id: string
  /** 相对工作区路径（展示用，壳做省略） */
  path: string
  name?: string
  status?: SourceControlFileStatus
  icon?: string
  /** 行尾统计文本（如 "+8 -2"），纯文本，颜色由壳按 status 给 */
  stat?: string
  active?: boolean
}

export interface SourceControlGroup {
  id: string
  label: string
  count?: number
  expanded?: boolean
  items: SourceControlItem[]
}

export interface SourceControlCommitBox {
  value?: string
  /** 不传时壳按分支名拼「提交变更内容(Ctrl+Enter 在“main”提交)」 */
  placeholder?: string
  disabled?: boolean
  busy?: boolean
  /** 提交按钮主文案（默认「提交」） */
  submitLabel?: string
  /** 提交按钮快捷键提示（默认「Ctrl+Enter」；空串 = 不显示） */
  submitHint?: string
  /** 输入框右侧绿色星标按钮（AI 生成提交信息）；不给回调则不显示 */
  generateTitle?: string
  onGenerate?: () => void
  /** 右侧下拉/更多（提交选项）；不给回调则不显示对应段 */
  moreTitle?: string
  onMore?: () => void
  /** 输入变化回调（受控：包把值写回后重新调本渲染函数） */
  onInput?: (value: string) => void
  /** 回车/点提交按钮 */
  onSubmit?: () => void
}

export interface SourceControlGraphRef {
  id: string
  label: string
  /** 语义种类：分支/HEAD/标签（壳决定配色，不收色值） */
  kind?: 'branch' | 'head' | 'tag'
}

export interface SourceControlGraphEntry {
  id: string
  subject: string
  /** 当前选中/悬停行（原版浅灰底） */
  active?: boolean
  /** 头节点：圆环大点 */
  head?: boolean
  /** 条目右侧小图标（如 file-check） */
  icon?: string
  /** 行尾分支/标记（蓝色胶囊，如 main） */
  refs?: SourceControlGraphRef[]
}

export interface SourceControlGraph {
  title?: string
  /** 工具栏里的下拉文案（原版「自动」） */
  autoLabel?: string
  toolbar?: WorkbenchAction[]
  onToolbarAction?: (id: string) => void
  entries?: SourceControlGraphEntry[]
  onSelectEntry?: (id: string) => void
}

export interface SourceControlReview {
  /** 默认「智能体审查」 */
  label?: string
  collapsed?: boolean
  onToggle?: () => void
  /** 折叠态右侧摘要文案（可选） */
  hint?: string
}

/** 面板通用状态尾巴（四类面板共用） */
export interface WorkbenchPanelStateProps {
  state?: WorkbenchPanelState
  /** state='error' 时的错误文本 */
  error?: string
  /** state='loading' 时可选文案 */
  loadingText?: string
  /** state='empty' 或没有内容可渲染时的空态（actions 仅在编辑器的空态入口使用） */
  empty?: { title?: string; hint?: string; icon?: string; actions?: WorkbenchAction[] }
}

export interface SourceControlParams extends WorkbenchPanelStateProps {
  /** 面板题头（默认「源代码管理」） */
  title?: string
  /** 顶部更改区标题（默认「更改」） */
  heading?: string
  views?: WorkbenchViewTab[]
  activeView?: string
  onSelectView?: (id: string) => void
  branch?: WorkbenchBranch
  /** 题头工具条动作（... 更多等） */
  toolbar?: WorkbenchAction[]
  onToolbarAction?: (id: string) => void
  commit?: SourceControlCommitBox
  groups?: SourceControlGroup[]
  onSelectItem?: (id: string) => void
  onToggleGroup?: (id: string) => void
  review?: SourceControlReview
  graph?: SourceControlGraph
}

export type EditorTabKind = 'code' | 'markdown' | 'preview' | 'diff'

export interface EditorTab {
  id: string
  title: string
  icon?: string
  dirty?: boolean
  active?: boolean
  kind?: EditorTabKind
  /** 关闭按钮：给了 onCloseTab 才出现 */
  closable?: boolean
}

export interface EditorCodeDoc {
  kind: 'code'
  language?: string
  /** 文本或逐行数组都接受（壳统一切行） */
  lines: string[] | string
  startLine?: number
  readOnly?: boolean
}

export interface EditorMarkdownDoc {
  kind: 'markdown'
  source: string
}

export interface EditorDiffLine {
  kind: 'add' | 'del' | 'ctx' | 'hunk' | 'meta'
  text: string
  oldNo?: number | string
  newNo?: number | string
}

export interface EditorDiffDoc {
  kind: 'diff'
  file?: string
  lines: EditorDiffLine[]
}

export type EditorDocument = EditorCodeDoc | EditorMarkdownDoc | EditorDiffDoc

export interface EditorParams extends WorkbenchPanelStateProps {
  title?: string
  tabs?: EditorTab[]
  activeTab?: string
  onSelectTab?: (id: string) => void
  onCloseTab?: (id: string) => void
  /** 右侧工具条（预览 / 只读 …） */
  toolbar?: WorkbenchAction[]
  onToolbarAction?: (id: string) => void
  document?: EditorDocument | null
  /** 空态动作（如“与 AI 对话 / Editor 内 AI 编码”） */
  onEmptyAction?: (id: string) => void
}

/** 官方面板目录项：类型元数据（契约/测试/文档共用；渲染实现按 id 分派） */
export interface WorkbenchPanelSpec {
  id: WorkbenchPanelId
  label: string
  /** 该型允许的参数顶层键（锁死「不许传 class/style」的边界） */
  params: readonly string[]
  states: readonly WorkbenchPanelState[]
  /** 对应渲染函数名（workbench-panels.ts 导出对象上的键） */
  render: 'sourceControl' | 'editor'
}

export const WORKBENCH_PANEL_STATES: readonly WorkbenchPanelState[] = ['loading', 'ready', 'empty', 'error']

/**
 * 不许出现在参数任何一层（顶层或嵌套）的外观/注入键。
 * 面板骨架、颜色、尺寸、DOM 结构全部归壳：这些键传了也不生效，`auditWorkbenchParams` 会点名。
 */
export const WORKBENCH_FORBIDDEN_PARAM_KEYS: readonly string[] = [
  'class', 'className', 'style', 'css', 'cssText', 'html', 'innerHTML', 'outerHTML',
  'dangerouslySetInnerHTML', 'rawHtml', 'children', 'dom', 'vnode', 'template',
  'color', 'background', 'backgroundColor', 'fontSize', 'fontFamily', 'padding', 'margin', 'border', 'radius', 'shadow',
]

/** 未知状态归一：只认四态，其余回落 ready（不把任意字符串拼进 class）。 */
export function normalizeWorkbenchState(state: unknown): WorkbenchPanelState {
  return typeof state === 'string' && (WORKBENCH_PANEL_STATES as readonly string[]).includes(state)
    ? state as WorkbenchPanelState
    : 'ready'
}

const SOURCE_STATUSES: readonly SourceControlFileStatus[] = ['M', 'A', 'D', 'R', '?', 'C', 'U']

/** 文件状态归一：只认白名单，其余返回 null（不拼出未知 class / 徽标）。 */
export function normalizeSourceStatus(status: unknown): SourceControlFileStatus | null {
  return typeof status === 'string' && (SOURCE_STATUSES as readonly string[]).includes(status)
    ? status as SourceControlFileStatus
    : null
}

export const WORKBENCH_PANELS: Readonly<Record<WorkbenchPanelId, WorkbenchPanelSpec>> = {
  'workbench.sourceControl': {
    id: 'workbench.sourceControl',
    label: '工作台 · 源代码管理/资源管理器面板',
    params: ['title', 'heading', 'views', 'activeView', 'onSelectView', 'branch', 'toolbar', 'onToolbarAction', 'commit', 'groups', 'onSelectItem', 'onToggleGroup', 'review', 'graph', 'state', 'error', 'loadingText', 'empty'],
    states: WORKBENCH_PANEL_STATES,
    render: 'sourceControl',
  },
  'workbench.editor': {
    id: 'workbench.editor',
    label: '工作台 · 代码编辑器面板',
    params: ['title', 'tabs', 'activeTab', 'onSelectTab', 'onCloseTab', 'toolbar', 'onToolbarAction', 'document', 'onEmptyAction', 'state', 'error', 'loadingText', 'empty'],
    states: WORKBENCH_PANEL_STATES,
    render: 'editor',
  },
}

/**
 * 参数边界检查（给测试与将来闸用）：只允许目录里登记的顶层键。
 * 返回违规键名数组（空 = 合规）。绝不抛 —— 渲染层照常容错。
 */
export function illegalWorkbenchParams(type: WorkbenchPanelId, params: unknown): string[] {
  const spec = WORKBENCH_PANELS[type]
  if (!spec || !params || typeof params !== 'object') return []
  const allowed = new Set(spec.params)
  const forbidden = new Set(WORKBENCH_FORBIDDEN_PARAM_KEYS)
  return Object.keys(params as Record<string, unknown>).filter((key) => !allowed.has(key) || forbidden.has(key))
}

export interface WorkbenchParamIssue {
  /** 出错位置（如 `groups[0].items[1].style`、`document.className`） */
  path: string
  key: string
  reason: 'forbidden-visual' | 'unknown-param'
}

/**
 * 全量体检（顶层 + 嵌套）：① 顶层只能出现目录登记的键；② 任意一层不得出现外观/注入键。
 * 渲染函数本身从不展开未登记字段；本函数是显式点名器（测试/闸/文档同源），绝不抛。
 */
export function auditWorkbenchParams(type: WorkbenchPanelId, params: unknown): WorkbenchParamIssue[] {
  const spec = WORKBENCH_PANELS[type]
  if (!spec || !params || typeof params !== 'object' || Array.isArray(params)) return []
  const allowed = new Set(spec.params)
  const forbidden = new Set(WORKBENCH_FORBIDDEN_PARAM_KEYS)
  const issues: WorkbenchParamIssue[] = []
  const seen = new WeakSet<object>()

  const walk = (value: unknown, path: string, top: boolean): void => {
    if (!value || typeof value !== 'object') return
    if (seen.has(value)) return
    seen.add(value)
    if (Array.isArray(value)) {
      value.forEach((item, index) => walk(item, `${path}[${index}]`, false))
      return
    }
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
      const at = path ? `${path}.${key}` : key
      if (forbidden.has(key)) {
        issues.push({ path: at, key, reason: 'forbidden-visual' })
        continue // 整个子树都不认，不再往外观对象里继续点名
      }
      if (top && !allowed.has(key)) issues.push({ path: at, key, reason: 'unknown-param' })
      if (typeof child !== 'function') walk(child, at, false)
    }
  }
  walk(params, '', true)
  return issues
}
