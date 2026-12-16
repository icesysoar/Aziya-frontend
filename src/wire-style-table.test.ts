import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import {
  WIRE_STYLE_TABLE,
  wireStyleFor,
  wireStrokeToken,
  wireStrokeWidth,
  wireDashArray,
  wireStyleVar,
  resolveWireStyle,
  type WireStyle,
} from './wire-style-table.ts'

describe('wire-style-table（独立连线样式表，对齐 Houdini default.wirestyles）', () => {
  it('默认样式表为空：零规则 = 走壳内建默认，不改任何视觉', () => {
    expect(Object.keys(WIRE_STYLE_TABLE).length).toBe(0)
  })

  it('未命中任何规则时，各取值为 null（消费侧据此回落内建默认）', () => {
    expect(wireStyleFor('some-unknown-type')).toBeNull()
    expect(wireStrokeToken('some-unknown-type', false)).toBeNull()
    expect(wireStrokeWidth('some-unknown-type', false)).toBeNull()
    expect(wireDashArray('some-unknown-type', false)).toBeNull()
  })

  it('颜色只走语义 token 名，绝不写死色值', () => {
    // 手工注入一条规则做查表验证；表值必须是 token 名而非 #rgb / rgb() / var()
    const rule: WireStyle = { colorToken: 'wire.accent', width: 2 }
    WIRE_STYLE_TABLE['test/token-only'] = rule
    const token = wireStrokeToken('test/token-only', false)
    expect(token).toBe('wire.accent')
    expect(token).not.toMatch(/^#|^rgb\(|^var\(/)
    delete WIRE_STYLE_TABLE['test/token-only']
  })

  it('token → CSS var 解析：语义名加 --an- 前缀，消费侧不拼字符串', () => {
    expect(wireStyleVar('wire.accent')).toBe('var(--an-wire-accent)')
    expect(wireStyleVar('error')).toBe('var(--an-error)')
  })

  it('同类型可给 mismatch 分支样式（红虚线走 token + dash）', () => {
    WIRE_STYLE_TABLE['test/mismatch'] = {
      colorToken: 'wire.accent',
      width: 1.6,
      mismatch: { colorToken: 'error', width: 2.5, dashArray: '5 3' },
    }
    expect(wireStrokeWidth('test/mismatch', false)).toBe(1.6)
    expect(wireStrokeWidth('test/mismatch', true)).toBe(2.5)
    expect(wireDashArray('test/mismatch', true)).toBe('5 3')
    expect(wireStrokeToken('test/mismatch', false)).toBe('wire.accent')
    expect(wireStrokeToken('test/mismatch', true)).toBe('error')
    delete WIRE_STYLE_TABLE['test/mismatch']
  })

  it('规则缺字段时按字段回落 null，不影响其它字段', () => {
    WIRE_STYLE_TABLE['test/partial'] = { width: 3 }
    expect(wireStrokeWidth('test/partial', false)).toBe(3)
    expect(wireStrokeToken('test/partial', false)).toBeNull()
    expect(wireDashArray('test/partial', false)).toBeNull()
    delete WIRE_STYLE_TABLE['test/partial']
  })

  it('精确规则优先，其次族前缀通配，最后 null', () => {
    WIRE_STYLE_TABLE['test/*'] = { width: 4 }
    WIRE_STYLE_TABLE['test/exact'] = { width: 9 }
    expect(wireStrokeWidth('test/exact', false)).toBe(9)
    expect(wireStrokeWidth('test/other', false)).toBe(4)
    delete WIRE_STYLE_TABLE['test/*']
    delete WIRE_STYLE_TABLE['test/exact']
  })

  it('空表合并：未命中给出全部 null，消费侧据此保留内建默认（零视觉变化）', () => {
    const merged = resolveWireStyle('unknown/type', false)
    expect(merged).toEqual({ colorToken: null, width: null, dashArray: null })
  })

  it('接线验收：edge 渲染层真消费样式表，且空表回落内建默认', () => {
    // 防"表建了没人接"的断链：源码必须 import 查表、读 data.wireStyle、用 strokeFromTable 覆盖
    const edgeSrc = fs.readFileSync(path.join(__dirname, 'node-houdini-edge.ts'), 'utf8')
    expect(edgeSrc).toContain("from './wire-style-table.ts'")
    expect(edgeSrc).toContain('resolveWireStyle(')
    expect(edgeSrc).toContain('wireStyleVar(')
    expect(edgeSrc).toContain('data?.wireStyle')
    expect(edgeSrc).toContain('strokeFromTable ||')
    // 空表时内建默认仍在（零视觉变化）
    expect(edgeSrc).toContain("'var(--an-error, #ff453a)'")
    expect(edgeSrc).toContain('strokeWidth: widthFromTable ?? 1.6')
  })

  it('合并命中规则：mismatch 分支优先覆盖，且颜色仍是 token 名', () => {
    WIRE_STYLE_TABLE['wire/merge'] = {
      colorToken: 'wire.accent', width: 2, dashArray: '8 4',
      mismatch: { colorToken: 'error', width: 2.5, dashArray: '5 3' },
    }
    const normal = resolveWireStyle('wire/merge', false)
    expect(normal.colorToken).toBe('wire.accent')
    expect(normal.width).toBe(2)
    const bad = resolveWireStyle('wire/merge', true)
    expect(bad.colorToken).toBe('error')
    expect(bad.width).toBe(2.5)
    expect(bad.dashArray).toBe('5 3')
    delete WIRE_STYLE_TABLE['wire/merge']
  })
})
