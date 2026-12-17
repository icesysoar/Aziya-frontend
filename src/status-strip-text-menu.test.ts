import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const repo = process.cwd()
const read = (rel: string) => fs.readFileSync(path.join(repo, rel), 'utf8')

describe('应用态 tab 条：隐藏可再点回来、文字可开关、竖排旋转显示', () => {
  it('隐藏项再点一次恢复上一次位置，没记录则回顶部', async () => {
    const m = await import('./core-status-strip-visibility.ts')
    expect((m as any).toggleStripPlacement('top')).toBe('hidden')
    expect((m as any).toggleStripPlacement('hidden', 'left')).toBe('left')
    expect((m as any).toggleStripPlacement('hidden', 'hidden')).toBe('top')
    expect((m as any).toggleStripPlacement('bottom')).toBe('hidden')
  })

  it('文字默认显示，只有显式 false 才隐藏', async () => {
    const m = await import('./core-status-strip-visibility.ts')
    expect((m as any).isStripTextVisible({}, 'p1')).toBe(true)
    expect((m as any).isStripTextVisible({ p1: true }, 'p1')).toBe(true)
    expect((m as any).isStripTextVisible({ p1: false }, 'p1')).toBe(false)
  })

  it('右键菜单有「显示文字」，已隐藏时「隐藏」变成「取消隐藏」', () => {
    const menu = read('src/ui-AppStatusStrip.vue')
    expect(menu).toContain("id: 'text'")
    expect(menu).toContain('显示文字')
    expect(menu).toContain('取消隐藏')
    const layout = read('src/AppDockLayout.vue')
    expect(layout).toMatch(/:text-visible=/)
    expect(layout).toMatch(/if \(action === 'text'\)/)
  })

  it('横排（上/下）显示文字；竖排（左/右）旋转 90° 且圆片按轨道宽居中', () => {
    const css = read('src/core-app-dock-theme.css')
    expect(css).toMatch(/\.dv-tabs-and-actions-container:not\(\.dv-groupview-header-vertical\)[^{]*\.dock-node-tab__label/)
    expect(css).toMatch(/\.dv-tabs-and-actions-container\.dv-groupview-header-vertical \.dv-tab/)
    expect(css).toMatch(/writing-mode:\s*vertical-rl/)
    expect(css).toMatch(/dock-node-tab--text-off/)
    const tab = read('src/ui-dock-node-tab.ts')
    expect(tab).toContain('dock-node-tab--text-off')
  })

  it('隐藏/上一次位置/文字开关都持久化，并按面板生效', () => {
    const layout = read('src/AppDockLayout.vue')
    expect(layout).toContain('lastByPanel')
    expect(layout).toMatch(/stripTextRef/)
    expect(layout).toContain('DOCK_STRIP_TEXT_KEY')
  })

  it('文字开关按节点 id 送到页签（面板 id 是 panel:xxx，不能直接拿去查）', () => {
    const layout = read('src/AppDockLayout.vue')
    expect(layout).toMatch(/provide\(DOCK_STRIP_TEXT_KEY, stripTextForTabs\)/)
    expect(layout).toMatch(/nodeIdOfPanel\(pid\)/)
    expect(layout).toMatch(/stripTextForTabs/)
  })

  it('Trae 类面板的文字不再被旧规则整族砍掉，只有主动关文字才隐藏', () => {
    const css = read('src/core-app-dock-theme.css')
    expect(css).toMatch(/\.dock-node-tab--no-title\.dock-node-tab--text-off/)
    expect(css).not.toMatch(/\.dv-tab:has\(\.dock-node-tab--no-title\) \.dock-node-tab__label \{ display: none; \}/)
  })
})
