// node-batch-rename.test.ts — S5 批量改名与 Houdini 模式验收
import { describe, expect, it } from 'vitest'
import { renameNodesBulk, batchRenameNetworks, isPatternQuery } from './node-batch-rename.ts'

const mk = (id: string, title: string, type = 'geo') => ({ id, type, data: { title } })

describe('renameNodesBulk', () => {
  it('子串替换全部节点名并保留其余字段', () => {
    const nodes = [mk('a', 'geo_in'), mk('b', 'geo_out'), mk('c', 'note')]
    const r = renameNodesBulk(nodes, { find: 'geo', replace: 'sop' })
    expect(r.renamed).toBe(2)
    expect(r.nodes.map((n) => n.data.title)).toEqual(['sop_in', 'sop_out', 'note'])
    expect(r.changes.map((c) => c.from + '>' + c.to)).toEqual(['geo_in>sop_in', 'geo_out>sop_out'])
    expect(r.nodes[0].type).toBe('geo')
  })

  it('ignoreCase 忽略大小写替换', () => {
    const r = renameNodesBulk([mk('a', 'Geo_Box')], { find: 'geo', replace: 'sop', ignoreCase: true })
    expect(r.nodes[0].data.title).toBe('sop_Box')
  })

  it('通配模式整名匹配，替换串含 * 时整名替换', () => {
    const nodes = [mk('a', 'box_in'), mk('b', 'attr_in'), mk('c', 'x')]
    const r = renameNodesBulk(nodes, { find: 'box*', replace: 'my_*', pattern: true })
    expect(r.nodes[0].data.title).toBe('my_box_in')
    expect(r.nodes[1].data.title).toBe('attr_in')
    expect(r.renamed).toBe(1)
  })

  it('模式匹配但替换串为空不改名', () => {
    const r = renameNodesBulk([mk('a', 'box1')], { find: 'box*', replace: '', pattern: true })
    expect(r.renamed).toBe(0)
    expect(r.nodes[0].data.title).toBe('box1')
  })

  it('data.name 回退名字也能参与改名', () => {
    const n = { id: 'n', type: 'geo', data: { name: 'geo_old' } }
    const r = renameNodesBulk([n], { find: 'old', replace: 'new' })
    expect(r.nodes[0].data.name).toBe('geo_new')
  })
})

describe('isPatternQuery', () => {
  it('通配符/否定符判为模式，普通子串不是', () => {
    expect(isPatternQuery('box*')).toBe(true)
    expect(isPatternQuery('box?')).toBe(true)
    expect(isPatternQuery('^box')).toBe(true)
    expect(isPatternQuery('box')).toBe(false)
    expect(isPatternQuery('geo box')).toBe(false)
  })
})

describe('batchRenameNetworks', () => {
  it('跨多份网络合计改名数', () => {
    const r = batchRenameNetworks(
      [[mk('a', 'geo1')], [mk('b', 'geo2'), mk('c', 'other')]],
      { find: 'geo', replace: 'sop' },
    )
    expect(r.renamed).toBe(2)
    expect(r.networks[0][0].data.title).toBe('sop1')
    expect(r.networks[1][0].data.title).toBe('sop2')
    expect(r.changes).toHaveLength(2)
  })
})
