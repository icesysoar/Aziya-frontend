// @vitest-environment jsdom
// h6-v33-ring-shadow-naming.test.ts — HDA 扇形环 / 暗主题阴影 / 节点命名与单击改名
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { renderNodeTile } from './node-tile-view.ts'
import { nodeDisplayNames, nodeIsManuallyRenamed, nodeAbsoluteName } from './node-content.ts'
import { setLocale } from './ui-i18n.ts'

const read = (f: string) => readFileSync(resolve(process.cwd(), 'src', f), 'utf8')

describe('V33-1 HDA 扇形环与普通节点同套', () => {
  it('节点环不再跳过蓝图/HDA，只排除接口伪节点', () => {
    const bar = read('node-title-bar.ts')
    expect(bar).not.toMatch(/isBlueprintShell/)
    expect(bar).toMatch(/if \(id\) return isInterfaceNodeId\(id\) \? \{ kind: 'other' \} : \{ kind: 'node'/)
    expect(bar).toMatch(/if \(t && isInterfaceNodeId\(t\.id\)\) return null/)
  })
})

describe('V33-2 暗主题 HDA 偏移影可见', () => {
  it('暗档阴影为浅色半透明（不是黑叠黑），亮档仍深影', () => {
    const css = read('node-alpha-node-layout-fix.css')
    expect(css).toMatch(/--an-bp-shadow:\s*rgba\(255,\s*255,\s*255,\s*0\.2\)/)
    expect(css).toMatch(/--an-bp-shadow:\s*rgba\(0,\s*0,\s*0,\s*0\.16\)/)
    expect(css).toMatch(/drop-shadow\(5px 5px 0 var\(--an-bp-shadow\)\)/)
  })
})

describe('V33-3 绝对英文名 / 双名显示（V34 纠偏：绝对名恒为英文 type ID，不随语言/预设变）', () => {
  it('绝对名 = 英文节点类型 ID', () => {
    expect(nodeAbsoluteName({ id: 'a', type: 'canonical::composer::1', data: {} })).toBe('canonical::composer::1')
    expect(nodeAbsoluteName({ id: 'b', type: 'core.input.collect', data: {} })).toBe('core.input.collect')
    expect(nodeAbsoluteName({ id: 'c', type: 'comfyui-nodes/load-image', data: {} })).toBe('comfyui-nodes/load-image')
  })

  it('未手动改名只显英文默认名；自动尾号不算手动改名；手动改名出灰色英文绝对名', () => {
    setLocale('zh')
    const plain = { id: 'a', type: 'canonical::session-list::1', data: {} }
    expect(nodeDisplayNames(plain)).toEqual({ title: 'canonical::session-list::1', original: 'canonical::session-list::1' })
    const suffixed = { id: 'b', type: 'canonical::session-list::1', data: { title: 'canonical::session-list::1 2' } }
    expect(nodeIsManuallyRenamed(suffixed)).toBe(false)
    expect(nodeDisplayNames(suffixed)).toEqual({ title: 'canonical::session-list::1 2', original: 'canonical::session-list::1' })
    const renamed = { id: 'c', type: 'canonical::session-list::1', data: { title: '任务列表', renamed: true } }
    expect(nodeDisplayNames(renamed)).toEqual({ title: '任务列表', original: 'canonical::session-list::1' })
    expect(nodeIsManuallyRenamed(renamed)).toBe(true)
    const legacyRenamed = { id: 'd', type: 'core.input.collect', data: { title: '入口收集', label: '输入收集' } }
    expect(nodeIsManuallyRenamed(legacyRenamed)).toBe(true)
    expect(nodeDisplayNames(legacyRenamed)).toEqual({ title: '入口收集', original: 'core.input.collect' })
  })

  it('切换语言/预设不改绝对名；手动改名的自定义名保留、灰原名为英文绝对名', () => {
    setLocale('zh')
    try {
      setLocale('en')
      const plain = { id: 'a', type: 'canonical::composer::1', data: { h6PresetId: 'deepseek' } }
      expect(nodeDisplayNames(plain)).toEqual({ title: 'Composer', original: 'canonical::composer::1' })
      const renamed = { id: 'c', type: 'canonical::composer::1', data: { title: '输入框', renamed: true, h6PresetId: 'workbuddy' } }
      expect(nodeDisplayNames(renamed)).toEqual({ title: '输入框', original: 'canonical::composer::1' })
      const sameTypeOtherPreset = { id: 'd', type: 'canonical::composer::1', data: { title: 'DSH 输入区', renamed: true, h6PresetId: 'deepseek' } }
      expect(nodeDisplayNames(sameTypeOtherPreset).original).toBe(nodeDisplayNames(renamed).original)
    } finally {
      setLocale('zh')
    }
  })

  it('瓦片：双名灰原名在上/主名在下；单击名字派发行内改名事件（锚在主名行）', () => {
    const w = mount(defineComponent({
      render: () => renderNodeTile('comfyui-nodes/load-image', { display_name: 'Load Image' }, { id: 'n1', data: {} }, {
        displayTitle: '深度求索', origName: 'comfyui-nodes/load-image',
      }),
    }))
    const nameEl = w.find('.alpha-node__tile-name')
    expect(nameEl.exists()).toBe(true)
    const kids = nameEl.element.children
    expect(kids[0].className).toContain('alpha-node__tile-name-orig')
    expect(kids[0].textContent).toBe('comfyui-nodes/load-image')
    expect(kids[1].className).toContain('alpha-node__tile-name-main')
    expect(kids[1].textContent).toBe('深度求索')
    const events: any[] = []
    const onEdit = (e: Event) => events.push((e as CustomEvent).detail)
    window.addEventListener('alpha-node-name-edit', onEdit)
    try {
      nameEl.trigger('click')
      expect(events).toHaveLength(1)
      expect(events[0].nodeId).toBe('n1')
      expect(events[0].title).toBe('深度求索')
      expect(events[0].rect).toBeTruthy()
    } finally {
      window.removeEventListener('alpha-node-name-edit', onEdit)
    }
  })

  it('交互接线：画布监听单击改名事件并渲染行内输入框；右栏标题单击即改；写口打 renamed 标记', () => {
    const panel = read('node-canvas-panel.ts')
    expect(panel).toMatch(/alpha-node-name-edit/)
    expect(panel).toMatch(/alpha-node__inline-rename-input/)
    expect(panel).toMatch(/commitInlineRename/)
    expect(panel).toMatch(/onInlineRenameOutside/)
    const rp = read('ui-RightPanel.vue')
    expect(rp).toMatch(/@click="startEditTitle"/)
    expect(rp).toMatch(/rsp-title-abs/)
    expect(rp).toMatch(/nodeAbsoluteName/)
    const ops = read('composable-use-node-operations.ts')
    expect(ops).toMatch(/d\.renamed = !!final && final !== base/)
    const css = read('node-alpha-node-layout-fix.css')
    expect(css).toMatch(/\.alpha-node__tile-name\s*\{[^}]*flex-direction:\s*column/)
    expect(css).toMatch(/\.alpha-node__tile-name-orig\s*\{[^}]*display:\s*block/)
    // V34：徽标避让双名（下移到第二行以下）
    expect(css).toMatch(/\.alpha-node__bp-badge--below-orig\s*\{[^}]*top:\s*calc\(50% \+ 19px\)/)
    // V34：扇形环顶部名字层
    expect(css).toMatch(/\.sel-name-ghost\b/)
    expect(read('node-title-bar.ts')).toMatch(/sel-name-ghosts/)
  })
})
