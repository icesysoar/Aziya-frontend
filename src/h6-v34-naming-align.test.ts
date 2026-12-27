// @vitest-environment jsdom
// h6-v34-naming-align.test.ts — 绝对名英文 ID 恒定 / 双名不遮挡 / 扇形文字置顶 / 行内改名框收回
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { nodeAbsoluteName, nodeDisplayNames, nodeIsManuallyRenamed } from './node-content.ts'

const read = (f: string) => readFileSync(resolve(process.cwd(), 'src', f), 'utf8')

describe('V34-1 绝对名 = 英文节点 ID，固定不随参数/预设/语言变', () => {
  const composer = (preset: string, title: string, renamed = true) => ({
    id: 'n_' + preset,
    type: 'canonical::composer::1',
    data: { h6PresetId: preset, title, renamed, widgetValues: { title: '主对话' } },
  })
  it('同一节点切 DeepSeek / WorkBuddy 绝对名相同且为英文 ID', () => {
    const a = composer('deepseek', 'DSH 输入区')
    const b = composer('workbuddy', '输入框')
    expect(nodeAbsoluteName(a)).toBe('canonical::composer::1')
    expect(nodeAbsoluteName(b)).toBe('canonical::composer::1')
    expect(nodeDisplayNames(a).original).toBe('canonical::composer::1')
    expect(nodeDisplayNames(b).original).toBe('canonical::composer::1')
    expect(nodeDisplayNames(a).title).toBe('DSH 输入区')
    expect(nodeDisplayNames(b).title).toBe('输入框')
    // 绝对名必须是 ASCII 英文（可含路径/版本分隔符），不含中文
    expect(/^[\x20-\x7E]+$/.test(nodeAbsoluteName(a))).toBe(true)
  })

  it('未手动改名只显英文类型 ID；自动尾号不算手动改名；参数/预设在名称字段里也不影响绝对名', () => {
    const plain = { id: 'p', type: 'core.input.collect', data: {} }
    expect(nodeDisplayNames(plain)).toEqual({ title: 'core.input.collect', original: 'core.input.collect' })
    expect(nodeIsManuallyRenamed(plain)).toBe(false)
    const suffixed = { id: 'p2', type: 'core.input.collect', data: { title: 'core.input.collect 2', renamed: false } }
    expect(nodeDisplayNames(suffixed)).toEqual({ title: 'core.input.collect 2', original: 'core.input.collect' })
    const widgetTitle = { id: 'w', type: 'core.input.collect', data: { widgetValues: { title: '中文参数标题' } } }
    expect(nodeDisplayNames(widgetTitle).title).toBe('core.input.collect')
    expect(nodeAbsoluteName(widgetTitle)).toBe('core.input.collect')
  })

  it('手动改名：自定义名保留，灰色绝对名恒为英文 ID（旧数据无 renamed 标记也能判出）', () => {
    const legacy = { id: 'old', type: 'canonical::composer::1', data: { title: '输入框', h6PresetId: 'workbuddy' } }
    expect(nodeIsManuallyRenamed(legacy)).toBe(true)
    expect(nodeDisplayNames(legacy)).toEqual({ title: '输入框', original: 'canonical::composer::1' })
  })
})

describe('V34-2 样式遮挡 / 扇形文字置顶 / 改名交互', () => {
  const css = read('node-alpha-node-layout-fix.css')
  it('徽标避让双名：灰绝对名存在时锁点下移到文字块下方', () => {
    expect(css).toMatch(/\.alpha-node__bp-badge--below-orig\s*\{[^}]*top:\s*calc\(50% \+ 19px\)/)
    expect(read('node-blueprint-container-node.ts')).toMatch(/alpha-node__bp-badge--below-orig/)
  })

  it('扇形环打开时名字走顶部幽灵层（z 在扇区之上），原瓦片名隐藏防重影', () => {
    const bar = read('node-title-bar.ts')
    expect(bar).toMatch(/ringNameGhosts/)
    expect(bar).toMatch(/sel-name-ghost__main/)
    expect(bar).toMatch(/sel-name-ghosts/)
    expect(css).toMatch(/\.sel-name-ghosts\s*\{[^}]*z-index:\s*2/)
    expect(css).toMatch(/\.sel-name-ghost\s*\{[^}]*pointer-events:\s*auto/)
    expect(css).toMatch(/\.np-canvas:has\(\.sel-name-ghosts\)\s+\.alpha-node__tile-name\s*\{\s*visibility:\s*hidden/)
  })

  it('行内改名框：只盖主名行（按主名高度、横向加长），框外 pointerdown capture 收回', () => {
    const tile = read('node-tile-view.ts')
    expect(tile).toMatch(/alpha-node__tile-name-main/)
    const panel = read('node-canvas-panel.ts')
    expect(panel).toMatch(/document\.addEventListener\('pointerdown', onInlineRenameOutside, true\)/)
    expect(panel).toMatch(/function onInlineRenameOutside/)
    expect(panel).toMatch(/height: Math\.max\(16, Number\(r\.height\) \|\| 18\)/)
    // 右栏顶部：灰色英文绝对名 + 可单击改名的标题
    const rp = read('ui-RightPanel.vue')
    expect(rp).toMatch(/class="rsp-title-abs"/)
    expect(rp).toMatch(/headerAbsName = computed/)
    expect(rp).toMatch(/@click="startEditTitle"/)
    expect(rp).toMatch(/.rsp-title-abs\s*\{[^}]*color:\s*var\(--an-muted-foreground\)/)
  })
})
