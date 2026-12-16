import { beforeEach, describe, expect, it } from 'vitest'
import { ref } from 'vue'
import { useNodeOperations } from './composable-use-node-operations.ts'
import { applyNodeRuntime, nodeRuntime, resetNodeStatuses } from './core-execution-status.ts'

/* 票 02 接入层：属性面板/右键/自动化工具三路都走 onUpdateWidget 这一条写通道。 */

function setup() {
  const nodes = ref([
    { id: 'a', data: { nodeType: 't', widgetValues: { x: 1 } } },
    { id: 'b', data: { nodeType: 't' } },
    { id: 'c', data: { nodeType: 't' } },
  ])
  const edges = ref([{ source: 'a', target: 'b' }])
  const ops = useNodeOperations({ nodes, edges, showRightPanel: ref(false) })
  return { nodes, edges, ops }
}

describe('改 widget 值触发待重算', () => {
  beforeEach(() => resetNodeStatuses())

  it('改参数后该节点和下游显示待重算，无关节点不动', () => {
    const { ops } = setup()
    ops.onUpdateWidget('a', 'x', 2)
    expect(nodeRuntime.value.get('a')?.status).toBe('stale')
    expect(nodeRuntime.value.get('b')?.status).toBe('stale')
    expect(nodeRuntime.value.get('c')).toBeUndefined()
  })

  it('回写同一个值不标脏（跑过之后重复回写不该又变待重算）', () => {
    const { ops } = setup()
    applyNodeRuntime('a', { evaluation: { status: 'done' } })
    ops.onUpdateWidget('a', 'x', 1)
    expect(nodeRuntime.value.get('a')?.status).toBe('done')
    expect(nodeRuntime.value.get('b')).toBeUndefined()
  })
})
