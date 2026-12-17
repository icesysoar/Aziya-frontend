/**
 * node-color-render.test.ts — 类型色表的渲染级通电证明（Houdini default.nodecolors → --node-color）。
 *
 * 现有 node-type-color.test.ts 只有源码字符串断言（registry 里含 resolveNodeColor / '--node-color'），
 * 那是"接线存在"的证据，不是"类型色真落到节点 style"的证据。这里走真实两段链：
 *   resolveNodeColor({type}) → nodeColor 参数 → renderCompactBar 根 vnode 的 style['--node-color']
 * 证伪：把 --node-color 从渲染 style 删掉 → 断言必须红。
 * 默认视觉零变化：只验证既有已接通的路径，不改任何默认值。
 */
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createApp, h, type App, type VNode } from 'vue'
import { nodeColorOf } from './node-color-map.ts'
import { resolveNodeColor } from './node-type-color.ts'
import { renderCompactBar } from './node-registry.ts'

const TYPE = 'comfyui-nodes/load-image'

function renderNode(nodeColor: string | null): { host: HTMLElement; stop: () => void } {
  const host = document.createElement('div')
  document.body.appendChild(host)
  let app: App | null = createApp({
    // vnode 必须在 render 内创建（根 vnode 带 ref，hoisted 会触发 Vue 警告）
    render: () => renderCompactBar(
      TYPE, null, null,
      { id: 'color-probe', data: {}, selected: false },
      nodeColor, [], [], {},
    ) as VNode,
  })
  app.mount(host)
  return { host, stop: () => { app?.unmount(); app = null; host.remove() } }
}

describe('Houdini 类型色 — 渲染级通电', () => {
  it('211 条类型色在包没声明色时经 resolveNodeColor 派生，真落到节点 --node-color', () => {
    const derived = resolveNodeColor({ declaredColor: '', defColor: '', type: TYPE })
    expect(derived).toBe(nodeColorOf('Sop/file'))

    const r = renderNode(derived)
    try {
      // DOM 级：Vue 把查表结果规范化进真实元素的 inline style（不是只在注释里）
      const el = r.host.firstElementChild as HTMLElement
      expect(el.style.getPropertyValue('--node-color')).toBe(derived)
    } finally { r.stop() }
  })

  it('类型色只写 --node-color，不写 --node-bg（素板裁定）', () => {
    const derived = resolveNodeColor({ declaredColor: '', defColor: '', type: TYPE })!
    const r = renderNode(derived)
    try {
      const el = r.host.firstElementChild as HTMLElement
      expect(el.style.getPropertyValue('--node-bg')).toBe('')
    } finally { r.stop() }
  })

  it('未知类型返回 null（CSS 中性灰兜底），不硬造颜色', () => {
    expect(resolveNodeColor({ declaredColor: '', defColor: '', type: 'unregistered/xyz' })).toBeNull()
    const r = renderNode(null)
    try {
      const el = r.host.firstElementChild as HTMLElement
      expect(el.style.getPropertyValue('--node-color')).toBe('')
    } finally { r.stop() }
  })
})
