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
    expect(layout).toMatch(/:text-mode=/)
    expect(layout).toContain("action === 'text'")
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

  it('文字三态：全部显示 / 仅激活显示 / 隐藏，旧布尔值平滑升级', async () => {
    const m = await import('./core-status-strip-visibility.ts')
    expect((m as any).stripTextModeOf(undefined)).toBe('all')
    expect((m as any).stripTextModeOf(true)).toBe('all')
    expect((m as any).stripTextModeOf(false)).toBe('off')
    expect((m as any).stripTextModeOf('off')).toBe('off')
    expect((m as any).stripTextModeOf('active')).toBe('active')
    expect((m as any).stripTextVisibleForMode('all', false)).toBe(true)
    expect((m as any).stripTextVisibleForMode('active', true)).toBe(true)
    expect((m as any).stripTextVisibleForMode('active', false)).toBe(false)
    expect((m as any).stripTextVisibleForMode('off', true)).toBe(false)
  })

  it('右键多出「选激活的主体才显示」，三态由该处切换', () => {
    const menu = read('src/ui-AppStatusStrip.vue')
    expect(menu).toContain("id: 'text-active'")
    expect(menu).toContain('选激活的主体才显示')
    const layout = read('src/AppDockLayout.vue')
    expect(layout).toContain("action === 'text-active'")
    expect(layout).toMatch(/stripTextModeOf\(/)
    const tab = read('src/ui-dock-node-tab.ts')
    expect(tab).toContain('dock-node-tab--text-active-only')
  })

  it('竖排是横排整行转 90°，不是逐字竖排；仅激活态由 dockview 的 active 类判定', () => {
    const css = read('src/core-app-dock-theme.css')
    expect(css).toMatch(/text-orientation:\s*sideways/)
    expect(css).toMatch(/\.dv-tab:not\(\.dv-active-tab\)[\s\S]{0,240}dock-node-tab--text-active-only/)
  })

  it('竖排文字不能被横排折叠载体裁掉：竖排 label 必须是 display:block + overflow:visible', () => {
    const css = read('src/core-app-dock-theme.css')
    const m = css.match(/\.dv-tabs-and-actions-container\.dv-groupview-header-vertical \.dock-node-tab__label\s*\{([\s\S]*?)\}/)
    expect(m, '竖排 label 规则块应存在').toBeTruthy()
    expect(m![1]).toMatch(/display:\s*block/)
    expect(m![1]).toMatch(/overflow:\s*visible/)
    expect(m![1]).toMatch(/text-orientation:\s*sideways/)
  })

  it('竖排不能用 flex-direction:column：dockview 容器自带 vertical-rl 会把轴转反，文字溢出栏外', () => {
    const css = read('src/core-app-dock-theme.css')
    // 竖排 dock-node-tab 规则块（取到下一个 } 为止）不得含 column；
    // 应显式写 row，让 vertical-rl 容器下 row=纵向、图标在上文字在下
    const m = css.match(/\.dv-tabs-and-actions-container\.dv-groupview-header-vertical \.dock-node-tab\s*\{([\s\S]*?)\}/)
    expect(m, '竖排 dock-node-tab 规则块应存在').toBeTruthy()
    expect(m![1]).not.toMatch(/flex-direction:\s*column/)
    expect(m![1]).toMatch(/flex-direction:\s*row/)
  })

  it('竖排副文本框必须包住旋转后的文字：label 宽随内容、text 不裁切', () => {
    const css = read('src/core-app-dock-theme.css')
    const lab = css.match(/\.dv-tabs-and-actions-container\.dv-groupview-header-vertical \.dock-node-tab__label\s*\{([\s\S]*?)\}/)
    expect(lab, '竖排 label 规则块应存在').toBeTruthy()
    expect(lab![1]).toMatch(/width:\s*fit-content|width:\s*max-content|width:\s*auto/)
    const txt = css.match(/\.dv-tabs-and-actions-container\.dv-groupview-header-vertical \.dock-node-tab__text\s*\{([\s\S]*?)\}/)
    expect(txt, '竖排 text 规则块应存在').toBeTruthy()
    expect(txt![1]).toMatch(/overflow:\s*visible|overflow:\s*clip/)
    expect(txt![1]).not.toMatch(/text-overflow:\s*ellipsis/)
  })

  it('右键文字设置作用于整个堆叠组：写入时按同组 panel 展开，不是只写被右键那枚', () => {
    const layout = read('src/AppDockLayout.vue')
    expect(layout).toMatch(/function\s+groupPanelIdsOf|groupPanelsOf|panelsInGroup/)
    expect(layout).toMatch(/for \(const \w+ of groupPanelIdsOf\(pid\)\)/)
  })

  // 回归：编辑态设「不隐藏」，进使用态却变隐藏 —— 摆放/隐藏原先按单面板存，
  // 同组多枚各存各的值，restore 逐枚 apply 时最后一枚把整组盖回 hidden。
  it('摆放/隐藏写整组每枚、读组内规范值、上次位置也取整组', async () => {
    const m: any = await import('./core-status-strip-visibility.ts')
    const map: Record<string, string> = {}
    const last: Record<string, string> = {}
    // 右键组内一枚设 left → 同组三枚都写 left；hidden 不覆盖上次位置
    m.writeGroupPlacement(map, last, ['a', 'b', 'c'], 'left')
    expect(map).toEqual({ a: 'left', b: 'left', c: 'left' })
    expect(last).toEqual({ a: 'left', b: 'left', c: 'left' })
    m.writeGroupPlacement(map, last, ['a', 'b', 'c'], 'hidden')
    expect(map).toEqual({ a: 'hidden', b: 'hidden', c: 'hidden' })
    expect(last).toEqual({ a: 'left', b: 'left', c: 'left' })
    // 老存档同组不一致时取第一枚有值的；没设过返回 null
    expect(m.groupPlacementOfMembers(['x', 'y'], { y: 'right' })).toBe('right')
    expect(m.groupPlacementOfMembers(['x', 'y'], {})).toBe(null)
    expect(m.groupLastOfMembers(['a', 'b'], last)).toBe('left')
    // 取消隐藏回到整组上次位置，不是被右键那枚自己的
    expect(m.toggleStripPlacement('hidden', m.groupLastOfMembers(['a', 'b'], last))).toBe('left')
  })

  it('恢复/写入按组去重：一组只 apply 一次，放置写进同组每枚', () => {
    const layout = read('src/AppDockLayout.vue')
    expect(layout).toMatch(/writeGroupPlacement\(map, stripLast, groupPanelIdsOf/)
    expect(layout).toMatch(/groupPlacementOfMembers\(members, map\)/)
    expect(layout).toMatch(/groupLastOfMembers\(groupPanelIdsOf\(pid\), stripLast\)/)
    // restore 与 apply 两处都按组去重
    const seen = layout.match(/const seenGroups = new Set<string>\(\)/g) || []
    expect(seen.length).toBeGreaterThanOrEqual(2)
  })
})
