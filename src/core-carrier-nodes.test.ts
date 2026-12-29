import { afterEach, describe, expect, it } from 'vitest'
import {
  CARRIER_NODE_SPECS,
  CARRIER_NODE_TYPES,
  registerCarrierNodes,
} from './core-carrier-nodes.ts'
import { getNodeCapability, listNodeCapabilities } from './node-capability.ts'
import { NODE_EXECUTORS } from './node-executors.ts'
import { isDataCarrier, type DataCarrier, type PrimitiveParams } from './core-data-carrier.ts'

function baseCarrier(): DataCarrier {
  return {
    __carrier__: 'aziya.geo.v1',
    levels: {
      detail: { 0: { seed: 1 } },
      point: {
        0: { x: 1, y: 2, P: [1, 2, 3], label: 'a', keep: true },
        1: { x: 10, y: 20, P: [10, 20, 30], label: 'b', keep: true },
      },
    },
  }
}

function paramsFor(primitive: string): PrimitiveParams {
  switch (primitive) {
    case 'create': return { level: 'point', element: 0, name: 'vel', type: 'vector', value: [4, 5, 6] }
    case 'delete': return { level: 'point', element: 0, name: 'y' }
    case 'rename': return { level: 'point', element: 0, oldName: 'x', newName: 'x2' }
    case 'cast': return { level: 'point', element: 0, name: 'x', type: 'float' }
    case 'set': return { level: 'point', element: 0, name: 'x', value: 7 }
    case 'group': return { level: 'point', groupName: 'g', elements: [0] }
    case 'blast': return { level: 'point', elements: [0] }
    case 'transform': return { level: 'point', name: 'x', scale: 2, offset: 1 }
    default: throw new Error('unknown primitive: ' + primitive)
  }
}

let dispose: (() => void) | null = null

afterEach(() => {
  dispose?.()
  dispose = null
})

describe('core.carrier.* 节点', () => {
  for (const spec of CARRIER_NODE_SPECS) {
    it(`${spec.type} 注册成功并执行一次`, () => {
      expect(CARRIER_NODE_SPECS).toHaveLength(8)
      expect(CARRIER_NODE_TYPES).toHaveLength(8)
      expect(new Set(CARRIER_NODE_TYPES).size).toBe(8)
      expect(spec.type.startsWith('core.carrier.')).toBe(true)
      dispose = registerCarrierNodes()
      const types = listNodeCapabilities().filter((t) => t.startsWith('core.carrier.'))
      expect(types).toHaveLength(8)
      for (const type of CARRIER_NODE_TYPES) expect(types).toContain(type)
      const cap = getNodeCapability(spec.type)
      expect(cap).toBeTruthy()
      expect(cap?.canvas?.ports?.input?.IN?.type).toBe('DATA')
      expect(cap?.canvas?.ports?.output?.OUT?.type).toBe('DATA')
      const executor = (NODE_EXECUTORS as Record<string, unknown>)[spec.type]
      expect(typeof executor).toBe('function')
      const out = (executor as (inputs: Record<string, unknown>, widgets: Record<string, unknown>) => Record<string, unknown>)(
        { IN: baseCarrier() },
        paramsFor(spec.primitive) as Record<string, unknown>,
      )
      expect(out).toBeTruthy()
      expect(isDataCarrier(out.OUT)).toBe(true)
    })
  }
})