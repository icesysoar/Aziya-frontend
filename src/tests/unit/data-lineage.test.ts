/* data-lineage.test.ts — T6 数据血缘：recordLineage 追链、首跳来源可反查、血缘不进 cook 缓存键。 */
import { describe, expect, it } from 'vitest'
import { adapt } from '../../core-format-adapter.ts'
import { isDataCarrier, readAttribute } from '../../core-data-carrier.ts'
import {
  LINEAGE_KEY,
  lineageOrigin,
  readLineage,
  recordLineage,
} from '../../core-data-lineage.ts'
import { cacheKeyFor, type CookCacheKeyInput } from '../../node-cook-cache.ts'
import type { RuntimeNodeDefinition } from '../../node-runtime-contract.ts'

const wqRow = {
  alpha_id: 'A1',
  expression: 'rank(close)',
  region: 'US',
  universe: 'TOP3000',
  sharpe: 2.1,
  fitness: 1.3,
  turnover: 0.12,
  tier: 'alpha',
  discovered_at: '2026-12-01',
  source: 'qb',
}

const definition: RuntimeNodeDefinition = {
  type: 'test.pipeline-node',
  name: 'Pipeline Test Node',
  contextIds: ['dag'],
  ports: [{ name: 'in', direction: 'input', type: 'any', cardinality: 'single', required: false }],
  parameters: [{ key: 'mode', type: 'string', default: 'fast' }],
  cacheable: true,
  timeDependent: false,
  definitionVersion: 1,
}

function cacheInput(carrier: unknown): CookCacheKeyInput {
  return {
    namespace: 'test',
    nodeId: 'node-1',
    nodeType: definition.type,
    context: { id: 'dag', version: 1, parameterModel: 'static', cachePolicy: 'opt-in' },
    definition,
    parameters: { mode: 'fast' },
    inputs: { carrier },
  }
}

describe('data-lineage：recordLineage 追链与首跳来源', () => {
  it('适配器 + 两节点后链长 3，首跳是来源适配器', () => {
    const carrier = adapt('qb', wqRow)
    recordLineage(carrier, { adapter: 'qb', at: '2026-12-28T00:00:00.000Z' })
    recordLineage(carrier, { node: 'node-a', at: '2026-12-28T00:00:01.000Z' })
    recordLineage(carrier, { node: 'node-b', at: '2026-12-28T00:00:02.000Z' })

    const chain = readLineage(carrier)
    expect(chain).toHaveLength(3)
    expect(chain[0]).toEqual({ adapter: 'qb', at: '2026-12-28T00:00:00.000Z' })
    expect(chain[1]).toEqual({ node: 'node-a', at: '2026-12-28T00:00:01.000Z' })
    expect(chain[2]).toEqual({ node: 'node-b', at: '2026-12-28T00:00:02.000Z' })
    expect(chain[0].adapter).toBe('qb')
    expect(lineageOrigin(carrier)).toEqual({ adapter: 'qb', at: '2026-12-28T00:00:00.000Z' })
    expect(lineageOrigin(carrier)?.adapter).toBe('qb')
    expect(lineageOrigin(adapt('qb', wqRow))).toBeNull()
  })

  it('recordLineage 返回原载体，不改载体判定与属性读取，外部改返回链不影响内部', () => {
    const carrier = adapt('qb', wqRow)
    expect(recordLineage(carrier, { adapter: 'qb', at: 1 })).toBe(carrier)
    recordLineage(carrier, { node: 'node-a', at: 2 })
    expect(isDataCarrier(carrier)).toBe(true)
    expect(readAttribute(carrier, 'detail', 0, 'alpha_id')).toEqual({ value: 'A1', foundAt: 'detail' })
    const chain = readLineage(carrier)
    chain.push({ node: 'tampered', at: 99 })
    ;(chain[0] as { adapter?: string }).adapter = 'tampered'
    expect(readLineage(carrier)).toHaveLength(2)
    expect(lineageOrigin(carrier)?.adapter).toBe('qb')
  })

  it('血缘挂在不可枚举字段上（obj 键集/JSON 序列化不可见）', () => {
    const carrier = adapt('qb', wqRow)
    const before = Object.keys(carrier).sort()
    recordLineage(carrier, { adapter: 'qb', at: 1 })
    expect(Object.keys(carrier).sort()).toEqual(before)
    expect(Object.keys(carrier)).not.toContain(LINEAGE_KEY)
    expect(JSON.stringify(carrier)).not.toContain('lineage')
    const desc = Object.getOwnPropertyDescriptor(carrier, LINEAGE_KEY)
    expect(desc?.enumerable).toBe(false)
  })

  it('非法载体或非法 step 抛错', () => {
    const carrier = adapt('qb', wqRow)
    expect(() => recordLineage({ __carrier__: 'aziya.geo.v1' } as never, { adapter: 'qb', at: 1 })).toThrow()
    expect(() => recordLineage(null as never, { adapter: 'qb', at: 1 })).toThrow()
    expect(() => recordLineage(carrier, { at: 1 })).toThrow()
    expect(() => recordLineage(carrier, { adapter: 'qb' } as never)).toThrow()
    expect(() => recordLineage(carrier, { adapter: '', at: 1 })).toThrow()
    expect(() => recordLineage(carrier, { node: '   ', at: 1 })).toThrow()
    expect(() => recordLineage(carrier, { adapter: 'qb', at: Number.NaN })).toThrow()
    expect(() => recordLineage(carrier, { adapter: 'qb', at: '' })).toThrow()
  })
})

describe('data-lineage：血缘字段不得进入 cook 缓存键', () => {
  it('追链前后 cacheKeyFor 完全相同，且键里不含血缘内容', () => {
    const carrier = adapt('qb', wqRow)
    const before = cacheKeyFor(cacheInput(carrier))
    expect(before).not.toBeNull()
    recordLineage(carrier, { adapter: 'qb-lineage-marker', at: 1001 })
    recordLineage(carrier, { node: 'node-lineage-marker', at: 1002 })
    const after = cacheKeyFor(cacheInput(carrier))
    expect(after).toBe(before)
    expect(after).not.toContain('lineage-marker')
    expect(after).not.toContain('lineage')
  })
})
