// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { isDisplayFlag, resolveRunTarget } from './node-display-flag.ts'
import { serializeNodes } from './wf-workflow-storage.ts'
import { deserializeVueFlowWorkflow } from './wf-workflow-storage.ts'

function node(id: string, display?: boolean) {
  return { id, type: 'x', position: { x: 0, y: 0 }, data: { nodeType: 'x', ...(display ? { display: true } : {}) } }
}

describe('A 片：出口标记落盘 round-trip', () => {
  it('写侧认得 display：设了出口的节点保存后 data.display=true', () => {
    const saved = serializeNodes([node('a', true), node('b')])
    expect(saved[0].data.display).toBe(true)
    expect('display' in saved[1].data).toBe(false)
  })

  it('没设出口不写这个键，存量文档形状不变', () => {
    const saved = serializeNodes([node('a'), node('b')])
    expect(saved.every((n: any) => !('display' in n.data))).toBe(true)
  })

  it('round-trip：导出→导入，出口还在；一颗图上只有一颗出口', () => {
    const saved = serializeNodes([node('a', true), node('b', false)])
    const loaded = deserializeVueFlowWorkflow({ nodes: saved, edges: [] })
    expect(loaded.nodes.filter((n: any) => isDisplayFlag(n)).map((n: any) => n.id)).toEqual(['a'])
  })

  it('读侧只认真布尔 true，脏值不算出口', () => {
    expect(isDisplayFlag({ data: { display: true } })).toBe(true)
    expect(isDisplayFlag({ data: { display: 'true' } })).toBe(false)
    expect(isDisplayFlag({ data: { display: 1 } })).toBe(false)
    expect(isDisplayFlag({ data: {} })).toBe(false)
    expect(isDisplayFlag(null)).toBe(false)
  })
})

describe('B 片：运行目标解析（没设出口 / 设了出口 / 选中优先）', () => {
  it('没设出口 → undefined（跑全图）', () => {
    expect(resolveRunTarget([node('a'), node('b')])).toBeUndefined()
  })

  it('设了出口 → 只它一颗', () => {
    expect(resolveRunTarget([node('a'), node('b', true), node('c')])).toEqual(['b'])
  })

  it('显式选中覆盖出口，两者不打架', () => {
    expect(resolveRunTarget([node('a'), node('b', true)], ['a', 'c'])).toEqual(['a', 'c'])
  })

  it('多颗 display 脏数据只取第一颗（互斥兜底）', () => {
    expect(resolveRunTarget([node('a', true), node('b', true)])).toEqual(['a'])
  })
})

describe('C 片：写入口与落盘同形', () => {
  it('onToggleNodeFlag 点亮 display 后，写侧认得它', async () => {
    const { useNodeOperations } = await import('./composable-use-node-operations.ts')
    const { ref } = await import('vue')
    const nodes = ref([node('a'), node('b', true)] as any[])
    const ops = useNodeOperations({ nodes, edges: ref([]), showRightPanel: ref(false) } as any)
    const next = ops.onToggleNodeFlag('a', 'display')
    expect(next).toBe(true)
    expect(serializeNodes(nodes.value)[0].data.display).toBe(true)
    expect(serializeNodes(nodes.value)[1].data.display).toBeUndefined()
  })
})
