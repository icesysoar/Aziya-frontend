import { beforeEach, describe, expect, it } from 'vitest'
import { applyNodeRuntime, clearNodeRuntime, markStaleFrom, nodeRuntime, resetNodeStatuses, setNodeRuntime } from './core-execution-status.ts'

/* 票 02 seam：节点状态的唯一模块口。改参数只是触发源；这里断言「谁被标记为待重算」。 */

const EDGES = [
  { source: 'a', target: 'b' },
  { source: 'b', target: 'c' },
  { source: 'x', target: 'y' },
]

describe('改参数后待重算', () => {
  beforeEach(() => resetNodeStatuses())

  it('改上游参数只标它自己和下游，无关分支不动', () => {
    markStaleFrom('a', EDGES)
    expect(nodeRuntime.value.get('a')?.status).toBe('stale')
    expect(nodeRuntime.value.get('b')?.status).toBe('stale')
    expect(nodeRuntime.value.get('c')?.status).toBe('stale')
    expect(nodeRuntime.value.get('x')).toBeUndefined()
    expect(nodeRuntime.value.get('y')).toBeUndefined()
  })

  it('跑到的节点标记消失：命中缓存显示缓存，没跑到的下游仍待重算', () => {
    markStaleFrom('a', EDGES)
    applyNodeRuntime('a', { evaluation: { status: 'cached', cookCount: 2, revision: 5 } })
    applyNodeRuntime('b', { evaluation: { status: 'done', cookCount: 1, revision: 6 } })
    expect(nodeRuntime.value.get('a')).toMatchObject({ status: 'cached', cached: true })
    expect(nodeRuntime.value.get('b')?.status).toBe('done')
    expect(nodeRuntime.value.get('c')?.status).toBe('stale')
  })

  it('复制出来的新节点不带待重算；清空后全部消失', () => {
    markStaleFrom('a', EDGES)
    expect(nodeRuntime.value.get('a_clone')).toBeUndefined()
    resetNodeStatuses()
    expect(nodeRuntime.value.get('a')).toBeUndefined()
    expect(nodeRuntime.value.get('b')).toBeUndefined()
  })

  it('空 id / 空边 / 环形边都不抛错，环也不死循环', () => {
    expect(markStaleFrom('', EDGES)).toEqual([])
    expect(markStaleFrom('solo', [])).toEqual(['solo'])
    expect(markStaleFrom('p', [{ source: 'p', target: 'q' }, { source: 'q', target: 'p' }]).sort()).toEqual(['p', 'q'])
  })
})
