/**
 * wire-style-render.test.ts — 连线样式表的渲染级通电证明。
 *
 * 此前的 wire-style-table.test.ts 只有源码字符串断言（edge 源码含 resolveWireStyle 等），
 * 那是"接线存在"的证据，不是"规则能改渲染"的证据。这里直接渲染边组件：
 *   默认空表 → stroke-width 1.33（EDGE.WIDTH）/ var(--an-wire)
 *   往表注入一行 → stroke / width / dash 真的跟着变
 * 证伪：把 setup 里的查表结果从 style 里删掉 → "规则生效"那条必须红。
 */
// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { createApp, h, type App } from 'vue'
import { createPinia } from 'pinia'
import { Position } from '@vue-flow/core'
import { HoudiniEdge } from './node-houdini-edge.ts'
import { WIRE_STYLE_TABLE } from './wire-style-table.ts'

const baseProps = {
  id: 'render-probe',
  sourceX: 100, sourceY: 100,
  targetX: 400, targetY: 300,
  sourcePosition: Position.Bottom,
  targetPosition: Position.Top,
  sourceHandle: null,
  targetHandle: null,
  sourceNode: null,
  targetNode: null,
}

function renderEdge(edgeData?: Record<string, unknown>): { style: string; stop: () => void } {
  const host = document.createElement('div')
  document.body.appendChild(host)
  let app: App | null = createApp({
    render: () => h(HoudiniEdge as any, {
      ...baseProps,
      ...(edgeData ? { data: edgeData } : {}),
    }),
  })
  app.use(createPinia())
  app.mount(host)
  const path = host.querySelector('path')
  const style = path?.getAttribute('style') || ''
  return { style, stop: () => { app?.unmount(); app = null; host.remove() } }
}

afterEach(() => {
  delete WIRE_STYLE_TABLE['render/probe']
})

describe('连线样式表 — 渲染级通电', () => {
  it('默认空表：描边 width 1.33（Houdini 比例线宽）、色 var(--an-wire)', () => {
    const r = renderEdge()
    try {
      expect(r.style).toContain('stroke-width: 1.33')
      expect(r.style).toContain('var(--an-wire)')
    } finally { r.stop() }
  })

  it('往表注入一行 → 渲染的 stroke / width / dash 真的取自表', () => {
    WIRE_STYLE_TABLE['render/probe'] = {
      colorToken: 'error',
      width: 9,
      dashArray: '2 2',
    }
    const r = renderEdge({ wireStyle: 'render/probe' })
    try {
      expect(r.style).toContain('stroke-width: 9')
      expect(r.style).toContain('var(--an-error)')
      expect(r.style).toContain('stroke-dasharray: 2 2')
    } finally { r.stop() }
  })

  it('表规则缺席时不被误命中：未声明 wireStyle 仍走内建默认', () => {
    WIRE_STYLE_TABLE['render/probe'] = { width: 9, colorToken: 'error' }
    const r = renderEdge()
    try {
      expect(r.style).toContain('stroke-width: 1.33')
      expect(r.style).not.toContain('var(--an-error)')
    } finally { r.stop() }
  })

  it('默认档通路：未声明 wireStyle 的边命中 `*` 规则（空档语义可切换）', () => {
    WIRE_STYLE_TABLE['*'] = { width: 7 }
    const r = renderEdge()
    try {
      expect(r.style).toContain('stroke-width: 7')
    } finally {
      delete WIRE_STYLE_TABLE['*']
      r.stop()
    }
  })
})
