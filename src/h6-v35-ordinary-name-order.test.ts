// @vitest-environment jsdom
// h6-v35-ordinary-name-order.test.ts — 普通节点与原版 Houdini 命名同序：灰原名=英文绝对 ID，主名=本地默认名/自定义名
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { renderNodeTile } from './node-tile-view.ts'
import { nodeDisplayNames, nodeAbsoluteName, nodeIsManuallyRenamed } from './node-content.ts'
import { setLocale } from './ui-i18n.ts'

const read = (f: string) => readFileSync(resolve(process.cwd(), 'src', f), 'utf8')

describe('V35 普通节点命名与原版同序（不弄反）', () => {
  it('1. 中文界面：内部普通原子主名=中文默认名，灰原名为英文绝对 ID', () => {
    setLocale('zh')
    try {
      const atom = { id: 'in', type: 'core.input.collect', data: { nodeType: 'core.input.collect', label: '输入收集' } }
      expect(nodeAbsoluteName(atom)).toBe('core.input.collect')
      expect(nodeIsManuallyRenamed(atom)).toBe(false)
      expect(nodeDisplayNames(atom)).toEqual({ title: '输入收集', original: 'core.input.collect' })
    } finally {
      setLocale('zh')
    }
  })

  it('2. 瓦片 DOM：灰色原名在上为英文类型 ID，主名在下为中文默认名', () => {
    const w = mount(defineComponent({
      render: () => renderNodeTile('core.input.collect', { display_name: '输入收集' }, { id: 'in', data: { label: '输入收集' } }, {
        displayTitle: '输入收集', origName: 'core.input.collect',
      }),
    }))
    const el = w.find('.alpha-node__tile-name')
    expect(el.exists()).toBe(true)
    const kids = el.element.children
    expect(kids[0].className).toContain('alpha-node__tile-name-orig')
    expect(kids[0].textContent).toBe('core.input.collect')
    expect(kids[1].className).toContain('alpha-node__tile-name-main')
    expect(kids[1].textContent).toBe('输入收集')
  })

  it('3. 自动尾号不算手动改名，主名保留尾号；手动改名后灰名仍为英文 ID', () => {
    setLocale('zh')
    try {
      const auto = { id: 'c2', type: 'core.branch.gate', data: { label: '分支闸', title: '分支闸 2' } }
      expect(nodeIsManuallyRenamed(auto)).toBe(false)
      expect(nodeDisplayNames(auto)).toEqual({ title: '分支闸 2', original: 'core.branch.gate' })
      const manual = { id: 'c3', type: 'core.branch.gate', data: { label: '分支闸', title: '我的分支', renamed: true } }
      expect(nodeIsManuallyRenamed(manual)).toBe(true)
      expect(nodeDisplayNames(manual)).toEqual({ title: '我的分支', original: 'core.branch.gate' })
    } finally {
      setLocale('zh')
    }
  })

  it('4. 蓝图 HDA 维持已确认对的样子：灰英文 type ID + 中文主名', () => {
    setLocale('zh')
    try {
      const hda = { id: 'wb_input_1', type: 'canonical::composer::1', data: { title: '输入框', h6PresetId: 'workbuddy' } }
      expect(nodeDisplayNames(hda)).toEqual({ title: '输入框', original: 'canonical::composer::1' })
      // 切预设不改绝对名
      const other = { id: 'n_input', type: 'canonical::composer::1', data: { title: 'DSH 输入区', h6PresetId: 'deepseek' } }
      expect(nodeDisplayNames(other).original).toBe('canonical::composer::1')
    } finally {
      setLocale('zh')
    }
  })

  it('5. 英文界面：普通节点默认主名取英文默认名，灰原名仍是绝对 ID', () => {
    setLocale('zh')
    try {
      setLocale('en')
      const atom = { id: 'in', type: 'core.input.collect', data: { label: '输入收集' } }
      expect(nodeDisplayNames(atom)).toEqual({ title: 'Input Collect', original: 'core.input.collect' })
    } finally {
      setLocale('zh')
    }
  })

  it('6. 写口以默认名作基准：改回默认名即不算手动改名', () => {
    const ops = read('composable-use-node-operations.ts')
    expect(ops).toMatch(/nodeDefaultName/)
    expect(ops).toMatch(/d\.renamed = !!final && final !== base/)
    const content = read('node-content.ts')
    expect(content).toMatch(/getLocale/)
    expect(content).toMatch(/zhDefaultNodeName/)
    expect(content).toMatch(/englishNodeNameOf/)
  })
})
