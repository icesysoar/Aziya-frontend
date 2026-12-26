// canvas-keymap.ts — 画布快捷键派生层：键位表与匹配逻辑均由 shell-command-registry 派生
// 每条 action 由总表 id 原样派生（如 action: 'rotateInputConnections' 来自 SHELL_COMMANDS 的 id）。
// 展示层（设置面板快捷键清单）也从同一份派生表生成，杜绝代码/文档双源漂移。

import {
  commandKeymap,
  getCommand,
  matchShellShortcut,
  type CommandKeymapEntry,
  type ShortcutEvent,
  type ShortcutMatch,
} from './shell-command-registry.ts';

export type { ShortcutEvent, ShortcutMatch } from './shell-command-registry.ts';

/** 派生快捷键表（只读；顺序即匹配优先级，Ctrl+G 只保留一条） */
const KEYMAP: readonly CommandKeymapEntry[] = commandKeymap('canvas');

/** 纯函数：判定一次键盘事件命中的快捷键动作（等价于总表 matchShellShortcut） */
export function matchShortcut(event: ShortcutEvent): ShortcutMatch | null {
  return matchShellShortcut(event, 'canvas');
}

// ── 展示层派生 —— 设置面板「快捷键」唯一真相源 ──

/** 键名美化：' '→Space、小写→大写、enter/delete/escape 等首字母大写 */
function fmtKey(k: string): string {
  if (k === ' ') return 'Space'
  if (k === 'delete') return 'Delete'
  if (k === 'arrowleft') return '←'
  if (k === 'arrowright') return '→'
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
  armWireCut: 'edit', armWireJoin: 'edit', armBoxSelect: 'edit', armLayoutMode: 'edit',
  enterSubgraph: 'edit', exitSubgraph: 'edit',
  navHistoryBack: 'view', navHistoryForward: 'view', navQuickView: 'view',
  save: 'save', exportApi: 'save', load: 'save', exportWorkflow: 'save',
  run: 'run', runToggle: 'run', queueActive: 'run', queueFailed: 'run', queueClose: 'run',
  zoomIn: 'canvas', zoomOut: 'canvas', zoomReset: 'canvas', zoomResetSingle: 'canvas',
  fitView: 'canvas', fitViewSingle: 'canvas', clearCanvas: 'canvas', autoLayout: 'canvas', autoLayoutSelected: 'canvas',
  // 忽略归「跑什么」那一组，不归「看」：它改的是这一轮执行不执行它，不是视图开关
  escape: 'view', toggleFlipH: 'view', flipV: 'view',
  toggleWireValues: 'view',
  toggleBypass: 'run',
}

/** 从派生表生成展示行（同 action 去重保留首条；Ctrl 组带 Ctrl 前缀） */
export function keymapDisplay(): KeymapDisplayRow[] {
  const seen = new Set<string>()
  const rows: KeymapDisplayRow[] = []
  for (const entry of KEYMAP) {
    if (seen.has(entry.action)) continue
    seen.add(entry.action)
    const keys = [entry.key, ...(entry.alt || [])].map(fmtKey)
    const keyText = keys.join(' / ')
    const mods = [...(entry.mod === 'ctrl' ? ['Ctrl'] : []), ...(entry.altKey === true ? ['Alt'] : []), ...(entry.shift === true ? ['Shift'] : [])]
    const action = entry.action
    rows.push({
      keys: mods.length ? [...mods, keyText].join('+') : keyText,
      desc: getCommand(action)?.label || action,
      action,
      group: ACTION_GROUP[action] || 'view',
      mods,
      keyChips: [keyText],
    })
  }
  return rows
}
