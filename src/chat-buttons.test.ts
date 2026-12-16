// @vitest-environment jsdom
/**
 * 聊天页按钮族与交互契约 —— 参照 openaziya 聊天工作流.button 族（azb__btn）
 * 判据：
 *  1. 聊天页里每一颗按钮都走壳标准按钮族，不许再画私有形状；
 *  2. 文件选择有「选择文件」标准按钮外观（原生 input 只做落点，不裸奔）；
 *  3. 结构化列表的添加/删除行走同一族按钮；
 *  4. 按钮必须有真交互：发送进消息流、会话能切换、工具卡能折叠。
 * 全部在改动前写，先跑出失败证据。
 */
import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

const BTN = 'azb__btn'

describe('按钮统一 · 壳标准族', () => {
  it('聊天页自己画的按钮都带壳标准按钮族', async () => {
    const { default: ChatWorkbench } = await import('./ui-ChatWorkbench.vue')
    const wrapper = mount(ChatWorkbench)
    // 只查页面自己画的按钮（cw__ 前缀）：控件内部专用按钮（number-step 等）由各自皮肤负责，
    // 原版同样是专用类，不在这里一并判；文件选择与结构列表另有专门用例。
    const own = wrapper.findAll('button').filter((b) => b.classes().some((c) => c.startsWith('cw__')))
    expect(own.length, '聊天页至少要有一颗自带按钮').toBeGreaterThan(0)
    const strangers = own.filter((b) => !b.classes().includes(BTN))
    expect(strangers.map((b) => b.html()).join('\n'), '这些按钮没走壳标准族').toBe('')
    wrapper.unmount()
  })

  it('文件选择控件渲染出「选择文件」标准按钮，原生 input 只做落点', async () => {
    const { AnFile } = await import('./core-file-picker.ts')
    const wrapper = mount(AnFile, { props: { modelValue: '' } })
    const btn = wrapper.findAll(`.${BTN}`).find((b) => b.text().includes('选择文件'))
    expect(btn, '缺少「选择文件」标准按钮').toBeTruthy()
    expect(wrapper.find('input[type=file]').exists(), '原生 input 必须保留作文件落点').toBe(true)
    wrapper.unmount()
  })

  it('结构化列表的添加/删除行走同一族按钮', async () => {
    const { AnStructList } = await import('./node-struct-list.ts')
    const wrapper = mount(AnStructList, {
      props: {
        modelValue: [{ name: 'wm' }],
        fields: [{ key: 'name', label: '名称', kind: 'text' }],
      },
    })
    const add = wrapper.find('.an-struct-list__add')
    const del = wrapper.find('.an-struct-list__del')
    expect(add.classes(), '添加一行必须走壳按钮族').toContain(BTN)
    expect(del.classes(), '删除行必须走壳按钮族').toContain(BTN)
    wrapper.unmount()
  })
})

describe('聊天页交互 · 按钮点了有反应', () => {
  it('发送按钮把输入追加成一条用户消息', async () => {
    const { default: ChatWorkbench } = await import('./ui-ChatWorkbench.vue')
    const wrapper = mount(ChatWorkbench)
    const before = wrapper.findAll('.cw__msg').length
    await wrapper.find('textarea[aria-label="消息输入"]').setValue('帮我核对第四段来源')
    await wrapper.find('.cw__send').trigger('click')
    expect(wrapper.findAll('.cw__msg').length).toBe(before + 1)
    expect(wrapper.text()).toContain('帮我核对第四段来源')
    wrapper.unmount()
  })

  it('会话项点击后选中态跟着切', async () => {
    const { default: ChatWorkbench } = await import('./ui-ChatWorkbench.vue')
    const wrapper = mount(ChatWorkbench)
    const sessions = wrapper.findAll('.cw__session')
    expect(sessions.length).toBeGreaterThan(1)
    expect(sessions[0].classes()).toContain('is-on')
    await sessions[1].trigger('click')
    expect(sessions[0].classes()).not.toContain('is-on')
    expect(sessions[1].classes()).toContain('is-on')
    wrapper.unmount()
  })

  it('工具卡可折叠，详情收起后不再显示', async () => {
    const { default: ChatWorkbench } = await import('./ui-ChatWorkbench.vue')
    const wrapper = mount(ChatWorkbench)
    const card = wrapper.find('.cw__tool')
    expect(card.exists()).toBe(true)
    expect(wrapper.find('.cw__tool-detail').isVisible()).toBe(true)
    await card.find('button').trigger('click')
    expect(wrapper.find('.cw__tool-detail').exists()).toBe(false)
    wrapper.unmount()
  })
})
