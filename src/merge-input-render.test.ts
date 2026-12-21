/**
 * 合并节点输入清单的**渲染级**通电证明（2026-12-21 改版）。
 * 用户裁定：入线清单不画在牌身下面，改在右侧参数面板的「输入」分组。
 * 走真链：mergeInputList(边表) → renderMergeInputPanel(vnode) → 真实 DOM。
 */
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createApp, h, type App, type VNode } from 'vue'
import { mergeInputList } from './merge-input-list.ts'
import { renderMergeInputPanel } from './merge-input-panel.ts'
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

describe('合并输入清单 · 参数面板渲染', () => {
  it('R1 3 条入线 → 面板 3 行，顺序 = 连线顺序', () => {
    const entries = mergeInputList(
      [edge('c'), edge('a'), edge('b')],
      [node('a', '甲'), node('b', '乙'), node('c', '丙')],
      'm',
    )
    const r = mount(renderMergeInputPanel(entries))
    try {
      const box = r.host.querySelector('.rsp-merge-inputs')
      expect(box).not.toBeNull()
      expect(box!.getAttribute('data-merge-inputs')).toBe('3')
      const rows = [...box!.querySelectorAll('.rsp-merge-input-row')]
      expect(rows.map((row) => row.querySelector('.rsp-merge-input-label')?.textContent)).toEqual(['丙', '甲', '乙'])
      expect(rows.map((row) => row.getAttribute('data-order'))).toEqual(['1', '2', '3'])
    } finally { r.stop() }
  })

  it('R2 无入线 → 面板不画清单', () => {
    const r = mount(renderMergeInputPanel(mergeInputList([], [node('a', '甲')], 'm')))
    try { expect(r.host.querySelector('.rsp-merge-inputs')).toBeNull() }
    finally { r.stop() }
  })

  it('R3 牌身不再消费 mergeInputList；面板是真消费方', () => {
    expect(renderCompactBar.toString()).not.toContain('mergeInputList')
    const panel = readFileSync(resolve(process.cwd(), 'src/ui-RightPanel.vue'), 'utf8')
    expect(panel).toContain('mergeInputList(')
    expect(panel).toContain('<MergeInputPanel')
  })

  it('R4 没传 graphOf 不抛错，也不在牌下留旧白框', () => {
    const r = mount(renderCompactBar('合并', null, { name: '合并' }, { id: 'm', data: {}, selected: false }, null, [], [], {}) as VNode)
    try { expect(r.host.querySelector('[data-merge-inputs]')).toBeNull() }
    finally { r.stop() }
  })
})
