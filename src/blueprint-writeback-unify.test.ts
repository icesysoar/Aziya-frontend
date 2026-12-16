import { describe, expect, it } from 'vitest'
import { writeBackBlueprintVersion } from './node-blueprint-versioning.ts'

/* 候选 4 seam：写回定义 / 升级 / 回退 三条路共用同一写口，版本字段形状一致。
   还原真实 bug：写回后节点 bpVersion=v2 但定义还是 v1，下次加载又对不上。 */

describe('蓝图写回统一口径', () => {
  it('写回后节点版本 = 定义版本，旧版留只读快照，params 同步，升级提示清掉', () => {
    const data: Record<string, unknown> = {
      bpVersion: 1,
      bpUpgrade: { to: 2, changes: ['x'] },
      subgraph: { version: 1, nodes: [{ id: 'n1' }] },
    }
    const sealed = { version: 2, params: { input: { required: {}, optional: { city: 1 } } }, nodes: [{ id: 'n1' }, { id: 'n2' }] }
    const r = writeBackBlueprintVersion(data, sealed)
    expect(r.ok).toBe(true)
    expect(data.bpVersion).toBe(2)
    expect((data.subgraph as Record<string, unknown>).version).toBe(2)
    expect((data.bpPinned as Record<string, unknown>).version).toBe(1)
    expect(Object.isFrozen(data.bpPinned)).toBe(true)
    expect(data.bpParams).toEqual(sealed.params)
    expect(data.bpUpgrade).toBeNull()
  })

  it('定义没带版本号时按 1 处理，不把节点写成 v2', () => {
    const data: Record<string, unknown> = { bpVersion: 1, subgraph: { version: 1 } }
    writeBackBlueprintVersion(data, { nodes: [] })
    expect(data.bpVersion).toBe(1)
  })

  it('snapshot 封的是写回前的旧内容，不是新定义', () => {
    const data: Record<string, unknown> = { bpVersion: 3, subgraph: { version: 3, nodes: ['old'] } }
    writeBackBlueprintVersion(data, { version: 4, nodes: ['new'] })
    expect((data.bpPinned as Record<string, unknown>).nodes).toEqual(['old'])
  })
})
