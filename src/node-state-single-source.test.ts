import { beforeEach, describe, expect, it } from 'vitest'
import {
  applyNodeRuntime,
  nodeErrorText,
  nodeRuntime,
  nodeStatus,
  noteNodeOutcome,
  resetNodeStatuses,
} from './core-execution-status.ts'

/* 票 01 seam：节点状态的唯一模块口 core-execution-status。
   断言的是「同一颗节点，三处读数说的是同一件事」，不碰内部表结构。 */

function engineSnapshot(status: string, extra: Record<string, unknown> = {}) {
  return { evaluation: { status, cookCount: 1, revision: 2, ...extra } }
}

describe('节点状态只有一个出处', () => {
  beforeEach(() => resetNodeStatuses())

  it('引擎快照进来后，运行时状态与缓存标记由同一处推出', () => {
    applyNodeRuntime('n1', engineSnapshot('cached'))
    expect(nodeRuntime.value.get('n1')).toMatchObject({ status: 'cached', cached: true })
    applyNodeRuntime('n2', engineSnapshot('done', { cookCount: 5 }))
    expect(nodeRuntime.value.get('n2')).toMatchObject({ status: 'done', cached: false, cookCount: 5 })
  })

  it('状态、错因、运行时三处对同一颗节点给出同一个结论', () => {
    noteNodeOutcome('n1', undefined, new Error('boom'))
    applyNodeRuntime('n1', engineSnapshot('error'))
    expect(nodeStatus.value.get('n1')).toBe('error')
    expect(nodeErrorText.value.get('n1')).toBe('boom')
    expect(nodeRuntime.value.get('n1')?.status).toBe('error')
  })

  it('缺字段的旧快照按默认值落地，不当成新状态', () => {
    applyNodeRuntime('n1', { evaluation: { status: 'done' } })
    expect(nodeRuntime.value.get('n1')).toMatchObject({ status: 'done', cookCount: 0, revision: 0, cached: false })
  })

  it('没有 evaluation 的快照不写任何状态', () => {
    applyNodeRuntime('n1', {})
    expect(nodeRuntime.value.get('n1')).toBeUndefined()
    expect(nodeStatus.value.get('n1')).toBeUndefined()
  })

  it('清空后同一颗节点不残留上一轮读数', () => {
    applyNodeRuntime('n1', engineSnapshot('cached'))
    noteNodeOutcome('n1', { OUT: 1 })
    resetNodeStatuses()
    expect(nodeRuntime.value.get('n1')).toBeUndefined()
    expect(nodeStatus.value.get('n1')).toBeUndefined()
    expect(nodeErrorText.value.get('n1')).toBeUndefined()
  })
})
