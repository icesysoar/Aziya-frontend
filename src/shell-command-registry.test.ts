// shell-command-registry.test.ts — 命令总表验收：唯一 id、无重复按键、旧键位逐项等价
import { describe, expect, it } from 'vitest'
import {
  SHELL_COMMANDS, getCommand, commandsByScope, commandKeymap, matchShellShortcut,
} from './shell-command-registry.ts'
import { matchShortcut, keymapDisplay, KEYMAP_GROUPS } from './node-canvas-keymap.ts'

// [mod, key, shift, alt, byCode, action, preventDefault, stopPropagation]
type LegacyRow = [string, string, boolean | undefined, string[] | undefined, string | undefined, string, boolean, boolean]
const LEGACY: LegacyRow[] = [
  ['ctrl', 'c', undefined, undefined, undefined, 'copy', true, false],
  ['ctrl', 'x', undefined, undefined, undefined, 'cut', true, false],
  ['ctrl', 'v', undefined, undefined, undefined, 'paste', true, false],
  ['ctrl', 'a', undefined, undefined, undefined, 'selectAll', true, false],
  ['ctrl', 'd', undefined, undefined, undefined, 'duplicate', true, false],
  ['single', 'g', false, undefined, undefined, 'group', true, false],
  ['ctrl', 'z', false, undefined, undefined, 'undo', true, false],
  ['ctrl', 'z', true, undefined, undefined, 'redo', true, false],
  ['ctrl', 'y', undefined, undefined, undefined, 'redo', true, false],
  ['ctrl', 's', false, undefined, undefined, 'save', true, false],
  ['ctrl', 's', true, undefined, undefined, 'exportApi', true, false],
  ['ctrl', 'o', undefined, undefined, undefined, 'load', true, false],
  ['ctrl', 'enter', undefined, undefined, undefined, 'run', true, false],
  ['ctrl', '=', undefined, ['+'], undefined, 'zoomIn', true, false],
  ['ctrl', '-', undefined, undefined, undefined, 'zoomOut', true, false],
  ['ctrl', '0', undefined, undefined, undefined, 'zoomReset', true, false],
  ['ctrl', 'e', undefined, undefined, undefined, 'exportWorkflow', true, false],
  ['single', 'f', true, undefined, undefined, 'fitView', true, false],
  ['ctrl', 'delete', undefined, undefined, undefined, 'clearCanvas', true, false],
  ['single', 'delete', undefined, ['backspace'], undefined, 'deleteSelected', false, false],
  ['single', 'escape', undefined, undefined, undefined, 'escape', true, true],
  ['single', 'tab', undefined, undefined, undefined, 'openTabMenu', true, true],
  ['single', ' ', undefined, undefined, 'Space', 'runToggle', true, false],
  ['single', 'f', false, undefined, undefined, 'fitViewSingle', false, false],
  ['single', 'q', false, ['m'], undefined, 'toggleBypass', false, false],
  ['single', 'r', true, undefined, undefined, 'rotateInputConnections', true, false],
  ['single', 'y', undefined, undefined, undefined, 'armWireCut', true, false],
  ['single', 'j', false, undefined, undefined, 'armWireJoin', true, false],
  ['single', 'h', undefined, undefined, undefined, 'toggleFlipH', false, false],
  ['single', 'v', undefined, undefined, undefined, 'flipV', false, false],
  ['single', 'w', true, undefined, undefined, 'toggleWireValues', false, false],
  ['single', '0', undefined, undefined, undefined, 'zoomResetSingle', false, false],
  ['single', '1', false, undefined, undefined, 'queueActive', false, false],
  ['single', '3', false, undefined, undefined, 'queueFailed', false, false],
  ['single', '4', false, undefined, undefined, 'queueClose', false, false],
  ['single', 'l', true, undefined, undefined, 'autoLayout', true, false],
  ['single', 'l', false, undefined, undefined, 'autoLayoutSelected', true, false],
  ['single', 'a', false, undefined, undefined, 'armLayoutMode', true, false],
  ['single', 's', false, undefined, undefined, 'armBoxSelect', true, false],
  ['single', 'u', undefined, undefined, undefined, 'exitSubgraph', true, false],
  ['single', 'i', undefined, undefined, undefined, 'enterSubgraph', true, false],
  ['single', 'arrowleft', undefined, undefined, undefined, 'navHistoryBack', true, false],
  ['single', 'arrowright', undefined, undefined, undefined, 'navHistoryForward', true, false],
  ['single', '`', undefined, undefined, 'Backquote', 'navQuickView', true, false],
  ['ctrl', 'f', undefined, undefined, undefined, 'find', true, true],
  ['ctrl', 'g', false, undefined, undefined, 'findNextMatch', true, false],
  ['single', '>', undefined, undefined, undefined, 'findNextMatch', true, false],
  ['ctrl', 'g', true, undefined, undefined, 'findPrevMatch', true, false],
  ['single', '<', undefined, undefined, undefined, 'findPrevMatch', true, false],
  ['single', '/', undefined, undefined, undefined, 'quickNavigate', true, true],
  ['single', '?', undefined, undefined, undefined, 'quickNavigate', true, true],
  ['single', 'e', false, undefined, undefined, 'toggleTemplateFlag', true, false],
  ['single', 'r', false, undefined, undefined, 'toggleDisplayFlag', true, false],
  ['single', 't', false, undefined, undefined, 'toggleRenderFlag', true, false],
  ['single', 'w', false, undefined, undefined, 'toggleSelectableTemplateFlag', true, false],
  ['ctrl', '1', undefined, undefined, undefined, 'quickMark1', true, false],
  ['ctrl', '2', undefined, undefined, undefined, 'quickMark2', true, false],
  ['ctrl', '3', undefined, undefined, undefined, 'quickMark3', true, false],
  ['ctrl', '4', undefined, undefined, undefined, 'quickMark4', true, false],
  ['ctrl', '5', undefined, undefined, undefined, 'quickMark5', true, false],
  ['single', '1', true, undefined, undefined, 'quickMarkRecall1', false, false],
  ['single', '2', true, undefined, undefined, 'quickMarkRecall2', false, false],
  ['single', '3', true, undefined, undefined, 'quickMarkRecall3', false, false],
  ['single', '4', true, undefined, undefined, 'quickMarkRecall4', false, false],
  ['single', '5', true, undefined, undefined, 'quickMarkRecall5', false, false],
  ['single', 'pageup', false, undefined, undefined, 'selectUpstream', true, false],
  ['single', 'pagedown', false, undefined, undefined, 'selectDownstream', true, false],
  ['single', 'pageup', true, undefined, undefined, 'selectSiblingPrev', true, false],
  ['single', 'pagedown', true, undefined, undefined, 'selectSiblingNext', true, false],
  ['single', 'p', true, undefined, undefined, 'stickyNote', true, false],
  ['single', 'o', true, undefined, undefined, 'networkBox', true, false],
  ['single', 'j', true, undefined, undefined, 'minimizeItems', true, false],
  ['single', 'k', true, undefined, undefined, 'restoreItems', true, false],
  ['single', 'm', true, undefined, undefined, 'shrinkBox', true, false],
  ['single', 'c', false, undefined, undefined, 'toggleColorPalette', true, false],
  ['single', 'z', false, undefined, undefined, 'toggleShapePalette', true, false],
  ['single', 'enter', false, undefined, undefined, 'enterSelectedSubgraph', true, false],
]

function eventFor(row: LegacyRow, variant: string) {
  const [mod, , shift, , byCode] = row
  return {
    key: variant,
    code: byCode,
    ctrlKey: mod === 'ctrl',
    altKey: row[5] === 'navHistoryBack' || row[5] === 'navHistoryForward',
    shiftKey: shift === true,
  }
}

describe('shell-command-registry 总表结构', () => {
  it('每条命令有唯一 id、非空中文 label、合法 scope 与 handler', () => {
    const ids = SHELL_COMMANDS.map((c) => c.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids.length).toBeGreaterThanOrEqual(35)
    for (const c of SHELL_COMMANDS) {
      expect(c.id).toMatch(/^[A-Za-z0-9]+$/)
      expect(c.label.length).toBeGreaterThan(0)
      expect(['canvas', 'global']).toContain(c.scope)
      expect(c.handler).toBe('dispatch')
      expect(['ctrl', 'single']).toContain(c.key.mod)
      expect(ids.filter((x) => x === c.id).length).toBe(1)
    }
  })

  it('同作用域内 (mod,key,shift) 重复按键条数 = 0', () => {
    const seen = new Map<string, string>()
    const dups: string[] = []
    for (const c of SHELL_COMMANDS) {
      for (const k of [c.key, ...(c.extraKeys || [])]) {
        const sig = `${c.scope}|${k.mod}|${k.key}|${String(k.shift)}`
        if (seen.has(sig)) dups.push(`${sig} (${seen.get(sig)} / ${c.id})`)
        else seen.set(sig, c.id)
      }
    }
    expect(dups).toEqual([])
  })

  it('getCommand / commandsByScope / commandKeymap 派生一致', () => {
    expect(getCommand('group')!.label).toContain('打组')
    expect(getCommand('nope-not-exist')).toBeUndefined()
    expect(commandsByScope('canvas').map((c) => c.id)).toEqual(SHELL_COMMANDS.filter((c) => c.scope === 'canvas').map((c) => c.id))
    expect(commandsByScope('global')).toEqual(SHELL_COMMANDS.filter((c) => c.scope === 'global'))
    const km = commandKeymap()
    // 旧 41 条逐项不动 + 本轮新增 3 条 Houdini 导航键（Alt+←/→、`）追加在末尾
    expect(km.length).toBe(LEGACY.length)
    expect(km.slice(0, LEGACY.length).map((e) => e.action)).toEqual(LEGACY.map((r) => r[5]))
    expect(km.filter((e) => e.action === 'group').length).toBe(1)
    expect(commandKeymap('canvas').length).toBe(km.length)
  })
})

describe('原键位逐项等价', () => {
  it('LEGACY 每条的每个键面仍命中同一 action 与副作用标记', () => {
    for (const row of LEGACY) {
      const [, key, , alt, , action, pd, stop] = row
      for (const variant of [key, ...(alt || [])]) {
        const ev = eventFor(row, variant)
        const got = matchShortcut(ev)
        expect(got, `${row.join(',')} var=${variant}`).toEqual({ action, preventDefault: pd, stopPropagation: stop })
        expect(matchShellShortcut(ev)).toEqual(got)
      }
    }
  })

  it('派生表字段与旧表逐条等价（含 shift/alt/byCode/pd/stop）', () => {
    const km = commandKeymap()
    LEGACY.forEach((row, i) => {
      const [mod, key, shift, alt, byCode, action, pd, stop] = row
      expect(km[i].mod).toBe(mod)
      expect(km[i].key).toBe(key)
      expect(km[i].shift).toBe(shift)
      expect(km[i].alt).toEqual(alt)
      expect(km[i].byCode).toBe(byCode)
      expect(km[i].action).toBe(action)
      expect(!!km[i].pd).toBe(pd)
      expect(!!km[i].stop).toBe(stop)
    })
  })

  it('Houdini 21 navigate.txt 新键：Alt+← / Alt+→ / ` 命中且不误伤旧单键', () => {
    expect(matchShortcut({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true })).toEqual({ action: 'navHistoryBack', preventDefault: true, stopPropagation: false })
    expect(matchShortcut({ key: 'ArrowRight', code: 'ArrowRight', altKey: true })).toEqual({ action: 'navHistoryForward', preventDefault: true, stopPropagation: false })
    expect(matchShortcut({ key: '`', code: 'Backquote' })).toEqual({ action: 'navQuickView', preventDefault: true, stopPropagation: false })
    // 不按 Alt 的裸方向键不该命中；按旧单键 f 时按住 Alt 也不再误触全览
    expect(matchShortcut({ key: 'ArrowLeft', code: 'ArrowLeft' })).toBeNull()
    expect(matchShortcut({ key: 'f', altKey: true })).toBeNull()
    // 展示层把 Alt 摆出来、箭头读成符号
    const rows = keymapDisplay()
    const back = rows.find((r) => r.action === 'navHistoryBack')!
    expect(back.mods).toContain('Alt')
    expect(back.keys).toContain('←')
    expect(rows.find((r) => r.action === 'navQuickView')!.keys).toContain('`')
  })

  it('未命中与护栏照旧：inInput / 文字选区 c-x-v-a / 单键 r / 裸空格', () => {
    expect(matchShortcut({ key: 'c', ctrlKey: true, inInput: true })).toBeNull()
    for (const k of ['c', 'x', 'v', 'a']) {
      expect(matchShortcut({ key: k, ctrlKey: true, hasTextSelection: true })).toBeNull()
    }
    expect(matchShortcut({ key: 'r' })!.action).toBe('toggleDisplayFlag')
    expect(matchShortcut({ key: ' ' })).toBeNull()
    expect(matchShortcut({ key: ' ' , code: 'Space' })!.action).toBe('runToggle')
    expect(matchShortcut({ key: 'g', ctrlKey: true, metaKey: true })!.action).toBe('findNextMatch')
    expect(matchShortcut({ key: 'c', ctrlKey: true, shiftKey: true })!.action).toBe('copy')
  })

  it('展示层派生仍可用：keymapDisplay 行数与分组不变', () => {
    const rows = keymapDisplay()
    expect(rows.length).toBe(new Set(SHELL_COMMANDS.map((c) => c.id)).size)
    const ids = new Set(rows.map((r) => r.action))
    for (const c of SHELL_COMMANDS) expect(ids.has(c.id)).toBe(true)
    for (const r of rows) expect(r.desc.length).toBeGreaterThan(0)
    expect(KEYMAP_GROUPS.map((g) => g.key)).toEqual(['edit', 'save', 'run', 'canvas', 'view'])
  })
})
