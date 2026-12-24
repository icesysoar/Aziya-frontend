// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { openNodeInfo, closeNodeInfo, isNodeInfoOpen, buildNodeInfoElement, nodeInfoElement } from './node-info.ts'
import { renderNodeTile } from './node-tile-view.ts'
import { clearNodeRuntime, setNodeRuntime, clearNodeErrorText, setNodeErrorText } from './core-execution-status.ts'
import { getMissingNodeComponent } from './node-error-card.ts'

const SAMPLE = {
  title: '种子 (Seed)',
  type: 'common/seed',
  rows: [
    { severity: 'error' as const, message: '执行器报错：输入字段 selectedDoc 缺失' },
    { severity: 'warning' as const, message: '参数被忽略' },
    { severity: 'message' as const, message: '普通消息' },
  ],
}

function mountTile(id: string, type = 'common/seed', opts: Record<string, unknown> = {}) {
  return mount(defineComponent({
    name: 'InfoProbe',
    render: () => renderNodeTile(type, null, { id, data: {}, selected: false }, opts),
  }), { attachTo: document.body })
}

afterEach(() => {
  closeNodeInfo()
  clearNodeRuntime('n1')
  clearNodeErrorText('n1')
  document.body.innerHTML = ''
})

describe('Node Info（Houdini error.mako 表格）', () => {
  it('Error/Warning/Message 三行：key 右列、value 原文，class 与 error.mako 一致', () => {
    const el = buildNodeInfoElement(SAMPLE)
    expect(el.classList.contains('an-node-info')).toBe(true)
    expect(el.querySelector('.an-node-info__table')).toBeTruthy()
    expect(el.querySelector('td.error.key')?.textContent).toBe('Error')
    expect(el.querySelector('td.error.value')?.textContent).toBe('执行器报错：输入字段 selectedDoc 缺失')
    expect(el.querySelector('td.warning.key')?.textContent).toBe('Warning')
    expect(el.querySelector('td.warning.value')?.textContent).toBe('参数被忽略')
    expect(el.querySelector('td.message.key')?.textContent).toBe('Message')
    expect(el.querySelector('td.message.value')?.textContent).toBe('普通消息')
    // tr 不带 severity class（error.mako 的 class 只在 td 上，避免 font-size:large 叠乘）
    expect(el.querySelector('tr[class]')).toBeNull()
  })

  it('临时打开（按住 MMB）：松手关闭；固定打开：点外面或 Esc 关闭', () => {
    const anchor = document.createElement('div')
    document.body.appendChild(anchor)
    openNodeInfo(anchor, SAMPLE)
    // body 下包一层 .node-editor-shell 吃主题 token（Houdini 浮窗不是深色写死）
    expect(nodeInfoElement()?.closest('.node-editor-shell')).toBeTruthy()
    expect(isNodeInfoOpen()).toBe(true)
    window.dispatchEvent(new MouseEvent('mouseup'))
    expect(isNodeInfoOpen()).toBe(false)

    openNodeInfo(anchor, SAMPLE, { pinned: true })
    window.dispatchEvent(new MouseEvent('mouseup'))
    expect(isNodeInfoOpen()).toBe(true)
    document.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    expect(isNodeInfoOpen()).toBe(false)

    openNodeInfo(anchor, SAMPLE, { pinned: true })
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(isNodeInfoOpen()).toBe(false)
  })

  it('运行时 error：点徽标打开 Node Info 读到错误文本；按住 MMB 临时看、松手关', async () => {
    setNodeRuntime('n1', { status: 'error', cookCount: 1, revision: 1, cached: false })
    setNodeErrorText('n1', '执行器报错：输入字段 selectedDoc 缺失')
    const wrapper = mountTile('n1')
    const dot = wrapper.find('.alpha-node__tile-badge[data-badge="error"]')
    expect(dot.exists()).toBe(true)
    expect(dot.classes()).toContain('alpha-node__tile-badge--clickable')
    await dot.trigger('click')
    expect(isNodeInfoOpen()).toBe(true)
    expect(nodeInfoElement()?.querySelector('td.error.value')?.textContent).toContain('执行器报错')
    closeNodeInfo()

    await wrapper.find('.alpha-node__tile').trigger('mousedown', { button: 1 })
    expect(isNodeInfoOpen()).toBe(true)
    window.dispatchEvent(new MouseEvent('mouseup'))
    expect(isNodeInfoOpen()).toBe(false)

    await wrapper.find('.alpha-node__tile').trigger('mousedown', { button: 1, ctrlKey: true })
    expect(isNodeInfoOpen()).toBe(true)
    wrapper.unmount()
  })

  it('缺节点：错误原因交给 Node Info，点红点徽标能读到（节点画面仍只有名字）', async () => {
    // 缺节点组件把原因/恢复提示经 renderNodeTile 的 info.errors 传给 Node Info
    //（Handle 需要 vue-flow 注入，裸 jsdom 挂不了整颗组件；节点画面只有名字由 node-error-card.test 钉住）
    const comp = getMissingNodeComponent('demo.missing/node')
    expect(comp).toBeTruthy()
    const fs = await import('node:fs')
    const src = fs.readFileSync('src/node-error-card.ts', 'utf8')
    expect(src).toContain('info: { errors: [`${info.reason} ${info.hint}`] }')

    const wrapper = mountTile('m1', 'demo.missing/node', {
      badges: [{ kind: 'error', title: 'Error Badge' }],
      info: { errors: ['包加载失败：入口文件缺失 装好对应节点包，或在「节点包」里确认已启用；修好后重载工作流即可恢复。'] },
    })
    expect(wrapper.find('.alpha-node__tile-name').text()).toBe('demo.missing/node')
    await wrapper.find('.alpha-node__tile-badge[data-badge="error"]').trigger('click')
    expect(isNodeInfoOpen()).toBe(true)
    const text = nodeInfoElement()?.querySelector('td.error.value')?.textContent || ''
    expect(text).toContain('包加载失败：入口文件缺失')
    expect(text).toContain('节点包')
    wrapper.unmount()
  })
})
