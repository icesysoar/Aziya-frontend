/**
 * E03 循环批处理：3 条默认循环工作流（数组源→循环子图→合并；多输入文本→循环处理→合并；多 JSON→循环取值→合并）
 * 验收：
 *   1) 默认工作流可物化到工作流根（只补不覆盖；用户删过不复活；内容为真实节点图）；
 *   2) 3 条工作流在应用内部路径（整图委托 worker）连续 10 次结果一致，且与浏览器路径逐项一致；
 *   3) 循环节点按输入数组逐项跑循环体（批处理），每轮拿到当前项与迭代下标 i，输出收成数组交合并。
 */
import { afterEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { GRAPH_DELEGATE_TOGGLE_KEY, executeGraphAuto } from './graph-delegate-route.ts'
import { createGraphDelegateWorker } from './graph-delegate-worker-core.ts'
import { decodeGraphDelegateResult, type GraphDelegateResponse } from './graph-delegate.ts'
import {
  DEFAULT_LOOP_WORKFLOW_PAGES,
  defaultLoopWorkflowDocs,
  seedDefaultLoopWorkflows,
} from './sys-seed-default-loop-workflows.ts'

const normLogs = (logs: string[]) => logs.map((l) => l.replace(/耗时 [\d.]+ms/g, '耗时 <ms>'))
const mapToEntries = (m: Map<string, Record<string, unknown>>) => [...m.entries()]

function makeInProcessBridge() {
  const waiters = new Map<string, (res: GraphDelegateResponse) => void>()
  let handler: ((m: unknown) => void) | null = null
  const port = {
    onMessage(cb: (m: unknown) => void) { handler = cb },
    postMessage(m: any) {
      if (!m || m.type !== 'result' || !m.runId) return
      const w = waiters.get(m.runId)
      waiters.delete(m.runId)
      if (!w) return
      if (m.ok) w({ ok: true, result: decodeGraphDelegateResult(m.resultJson) })
      else w({ ok: false, error: m.error, result: m.resultJson ? decodeGraphDelegateResult(m.resultJson) : undefined })
    },
  }
  createGraphDelegateWorker({ port })
  return {
    run(req: any) {
      return new Promise<GraphDelegateResponse>((resolve) => {
        waiters.set(req.runId, resolve)
        handler?.({ type: 'run', runId: req.runId, request: req })
      })
    },
    cancel(runId: string) {
      handler?.({ type: 'cancel', runId })
      const w = waiters.get(runId)
      if (w) {
        waiters.delete(runId)
        w({ ok: false, error: { name: 'AbortError', message: '已取消' } })
      }
    },
  }
}

function scopeFor(bridge: ReturnType<typeof makeInProcessBridge>, toggle: '0' | '1') {
  return {
    localStorage: { getItem: (k: string) => (k === GRAPH_DELEGATE_TOGGLE_KEY ? toggle : null) },
    electron: { graphDelegate: bridge },
  }
}

const tmpDirs: string[] = []
function makeTmp(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-e03-'))
  tmpDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const d of tmpDirs.splice(0)) {
    try { fs.rmSync(d, { recursive: true, force: true }) } catch { /* 忽略 */ }
  }
})

function readSeeded(workflowsRoot: string, page: string): any {
  return JSON.parse(fs.readFileSync(path.join(workflowsRoot, `${page}.json`), 'utf8'))
}

describe('E03 循环批处理', () => {
  it('默认循环工作流物化：3 条真实节点图，只补不覆盖，删过不复活', () => {
    const dir = makeTmp()
    const wfRoot = path.join(dir, 'workflows')
    const privateRoot = path.join(dir, 'private')

    const r1 = seedDefaultLoopWorkflows(wfRoot, privateRoot)
    expect(r1.error).toBe('')
    expect([...r1.seeded].sort()).toEqual([...DEFAULT_LOOP_WORKFLOW_PAGES].sort())
    expect(DEFAULT_LOOP_WORKFLOW_PAGES).toHaveLength(3)
    expect(defaultLoopWorkflowDocs().map((d: any) => d.page)).toEqual([...DEFAULT_LOOP_WORKFLOW_PAGES])

    for (const page of DEFAULT_LOOP_WORKFLOW_PAGES) {
      const doc = readSeeded(wfRoot, page)
      expect(doc.page).toBe(page)
      expect(doc.systemDefault).toBe(true)
      // 每条都是 源 → 循环子图 → 合并 的真实三节点图
      expect(doc.nodes.map((n: any) => n.type)).toEqual(['ArraySrc', '循环', '合并'])
      expect(doc.edges).toHaveLength(2)
      const loop = doc.nodes.find((n: any) => n.type === '循环')
      expect(loop.data.nodeType).toBe('循环')
      expect(loop.data.subgraph.nodes.length).toBeGreaterThan(0)
      expect(loop.data.subgraph.outputs.some((p: any) => p.id === 'OUT')).toBe(true)
      expect(loop.data.subgraph.inputs.some((p: any) => p.id === 'IN')).toBe(true)
    }

    // 第二次只跳过，不重复种
    const r2 = seedDefaultLoopWorkflows(wfRoot, privateRoot)
    expect(r2.seeded).toEqual([])
    expect([...r2.skipped].sort()).toEqual([...DEFAULT_LOOP_WORKFLOW_PAGES].sort())

    // 用户改过的图一个字节不动
    const arrayFile = path.join(wfRoot, `${DEFAULT_LOOP_WORKFLOW_PAGES[0]}.json`)
    const edited = readSeeded(wfRoot, DEFAULT_LOOP_WORKFLOW_PAGES[0])
    edited.name = '用户改名后的图'
    fs.writeFileSync(arrayFile, JSON.stringify(edited, null, 2), 'utf8')
    const r3 = seedDefaultLoopWorkflows(wfRoot, privateRoot)
    expect(r3.seeded).toEqual([])
    expect(readSeeded(wfRoot, DEFAULT_LOOP_WORKFLOW_PAGES[0]).name).toBe('用户改名后的图')

    // 用户删过的默认图不复活
    fs.rmSync(arrayFile)
    const r4 = seedDefaultLoopWorkflows(wfRoot, privateRoot)
    expect(r4.seeded).not.toContain(DEFAULT_LOOP_WORKFLOW_PAGES[0])
    expect(r4.skipped).toContain(DEFAULT_LOOP_WORKFLOW_PAGES[0])
    expect(fs.existsSync(arrayFile)).toBe(false)
  })

  it('3 条默认循环工作流：应用内部路径连续 10 次一致，且与浏览器路径逐项一致', async () => {
    const dir = makeTmp()
    const wfRoot = path.join(dir, 'workflows')
    const privateRoot = path.join(dir, 'private')
    const seed = seedDefaultLoopWorkflows(wfRoot, privateRoot)
    expect(seed.error).toBe('')

    const expected: Record<string, { merged: unknown; rounds: number }> = {
      'loop-default-array': {
        merged: ['第0项=甲', '第1项=乙', '第2项=丙'],
        rounds: 3,
      },
      'loop-default-text': {
        merged: ['处理:文本A', '处理:文本B', '处理:文本C'],
        rounds: 3,
      },
      'loop-default-json': {
        merged: [
          { name: '甲', score: 1 },
          { name: '乙', score: 2 },
        ],
        rounds: 2,
      },
    }

    const bridge = makeInProcessBridge()
    for (const page of DEFAULT_LOOP_WORKFLOW_PAGES) {
      const doc = readSeeded(wfRoot, page)
      const exp = expected[page]
      expect(exp).toBeDefined()

      const browser = await executeGraphAuto(doc.nodes, doc.edges, {}, scopeFor(bridge, '0'))
      expect(browser.path).toBe('browser')
      expect(browser.errors).toEqual([])
      expect((browser.results.get('merge') as any)?.MERGED).toEqual(exp.merged)

      for (let run = 0; run < 10; run++) {
        const delegated = await executeGraphAuto(doc.nodes, doc.edges, {}, scopeFor(bridge, '1'))
        expect(delegated.path).toBe('delegate')
        expect(delegated.errors).toEqual([])
        expect((delegated.results.get('merge') as any)?.MERGED).toEqual(exp.merged)
        expect((delegated.results.get('loop') as any)?.OUT).toHaveLength(exp.rounds)
        expect(delegated.logs.some((l) => l.includes(`[循环] 批处理 ${exp.rounds} 项`))).toBe(true)
        expect(mapToEntries(delegated.results)).toEqual(mapToEntries(browser.results))
        expect(normLogs(delegated.logs)).toEqual(normLogs(browser.logs))
        expect(delegated.errors).toEqual(browser.errors)
        expect(delegated.statuses).toEqual(browser.statuses)
        expect(delegated.order).toEqual(browser.order)
      }
    }
  })
})
