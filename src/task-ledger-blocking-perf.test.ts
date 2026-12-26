import { describe, expect, it } from 'vitest'
import { performance } from 'node:perf_hooks'
import { blockingOthers } from '../node-packages/task/core/task-ledger.ts'

const row = (id: string, task: string, status = '待办') => `| [[${id}]] | ${task} | 依据 §1 | ${status} |`
const docOf = (rows: string[]) => ['| ID | 任务 | 依据 | 状态 |', ...rows].join('\n')

describe('blockingOthers 语义等价保护', () => {
  it('自引用与已完成行不算阻塞，去重且保序', () => {
    const doc = docOf([
      row('T-001', 'T-001 自己提到自己'),
      row('T-002', 'T-001 与 T-001 都被提到', '完成'),
      row('T-003', 'T-002 与 T-001 被提到'),
    ])
    expect(blockingOthers(doc)).toEqual(['T-001'])
  })

  it('单词边界按 \\b 判定：XT-001 不算 T-001，标点邻接算', () => {
    const doc = docOf([
      row('T-001', 'XT-001 与 T-001X 都带着编号'),
      row('T-002', '【T-001】被真正引用'),
      row('T-003', 'T-001 出现在状态列'),
    ])
    expect(blockingOthers(doc)).toEqual(['T-001'])
  })

  it('空账本返回空数组', () => {
    expect(blockingOthers('')).toEqual([])
  })
})

describe('blockingOthers 倒排索引性能', () => {
  it('500 行账本不退化到逐行 O(n) 下标查找与 O(n²) 正则编译', () => {
    const n = 500
    const pad = (i: number) => `T-${String(i).padStart(4, '0')}`
    const rows = Array.from({ length: n }, (_, i) =>
      row(pad(i + 1), `任务 ${pad(i + 1)} 依赖 ${pad(((i + 1) % n) + 1)}`))
    const doc = docOf(rows)
    const t0 = performance.now()
    const hits = blockingOthers(doc)
    const ms = performance.now() - t0
    // 基线实测 59.20ms（O(n³) indexOf + n² 正则）；倒排后 ~1.3ms，20ms 留 ~15x 余量
    expect(hits).toHaveLength(n)
    expect(ms).toBeLessThan(20)
  })
})
