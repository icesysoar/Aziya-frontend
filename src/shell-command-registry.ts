// shell-command-registry.ts — 壳层命令总表（唯一真相源）：每条命令登记作用域 + 键位声明 + 中文名
// 动作执行仍在组件内（handler 只是分发标识）；此文件只管「有哪些命令、绑了哪些键、命中返回什么」。

export type CommandScope = 'canvas' | 'global'

/** 单条键位声明（mod ctrl/single 与旧 KeymapEntry 同口径） */
export interface CommandKeyBinding {
  mod: 'ctrl' | 'single'
  key: string
  shift?: boolean
  /** Alt 修饰键（与 alt 不同：alt 是备用键名数组，altKey 是真按住了 Alt） */
  altKey?: boolean
  alt?: string[]
  byCode?: string
  preventDefault?: boolean
  stopPropagation?: boolean
}

/** 一条命令：id 即原 keymap 的 action 名，全局唯一 */
export interface ShellCommand {
  id: string
  label: string
  scope: CommandScope
  key: CommandKeyBinding
  /** 同一命令的额外键面（如 redo 的 Ctrl+Y） */
  extraKeys?: CommandKeyBinding[]
  handler: 'dispatch'
}

/** 派生出的旧 KEYMAP 形状（顺序敏感：先匹配的更优先） */
export interface CommandKeymapEntry {
  mod: 'ctrl' | 'single'
  key: string
  shift?: boolean
  altKey?: boolean
  alt?: string[]
  byCode?: string
  action: string
  pd?: boolean
  stop?: boolean
}

export interface ShortcutMatch {
  action: string
  preventDefault: boolean
  stopPropagation: boolean
}

export interface ShortcutEvent {
  key?: string
  code?: string
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  altKey?: boolean
  inInput?: boolean
  hasTextSelection?: boolean
}

const c = (key: string, extra: Partial<CommandKeyBinding> = {}): CommandKeyBinding => ({ mod: 'ctrl', key, ...extra })
const s = (key: string, extra: Partial<CommandKeyBinding> = {}): CommandKeyBinding => ({ mod: 'single', key, ...extra })

/** 命令总表（顺序与旧 KEYMAP 逐项一致；Ctrl+G 原重复登记已合并为一条） */
export const SHELL_COMMANDS: readonly ShellCommand[] = [
  { id: 'copy', label: '复制选中节点', scope: 'canvas', key: c('c', { preventDefault: true }), handler: 'dispatch' },
  { id: 'cut', label: '剪切选中节点（复制并移除，可跨蓝图容器粘到外面）', scope: 'canvas', key: c('x', { preventDefault: true }), handler: 'dispatch' },
  { id: 'paste', label: '粘贴节点（落在鼠标那一处）', scope: 'canvas', key: c('v', { preventDefault: true }), handler: 'dispatch' },
  { id: 'selectAll', label: '全选节点', scope: 'canvas', key: c('a', { preventDefault: true }), handler: 'dispatch' },
  { id: 'duplicate', label: '复制节点（原地）', scope: 'canvas', key: c('d', { preventDefault: true }), handler: 'dispatch' },
  { id: 'group', label: '打组（把选中的节点圈成分组框）', scope: 'canvas', key: s('g', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'undo', label: '撤销', scope: 'canvas', key: c('z', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'redo', label: '重做', scope: 'canvas', key: c('z', { shift: true, preventDefault: true }), extraKeys: [c('y', { preventDefault: true })], handler: 'dispatch' },
  { id: 'save', label: '保存工作流', scope: 'canvas', key: c('s', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'exportApi', label: '导出 API', scope: 'canvas', key: c('s', { shift: true, preventDefault: true }), handler: 'dispatch' },
  { id: 'load', label: '打开工作流', scope: 'canvas', key: c('o', { preventDefault: true }), handler: 'dispatch' },
  { id: 'run', label: '运行工作流', scope: 'canvas', key: c('enter', { preventDefault: true }), handler: 'dispatch' },
  { id: 'zoomIn', label: '放大', scope: 'canvas', key: c('=', { alt: ['+'], preventDefault: true }), handler: 'dispatch' },
  { id: 'zoomOut', label: '缩小', scope: 'canvas', key: c('-', { preventDefault: true }), handler: 'dispatch' },
  { id: 'zoomReset', label: '重置缩放', scope: 'canvas', key: c('0', { preventDefault: true }), handler: 'dispatch' },
  { id: 'exportWorkflow', label: '导出工作流文件', scope: 'canvas', key: c('e', { preventDefault: true }), handler: 'dispatch' },
  { id: 'fitView', label: '缩放到全览', scope: 'canvas', key: s('f', { shift: true, preventDefault: true }), handler: 'dispatch' },
  { id: 'clearCanvas', label: '清空画布', scope: 'canvas', key: c('delete', { preventDefault: true }), handler: 'dispatch' },
  { id: 'deleteSelected', label: '删除选中节点', scope: 'canvas', key: s('delete', { alt: ['backspace'] }), handler: 'dispatch' },
  { id: 'escape', label: '关闭面板 / 取消选中', scope: 'canvas', key: s('escape', { preventDefault: true, stopPropagation: true }), handler: 'dispatch' },
  { id: 'openTabMenu', label: '打开节点搜索菜单（Tab，Houdini 式）', scope: 'canvas', key: s('tab', { preventDefault: true, stopPropagation: true }), handler: 'dispatch' },
  { id: 'runToggle', label: '运行 / 停止切换', scope: 'canvas', key: s(' ', { byCode: 'Space', preventDefault: true }), handler: 'dispatch' },
  { id: 'fitViewSingle', label: '缩放到选中节点', scope: 'canvas', key: s('f', { shift: false }), handler: 'dispatch' },
  { id: 'toggleBypass', label: '忽略 / 取消忽略（Q，不执行，接线跨过）', scope: 'canvas', key: s('q', { shift: false, alt: ['m'] }), handler: 'dispatch' },
  { id: 'rotateInputConnections', label: '旋转输入连接（Shift+R，Houdini 式循环左移一格）', scope: 'canvas', key: s('r', { shift: true, preventDefault: true }), handler: 'dispatch' },
  { id: 'armWireCut', label: '剪线（按住 Y 拖过连线，Houdini 式）', scope: 'canvas', key: s('y', { preventDefault: true }), handler: 'dispatch' },
  { id: 'armWireJoin', label: '顺次连线（按住 J 划过多个节点，Houdini 式）', scope: 'canvas', key: s('j', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'toggleFlipH', label: '水平翻转', scope: 'canvas', key: s('h'), handler: 'dispatch' },
  { id: 'flipV', label: '垂直翻转', scope: 'canvas', key: s('v'), handler: 'dispatch' },
  { id: 'toggleWireValues', label: '显示 / 隐藏连线上的值（Shift+W）', scope: 'canvas', key: s('w', { shift: true }), handler: 'dispatch' },
  { id: 'zoomResetSingle', label: '重置缩放（单键）', scope: 'canvas', key: s('0'), handler: 'dispatch' },
  { id: 'queueActive', label: '队列：仅活动', scope: 'canvas', key: s('1', { shift: false }), handler: 'dispatch' },
  { id: 'queueFailed', label: '队列：仅失败', scope: 'canvas', key: s('3', { shift: false }), handler: 'dispatch' },
  { id: 'queueClose', label: '队列：关闭筛选', scope: 'canvas', key: s('4', { shift: false }), handler: 'dispatch' },
  // Houdini 21 h.pane.wsheet: L=Layout Selected / Shift+L=Layout All / A=Layout Mode / S=Select Mode
  { id: 'autoLayout', label: '自动布局（Shift+L，Houdini 式）', scope: 'canvas', key: s('l', { shift: true, preventDefault: true }), handler: 'dispatch' },
  { id: 'autoLayoutSelected', label: '排布选中节点（L，Houdini 式）', scope: 'canvas', key: s('l', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'armLayoutMode', label: '排版手势（按住 A 划方向，Shift 对齐 / Alt 分布，Houdini 式）', scope: 'canvas', key: s('a', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'armBoxSelect', label: '锁定框选（按住 S，Houdini 式）', scope: 'canvas', key: s('s', { shift: false, preventDefault: true }), handler: 'dispatch' },
  // Houdini 21 h.pane.wsheet: U=Jump Up / I=Jump down to child network
  { id: 'exitSubgraph', label: '返回上一层（U，Houdini 式）', scope: 'canvas', key: s('u', { preventDefault: true }), handler: 'dispatch' },
  { id: 'enterSubgraph', label: '进入选中子图（I，Houdini 式）', scope: 'canvas', key: s('i', { preventDefault: true }), handler: 'dispatch' },
  // Houdini 21 navigate.txt:67-76：Location history（Alt+←/→ 像浏览器前后走）与 Quick marks（` 回上一个视图，再按切回）
  { id: 'navHistoryBack', label: '网络位置后退（Alt+←，Houdini 式）', scope: 'canvas', key: s('arrowleft', { altKey: true, preventDefault: true }), handler: 'dispatch' },
  { id: 'navHistoryForward', label: '网络位置前进（Alt+→，Houdini 式）', scope: 'canvas', key: s('arrowright', { altKey: true, preventDefault: true }), handler: 'dispatch' },
  { id: 'navQuickView', label: '切回上一个视图（`，Houdini 式）', scope: 'canvas', key: s('`', { byCode: 'Backquote', preventDefault: true }), handler: 'dispatch' },
  // Houdini 21 find.txt / shortcuts.txt:289-300：Find（Ctrl+F）、上下匹配（Ctrl+G / Ctrl+Shift+G、> / <）、Quick Navigate（/、Shift+/）
  { id: 'find', label: '查找节点（Ctrl+F，Houdini Find）', scope: 'canvas', key: { mod: 'ctrl', key: 'f', preventDefault: true, stopPropagation: true }, handler: 'dispatch' },
  { id: 'findNextMatch', label: '下一个匹配（Ctrl+G 或 >，Houdini Find Next）', scope: 'canvas', key: c('g', { shift: false, preventDefault: true }), extraKeys: [s('>', { preventDefault: true })], handler: 'dispatch' },
  { id: 'findPrevMatch', label: '上一个匹配（Ctrl+Shift+G 或 <，Houdini Find Previous）', scope: 'canvas', key: c('g', { shift: true, preventDefault: true }), extraKeys: [s('<', { preventDefault: true })], handler: 'dispatch' },
  { id: 'quickNavigate', label: '快速定位节点（/ 或 Shift+/，Houdini Quick Navigate）', scope: 'canvas', key: s('/', { preventDefault: true, stopPropagation: true }), extraKeys: [s('?', { preventDefault: true, stopPropagation: true })], handler: 'dispatch' },
  // Houdini 21 flags.txt:49-93 / shortcuts.txt:186-190：SOP 旗标热键行 Q(bypass) W(Selectable Template) E(template) R(display) T(render)
  { id: 'toggleTemplateFlag', label: '模板旗（E，Houdini Template）', scope: 'canvas', key: s('e', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'toggleDisplayFlag', label: '显示旗（R，Houdini Display）', scope: 'canvas', key: s('r', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'toggleRenderFlag', label: '渲染旗（T，Houdini Render）', scope: 'canvas', key: s('t', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'toggleSelectableTemplateFlag', label: '可选模板旗（W，Houdini Selectable Template）', scope: 'canvas', key: s('w', { shift: false, preventDefault: true }), handler: 'dispatch' },
  // Houdini 21 navigate.txt:38-41 / shortcuts.txt:122-167：Quick marks（Ctrl+1..5 设 / Shift+1..5 回）、PgUp/PgDn、Shift+PgUp/PgDn、Enter 进子图
  { id: 'quickMark1', label: '设快标记 1（Ctrl+1）', scope: 'canvas', key: c('1', { preventDefault: true }), handler: 'dispatch' },
  { id: 'quickMark2', label: '设快标记 2（Ctrl+2）', scope: 'canvas', key: c('2', { preventDefault: true }), handler: 'dispatch' },
  { id: 'quickMark3', label: '设快标记 3（Ctrl+3）', scope: 'canvas', key: c('3', { preventDefault: true }), handler: 'dispatch' },
  { id: 'quickMark4', label: '设快标记 4（Ctrl+4）', scope: 'canvas', key: c('4', { preventDefault: true }), handler: 'dispatch' },
  { id: 'quickMark5', label: '设快标记 5（Ctrl+5）', scope: 'canvas', key: c('5', { preventDefault: true }), handler: 'dispatch' },
  { id: 'quickMarkRecall1', label: '回快标记 1（Shift+1）', scope: 'canvas', key: s('1', { shift: true }), handler: 'dispatch' },
  { id: 'quickMarkRecall2', label: '回快标记 2（Shift+2）', scope: 'canvas', key: s('2', { shift: true }), handler: 'dispatch' },
  { id: 'quickMarkRecall3', label: '回快标记 3（Shift+3）', scope: 'canvas', key: s('3', { shift: true }), handler: 'dispatch' },
  { id: 'quickMarkRecall4', label: '回快标记 4（Shift+4）', scope: 'canvas', key: s('4', { shift: true }), handler: 'dispatch' },
  { id: 'quickMarkRecall5', label: '回快标记 5（Shift+5）', scope: 'canvas', key: s('5', { shift: true }), handler: 'dispatch' },
  { id: 'selectUpstream', label: '选上游节点（PageUp，Houdini）', scope: 'canvas', key: s('pageup', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'selectDownstream', label: '选下游节点（PageDown，Houdini）', scope: 'canvas', key: s('pagedown', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'selectSiblingPrev', label: '选同级上一个（Shift+PgUp，Houdini sibling）', scope: 'canvas', key: s('pageup', { shift: true, preventDefault: true }), handler: 'dispatch' },
  { id: 'selectSiblingNext', label: '选同级下一个（Shift+PgDown，Houdini sibling）', scope: 'canvas', key: s('pagedown', { shift: true, preventDefault: true }), handler: 'dispatch' },
  // Houdini 21 organize.txt:140-340 / shortcuts.txt:265-288：Shift+P 便签 / Shift+O 网络框 / Shift+J 最小化 / Shift+K 还原 / Shift+M 收缩到内容
  { id: 'stickyNote', label: '添加便签（Shift+P，Houdini）', scope: 'canvas', key: s('p', { shift: true, preventDefault: true }), handler: 'dispatch' },
  { id: 'networkBox', label: '添加网络框（Shift+O，Houdini）', scope: 'canvas', key: s('o', { shift: true, preventDefault: true }), handler: 'dispatch' },
  { id: 'minimizeItems', label: '最小化便签/网络框（Shift+J，Houdini）', scope: 'canvas', key: s('j', { shift: true, preventDefault: true }), handler: 'dispatch' },
  { id: 'restoreItems', label: '还原最小化的便签/网络框（Shift+K，Houdini）', scope: 'canvas', key: s('k', { shift: true, preventDefault: true }), handler: 'dispatch' },
  { id: 'shrinkBox', label: '网络框收缩到内容（Shift+M，Houdini）', scope: 'canvas', key: s('m', { shift: true, preventDefault: true }), handler: 'dispatch' },
  // Houdini 21 organize.txt:37-139 / shortcuts.txt:99-121：C = color palette, Z = shape palette
  { id: 'toggleColorPalette', label: '节点颜色面板（C，Houdini）', scope: 'canvas', key: s('c', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'toggleShapePalette', label: '节点形状面板（Z，Houdini）', scope: 'canvas', key: s('z', { shift: false, preventDefault: true }), handler: 'dispatch' },
  { id: 'enterSelectedSubgraph', label: '进入选中子图（Enter，Houdini）', scope: 'canvas', key: s('enter', { shift: false, preventDefault: true }), handler: 'dispatch' },
]

/** 按 id 取命令 */
export function getCommand(id: string): ShellCommand | undefined {
  return SHELL_COMMANDS.find((cmd) => cmd.id === id)
}

/** 按作用域取命令（精确匹配） */
export function commandsByScope(scope: CommandScope): ShellCommand[] {
  return SHELL_COMMANDS.filter((cmd) => cmd.scope === scope)
}

/** 把命令总表派生成旧 KEYMAP 形状；不传 scope 取全部，传 scope 含 global */
export function commandKeymap(scope?: CommandScope): CommandKeymapEntry[] {
  const out: CommandKeymapEntry[] = []
  for (const cmd of SHELL_COMMANDS) {
    if (scope && cmd.scope !== scope && cmd.scope !== 'global') continue
    for (const bind of [cmd.key, ...(cmd.extraKeys || [])]) {
      out.push({
        mod: bind.mod,
        key: bind.key,
        ...(bind.shift !== undefined ? { shift: bind.shift } : {}),
        ...(bind.altKey === true ? { altKey: true } : {}),
        ...(bind.alt ? { alt: bind.alt } : {}),
        ...(bind.byCode ? { byCode: bind.byCode } : {}),
        action: cmd.id,
        pd: !!bind.preventDefault,
        stop: !!bind.stopPropagation,
      })
    }
  }
  return out
}

/** 这四枚是剪贴板与选择的键：屏上有选中文字时归浏览器，不归画布 */
const TEXT_CLAIM_KEYS = new Set(['c', 'x', 'v', 'a'])

/** 纯函数：按总表判定一次键盘事件命中的命令；输入框内 / 未命中返回 null */
export function matchShellShortcut(
  { key, code, ctrlKey, metaKey, shiftKey, altKey, inInput, hasTextSelection }: ShortcutEvent,
  scope?: CommandScope,
): ShortcutMatch | null {
  if (inInput) return null
  const ctrl = !!(ctrlKey || metaKey)
  const shift = !!shiftKey
  const alt = !!altKey
  const k = (key || '').toLowerCase()
  const digitFromCode = /^Digit([0-9])$/.exec(String(code || ''))
  if (ctrl && hasTextSelection && TEXT_CLAIM_KEYS.has(k)) return null
  for (const entry of commandKeymap(scope)) {
    if (entry.mod === 'ctrl' && !ctrl) continue
    if (entry.mod === 'single' && ctrl) continue
    if (entry.shift !== undefined && entry.shift !== shift) continue
    // Alt+←/→ 历史与普通单键互斥：声明了 altKey 的必须按住 Alt；没声明的沿旧行为不认 Alt（Alt+F 不再误触全览）
    if (entry.altKey === true ? !alt : alt) continue
    const keys = [entry.key, ...(entry.alt || [])]
    const shiftedDigit = entry.shift === true && digitFromCode ? digitFromCode[1] : ''
    if (!keys.includes(k) && !(shiftedDigit && keys.includes(shiftedDigit))) continue
    if (entry.byCode && code !== entry.byCode) continue
    return { action: entry.action, preventDefault: !!entry.pd, stopPropagation: !!entry.stop }
  }
  return null
}
