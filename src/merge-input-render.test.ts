/**
 * 票04 · Houdini merge 白框的**渲染级**通电证明。
 * 走真链：mergeInputList(边表) → renderMergeInputBox(vnode) → 真实 DOM。
 * 另钉 renderCompactBar 的 graphOf 接线（模块级函数拿不到 setup 闭包，
 * 2026-12-20 真机犯过 "[getEdges is not defined]"）。
 */
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { createApp, h, type App, type VNode } from 'vue'
import { mergeInputList } from './merge-input-list.ts'
import { renderMergeInputBox } from './node-tile-view.ts'
import { renderCompactBar } from './node-registry.ts'

function mount(vnode: VNode | null): { host: HTMLElement; stop: () => void } {
  const host = document.createElement('div')
  document.body.appendChild(host)
  let app: App | null = createApp({ render: () => vnode as VNode })
  app.mount(host)
  return { host, stop: () => { app?.unmount(); app = null; host.remove() } }
}

const node = (id: string, label: string) => ({ id, type: '源', data: { label } })
const edge = (source: string) => ({ id: `e-${source}`, source, target: 'm', targetHandle: 'IN' })

describe('票04 · merge 白框渲染级通电', () => {
  it('R1 3 条入线 → DOM 白框 3 行，顺序 = 连线顺序', () => {
    const entries = mergeInputList(
      [edge('c'), edge('a'), edge('b')],
      [node('a', '甲'), node('b', '乙'), node('c', '丙')],
      'm',
    )
    const r = mount(renderMergeInputBox(entries))
    try {
      const box = r.host.querySelector('.alpha-node__merge-inputs')
      expect(box).not.toBeNull()
      expect(box!.getAttribute('data-merge-inputs')).toBe('3')
      const rows = [...box!.querySelectorAll('.alpha-node__merge-input-row')]
      expect(rows.map((row) => row.querySelector('.alpha-node__merge-input-label')?.textContent)).toEqual(['丙', '甲', '乙'])
      expect(rows.map((row) => row.getAttribute('data-order'))).toEqual(['1', '2', '3'])
    } finally { r.stop() }
  })

  it('R2 无入线 → 不画白框', () => {
    const r = mount(renderMergeInputBox(mergeInputList([], [node('a', '甲')], 'm')))
    try { expect(r.host.querySelector('.alpha-node__merge-inputs')).toBeNull() }
    finally { r.stop() }
  })

  it('R3 graphOf 接线存在（renderCompactBar 源码含 opts.graphOf 消费）', () => {
    // 真机曾因 renderCompactBar 直接引用 setup 闭包的 getEdges 而崩（[getEdges is not defined]）。
    // 该文件级判据按住这条线：白框入口必须经 opts 注入，不能跨作用域直取。
    const src = renderCompactBar.toString()
    expect(src).toContain('graphOf')
    expect(src).toContain('mergeInputList')
  })

  it('R4 没传 graphOf 不抛错（旧调用点零回归）', () => {
    // 用一个没有端口的最小 def，避开 VueFlow Handle 的 node.dimensions 依赖
    const r = mount(renderCompactBar('合并', null, { name: '合并' }, { id: 'm', data: {}, selected: false }, null, [], [], {}) as VNode)
    try { expect(r.host.querySelector('.alpha-node__merge-inputs')).toBeNull() }
    finally { r.stop() }
  })
})
