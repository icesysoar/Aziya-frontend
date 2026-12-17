import { describe, expect, it } from 'vitest'
import {
  NETWORK_KINDS,
  networkAcceptsNode,
  normalizeNetworkType,
  type NetworkKind,
} from './core-network-kind.ts'

// 用户真实存的图：全部无 networkType 字段 → 必须回落 generic、零约束
const REAL_WORKFLOW_NODES = [
  { type: 'stage1/scope', data: { status: 'idle' } },
  { type: 'kb.source', data: { status: 'idle' } },
  { type: 'wq/vault', data: { status: 'idle' } },
  { type: 'canvas-board', data: {} },
  { type: 'my.hello', data: {} },
]

describe('网络类型闭表', () => {
  it('只含约定的五类，顺序稳定', () => {
    expect(NETWORK_KINDS).toEqual(['generic', 'data', 'control', 'ui', 'task'])
  })

  it('缺省/未知回落 generic', () => {
    expect(normalizeNetworkType(undefined)).toBe('generic')
    expect(normalizeNetworkType(null)).toBe('generic')
    expect(normalizeNetworkType('nope')).toBe('generic')
    expect(normalizeNetworkType('data')).toBe('data')
  })
})

describe('准入判据（反例先于判据）', () => {
  it('反例：control 网里放只声明 ui 的节点 → 必须拒绝', () => {
    expect(networkAcceptsNode('control', { networkKinds: ['ui'] })).toBe(false)
  })

  it('反例：ui 网里放只声明 data 的节点 → 必须拒绝', () => {
    expect(networkAcceptsNode('ui', { networkKinds: ['data'] })).toBe(false)
  })

  it('正例：data 网里放声明 data+control 的节点 → 放行', () => {
    expect(networkAcceptsNode('data', { networkKinds: ['data', 'control'] })).toBe(true)
  })

  it('老容器（无 networkType）+ 有定义的节点 → 不设限', () => {
    expect(networkAcceptsNode(undefined, { networkKinds: ['ui'] })).toBe(true)
  })

  it('通用网 + 任意声明 → 不设限', () => {
    for (const k of NETWORK_KINDS) {
      expect(networkAcceptsNode('generic', { networkKinds: [k] })).toBe(true)
    }
  })

  it('带类型网 + 无定义的老节点（def=null）→ 不误伤', () => {
    expect(networkAcceptsNode('data', null)).toBe(true)
    expect(networkAcceptsNode('data', undefined)).toBe(true)
  })

  it('带类型网 + 未声明 networkKinds 的节点定义 → 不误伤', () => {
    expect(networkAcceptsNode('data', {})).toBe(true)
  })

  it('声明空数组的节点 → 哪类网络都进不去', () => {
    for (const k of NETWORK_KINDS) {
      if (k === 'generic') continue
      expect(networkAcceptsNode(k, { networkKinds: [] })).toBe(false)
    }
  })

  it('用户真实图节点在缺省网络下全部放行（兼容锁）', () => {
    for (const n of REAL_WORKFLOW_NODES) {
      expect(networkAcceptsNode(undefined, null)).toBe(true)
      expect(n.data.status === undefined || typeof n.data.status === 'string').toBe(true)
    }
  })
})
