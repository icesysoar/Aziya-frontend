import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { isStripHeaderHidden, isStripHeaderVisible, stripHeaderPosition } from './core-status-strip-visibility.ts'

const repo = process.cwd()
const read = (rel: string) => fs.readFileSync(path.join(repo, rel), 'utf8')

describe('应用态 tab 条：编辑中恒显示，隐藏只在「使用中」生效', () => {
  it('hidden 在编辑态不隐藏、使用态才隐藏', () => {
    expect(isStripHeaderHidden('hidden', true)).toBe(false)
    expect(isStripHeaderHidden('hidden', false)).toBe(true)
    expect(isStripHeaderVisible('hidden', true)).toBe(true)
    expect(isStripHeaderVisible('hidden', false)).toBe(false)
    for (const p of ['top', 'bottom', 'left', 'right'] as const) {
      expect(isStripHeaderHidden(p, true)).toBe(false)
      expect(isStripHeaderHidden(p, false)).toBe(false)
      expect(stripHeaderPosition(p)).toBe(p)
    }
    expect(stripHeaderPosition('hidden')).toBeNull()
  })

  it('AppDockLayout 的 applyGroupHeaders 按编辑态判定隐藏，且切编辑态重放', () => {
    const vue = read('src/AppDockLayout.vue')
    expect(vue).toContain("from './core-status-strip-visibility.ts'")
    // 组头隐藏判定走统一判据，不再直接按 placement 写死隐藏
    expect(vue).not.toMatch(/if\s*\(\s*placement\s*===\s*'hidden'\s*\)\s*g\.hideHeader\s*=\s*true/)
    expect(vue).toMatch(/const hide = isStripHeaderHidden\(placement, editing\)/)
    // 编辑态切换时重放 tab 条
    const watchBlock = vue.slice(vue.indexOf('watch(editable'), vue.indexOf('watch(capsReady'))
    expect(watchBlock).toContain('restoreStatusStrips()')
    // 自动化回报的 visible 与真实可见性同口径
    expect(vue).toMatch(/const visible = isStripHeaderVisible\(input\.placement, editing\)/)
  })

  it('右键菜单在编辑态标明隐藏只在「使用中」生效', () => {
    const menu = read('src/ui-AppStatusStrip.vue')
    expect(menu).toMatch(/editing\??:\s*boolean/)
    expect(menu).toContain('使用中')
    const layout = read('src/AppDockLayout.vue')
    expect(layout).toMatch(/<AppStatusStrip[\s\S]{0,260}:editing="editable"/)
  })
})
