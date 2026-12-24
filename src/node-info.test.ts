// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { defineComponent } from 'vue'
import { mount } from '@vue/test-utils'
import { openNodeInfo, closeNodeInfo, isNodeInfoOpen, buildNodeInfoElement, nodeInfoElement } from './node-info.ts'
import { buildNodeErrorElement } from './node-error-view.ts'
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

describe('Node Info（Houdini 实拍结构：标题 + 折叠错误区 + 三角行）', () => {
  it('头部节点名/类型；Error/Warning/Message 分组与可折叠行', () => {
    const el = buildNodeInfoElement(SAMPLE)
    expect(el.classList.contains('an-node-info')).toBe(true)
    expect(el.querySelector('.an-node-info__title')?.textContent).toBe('种子 (Seed)')
    expect(el.querySelector('.an-node-info__type')?.textContent).toBe('common/seed')

    const err = el.querySelector('.an-node-info__section[data-severity="error"]') as HTMLElement
    expect(err).toBeTruthy()
    expect(err.querySelector('.an-node-info__section-label')?.textContent).toBe('1 Error')
    expect(err.querySelector('.an-node-info__section-head .an-error-tri')).toBeTruthy()
    const rows = err.querySelectorAll('.an-node-info__row')
    expect(rows.length).toBe(1)
    expect(rows[0].querySelector('.an-node-info__row-icon .an-error-tri')).toBeTruthy()
    expect(rows[0].querySelector('.an-node-info__msg')?.textContent).toBe('执行器报错：输入字段 selectedDoc 缺失')

    expect(el.querySelector('.an-node-info__section[data-severity="warning"] .an-node-info__section-label')?.textContent).toBe('1 Warning')
    expect(el.querySelector('.an-node-info__section[data-severity="message"] .an-node-info__section-label')?.textContent).toBe('1 Message')

    // 点折叠行收起/展开（默认展开）
    const head = err.querySelector('.an-node-info__section-head') as HTMLButtonElement
    const body = err.querySelector('.an-node-info__section-body') as HTMLElement
    expect(body.hidden).toBe(false)
    head.click()
    expect(head.getAttribute('aria-expanded')).toBe('false')
    expect(body.hidden).toBe(true)
    head.click()
    expect(body.hidden).toBe(false)
  })

  it('统计两列：Last Cook Time / Total Cooks', () => {
    const el = buildNodeInfoElement({
      ...SAMPLE,
      stats: [{ label: 'Last Cook Time', value: '3ms' }, { label: 'Total Cooks', value: '2' }],
    })
    const labels = [...el.querySelectorAll('.an-node-info__stat-label')].map((e) => e.textContent)
    const values = [...el.querySelectorAll('.an-node-info__stat-value')].map((e) => e.textContent)
    expect(labels).toEqual(['Last Cook Time', 'Total Cooks'])
    expect(values).toEqual(['3ms', '2'])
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

  it('运行时 error：点红三角 / MMB 都把统一错误视图数据送到应用面板，不再弹浮窗', async () => {
    setNodeRuntime('n1', { status: 'error', cookCount: 2, revision: 1, cached: false, duration: 12.5 })
    setNodeErrorText('n1', '执行器报错：输入字段 selectedDoc 缺失')
    const wrapper = mountTile('n1')
    const mark = wrapper.find('.alpha-node__tile-error')
    expect(mark.exists()).toBe(true)
    expect(mark.attributes('role')).toBe('button')
    expect(wrapper.find('.an-chip').exists()).toBe(true)
    const events: any[] = []
    const onOpen = (e: Event) => events.push((e as CustomEvent).detail)
    window.addEventListener('alpha-node-page-open', onOpen)

    await mark.trigger('click')
    expect(isNodeInfoOpen()).toBe(false)
    expect(events.length).toBe(1)
    expect(events[0].nodeId).toBe('n1')
    const pane = buildNodeErrorElement(events[0].info)
    expect(pane.querySelector('.an-node-error__kind')?.textContent).toBe('节点执行失败')
    expect(pane.querySelector('.an-node-error__message')?.textContent).toContain('执行器报错')
    expect(pane.querySelectorAll('.an-error-tri').length).toBe(1)

    await wrapper.find('.alpha-node__tile').trigger('mousedown', { button: 1 })
    expect(events.length).toBe(2)
    expect(isNodeInfoOpen()).toBe(false)
    window.removeEventListener('alpha-node-page-open', onOpen)
    wrapper.unmount()
  })

  it('缺节点：错误原因经同一事件桥交给应用面板（节点画面仍只有名字）', async () => {
    // 缺节点组件把标准错误视图数据经 renderNodeTile 的 error 传给应用面板
    //（Handle 需要 vue-flow 注入，裸 jsdom 挂不了整颗组件；节点画面只有名字由 node-error-card.test 钉住）
    const comp = getMissingNodeComponent('demo.missing/node')
    expect(comp).toBeTruthy()
    const fs = await import('node:fs')
    const src = fs.readFileSync('src/node-error-card.ts', 'utf8')
    expect(src).toContain('nodeErrorDataOfNode')

    const wrapper = mountTile('m1', 'demo.missing/node', {
      badges: [{ kind: 'error', title: 'Error Badge' }],
      error: {
        kind: 'missing', kindLabel: '节点加载失败', nodeTitle: 'demo.missing/node',
        message: '包加载失败：入口文件缺失', hint: '装好对应节点包，或在「节点包」里确认已启用；修好后重载工作流即可恢复。',
      },
    })
    expect(wrapper.find('.alpha-node__tile-name').text()).toBe('demo.missing/node')
    expect(wrapper.find('.an-chip').exists()).toBe(true)
    const events: any[] = []
    const onOpen = (e: Event) => events.push((e as CustomEvent).detail)
    window.addEventListener('alpha-node-page-open', onOpen)
    await wrapper.find('.alpha-node__tile-error').trigger('click')
    expect(isNodeInfoOpen()).toBe(false)
    expect(events.length).toBe(1)
    const pane = buildNodeErrorElement(events[0].info)
    expect(pane.textContent).toContain('包加载失败：入口文件缺失')
    expect(pane.textContent).toContain('节点包')
    window.removeEventListener('alpha-node-page-open', onOpen)
    wrapper.unmount()
  })
})
