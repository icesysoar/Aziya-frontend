// @vitest-environment node
// M4-c：纯展示 HDA 容器开关（data.h6BoardOnly）必须落盘并可读回。
// 白名单是逐键制：漏写或漏读 = 「屏上标了、刷新就回退旧别名执行器」。
import { describe, expect, it } from 'vitest'
import { serializeNodes, deserializeNodes } from './wf-workflow-storage.ts'

const node = (data: Record<string, unknown>) => ({
  id: 'n_dialog',
  type: 'canonical::conversation::1',
  position: { x: 0, y: 0 },
  data: { nodeType: 'canonical::conversation::1', ...data },
})

describe('h6BoardOnly 落盘往返', () => {
  it('写侧放行 true', () => {
    const [saved] = serializeNodes([node({ h6BoardOnly: true })])
    expect(saved.data.h6BoardOnly).toBe(true)
  })

  it('没标或标 false 不写这个键（存量文档形状不变）', () => {
    expect('h6BoardOnly' in serializeNodes([node({})])[0].data).toBe(false)
    expect('h6BoardOnly' in serializeNodes([node({ h6BoardOnly: false })])[0].data).toBe(false)
  })

  it('读侧读回 true，并可再次落盘（往返不丢）', () => {
    const saved = serializeNodes([node({ h6BoardOnly: true })])[0]
    const [back] = deserializeNodes([saved])
    expect(back.data.h6BoardOnly).toBe(true)
    expect(serializeNodes([back])[0].data.h6BoardOnly).toBe(true)
  })
})

describe('h6BoardSource 落盘往返（DIY 板源选择）', () => {
  it('写侧放行 legacy，读侧读回并可再落盘', () => {
    const saved = serializeNodes([node({ h6LegacyAlias: 'dsh.chat', h6BoardSource: 'legacy' })])[0]
    expect(saved.data.h6BoardSource).toBe('legacy')
    const [back] = deserializeNodes([saved])
    expect(back.data.h6BoardSource).toBe('legacy')
    expect(serializeNodes([back])[0].data.h6BoardSource).toBe('legacy')
  })

  it('未标或非 legacy 不写这个键（存量文档形状不变）', () => {
    expect('h6BoardSource' in serializeNodes([node({})])[0].data).toBe(false)
    expect('h6BoardSource' in serializeNodes([node({ h6BoardSource: 'canonical' })])[0].data).toBe(false)
  })
})
