// interaction-standard.ts — A5 守卫扫描器：硬编码快捷键 / 第二份菜单字面量 / 文档 IO 重复定义
import fs from 'node:fs'
import path from 'node:path'

export interface SourceFile { path: string; source: string }
export interface ScanHit { file: string; line: number; kind: string; text: string }
export interface DocIoDefHit { file: string; line: number; name: string; kind: string }

export const SCANNER_SELF = 'src/interaction-standard.ts'
export const ACTIONS_MENU_SOURCE = 'src/composable-use-context-menu.ts'

export interface ShortcutWhitelistEntry { file: string; reason: string }

/** 快捷键扫描白名单：逐文件写明理由，不接受目录/通配，非核心例外必须确有命中 */
export const SHORTCUT_WHITELIST: readonly ShortcutWhitelistEntry[] = [
  { file: 'src/shell-command-registry.ts', reason: '命令总表与 matchShellShortcut 判定唯一出处' },
  { file: 'src/node-canvas-keymap.ts', reason: '键位表与展示格式化由总表派生的唯一出处' },
  { file: 'src/composable-use-drag-and-keys.ts', reason: '仅把事件交 matchShortcut 查表分发；保留手势抬键状态清除' },
  { file: 'src/composable-use-context-menu.ts', reason: '右键菜单 Esc 关闭监听与菜单快捷键提示格式化，不是命令判定' },
  { file: 'src/composable-use-port-link.ts', reason: 'Esc 取消端口连线手势的 UI 监听' },
  { file: 'src/core-element-picker.ts', reason: 'Esc/27 退出元素拾取器的 UI 监听' },
  { file: 'src/core-help-tip.ts', reason: 'Esc/Enter 关闭帮助提示浮层的 UI 监听' },
  { file: 'src/node-blueprint-container-node.ts', reason: 'Enter/Esc 结束内联标题编辑的控件监听' },
  { file: 'src/node-comment-layer.ts', reason: '注释卡片内联文本编辑的控件监听（Esc 取消 / Ctrl+Enter 提交），不是全局快捷键' },
  { file: 'src/node-number.ts', reason: '方向键/翻页键调节数字输入控件的控件监听' },
  { file: 'src/node-select.ts', reason: '下拉选择控件的方向键/Enter/Esc 导航监听' },
  { file: 'src/node-select-menu.ts', reason: '浮层容器壳 AnMenuPop/createMenuShell 的 Esc 关闭监听（浮层归壳）' },
  { file: 'src/node-info.ts', reason: 'Node Info 浮窗 Esc 关闭监听（Houdini info window 失焦/关闭）' },
  { file: 'src/node-slider.ts', reason: '滑块控件的方向键/Home/End 调节监听' },
  { file: 'src/node-subgraph-io-node.ts', reason: 'Enter/Esc 结束内联编辑的控件监听' },
  { file: 'src/node-toggle.ts', reason: 'Space/Enter 激活开关控件的可访问性监听' },
  { file: 'src/SettingsModal.vue', reason: '全局设置弹窗 Esc 关闭监听（只读未提交文件）' },
  { file: 'src/shell-package-runtime.ts', reason: '包运行时 Esc 关闭浮层 / Enter 触发搜索的宿主 UI 监听' },
  { file: 'src/ui-AppConfirmModal.vue', reason: '确认弹窗 Esc 取消监听' },
  { file: 'src/ui-AppTopShell.vue', reason: 'Esc 关页签右键菜单；Ctrl+1/2 切编排/应用顶层模式，不在画布命令表' },
  { file: 'src/ui-ColorPickerModal.vue', reason: '取色弹窗 Esc 关闭监听' },
  { file: 'src/ui-ConfirmDialog.vue', reason: '确认对话框 Esc/Enter 取消/确认监听' },
  { file: 'src/ui-PortFamilyMenu.vue', reason: '端口族菜单 Esc 关闭监听' },
  { file: 'src/ui-QueueDrawer.vue', reason: '任务队列抽屉 Esc 关闭监听' },
  { file: 'src/ui-ShellBrowserView.vue', reason: '内嵌浏览器自身快捷键（标签/刷新/查找/缩放/F12/前进后退），独立产品面' },
  { file: 'src/ui-tab-menu.ts', reason: 'Tab 节点菜单内方向键/Enter/Esc 导航监听' },
  { file: 'src/ui-ImageCropModal.vue', reason: '图片裁剪弹窗方向键平移监听' },
  { file: 'src/workbench-panels.ts', reason: '工作台面板内 Enter 提交与 Ctrl+S 保存当前工作台编辑器，非画布命令' },
]

const NAMED_KEYS = new Set([
  'escape', 'esc', 'enter', 'return', 'tab', 'space', 'backspace', 'delete', 'del', 'insert',
  'home', 'end', 'pageup', 'pagedown', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright',
  'shift', 'control', 'ctrl', 'alt', 'meta', 'capslock',
])

/** 判断字面量是否像键盘键名（单字符/命名键/F 键/组合键串/KeyboardEvent.code） */
export function isKeyboardLiteral(raw: string): boolean {
  const lit = String(raw || '').trim()
  if (!lit) return false
  if (lit.length === 1) return true
  if (/^(?:ctrl|cmd|meta|alt|shift|control)\+/i.test(lit)) return true
  if (/^(?:Key[A-Z]|Digit\d|Numpad[A-Za-z0-9]+)$/.test(lit)) return true
  if (/^F(?:[1-9]|1[0-2])$/.test(lit)) return true
  return NAMED_KEYS.has(lit.toLowerCase())
}

/** 递归收集 src 下非测试 .ts/.vue 源码（跳过 .tmp 与扫描器自身） */
export function listInteractionSources(root = process.cwd()): SourceFile[] {
  const base = path.join(root, 'src')
  const out: SourceFile[] = []
  const walk = (dir: string) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name)
      const rel = path.relative(root, full).split(path.sep).join('/')
      if (ent.isDirectory()) {
        if (ent.name === '.tmp' || ent.name === 'node_modules' || ent.name === 'public') continue
        walk(full)
        continue
      }
      if (!/\.(ts|vue)$/.test(ent.name)) continue
      if (ent.name.endsWith('.test.ts')) continue
      if (rel === SCANNER_SELF) continue
      out.push({ path: rel, source: fs.readFileSync(full, 'utf8') })
    }
  }
  walk(base)
  return out.sort((a, b) => a.path.localeCompare(b.path))
}

function linesOf(source: string): string[] {
  return source.split(/\r?\n/)
}

const KEY_PROP_COMPARE = /\.(?:key|code)\b[^;\n]{0,90}?(?:===?|!==?)\s*(['"`])([^'"`]+)\1/g
const KEY_TABLE_ENTRY = /(?:^\s*|[{,]\s*)['"`]?(ArrowUp|ArrowDown|ArrowLeft|ArrowRight|Home|End|PageUp|PageDown|Escape|Enter|Tab|Space|Delete|Backspace)['"`]?\s*:/

/** 扫描硬编码快捷键判定：键名比较 / keyCode / 键名表；返回全部原始命中（未套白名单） */
export function scanShortcutHardcodes(files: SourceFile[]): ScanHit[] {
  const hits: ScanHit[] = []
  for (const f of files) {
    const lines = linesOf(f.source)
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const text = line.trim().slice(0, 160)
      let found = false
      for (const m of line.matchAll(KEY_PROP_COMPARE)) {
        if (isKeyboardLiteral(m[2])) {
          hits.push({ file: f.path, line: i + 1, kind: 'key-compare', text })
          found = true
          break
        }
      }
      if (found) continue
      if (/\.(?:keyCode|which)\b/.test(line)) {
        hits.push({ file: f.path, line: i + 1, kind: 'keycode', text })
        continue
      }
      if (KEY_TABLE_ENTRY.test(line)) {
        hits.push({ file: f.path, line: i + 1, kind: 'key-table', text })
      }
    }
  }
  return hits
}

const SHORTCUT_WHITELIST_FILES = new Set(SHORTCUT_WHITELIST.map((w) => w.file))

/** 白名单外的硬编码快捷键命中（守卫主断言：必须为空） */
export function scanShortcutViolations(files: SourceFile[]): ScanHit[] {
  return scanShortcutHardcodes(files).filter((h) => !SHORTCUT_WHITELIST_FILES.has(h.file))
}

const CANVAS_MENU_NAMES = ['复制', '剪切', '粘贴', '删除', '克隆', '打组']
const MENU_SHORTCUT_SUFFIX = /[（(](?:Ctrl|Cmd|Shift|Alt|Delete|Backspace|⌘)[^）)]*[）)]/
const MENU_LABEL_LITERAL = /\blabel\s*:\s*(['"`])([^'"`]*)\1/g
const MENU_COMMAND_ID_LITERAL = /\bcommandId\s*:\s*['"]([a-z][A-Za-z0-9]*)['"]/
const MENU_ACTION_LITERAL = /\baction\s*:\s*['"](copy|cut|paste|deleteSelected|duplicate|group|selectAll|undo|redo)['"]/

function menuCommandNameOf(label: string): string | null {
  for (const name of CANVAS_MENU_NAMES) {
    if (label === name || label.startsWith(`${name} (`) || label.startsWith(`${name}（`) || label.startsWith(`${name}(`)) return name
  }
  for (const name of ['Copy', 'Cut', 'Paste', 'Delete', 'Duplicate', 'Group']) {
    if (new RegExp(`^${name}(?:\\s*\\(|$)`).test(label)) return name
  }
  return null
}

/** 扫描命令菜单字面量（未排除唯一出处文件）；标签簇 + 快捷键后缀 + commandId/action 硬编码 */
export function scanMenuLiteralHits(files: SourceFile[]): ScanHit[] {
  const hits: ScanHit[] = []
  for (const f of files) {
    const lines = linesOf(f.source)
    const labelNames = new Set<string>()
    let firstClusterLine = 0
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]
      const text = line.trim().slice(0, 160)
      for (const m of line.matchAll(MENU_LABEL_LITERAL)) {
        const label = m[2]
        const cmdName = menuCommandNameOf(label)
        if (cmdName) {
          labelNames.add(cmdName)
          if (!firstClusterLine) firstClusterLine = i + 1
          if (MENU_SHORTCUT_SUFFIX.test(label)) {
            hits.push({ file: f.path, line: i + 1, kind: 'menu-label-shortcut', text })
          }
        }
      }
      if (MENU_COMMAND_ID_LITERAL.test(line)) {
        hits.push({ file: f.path, line: i + 1, kind: 'menu-command-id', text })
      }
      if (MENU_ACTION_LITERAL.test(line)) {
        hits.push({ file: f.path, line: i + 1, kind: 'menu-command-action', text })
      }
    }
    if (labelNames.size >= 2 && firstClusterLine) {
      const alreadyClustered = hits.some((h) => h.file === f.path && h.line === firstClusterLine && h.kind === 'menu-label-shortcut')
      if (!alreadyClustered) {
        hits.push({ file: f.path, line: firstClusterLine, kind: 'menu-label-cluster', text: `命令标签簇: ${[...labelNames].join('/')}` })
      }
    }
  }
  return hits
}

/** 命令菜单唯一出处之外的菜单字面量命中（守卫主断言：必须为空） */
export function scanMenuLiteralViolations(files: SourceFile[]): ScanHit[] {
  return scanMenuLiteralHits(files).filter((h) => h.file !== ACTIONS_MENU_SOURCE)
}

const DOC_IO_DEF = /\b(?:const|let|var|function)\s+(WORKFLOW_VERSION|DOC_FORMAT_VERSION|DOC_IO_OPERATIONS|docSave|docSaveAs|docOpen|docExport)\b/g

/** 扫描文档 IO 常量/四操作入口的自家定义（导入/再导出不算定义） */
export function scanDocIoDefinitions(files: SourceFile[]): DocIoDefHit[] {
  const hits: DocIoDefHit[] = []
  for (const f of files) {
    const lines = linesOf(f.source)
    for (let i = 0; i < lines.length; i++) {
      for (const m of lines[i].matchAll(DOC_IO_DEF)) {
        hits.push({ file: f.path, line: i + 1, name: m[1], kind: 'doc-io-def' })
      }
    }
  }
  return hits
}
