// @vitest-environment jsdom
/**
 * 消息操作条契约 —— 对照 openaziya 聊天工作流 AA3.7 的现行口径：
 *   用户消息：复制 / 引用 / 编辑（赞踩/分支/导出已于 2026-11-12 删除）
 *   助手消息：复制 / 重生成 / 删除
 * 所有操作钮走原版同一档图标按钮 azb__btn--icon，且点击必须有真反应。
 */
import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

async function fresh() {
  const { default: ChatWorkbench } = await import('./ui-ChatWorkbench.vue')
  return mount(ChatWorkbench)
}

describe('消息操作条 · 按原版补齐', () => {
  it('用户消息有复制/引用/编辑，助手消息有复制/重生成/删除，全部走壳图标按钮', async () => {
    const wrapper = await fresh()
    const user = wrapper.findAll('.cw__msg--user')[0]
    const assistant = wrapper.findAll('.cw__msg--assistant')[0]
    const acts = (root: typeof user) => root.findAll('[data-msg-action]').map((b) => b.attributes('data-msg-action'))
    expect(acts(user)).toEqual(['copy', 'quote', 'edit'])
    expect(acts(assistant)).toEqual(['copy', 'regenerate', 'delete'])
    for (const b of [...user.findAll('[data-msg-action]'), ...assistant.findAll('[data-msg-action]')]) {
      expect(b.classes(), `${b.attributes('data-msg-action')} 必须走壳图标按钮`).toContain('azb__btn--icon')
    }
    wrapper.unmount()
  })

  it('复制钮把消息文本写进剪贴板，并给出可见反馈', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const wrapper = await fresh()
    const text = wrapper.findAll('.cw__msg--user')[0].find('.cw__text').text()
    await wrapper.findAll('.cw__msg--user')[0].find('[data-msg-action="copy"]').trigger('click')
    expect(writeText).toHaveBeenCalledWith(text)
    expect(wrapper.text()).toContain('已复制')
    vi.unstubAllGlobals()
    wrapper.unmount()
  })

  it('引用钮把那条消息挂到输入区，可取消', async () => {
    const wrapper = await fresh()
    const text = wrapper.findAll('.cw__msg--user')[0].find('.cw__text').text()
    await wrapper.findAll('.cw__msg--user')[0].find('[data-msg-action="quote"]').trigger('click')
    expect(wrapper.find('.cw__quote-bar').exists()).toBe(true)
    expect(wrapper.find('.cw__quote-bar').text()).toContain(text)
    await wrapper.find('[data-quote-cancel]').trigger('click')
    expect(wrapper.find('.cw__quote-bar').exists()).toBe(false)
    wrapper.unmount()
  })

  it('编辑钮进入编辑态，保存后消息文本真的改掉', async () => {
    const wrapper = await fresh()
    const msg = wrapper.findAll('.cw__msg--user')[0]
    await msg.find('[data-msg-action="edit"]').trigger('click')
    const field = wrapper.find('.cw__edit-field')
    expect(field.exists()).toBe(true)
    await field.setValue('改成这句话')
    await wrapper.find('[data-edit-save]').trigger('click')
    expect(wrapper.findAll('.cw__msg--user')[0].find('.cw__text').text()).toBe('改成这句话')
    wrapper.unmount()
  })

  it('重生成钮追加一条助手消息；删除钮移除对应消息', async () => {
    const wrapper = await fresh()
    const before = wrapper.findAll('.cw__msg').length
    await wrapper.findAll('.cw__msg--assistant')[0].find('[data-msg-action="regenerate"]').trigger('click')
    expect(wrapper.findAll('.cw__msg').length).toBe(before + 1)
    const afterRegen = wrapper.findAll('.cw__msg').length
    await wrapper.findAll('.cw__msg--assistant')[0].find('[data-msg-action="delete"]').trigger('click')
    expect(wrapper.findAll('.cw__msg').length).toBe(afterRegen - 1)
    wrapper.unmount()
  })
})
