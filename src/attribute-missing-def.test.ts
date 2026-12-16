import { describe, expect, it } from 'vitest'
import { projectNodeInputs } from './node-port-attributes.ts'

/* 候选 6：节点定义查不到时属性投影会整包跳过，从前静默；现在给出可见告警。
   可达场景：工作流残留未装载包的类型（CLAUDE.md「先包后图」铁律）。 */

const node = { id: 'n2', type: 'missing.pkg.node', data: {} }
const edges = [{ source: 'n1', target: 'n2', sourceHandle: 'OUT', targetHandle: 'IN' }]
const nodeMap = new Map<string, any>([['n1', { type: 'upstream', data: {} }]])

describe('属性投影缺定义告警', () => {
  it('getDef 查不到时给出明确告警，说明属性投影被跳过', () => {
    const r = projectNodeInputs({ IN: { color: 'red' } }, node, edges, {
      nodeMap,
      getDef: () => null,
    })
    expect(r.warnings.length).toBeGreaterThan(0)
    expect(r.warnings.join(' ')).toContain('找不到节点定义')
    expect(r.warnings.join(' ')).toContain('属性投影')
    expect(r.errors).toEqual([])
  })

  it('getDef 正常时不告警（无声明节点也零噪声）', () => {
    const r = projectNodeInputs({ IN: { color: 'red' } }, node, edges, {
      nodeMap,
      getDef: () => ({ name: 'legacy' }),
    })
    expect(r.errors).toEqual([])
    expect(r.warnings).toEqual([])
  })

  it('没有入边的节点即使缺定义也不告警', () => {
    const r = projectNodeInputs({ IN: 1 }, node, [], { nodeMap, getDef: () => null })
    expect(r.errors).toEqual([])
    expect(r.warnings).toEqual([])
  })
})
