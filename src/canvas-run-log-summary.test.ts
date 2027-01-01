// @vitest-environment node
// M4-c 性能守卫：运行结束后禁止把整包 results（数千条原始事件）JSON.stringify 进 logger，
// 每轮额外数百 ms 主线程开销。只允许记节点/端口摘要。
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const src = fs.readFileSync(path.resolve('src/composable-use-workflow-runner.ts'), 'utf-8')

describe('画布运行日志只记摘要', () => {
  it('不再把整包 results 传进 logger', () => {
    expect(src).not.toContain('results: Object.fromEntries(results)')
    expect(src).toContain('logger.info(\'[CanvasPanel] 执行结果:\', { nodes: resultSummary, errorCount: errors.length, duration })')
  })
})
