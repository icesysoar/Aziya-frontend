// canvas-keymap.ts — 画布快捷键表 + 纯匹配 (platform-02-7 / W7.3 抽取)
// ============================================================================
// 职责：把 CanvasPanel onKeyDown 里的快捷键判定抽为**声明式表 + 纯函数 matchShortcut**，
//       便于单测；动作的**执行**仍在组件内（需访问组件状态），此处只管「命中与否 + 事件副作用标记」。
// 语义与原实现逐一等价（只搬判定，不改行为）：
//   - 输入框内 (inInput) 一律不命中
//   - Ctrl/Cmd 组合键：部分区分 shift（z/y undo-redo、s save/exportApi、l autoLayout），其余 shift 不敏感
//   - 单键：Delete/Backspace 删除、Escape 关闭/取消选中、Space 运行切换、F/M/H/V/Q/0/1/3/4
// ============================================================================

export interface ShortcutMatch {
  /** 动作标识（组件内 switch 分发） */
  action: string
  /** 是否 event.preventDefault() */
  preventDefault: boolean
  /** 是否 event.stopPropagation() */
  stopPropagation: boolean
}

interface KeymapEntry {
  mod: 'ctrl' | 'single'
  key: string
  shift?: boolean
  alt?: string[]
  byCode?: string
  action: string
  pd?: boolean
  stop?: boolean
}

/** 声明式快捷键表（顺序敏感：先匹配的更优先；undo/redo、save/exportApi 需 shift 区分） */
const KEYMAP: KeymapEntry[] = [
  // ── Ctrl/Cmd 组合（mod:'ctrl'）───────────────────────────────────────
  { mod: 'ctrl', key: 'c', action: 'copy', pd: true },
  // 剪切 —— 此前 KEYMAP 里根本没有 x，全仓也没有第二处入口（用户「剪切到外面就没办法操作」）。
  // 动作 = 复制 + 删掉选中，走的就是 Delete 那一条删除路（判据不留两份，见 useDragAndKeys.cutSelection）。
  { mod: 'ctrl', key: 'x', action: 'cut', pd: true },
  { mod: 'ctrl', key: 'v', action: 'paste', pd: true },
  { mod: 'ctrl', key: 'a', action: 'selectAll', pd: true },
  { mod: 'ctrl', key: 'd', action: 'duplicate', pd: true },
  // Ctrl+G 打组：框选/多选后一键把选中节点圈成分组框（与右键「打组」同一个写口）
  { mod: 'ctrl', key: 'g', action: 'group', pd: true },
  { mod: 'ctrl', key: 'z', shift: false, action: 'undo', pd: true },
  { mod: 'ctrl', key: 'z', shift: true, action: 'redo', pd: true },
  { mod: 'ctrl', key: 'y', action: 'redo', pd: true }, // Ctrl+Y 重做（shift 不敏感）
  { mod: 'ctrl', key: 's', shift: false, action: 'save', pd: true },
  { mod: 'ctrl', key: 's', shift: true, action: 'exportApi', pd: true },
  { mod: 'ctrl', key: 'o', action: 'load', pd: true },
  { mod: 'ctrl', key: 'enter', action: 'run', pd: true }, // Ctrl+Enter 运行
  { mod: 'ctrl', key: '=', alt: ['+'], action: 'zoomIn', pd: true },
  { mod: 'ctrl', key: '-', action: 'zoomOut', pd: true },
  { mod: 'ctrl', key: '0', action: 'zoomReset', pd: true },
  { mod: 'ctrl', key: 'e', action: 'exportWorkflow', pd: true },
  { mod: 'ctrl', key: 'f', action: 'fitView', pd: true },
  { mod: 'ctrl', key: 'delete', action: 'clearCanvas', pd: true }, // Ctrl+Delete 清空画布
  { mod: 'ctrl', key: 'l', shift: true, action: 'autoLayout', pd: true },
  { mod: 'ctrl', key: 'g', action: 'group', pd: true }, // Ctrl+G 打组（第三半：与右键菜单同一个写口）
  // ── 单键（mod:'single'，Ctrl 未按下）────────────────────────────────
  { mod: 'single', key: 'delete', alt: ['backspace'], action: 'deleteSelected' },
  { mod: 'single', key: 'escape', action: 'escape', pd: true, stop: true },
  // Tab 节点菜单（Houdini Tab menu，2026-11-21 一期）：鼠标处弹出全量节点搜索面板，
  // 输入过滤 + Enter 就地建节点。inInput 闸已保证输入框内按 Tab 不命中（焦点导航照旧）。
  { mod: 'single', key: 'tab', action: 'openTabMenu', pd: true, stop: true },
  { mod: 'single', key: ' ', byCode: 'Space', action: 'runToggle', pd: true },
  { mod: 'single', key: 'f', action: 'fitViewSingle' },
  { mod: 'single', key: 'm', alt: ['q'], action: 'toggleBypass' },
  // Shift+R：旋转输入连接（Houdini wire.html / nodegraphutils.rotateInputs）；shift 敏感由
  // matchShortcut 的 entry.shift 判定保证 —— 单键 r 不命中（表是快捷键唯一真相源）。
  { mod: 'single', key: 'r', shift: true, action: 'rotateInputConnections', pd: true },
  // Houdini wire.html 的两种「画过去」手势：按住 Y 划线剪线、按住 J 划过节点顺次连线。
  // 这里只登记按下；抬起与鼠标轨迹由组件层收（keydown 表仍是按键唯一真相源）。
  { mod: 'single', key: 'y', action: 'armWireCut', pd: true },
  { mod: 'single', key: 'j', action: 'armWireJoin', pd: true },
  { mod: 'single', key: 'h', action: 'toggleFlipH' },
  { mod: 'single', key: 'v', action: 'flipV' },
  // 连线值回显（Houdini wire value dot；对齐 Houdini 用快捷键切 wire value 显示）。opt-in，
  // 开着才在连线上标这一轮流过的值；颜色无关（不碰连线单色裁定）。
  { mod: 'single', key: 'w', action: 'toggleWireValues' },
  { mod: 'single', key: '0', action: 'zoomResetSingle' },
  { mod: 'single', key: '1', action: 'queueActive' },
  { mod: 'single', key: '3', action: 'queueFailed' },
  { mod: 'single', key: '4', action: 'queueClose' },
]

export interface ShortcutEvent {
  key?: string
  code?: string
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  inInput?: boolean
  /**
   * 此刻屏上有一段**选中的文字**（`window.getSelection()` 非空且没塌成一点）。
   * 这一格是为「阅读器阅读模式下 Ctrl+C 复制不动」那一报而加的：正文不是 INPUT/TEXTAREA，
   * 所以 `inInput` 判不到它，而画布把 Ctrl+C 登记成了「复制选中节点」并带 preventDefault
   * （`{ mod:'ctrl', key:'c', action:'copy', pd:true }`），于是按键被画布吃掉、
   * 浏览器根本没机会复制那几行字。参照物是能选能复制的：阅读视图禁的只有编辑，没有选择。
   */
  hasTextSelection?: boolean
}

/**
 * 这四枚是**剪贴板与选择**的键：屏上有选中的文字时它们属于那段文字，不属于画布。
 * 只列这四枚，不顺手扩到 Ctrl+D/Ctrl+G 那些 —— 它们与复制粘贴没有同一层冲突。
 */
const TEXT_CLAIM_KEYS = new Set(['c', 'x', 'v', 'a'])

/**
 * 纯函数：判定一次键盘事件命中的快捷键动作。
 * @returns 命中返回动作描述符，未命中/输入框内返回 null
 */
export function matchShortcut({ key, code, ctrlKey, metaKey, shiftKey, inInput, hasTextSelection }: ShortcutEvent): ShortcutMatch | null {
  if (inInput) return null
  const ctrl = !!(ctrlKey || metaKey)
  const shift = !!shiftKey
  const k = (key || '').toLowerCase()
  // 屏上正选着文字 ⇒ c/x/v/a 这四枚交回浏览器（复制/剪切/粘贴/全选那段字），画布不抢。
  // 判定放在循环之前而不是往表里加条目：表是「画布有哪些快捷键」的唯一真相源
  //（设置面板那张「快捷键」清单就从它生成），往里塞一条"什么都不做"的项会把清单写脏。
  if (ctrl && hasTextSelection && TEXT_CLAIM_KEYS.has(k)) return null
  for (const entry of KEYMAP) {
    if (entry.mod === 'ctrl' && !ctrl) continue
    if (entry.mod === 'single' && ctrl) continue
    // shift 敏感：Ctrl 组与单键组都守（单键 Shift+R 必须区别于单键 R；此前只守 Ctrl 组）
    if (entry.shift !== undefined && entry.shift !== shift) continue
    const keys = [entry.key, ...(entry.alt || [])]
    if (!keys.includes(k)) continue
    if (entry.byCode && code !== entry.byCode) continue
    return { action: entry.action, preventDefault: !!entry.pd, stopPropagation: !!entry.stop }
  }
  return null
}

// ── ui-75: 展示层派生 —— 设置面板「快捷键」唯一真相源（从 KEYMAP 生成，只读）──

/** action → 中文说明（与 CanvasPanel 分发动作一一对应） */
const ACTION_DESC: Record<string, string> = {
  copy: '复制选中节点',
  cut: '剪切选中节点（复制并移除，可跨蓝图容器粘到外面）',
  paste: '粘贴节点（落在鼠标那一处）',
  selectAll: '全选节点',
  duplicate: '复制节点（原地）',
  group: '打组（把选中的节点圈成分组框）',
  undo: '撤销',
  redo: '重做',
  save: '保存工作流',
  exportApi: '导出 API',
  load: '打开工作流',
  run: '运行工作流',
  zoomIn: '放大',
  zoomOut: '缩小',
  zoomReset: '重置缩放',
  exportWorkflow: '导出工作流文件',
  fitView: '缩放到全览',
  clearCanvas: '清空画布',
  autoLayout: '自动布局',
  deleteSelected: '删除选中节点',
  escape: '关闭面板 / 取消选中',
  openTabMenu: '打开节点搜索菜单（Tab，Houdini 式）',
  runToggle: '运行 / 停止切换',
  fitViewSingle: '缩放到选中节点',
  // 这一枚此前写着「静音 / 取消静音」而它写的 `data.muted` 全仓没人读 ⇒ 按下去什么都不会发生。
  // 现在它落进本应用真有的那一态（忽略 = 不执行、接线跨过），名字与话一起跟上。
  toggleBypass: '忽略 / 取消忽略（不执行，接线跨过）',
  rotateInputConnections: '旋转输入连接（Shift+R，Houdini 式循环左移一格）',
  armWireCut: '剪线（按住 Y 拖过连线，Houdini 式）',
  armWireJoin: '顺次连线（按住 J 划过多个节点，Houdini 式）',
  toggleFlipH: '水平翻转',
  flipV: '垂直翻转',
  toggleWireValues: '显示 / 隐藏连线上的值（这一轮流过的数据）',
  zoomResetSingle: '重置缩放（单键）',
  queueActive: '队列：仅活动',
  queueFailed: '队列：仅失败',
  queueClose: '队列：关闭筛选',
}

/** 键名美化：' '→Space、小写→大写、enter/delete/escape 等首字母大写 */
function fmtKey(k: string): string {
  if (k === ' ') return 'Space'
  if (k === 'delete') return 'Delete'
  if (k.length === 1) return k.toUpperCase()
  return k.charAt(0).toUpperCase() + k.slice(1)
}

export interface KeymapDisplayRow {
  keys: string
  desc: string
  /** 动作标识（面板 key / 过滤用） */
  action: string
  /** 分组 key（KEYMAP_GROUPS 之一），面板按组分节渲染 */
  group: string
  /** 修饰键 chips（如 ['Ctrl','Shift']） */
  mods: string[]
  /** 主键 chips（alt 变体已在同一 chip 内以 ' / ' 连接） */
  keyChips: string[]
}

/** 快捷键分组（展示层分节，顺序即渲染顺序） */
export const KEYMAP_GROUPS = [
  { key: 'edit', label: '编辑操作' },
  { key: 'save', label: '保存与导出' },
  { key: 'run', label: '运行与队列' },
  { key: 'canvas', label: '画布与缩放' },
  { key: 'view', label: '视图与其他' },
] as const;

/** action → 分组 key */
const ACTION_GROUP: Record<string, string> = {
  copy: 'edit', cut: 'edit', paste: 'edit', selectAll: 'edit', duplicate: 'edit', group: 'edit', undo: 'edit', redo: 'edit', deleteSelected: 'edit',
  armWireCut: 'edit', armWireJoin: 'edit',
  save: 'save', exportApi: 'save', load: 'save', exportWorkflow: 'save',
  run: 'run', runToggle: 'run', queueActive: 'run', queueFailed: 'run', queueClose: 'run',
  zoomIn: 'canvas', zoomOut: 'canvas', zoomReset: 'canvas', zoomResetSingle: 'canvas',
  fitView: 'canvas', fitViewSingle: 'canvas', clearCanvas: 'canvas', autoLayout: 'canvas',
  // 忽略归「跑什么」那一组，不归「看」：它改的是这一轮执行不执行它，不是视图开关
  escape: 'view', toggleFlipH: 'view', flipV: 'view',
  toggleWireValues: 'view',
  toggleBypass: 'run',
}

/**
 * 从 KEYMAP 派生展示行（同 action 去重保留首条；Ctrl 组带 Ctrl 前缀，单键直接列）。
 * 供设置面板只读渲染，杜绝文档/代码双源漂移。
 */
export function keymapDisplay(): KeymapDisplayRow[] {
  const seen = new Set<string>()
  const rows: KeymapDisplayRow[] = []
  for (const entry of KEYMAP) {
    if (seen.has(entry.action)) continue
    seen.add(entry.action)
    const keys = [entry.key, ...(entry.alt || [])].map(fmtKey)
    const keyText = keys.join(' / ')
    const mods = [...(entry.mod === 'ctrl' ? ['Ctrl'] : []), ...(entry.shift === true ? ['Shift'] : [])]
    const action = entry.action
    rows.push({
      keys: mods.length ? [...mods, keyText].join('+') : keyText,
      desc: ACTION_DESC[action] || action,
      action,
      group: ACTION_GROUP[action] || 'view',
      mods,
      keyChips: [keyText],
    })
  }
  return rows
}
