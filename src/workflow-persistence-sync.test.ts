// @vitest-environment node
// workflow-persistence-sync.test.ts — 保存前同步画布→ui-store，防止批量连线后保存丢边
import { describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'

const saved: Array<{ edges: unknown[] }> = []
vi.mock('./wf-workflow-storage.ts', () => ({
  saveToServer: vi.fn(async (_nodes: unknown[], edges: unknown[]) => {
    saved.push({ edges })
    return true
  }),
}))

import { useWorkflowPersistence } from './composable-use-workflow-persistence.ts'

describe('保存前同步画布快照（syncGraph）', () => {
  it('1. onSave 先调 syncGraph 再读 storable()，连续加边后落盘不丢边', async () => {
    setActivePinia(createPinia())
    saved.length = 0
    // 模拟异步 watch 未 flush：story 里 ui 侧仍停在 1 条边，画布侧已有 2 条
    const canvasEdges = [
      { id: 'e1', source: 'a', target: 'b' },
      { id: 'e2', source: 'b', target: 'c' },
    ]
    let synced = 0
    const storable = () => ({ nodes: [{ id: 'a' }], edges: synced === 0 ? canvasEdges.slice(0, 1) : canvasEdges, name: 'dsh-workflow' })
    const p = useWorkflowPersistence({
      nodes: ref([]),
      edges: ref(canvasEdges),
      workflowName: ref('dsh-workflow'),
      ui: { pageLayout: null },
      setStatus: () => {},
      clearDirty: () => {},
      markDirty: () => {},
      workspaces: ref([]),
      activeWorkspaceId: ref(''),
      storable,
      syncGraph: () => { synced += 1 },
    })
    await p.onSave()
    expect(synced).toBe(1)
    expect(saved).toHaveLength(1)
    expect((saved[0].edges as any[]).map((e) => e.id)).toEqual(['e1', 'e2'])
  })
})
