/**
 * node-houdini-edge.test.ts — 端口角度进连线的端到端几何锁。
 *
 * 证「末梢真的通电」：同一个连线端点，喂入形状锚点反查到的真实出线法线，
 * 画出的 path 必须与只用四方向（旧行为）的 path 不同；且法线被 beltPath 用在
 * 起/终点切线方向（path 的起点段方向随法线转）。
 *
 * 另有一组源码级接线断言：setup 必须真的调用 wireNormalForHandle 并把结果喂给
 * getHoudiniPath。纯函数测试直接调 getHoudiniPath 会绕过 setup，删掉 setup 接线
 * 时几何测试仍绿 —— 那是假安全感，故用源码断言锁住接线本身（doc-claims 同类做法）。
 */
// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { Position } from '@vue-flow/core'
import { getHoudiniPath } from './node-houdini-edge.ts'
import { angleToNormal, wireNormalForHandle } from './node-wire-angle.ts'

const EDGE_SRC = readFileSync('src/node-houdini-edge.ts', 'utf8')

const memDef = {
  input: { required: { round_result: 'JSON', reject_delta: 'JSON', exclude_delta: 'JSON', decision: 'JSON', digging_batch: 'JSON' } },
  output_name: ['state', 'lessons', 'lessons_structured'],
  output: ['JSON', 'JSON', 'JSON'],
}
const memNode = { type: 'wq/memory', data: {} }

describe('getHoudiniPath — 端口角度覆盖四方向（通电端到端）', () => {
  const base = {
    sourceX: 100, sourceY: 100, targetX: 400, targetY: 300,
    sourcePosition: Position.Bottom, targetPosition: Position.Top,
  }

  it('传角度法线的 path ≠ 四方向 path（几何真的变了）', () => {
    const plain = getHoudiniPath(base)[0]
    const angled = getHoudiniPath({
      ...base,
      sourceNormal: wireNormalForHandle(memNode, memDef, 'type:state:JSON', 'output', angleToNormal(270)!),
      targetNormal: wireNormalForHandle(memNode, memDef, 'type:round_result:JSON', 'input', angleToNormal(90)!),
    })[0]
    expect(angled).not.toBe(plain)
  })

  it('法线取自真实锚点角度（不是手拼 90/270），逐口 path 彼此不同', () => {
    const normals = [0, 1, 4].map((slot) =>
      wireNormalForHandle(memNode, memDef, `type:${['round_result', 'decision', 'digging_batch'][slot]}:JSON`, 'input', angleToNormal(90)!))
    const paths = normals.map((n) => getHoudiniPath({ ...base, targetNormal: n })[0])
    expect(new Set(paths).size).toBe(3) // 三个不同槽位 → 三条不同弧线
  })

  it('不传法线 → 与旧行为逐字一致（默认零视觉变化）', () => {
    const a = getHoudiniPath(base)[0]
    const b = getHoudiniPath({ ...base, sourceNormal: null, targetNormal: null })[0]
    expect(a).toBe(b)
  })

  it('起终点仍精确落在 source/target（通电不改端点吸附）', () => {
    const n = wireNormalForHandle(memNode, memDef, 'type:state:JSON', 'output', angleToNormal(270)!)
    const d = getHoudiniPath({ ...base, sourceNormal: n })[0]
    expect(d.startsWith('M100,100')).toBe(true)
    expect(d.trim().endsWith('400,300')).toBe(true)
  })
})

describe('接线断言 — setup 真的把反查法线喂给几何（防假绿）', () => {
  it('setup 调 getNodeDef + wireNormalForHandle 反查两端法线（票06 读真实 handleId，兼容旧 handle prop）', () => {
    expect(EDGE_SRC).toMatch(/getNodeDef\(props\.sourceNode/)
    expect(EDGE_SRC).toMatch(/const srcHandle = props\.sourceHandleId \?\? props\.sourceHandle/)
    expect(EDGE_SRC).toMatch(/const tgtHandle = props\.targetHandleId \?\? props\.targetHandle/)
    expect(EDGE_SRC).toMatch(/wireNormalForHandle\(props\.sourceNode, srcDef, srcHandle, 'output'/)
    expect(EDGE_SRC).toMatch(/wireNormalForHandle\(props\.targetNode, tgtDef, tgtHandle, 'input'/)
    expect(EDGE_SRC).toMatch(/railSlotNormal\(railEnd\.shape, railEnd\.index, railEnd\.total\)/)
    expect(EDGE_SRC).toMatch(/isEdgeTypeMismatch\(srcHandle, tgtHandle\)/)
  })

  it('getHoudiniPath 收到 sourceNormal/targetNormal 且能覆盖 normalOf', () => {
    expect(EDGE_SRC).toMatch(/\bsourceNormal, targetNormal,/)
    expect(EDGE_SRC).toMatch(/sourceNormal \|\| normalOf\(sourcePosition\)/)
    expect(EDGE_SRC).toMatch(/targetNormal \|\| normalOf\(targetPosition\)/)
  })
})
