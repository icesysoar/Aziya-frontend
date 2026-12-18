/**
 * node-shape-ui-wiring.test.ts — 形状面板「点了真生效」的静态接线锁。
 * 颜色曾踩过坑：事件在 RightPanel 发出，但转发壳漏接 → fallthrough attr，点了没反应。
 * 这里锁住 update-node-shape 三层齐全：面板发 → 转发壳转 → 画布写。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const src = (f: string) => readFileSync(resolve(__dirname, f), 'utf8')

describe('形状选择 UI 三层接线', () => {
  it('RightPanel 声明并发出 update-node-shape', () => {
    const s = src('ui-RightPanel.vue')
    expect(s).toContain("'update-node-shape'")
    expect(s).toContain('pickShape')
    expect(s).toContain('rsp-shapes') // 面板真渲染出来，不是只有 emit
  })

  it('RightSidePanel 转发层没漏接（颜色踩过的 fallthrough 坑）', () => {
    const s = src('ui-RightSidePanel.vue')
    expect(s).toContain("'update-node-shape'")
    expect(s).toContain('onUpdateNodeShape')
    expect(s).toContain('@update-node-shape="onUpdateNodeShape"')
  })

  it('CanvasPanel 把事件接到 onSetNodeShape 写口', () => {
    const s = src('node-canvas-panel.ts')
    expect(s).toContain('onUpdateNodeShape: onSetNodeShape')
  })

  it('写口落 data.shape（经 setNodeShapeData），与渲染层同口径', () => {
    const s = src('composable-use-node-operations.ts')
    expect(s).toContain('function onSetNodeShape')
    expect(s).toContain('setNodeShapeData(nodes.value')
  })
})
