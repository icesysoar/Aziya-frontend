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

export type WorkbenchPanelId = 'workbench.sourceControl' | 'workbench.editor' | 'workbench.agentChat' | 'workbench.explorer' | 'workbench.terminal' | 'workbench.taskList' | 'workbench.context' | 'workbench.review' | 'workbench.engine'

export type WorkbenchPanelState = 'loading' | 'ready' | 'empty' | 'error'

/** 顶部视图切换（源代码管理 / 资源管理器 / 任务…） */
export interface WorkbenchViewTab {
  id: string
  label: string
  icon?: string
  badge?: string | number
  active?: boolean
}

/** 下拉浮层里的单个选项（SCM 切换分支等）：壳画列表/高亮，选中回传 id */
export interface WorkbenchMenuItem {
  id: string
  label: string
  title?: string
  icon?: string
  active?: boolean
  disabled?: boolean
  /** 键帽/右侧提示（编辑器菜单快捷键等） */
  shortcut?: string
  /** 分隔线（label/id 可留空） */
  separator?: boolean
  /** 二级子菜单（原版 SCM 菜单的「分支 / 远程 / 储存…」） */
  children?: WorkbenchMenuItem[]
}

/** 通用动作：壳负责按钮外观（primary/danger/disabled/active），包只收回调 id */
export interface WorkbenchAction {
  id: string
  label?: string
  icon?: string
  title?: string
  /** 键帽提示（编辑器空态等，如 `Ctrl+U`），壳画成键帽，包不写 kbd HTML */
  shortcut?: string
  /** 菜单项分隔线（原生 details 菜单） */
  separator?: boolean
  primary?: boolean
  danger?: boolean
  disabled?: boolean
  active?: boolean
  /** 原生 details 菜单项：壳画浮层，包只给语义动作；图形工具条的「筛选 / 更多」用 */
  menu?: WorkbenchAction[]
  /** 下拉浮层（编辑器「更多操作」等）：与 items 同义，供 headerTools icons 变体渲染 real 菜单 */
  items?: WorkbenchMenuItem[]
  onSelectItem?: (id: string) => void
}

export interface WorkbenchBranch {
  name: string
  state?: 'clean' | 'changes' | 'conflict' | 'detached'
  ahead?: number
  behind?: number
}

/** 轻量提示条：文本 + 可选展开详情（如截断提示、诊断信息） */
export interface WorkbenchNotice {
  kind?: 'info' | 'warning' | 'error'
  text: string
  details?: string
}

export type SourceControlFileStatus = 'M' | 'A' | 'D' | 'R' | '?' | 'C' | 'U'

export interface SourceControlItem {
  id: string
  /** 相对工作区路径（展示用，壳做省略） */
  path: string
  name?: string
  status?: SourceControlFileStatus
  icon?: string
  active?: boolean
  /** 行类型：默认 file；dir=目录（可展开，用 expanded/count）；plain=纯文本行（无图标/无状态列） */
  kind?: 'file' | 'dir' | 'plain'
  /** 缩进层级（树形行） */
  depth?: number
  expanded?: boolean
  count?: number
  /** 行内动作按钮（+ 暂存 / − 取消暂存…），壳画成小按钮，点击回传 (itemId, actionId) */
  actions?: WorkbenchAction[]
}

export interface SourceControlGroup {
  /** 顶层「更改」行已承担分组标题时，内部工作区组仅渲染文件行，不再重复标题 */
  headless?: boolean
  id: string
  label: string
  count?: number
  expanded?: boolean
  items: SourceControlItem[]
  /** 组头右侧动作（如「全部暂存」） */
  actions?: WorkbenchAction[]
}

export interface SourceControlCommitBox {
  value?: string
  /** 不传时壳按分支名拼「提交变更内容(Ctrl+Enter 在“main”提交)」 */
  placeholder?: string
  disabled?: boolean
  busy?: boolean
  /** 原版两态：有上游=提交（✓ + Ctrl+Enter 键帽）；无上游=发布 Branch（云上传字形）。默认 commit */
  mode?: 'commit' | 'publish'
  /** 发布态主按钮文案（默认「发布 Branch」） */
  publishLabel?: string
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
  /** 多行提交框（textarea；默认单行 input） */
  multiline?: boolean
  /** 提交按钮禁用（与 disabled/busy 叠加） */
  submitDisabled?: boolean
}

export interface SourceControlGraphRef {
  id: string
  label: string
  /** 语义种类：本地分支/HEAD/标签/远程引用/基准引用（壳决定配色，不收色值） */
  kind?: 'branch' | 'head' | 'tag' | 'remote' | 'base'
}

export interface SourceControlGraphFile {
  id: string
  path: string
  name?: string
  /** 原版 resourceLabel.setFile 的 description：文件所在目录 */
  dir?: string
  status?: SourceControlFileStatus
  icon?: string
}

/** 原版 history-item-hover 的 markdown 卡片内容（作者/时间/正文/文件统计/引用/hash） */
export interface SourceControlGraphHover {
  author?: string
  date?: string
  subject?: string
  body?: string[]
  files?: string
  refs?: Array<string | { label: string; kind?: 'branch' | 'head' | 'tag' | 'remote' | 'base' }>
  hash?: string
}

export interface SourceControlGraphEntry {
  id: string
  subject: string
  /** 提交作者：原版图形行尾内联显示（长标题截断时同时被裁掉） */
  author?: string
  /** 当前选中/悬停行（原版浅灰底） */
  active?: boolean
  /** 点提交行展开改动文件（原版 history item tree） */
  expanded?: boolean
  /** 展开后的文件行 */
  files?: SourceControlGraphFile[]
  /** 悬停内容卡片；不给则由 onHoverEntry 回调由包侧装载 */
  hover?: SourceControlGraphHover
  /** 头节点：圆环大点 */
  head?: boolean
  /** 条目右侧小图标（如 file-check） */
  icon?: string
  /** 行尾分支/标记（蓝色胶囊，如 main） */
  refs?: SourceControlGraphRef[]
  /** 节点语义色：primary 头节点 / success main / warning 其它 ref / muted 无 ref */
  tone?: 'primary' | 'success' | 'warning' | 'muted'
}

export interface SourceControlGraph {
  title?: string
  /** 区头折叠态 / 折叠回调（原版视图区头可点） */
  collapsed?: boolean
  onToggle?: () => void
  toolbar?: WorkbenchAction[]
  onToolbarAction?: (id: string) => void
  entries?: SourceControlGraphEntry[]
  onSelectEntry?: (id: string) => void
  /** 点提交行触发展开/收起（原版树形 twistie）；不给时退化为 onSelectEntry */
  onToggleEntry?: (id: string) => void
  /** 鼠标经过提交行：包侧异步装载 hover 卡片所需内容 */
  onHoverEntry?: (id: string) => void
  /** 点展开后的改动文件行：打开该提交下该文件的 diff */
  onSelectFile?: (entryId: string, fileId: string) => void
}

/** 顶层「更改」整段（提交框 + 分组）折叠；原版 SCM provider 行 */
export interface SourceControlChangesSection {
  collapsed?: boolean
  onToggle?: () => void
  /** 顶层视图开关关闭时隐藏整个「更改」区（标题行 + 提交框 + 变更列表） */
  hidden?: boolean
  /** 「更改」行右侧快捷动作（图标按钮或带菜单） */
  toolbar?: WorkbenchAction[]
  toolbarStyle?: 'icons' | 'more'
  onToolbarAction?: (id: string) => void
}

export interface SourceControlReview {
  /** 默认「智能体审查」 */
  label?: string
  collapsed?: boolean
  onToggle?: () => void
  /** 分支对比条（当前分支 → 对比分支，原版在区块顶部） */
  compare?: { from?: { label?: string; title?: string }; to?: { label?: string; title?: string } }
  /**
   * 主触发按钮（原版「总结并审查」分裂按钮）：主段点击 onTrigger；
   * ▾ 段点击 onMenu（包切换任务文案后重新渲染，如 总结并审查/审查/总结）。
   */
  prompt?: {
    label: string
    title?: string
    busy?: boolean
    onTrigger?: () => void
    onMenu?: () => void
    /** 审查任务菜单项（总结并审查/审查/总结等）：提供后 ▾ 展开菜单直选，旧 onMenu 仅作兼容回落 */
    items?: Array<{ id: string; label: string; title?: string; active?: boolean; disabled?: boolean }>
    onSelect?: (id: string) => void
  }
  /** 触发后的一行状态说明（如「请求已填入聊天输入区」） */
  description?: string
  /** 改动总结块：总结文本 + 可点文件行（原版 summary 文件行样式） */
  summary?: {
    text?: string
    files?: Array<{ id: string; label: string; title?: string }>
    onFile?: (id: string) => void
  }
  /** 智能体审查运行态：idle/running/done/empty/error */
  status?: 'idle' | 'running' | 'done' | 'empty' | 'error'
  /** 运行中状态文案（如「智能体正在审查您的变更以查找问题...」） */
  progress?: string
  /** 审查发现的问题列表（原版「问题」分组）：逐条修复/忽略 */
  issues?: Array<{
    id: string
    file?: string
    line?: number
    severity?: string
    message: string
    status?: 'open' | 'fixing' | 'fixed' | 'dismissed'
  }>
  /** 问题汇总文案（如「发现 2 个潜在问题」/「未发现问题」） */
  issuesSummary?: string
  /** 审查失败文案（原版「智能体审查失败。请稍后再试。」） */
  error?: string
  /** 模型生成的摘要文本（原版「摘要」块） */
  summaryText?: string
  onFixIssue?: (id: string) => void
  onDismissIssue?: (id: string) => void
  onDismissAll?: () => void
  onFixAll?: () => void
  onRerun?: () => void
  onClearSummary?: () => void
  onCopyFeedback?: () => void
}

/** 面板通用空态：统一 title/hint/actions；text 是资源管理器/终端的单行文字空态 */
export interface WorkbenchEmpty {
  title?: string
  hint?: string
  icon?: string
  actions?: WorkbenchAction[]
  text?: string
}

/** 面板通用状态尾巴（五类面板共用） */
export interface WorkbenchPanelStateProps {
  state?: WorkbenchPanelState
  /** state='error' 时的错误文本 */
  error?: string
  /** state='loading' 时可选文案 */
  loadingText?: string
  /** state='empty' 或没有内容可渲染时的空态（actions 仅在编辑器的空态入口使用） */
  empty?: WorkbenchEmpty
  /** 轻量提示条（不改变就绪态；如文件截断告警、仓库缺失诊断） */
  notice?: WorkbenchNotice
}

export interface SourceControlParams extends WorkbenchPanelStateProps {
  /** 面板题头（默认「源代码管理」） */
  title?: string
  views?: WorkbenchViewTab[]
  activeView?: string
  onSelectView?: (id: string) => void
  branch?: WorkbenchBranch
  /** 题头工具条动作（刷新 / 发布 / … 更多等） */
  toolbar?: WorkbenchAction[]
  /** icons=逐枚图标（旧版）；more=只显一枚「…」，动作收进弹出菜单（原版 SCM） */
  toolbarStyle?: 'icons' | 'more'
  onToolbarAction?: (id: string) => void
  commit?: SourceControlCommitBox
  /** 顶层更改区（提交框 + 文件分组）的可折叠头 */
  changes?: SourceControlChangesSection
  groups?: SourceControlGroup[]
  onSelectItem?: (id: string) => void
  /** 点目录行（id 由包给出，通常为 `dir:<path>`） */
  onToggleItem?: (id: string) => void
  onToggleGroup?: (id: string) => void
  /** 分组头动作回调 */
  onGroupAction?: (groupId: string, actionId: string) => void
  /** 文件行动作回调（暂存/取消暂存…） */
  onItemAction?: (itemId: string, actionId: string) => void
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
  /** 可编辑：壳渲染高亮层 + 透明 textarea 叠层，输入回调回传整段文本 */
  editable?: boolean
  /** 当前光标所在行（高亮行号） */
  currentLine?: number
  onInput?: (value: string) => void
  /** 光标移动回调（壳自己从 textarea 算行/列并回传） */
  onCaret?: (pos: { line: number; col: number }) => void
  /** 选区回调（textarea select/mouseup/keyup）：起止行/列 + 选中原文；起=止表示折叠选区 */
  onSelection?: (sel: { startLine: number; startCol: number; endLine: number; endCol: number; text: string }) => void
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

export interface EditorDiffFile {
  id?: string
  file?: string
  lines: EditorDiffLine[]
}

export interface EditorDiffDoc {
  kind: 'diff'
  /** 单文件时的文件路径 */
  file?: string
  /** 单文件行（与 files 二选一） */
  lines?: EditorDiffLine[]
  /** 多文件 diff（如「全部改动」） */
  files?: EditorDiffFile[]
}

export type EditorDocument = EditorCodeDoc | EditorMarkdownDoc | EditorDiffDoc

export interface EditorParams extends WorkbenchPanelStateProps {
  title?: string
  /** 标题旁状态文本（如 未保存 / 已保存） */
  meta?: string
  tabs?: EditorTab[]
  activeTab?: string
  onSelectTab?: (id: string) => void
  onCloseTab?: (id: string) => void
  /** 面包屑（如 项目 / src / app.ts） */
  crumbs?: string[]
  /** 路径输入行（输入后回车/点按钮重新读取） */
  pathInput?: { value?: string; placeholder?: string; disabled?: boolean; onInput?: (value: string) => void; onSubmit?: () => void }
  /** 右侧工具条（预览 / 只读 …） */
  toolbar?: WorkbenchAction[]
  onToolbarAction?: (id: string) => void
  document?: EditorDocument | null
  /** 底部状态栏条目（如 行/列、编码、语言、分支） */
  statusbar?: Array<{ id?: string; text: string; tone?: 'muted' | 'dirty' | 'warn' | 'accent' | 'end' }>
  /** Ctrl/Cmd+S 保存快捷键回调（壳在面板根上监听并阻止默认行为） */
  onSaveShortcut?: () => void
  /** 空态动作（如“与 AI 对话 / Editor 内 AI 编码”） */
  onEmptyAction?: (id: string) => void
}

/* ── contract-10 新增官方面板：agentChat / explorer / terminal ──────────────
 * 仍是同一条家法：包只做业务数据与回调，头部图标组、消息操作条、参考内容/规则、
 * 排队提醒、composer、文件树与终端输出的全部 DOM / 样式由壳给出。 */

export interface ChatChip { id: string; label: string; title?: string }
export interface ChatToolCall {
  id: string
  name?: string
  title?: string
  summary?: string
  /** bash/run command：原版命令卡显示真实命令文本 */
  command?: string
  status?: 'running' | 'success' | 'failed'
  duration?: number
  args?: unknown
  output?: string
  error?: string
  expanded?: boolean
  actions?: WorkbenchAction[]
}
export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content?: string
  markdown?: boolean
  contexts?: ChatChip[]
  model?: string
  status?: 'running' | 'success' | 'stopped' | 'error'
  time?: string
  thinking?: string
  thinkingOpen?: boolean
  progress?: { phase?: string; label: string; round?: number }
  /** 任务耗时（秒）：完成后壳显示原版「任务耗时 Xs」折叠条 */
  workedFor?: number
  /** 原版 latest-assistant-bar 右侧状态：任务完成 / 手动终止输出 / 异常打断 */
  turnStatus?: string
  tools?: ChatToolCall[]
  /** 工具步骤组是否展开（原版默认折叠，运行中或有失败时展开） */
  toolsOpen?: boolean
  /** 原版工具活动汇总文案（如「读取 1 个文件；执行 1 条命令」），不传则壳按次数兜底 */
  toolsSummary?: string
  error?: string
  actions?: WorkbenchAction[]
  /** 原版「N 个文件已更改」卡片：包已给真实 git 统计，壳只负责渲染与回调 */
  changes?: {
    count: number
    additions?: number
    deletions?: number
    files?: Array<{ id: string; path: string }>
    expanded?: boolean
  }
  /** footer 右端元信息：小图标 + label + 竖线 + 圆环进度 + 百分比（真实变更进度，由包侧计算） */
  meta?: { label?: string; percent?: number }
  /** 可选消耗展示：位于操作图标与 meta 之间，渲染「消耗 ✦ xx.xx」，无字段不渲染 */
  consumption?: { label?: string; value?: number }
  /** 原版底部统计：目标耗时（秒），渲染「目标耗时1h1m25s」 */
  goalElapsed?: number
}
export interface ChatSuggestion { id: string; title: string; detail?: string }
export interface AgentChatWelcome {
  eyebrow?: string
  title: string
  description?: string
  suggestions?: ChatSuggestion[]
}
/** 子菜单列表项（＋菜单子面板）：图标 + 名称 + 描述（最多 2 行） */
export interface ComposerSubmenuItem {
  id: string
  label: string
  description?: string
  icon?: string
  active?: boolean
  disabled?: boolean
}
/** 子菜单底部入口（管理技能 / 探索更多技能 等） */
export interface ComposerSubmenuFooterItem {
  id: string
  label: string
  icon?: string
}
/** composer 二级面板：可搜索列表 + 空态 + 底部入口；点叶子回 onMenuSelect(id) */
export interface ComposerSubmenu {
  searchable?: boolean
  searchPlaceholder?: string
  maxHeight?: number
  items: ComposerSubmenuItem[]
  emptyText?: string
  emptyDescription?: string
  footer?: ComposerSubmenuFooterItem[]
}
/** composer 菜单项：缺省叶子动作；separator:true 画分隔线；带 submenu（或 kind:'submenu'）打开二级面板 */
export interface ComposerMenuItem {
  id: string
  label: string
  /** 菜单项第二行灰色小字（助手描述/模型提供方说明等）；浮层里 label 下方 12px 灰字展示 */
  description?: string
  icon?: string
  active?: boolean
  disabled?: boolean
  /** 分组分隔线：只画 1px 线，不参与点击 */
  separator?: boolean
  /** 形态：action 叶子直接点击；submenu 打开二级面板（缺省看有无 submenu） */
  kind?: 'action' | 'submenu'
  /** 模型浮窗语义：auto 特殊置顶项 / model 分组模型项 / manage 底部管理入口 */
  variant?: 'auto' | 'model' | 'manage'
  /** 模型所属提供方分组名 / 提供方 id / 模型名 / 上下文窗口 token */
  group?: string
  provider?: string
  model?: string
  context?: number
  /** 子菜单呈现形态（包侧可传 tree；壳保留语义字段） */
  presentation?: 'tree'
  /** 二级面板数据（kind='submenu' 或带此字段即视为父项） */
  submenu?: ComposerSubmenu
}
/** composer 输入建议项（输入 / 或 /skill 时由壳渲染候选列表，纯业务数据） */
export interface ComposerSuggestion {
  id: string
  label: string
  description?: string
  kind?: 'command' | 'skill' | 'action' | 'plugin'
  active?: boolean
  /** 原版 slash 菜单分组：最近使用/动作/命令/插件/技能 */
  group?: string
  groupLabel?: string
  icon?: string
  badge?: string
  footer?: boolean
}
/** 原版 slash 参数表单字段（插件 JSON Schema / ralph-loop 最大次数 / skill 任务要求） */
export interface ComposerSlashParameter {
  name: string
  label?: string
  description?: string
  placeholder?: string
  value?: string
  required?: boolean
}
/** 原版 slash 参数副框（选中 /plan /spec /ralph-loop /goal /插件 后挂在输入框内） */
export interface ComposerSlash {
  command: string
  label?: string
  icon?: string
  kind?: 'action' | 'command' | 'plugin'
  description?: string
  documentation?: string
  warning?: string
  title?: string
  parameters?: ComposerSlashParameter[]
  onParamInput?: (name: string, value: string) => void
  onRemove?: () => void
}
export interface AgentChatStatusItem {
  id: string
  icon?: string
  label: string
  title?: string
  active?: boolean
  disabled?: boolean
  onClick?: () => void
}
export interface AgentChatComposer {
  value?: string
  placeholder?: string
  disabled?: boolean
  contexts?: ChatChip[]
  /** 权限触发按钮：icon 按当前档位传 approvalManual/approvalAuto/approvalFullAccess/settings（缺省 shield）；menuTitle 是下拉顶部标题行 */
  autoApprove?: { label?: string; icon?: string; iconAfter?: string; menuTitle?: string; menuMoreLabel?: string; onMenuMore?: () => void; active?: boolean; onToggle?: () => void; menu?: ComposerMenuItem[]; onMenuSelect?: (id: string) => void; hidden?: boolean }
  agent?: { label: string; iconAfter?: string; onSelect?: () => void; menu?: ComposerMenuItem[]; onMenuSelect?: (id: string) => void; hidden?: boolean }
  model?: { label: string; icon?: string; onSelect?: () => void; menu?: ComposerMenuItem[]; onMenuSelect?: (id: string) => void; hidden?: boolean }
  microphone?: { icon?: string; title?: string; onClick?: () => void; hidden?: boolean }
  /** running=true 时 send 出 stop 方块；disabled 只受本对象 disabled 控制，不被 composer.disabled 屏蔽 */
  send?: { label?: string; disabled?: boolean; running?: boolean; onSend?: () => void; hidden?: boolean }
  /** 底行控件重排：合法 id 为 plus/autoApprove/agent/model/microphone/send；未列出的默认控件补在后面，未知 id 忽略 */
  order?: string[]
  /** 可选：右上角 ✦「优化输入」入口，包侧后续接「优化输入」 */
  enhance?: { title?: string; onClick?: () => void }
  onInput?: (value: string) => void
  onAttach?: () => void
  onMore?: () => void
  /** ＋更多 浮层：给菜单项时点开选择（onMenuSelect 回 id）；只给 onMore 则是普通按钮 */
  menu?: ComposerMenuItem[]
  onMenuSelect?: (id: string) => void
  /** 输入建议候选（斜杠命令/技能）：包按当前输入计算后传入，壳内联展示并回 onSuggestionSelect(id) */
  suggestions?: ComposerSuggestion[]
  onSuggestionSelect?: (id: string) => void
  /** 当前技能引用：输入框内 chip + 点击弹出说明/参数副框（原版 slash mention 1:1） */
  skill?: {
    name: string; description?: string; documentation?: string; title?: string
    parameters?: ComposerSlashParameter[]
    onParamInput?: (name: string, value: string) => void
    onRemove?: () => void
  }
  /** 当前激活的 slash 命令/插件：chip + 原版参数副框 */
  slash?: ComposerSlash
  /** 输入栏底部统计行（原版 token/上下文读数） */
  footer?: string
}

export interface AgentChatTaskItem {
  id: string
  text: string
  done?: boolean
  active?: boolean
}
export interface AgentChatTaskFile {
  id: string
  path: string
}
/** 原版任务中心（tasks hub）：目标 / 任务进度 / 修改的文件，挂在输入框上方 */
export interface AgentChatTaskHub {
  done: number
  total: number
  running?: boolean
  reviewPending?: boolean
  reviewLabel?: string
  /** 原版文件审查标题：N 个文件待审查 */
  reviewCountLabel?: string
  goal?: string
  goalStatus?: 'active' | 'paused' | 'complete' | string
  goalExplicit?: boolean
  onEditGoal?: () => void
  onPauseGoal?: () => void
  onDeleteGoal?: () => void
  tasks?: AgentChatTaskItem[]
  files?: AgentChatTaskFile[]
  expanded?: boolean
  activeTab?: 'goal' | 'tasks' | 'files'
  busy?: boolean
  confirmLabel?: string
  discardLabel?: string
  keepLabel?: string
  onToggle?: () => void
  onTab?: (tab: 'goal' | 'tasks' | 'files') => void
  onOpenFile?: (id: string) => void
  onConfirm?: () => void
  onDiscard?: () => void
  onKeep?: () => void
}
/** 对话轮次导航数据（DSH TurnNavigator 口径）：一条 = 一轮，点刻度跳到该轮 startId 消息 */
export interface ChatTimelineItem {
  /** 轮次号（从 1 起），刻度 aria-label / 预览兜底文案用 */
  turn: number
  id?: string
  /** 该轮锚定消息 id（对应消息行 data-message，点击跳到这里） */
  startId: string
  endId?: string
  startIndex?: number
  endIndex?: number
  /** 该轮用户句（最多 50 字），预览卡第一行 */
  prompt?: string
  /** 该轮最后一条助手回复（最多 120 字），预览卡第二行 */
  response?: string
  loaded?: boolean
  at?: string
  time?: string
}
/* H6 V24 通用零件契约：结构枚举归壳，业务预设名归包 */
export interface WorkbenchParts {
  brand?: string
  head?: 'default' | 'title' | 'tabs' | 'menu' | 'none'
  welcome?: 'hero' | 'compact' | 'ide' | 'none'
  composer?: 'card' | 'flat' | 'ide' | 'pill'
  actions?: 'inline' | 'vertical' | 'cards' | 'progress'
  empty?: 'center' | 'left' | 'hidden'
  density?: 'compact' | 'normal' | 'spacious'
  radius?: 'none' | 'sm' | 'md' | 'lg'
  nav?: boolean
  footer?: boolean
  barLabel?: string
}

export interface WorkbenchNavItem {
  id: string
  label: string
  icon?: string
  shortcut?: string
  onClick?: () => void
}

export interface WorkbenchTab {
  id: string
  label: string
  onClick?: () => void
}

export interface AgentChatParams extends WorkbenchPanelStateProps {
  title?: string
  /** 无欢迎卡、无消息时的空态文案 */
  emptyText?: string
  subtitle?: string
  badge?: string
  headerActions?: WorkbenchAction[]
  onHeaderAction?: (id: string) => void
  /** 标题栏「…」菜单（壳画浮层，包只给真动作） */
  headerMenu?: WorkbenchAction[]
  messages?: ChatMessage[]
  welcome?: AgentChatWelcome
  followups?: ChatSuggestion[]
  /** 推荐会话「添加到对话」：把推荐文案填入输入框而不发送 */
  onFollowupAddToChat?: (id: string, text: string) => void
  /** 右侧对话轮次导航（包传）：>=2 轮才显示，点刻度跳到该轮用户消息 */
  timeline?: ChatTimelineItem[]
  /** 原版任务中心：目标/任务/修改的文件 + 全部确认/撤销/保留 */
  taskHub?: AgentChatTaskHub
  /** 对话顶部状态条：撤销 / 审查 / 进度 / 目标 */
  statusBar?: AgentChatStatusItem[]
  /** 会话标识：切换会话时壳把消息区滚动到底并复位“回到最新” */
  scrollKey?: string
  rules?: { label?: string; chips?: ChatChip[] }
  /** 壳外观分支（结构/密度/圆角；颜色仍由壳 token 决定） */
  skin?: string
  /** 通用零件描述：槽头/欢迎/输入框/密度/圆角 */
  parts?: WorkbenchParts
  brand?: string
  tabs?: WorkbenchTab[]
  activeTab?: string
  onTab?: (id: string) => void
  composer?: AgentChatComposer
  ideShortcuts?: Array<{ label: string; shortcut?: string; description?: string }>
  onMessageAction?: (messageId: string, actionId: string) => void
  onToolToggle?: (messageId: string, toolId: string) => void
  onSuggestion?: (id: string, text: string) => void
}

export interface ExplorerTreeNode {
  id: string
  path: string
  name?: string
  kind?: 'file' | 'folder'
  depth?: number
  expanded?: boolean
  status?: string
  children?: ExplorerTreeNode[]
  actions?: WorkbenchAction[]
  /** 受控行内重命名：editing=true 时壳画输入框（Enter 提交 / Esc 取消），非法名用 editError 行内提示 */
  editing?: boolean
  editValue?: string
  editError?: string
  onEditStart?: () => void
  onEditInput?: (value: string) => void
  onEditCommit?: (value: string) => void
  onEditCancel?: () => void
}
export interface ExplorerParams extends WorkbenchPanelStateProps {
  title?: string
  toolbar?: WorkbenchAction[]
  onToolbarAction?: (id: string) => void
  pathInput?: { value?: string; placeholder?: string; onInput?: (value: string) => void; onSubmit?: () => void }
  filter?: { value?: string; placeholder?: string; onInput?: (value: string) => void; onSubmit?: () => void }
  nodes?: ExplorerTreeNode[]
  onSelect?: (path: string) => void
  onToggle?: (path: string) => void
  onNodeAction?: (path: string, actionId: string) => void
}

export interface TerminalLine { id: string; text: string; kind?: 'echo' | 'output' | 'error' }
export interface TerminalParams extends WorkbenchPanelStateProps {
  title?: string
  subtitle?: string
  toolbar?: WorkbenchAction[]
  onToolbarAction?: (id: string) => void
  pathInput?: { value?: string; placeholder?: string; onInput?: (value: string) => void }
  lines?: TerminalLine[]
  output?: string
  error?: string
  command?: { value?: string; placeholder?: string; disabled?: boolean; onInput?: (value: string) => void; onSubmit?: () => void; onKeydown?: (event: KeyboardEvent) => void }
  /** 输出区选区回调：壳监听 selectionchange/mouseup，命中输出区回传所选纯文本，清空回传 '' */
  onSelection?: (text: string) => void
}

/* ── contract-12 收编面板：taskList / context / review / engine ──────────────
 * 这四型此前由 trae-workflow 包内自绘（命令式 Vue 组件）。收编后包只给纯数据+回调，
 * DOM/骨架/CSS/图标全部归壳。禁止传外观键（WORKBENCH_FORBIDDEN_PARAM_KEYS 全量体检）。
 */
export interface TaskListSession {
  id: string
  title?: string
  preview?: string
  active?: boolean
  running?: boolean
  onSelect?: () => void
  onRename?: () => void
  onRemove?: () => void
  /** 受控行内重命名（同 explorer）：editing=true 壳画输入框，Enter 提交 / Esc 取消，editError 行内提示 */
  editing?: boolean
  editValue?: string
  editError?: string
  onEditStart?: () => void
  onEditInput?: (value: string) => void
  onEditCommit?: (value: string) => void
  onEditCancel?: () => void
}
export interface TaskListProject {
  key: string
  name?: string
  cwd?: string
  collapsed?: boolean
  sessions?: TaskListSession[]
  onToggle?: () => void
}
export interface TaskListBlueprint {
  goal?: string
  steps?: Array<{ index: number | string; content?: string; status?: string; done?: boolean }>
  outputs?: Array<{ path: string; label?: string; onOpen?: () => void }>
  tools?: Array<{ name: string; count: number }>
  meta?: string[]
  collapsed?: boolean
  onToggleCollapse?: () => void
}
export interface TaskListParams extends WorkbenchPanelStateProps {
  title?: string
  view?: 'tasks' | 'blueprint'
  onSelectView?: (view: 'tasks' | 'blueprint') => void
  newLabel?: string
  onNew?: () => void
  search?: { value?: string; placeholder?: string; shortcut?: string; onInput?: (value: string) => void }
  projects?: TaskListProject[]
  blueprint?: TaskListBlueprint
  toolbar?: WorkbenchAction[]
  onToolbarAction?: (id: string) => void
  workspace?: { label?: string; onOpen?: () => void; onEdit?: () => void }
  agent?: { name?: string; running?: boolean; state?: string }
  emptyText?: string
  /** 壳外观分支（结构/密度/圆角；颜色仍由壳 token 决定） */
  skin?: string
  /** 通用零件描述：槽头/菜单/底部/密度/圆角 */
  parts?: WorkbenchParts
  brand?: string
  badge?: string
  nav?: WorkbenchNavItem[]
  footer?: WorkbenchNavItem[]
  tabs?: WorkbenchTab[]
  activeTab?: string
  onTab?: (id: string) => void
  barLabel?: string
}

export interface ContextFile {
  id: string
  rel?: string
  path?: string
  meta?: string
  onRemove?: () => void
}
export interface ContextTool {
  id?: string
  name?: string
  summary?: string
  status?: 'running' | 'failed' | 'success' | string
}
/** 快捷动作行（原版右侧栏「打开浏览器 / 查看文件夹 / 查看变更 / 打开终端 / 新建临时对话」）：壳画按钮，包只给数据+回调 */
export interface ContextQuickAction {
  id: string
  label?: string
  /** 图标名走壳图标词表（workbench-icons.ts），缺省 sparkle */
  icon?: string
  title?: string
  disabled?: boolean
  shortcut?: string
  onClick?: () => void
}
export interface ContextParams extends WorkbenchPanelStateProps {
  title?: string
  count?: number
  toolCount?: number
  add?: { value?: string; placeholder?: string; disabled?: boolean; onInput?: (value: string) => void; onSubmit?: () => void }
  clear?: { disabled?: boolean; onClick?: () => void }
  files?: ContextFile[]
  tools?: ContextTool[]
  runningCount?: number
  failedCount?: number
  /** 快捷动作行：壳渲染（骨架/图标/禁用态归壳），点击走 onClick 回调给包 */
  quickActions?: ContextQuickAction[]
  error?: string
  empty?: { title?: string; detail?: string }
  /** 壳外观分支（结构/密度/圆角；颜色仍由壳 token 决定） */
  skin?: string
  /** 通用零件描述：槽头/快捷动作/空态/密度/圆角 */
  parts?: WorkbenchParts
  brand?: string
  tabs?: WorkbenchTab[]
  activeTab?: string
  onTab?: (id: string) => void
  progress?: { label?: string; toolbar?: string[]; empty?: string }
}

export interface ReviewDiffFile {
  path: string
  isNew?: boolean
  binary?: boolean
  additions?: number
  deletions?: number
  hunks?: Array<{ header: string; lines: Array<{ type: string; oldNo?: number | null; newNo?: number | null; text?: string }> }>
}
export interface ReviewChange {
  id: string
  label?: string
  status?: string
  target?: string
  description?: string
  error?: string
  diff?: { loading?: boolean; error?: string; files?: ReviewDiffFile[] }
  diffOpen?: boolean
  onToggleDiff?: () => void
  onRestore?: () => void
}
export interface ReviewTurnChanges {
  label?: string
  files?: Array<{ path: string; onOpen?: () => void }>
  onViewAll?: () => void
  onAccept?: () => void
  onReject?: () => void
  busy?: boolean
}
export interface ReviewTimelineEvent {
  id: string
  kind?: string
  label?: string
  status?: string
  detail?: string
  error?: string
  at?: number | string
  duration?: number | null
}
export interface ReviewParams extends WorkbenchPanelStateProps {
  title?: string
  count?: number
  view?: 'changes' | 'timeline'
  onSelectView?: (view: 'changes' | 'timeline') => void
  note?: string
  turnChanges?: ReviewTurnChanges
  changes?: ReviewChange[]
  failures?: Array<{ id: string; label?: string; error?: string }>
  timeline?: ReviewTimelineEvent[]
  timelineIndex?: number
  playing?: boolean
  onStep?: (delta: number) => void
  onTogglePlay?: () => void
  onSelectEvent?: (index: number) => void
  empty?: { title?: string; detail?: string }
}

export interface EngineParams extends WorkbenchPanelStateProps {
  title?: string
  running?: boolean
  identity?: { label?: string; sub?: string }
  onRefresh?: () => void
  action?: { label?: string; kind?: 'run' | 'stop'; disabled?: boolean; onClick?: () => void }
  facts?: Array<{ label?: string; value?: string }>
  note?: string
}

/** 官方面板目录项：类型元数据（契约/测试/文档共用；渲染实现按 id 分派） */
export interface WorkbenchPanelSpec {
  id: WorkbenchPanelId
  label: string
  /** 该型允许的参数顶层键（锁死「不许传 class/style」的边界） */
  params: readonly string[]
  states: readonly WorkbenchPanelState[]
  /** 对应渲染函数名（workbench-panels.ts 导出对象上的键） */
  render: 'sourceControl' | 'editor' | 'agentChat' | 'explorer' | 'terminal' | 'taskList' | 'context' | 'review' | 'engine'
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
    params: ['title', 'views', 'activeView', 'onSelectView', 'branch', 'toolbar', 'toolbarStyle', 'onToolbarAction', 'commit', 'changes', 'groups', 'onSelectItem', 'onToggleItem', 'onToggleGroup', 'onGroupAction', 'onItemAction', 'review', 'graph', 'state', 'error', 'loadingText', 'empty', 'notice'],
    states: WORKBENCH_PANEL_STATES,
    render: 'sourceControl',
  },
  'workbench.editor': {
    id: 'workbench.editor',
    label: '工作台 · 代码编辑器面板',
    params: ['title', 'meta', 'tabs', 'activeTab', 'onSelectTab', 'onCloseTab', 'crumbs', 'pathInput', 'toolbar', 'onToolbarAction', 'document', 'statusbar', 'onSaveShortcut', 'onEmptyAction', 'state', 'error', 'loadingText', 'empty', 'notice'],
    states: WORKBENCH_PANEL_STATES,
    render: 'editor',
  },
  'workbench.agentChat': {
    id: 'workbench.agentChat',
    label: '工作台 · TRAE 对话面板',
    params: ['title', 'subtitle', 'badge', 'emptyText', 'headerActions', 'onHeaderAction', 'headerMenu', 'messages', 'welcome', 'followups', 'onFollowupAddToChat', 'timeline', 'taskHub', 'statusBar', 'scrollKey', 'rules', 'composer', 'onMessageAction', 'onToolToggle', 'onSuggestion', 'state', 'error', 'loadingText', 'empty', 'notice'],
    states: WORKBENCH_PANEL_STATES,
    render: 'agentChat',
  },
  'workbench.explorer': {
    id: 'workbench.explorer',
    label: '工作台 · 资源管理器面板',
    params: ['title', 'toolbar', 'onToolbarAction', 'pathInput', 'filter', 'nodes', 'empty', 'onSelect', 'onToggle', 'onNodeAction', 'state', 'error', 'loadingText', 'notice'],
    states: WORKBENCH_PANEL_STATES,
    render: 'explorer',
  },
  'workbench.terminal': {
    id: 'workbench.terminal',
    label: '工作台 · 终端面板',
    params: ['title', 'subtitle', 'toolbar', 'onToolbarAction', 'pathInput', 'lines', 'output', 'error', 'empty', 'command', 'state', 'loadingText', 'notice'],
    states: WORKBENCH_PANEL_STATES,
    render: 'terminal',
  },
  'workbench.taskList': {
    id: 'workbench.taskList',
    label: '工作台 · 任务列表面板',
    params: ['title', 'view', 'onSelectView', 'newLabel', 'onNew', 'search', 'projects', 'blueprint', 'toolbar', 'onToolbarAction', 'workspace', 'agent', 'emptyText', 'state', 'error', 'loadingText', 'notice'],
    states: WORKBENCH_PANEL_STATES,
    render: 'taskList',
  },
  'workbench.context': {
    id: 'workbench.context',
    label: '工作台 · 上下文面板',
    params: ['title', 'count', 'toolCount', 'add', 'clear', 'files', 'tools', 'runningCount', 'failedCount', 'quickActions', 'error', 'empty', 'state', 'loadingText', 'notice'],
    states: WORKBENCH_PANEL_STATES,
    render: 'context',
  },
  'workbench.review': {
    id: 'workbench.review',
    label: '工作台 · 执行与改动面板',
    params: ['title', 'count', 'view', 'onSelectView', 'note', 'turnChanges', 'changes', 'failures', 'timeline', 'timelineIndex', 'playing', 'onStep', 'onTogglePlay', 'onSelectEvent', 'empty', 'state', 'error', 'loadingText', 'notice'],
    states: WORKBENCH_PANEL_STATES,
    render: 'review',
  },
  'workbench.engine': {
    id: 'workbench.engine',
    label: '工作台 · Agent 引擎面板',
    params: ['title', 'running', 'identity', 'onRefresh', 'action', 'facts', 'note', 'state', 'error', 'loadingText', 'notice'],
    states: WORKBENCH_PANEL_STATES,
    render: 'engine',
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
