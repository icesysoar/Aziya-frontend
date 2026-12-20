/**
 * 几何内核 · Houdini Sop/merge 合并算法验收（票 01）
 * 一手源：SideFX 官方 merge 文档 MergeAttributes 示例 + opwire 连续编号约定。
 * 只测对外行为：点/面/属性合并结果、顺序、上限、类型守卫。不测内部实现。
 */
import { describe, expect, it } from 'vitest'
import {
  type Geometry,
  isGeometry,
  mergeGeometries,
} from './geometry-kernel.ts'
import { MERGE_MAX_INPUTS } from './core-nodes.ts'

function g(pointPs: [number, number, number][], prims: number[][] = [], attrs?: Record<string, unknown>): Geometry {
  return {
    points: pointPs.map((P) => ({ P })),
    primitives: prims.map((vertices) => ({ vertices })),
    ...(attrs ? { attributes: attrs } : {}),
  }
}

/** 非空收窄：多输入合并必返回几何，空输入由 G5 单独断言。 */
function mustMerge(inputs: Geometry[]): Geometry {
  const r = mergeGeometries(inputs)
  if (!r) throw new Error('多输入合并返回 undefined')
  return r
}

describe('几何内核 · 点集保序拼接 (G1)', () => {
  it('G1a 两输入点集按序拼接，P 值不变', () => {
    const r = mustMerge([
      g([[0, 0, 0], [1, 0, 0]]),
      g([[0, 1, 0]]),
    ])
    expect(r.points.map((p) => p.P)).toEqual([[0, 0, 0], [1, 0, 0], [0, 1, 0]])
  })

  it('G1b 交换输入顺序 → 结果不同（保序可验证）', () => {
    const a = g([[1, 0, 0]])
    const b = g([[2, 0, 0]])
    expect(mustMerge([a, b]).points[0].P).toEqual([1, 0, 0])
    expect(mustMerge([b, a]).points[0].P).toEqual([2, 0, 0])
  })
})

describe('几何内核 · 面索引偏移 (G2)', () => {
  it('G2a 第二输入的面顶点索引按前序点数累加', () => {
    const first = g([[0, 0, 0], [1, 0, 0]], [[0, 1]])
    const second = g([[0, 1, 0], [1, 1, 0]], [[0, 1]])
    const r = mustMerge([first, second])
    expect(r.primitives.map((p) => p.vertices)).toEqual([[0, 1], [2, 3]])
  })

  it('G2b 三输入累加偏移正确（2+3 点）', () => {
    const a = g([[0, 0, 0], [1, 0, 0]], [[0, 1]])
    const b = g([[0, 1, 0], [1, 1, 0], [2, 1, 0]], [[0, 1, 2]])
    const c = g([[0, 2, 0]], [[0]])
    const r = mustMerge([a, b, c])
    expect(r.primitives.map((p) => p.vertices)).toEqual([[0, 1], [2, 3, 4], [5]])
  })
})

describe('几何内核 · 属性并集补 0 (G3)', () => {
  it('G3a 输入 A 有 Cd、B 没有 → B 的点补 Cd=0', () => {
    const a = g([[0, 0, 0]])
    a.points[0].Cd = [1, 0, 0]
    const b = g([[1, 0, 0]])
    const r = mustMerge([a, b])
    expect(r.points[0].Cd).toEqual([1, 0, 0])
    expect(r.points[1].Cd).toBe(0)
  })

  it('G3b 三输入属性各异 → 并集应用到所有点，缺失补 0', () => {
    const a = g([[0, 0, 0]])
    a.points[0].Cd = [1, 0, 0]
    const b = g([[1, 0, 0]])
    b.points[0].N = [0, 0, 1]
    const c = g([[2, 0, 0]])
    const r = mustMerge([a, b, c])
    for (const p of r.points) {
      expect(p).toHaveProperty('Cd')
      expect(p).toHaveProperty('N')
    }
    expect(r.points[1].Cd).toBe(0)
    expect(r.points[0].N).toBe(0)
    expect(r.points[2].Cd).toBe(0)
    expect(r.points[2].N).toBe(0)
  })

  it('G3c 面属性同样并集补 0', () => {
    const a = g([[0, 0, 0], [1, 0, 0]], [[0, 1]])
    const b = g([[0, 1, 0], [1, 1, 0]], [[0, 1]])
    a.primitives[0].mat = 3
    const r = mustMerge([a, b])
    expect(r.primitives[0].mat).toBe(3)
    expect(r.primitives[1].mat).toBe(0)
  })

  it('G3d detail 属性并集补 0', () => {
    const a = g([[0, 0, 0]], [], { source: 'A' })
    const b = g([[1, 0, 0]], [], { frame: 7 })
    const r = mustMerge([a, b])
    expect(r.attributes?.source).toBe('A')
    expect(r.attributes?.frame).toBe(0)
  })
})

describe('几何内核 · 单输入 / 空输入 / 上限 (G4-G6)', () => {
  it('G4 单输入 no-op：原样返回同一对象', () => {
    const one = g([[0, 0, 0]])
    expect(mergeGeometries([one])).toBe(one)
  })

  it('G5 空输入返回 undefined', () => {
    expect(mergeGeometries([])).toBeUndefined()
  })

  it('G6a 上限常量与节点定义同源', () => {
    expect(MERGE_MAX_INPUTS).toBe(9999)
  })

  it('G6b 恰好 9999 个输入放行', () => {
    const one = g([[0, 0, 0]])
    const inputs = Array.from({ length: MERGE_MAX_INPUTS }, () => one)
    expect(mustMerge(inputs).points.length).toBe(MERGE_MAX_INPUTS)
  })

  it('G6c 第 10000 个输入报错', () => {
    const one = g([[0, 0, 0]])
    const inputs = Array.from({ length: MERGE_MAX_INPUTS + 1 }, () => one)
    expect(() => mergeGeometries(inputs)).toThrow(/9999/)
  })
})

describe('几何内核 · 类型守卫 (G7)', () => {
  it('G7a 几何对象识别为真', () => {
    expect(isGeometry(g([[0, 0, 0]]))).toBe(true)
  })

  it('G7b 旧值路径对象/数组/标量识别为假', () => {
    expect(isGeometry({ a: 1 })).toBe(false)
    expect(isGeometry([1, 2, 3])).toBe(false)
    expect(isGeometry(42)).toBe(false)
    expect(isGeometry(null)).toBe(false)
    expect(isGeometry(undefined)).toBe(false)
  })
})

describe('几何内核 · 不改变输入 (G8)', () => {
  it('G8a 合并不修改输入几何', () => {
    const a = g([[0, 0, 0]])
    const b = g([[1, 0, 0]])
    const beforeA = JSON.stringify(a)
    const beforeB = JSON.stringify(b)
    mergeGeometries([a, b])
    expect(JSON.stringify(a)).toBe(beforeA)
    expect(JSON.stringify(b)).toBe(beforeB)
  })
})
