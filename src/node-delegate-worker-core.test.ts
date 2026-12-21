/**
 * 受控进程侧协议核心（node-delegate-worker-core）单测：
 * 不启动 Electron，用假端口验证 run/result 信封、错误序列化、日志收集、按 runId 取消。
 */
import { describe, expect, it } from 'vitest'
import { NODE_EXECUTORS } from './node-executors.ts'
import { createDelegateWorker, serializeDelegateError, type DelegateWorkerPort } from './node-delegate-worker-core.ts'
import { NODE_DELEGATE_TARGET_TYPE } from './node-delegate.ts'

function makePort() {
  let handler: ((msg: unknown) => void) | null = null
  const sent: any[] = []
  const port: DelegateWorkerPort = {
    onMessage: (cb) => { handler = cb },
    postMessage: (msg) => { sent.push(msg) },
  }
  return {
    port,
    sent,
    emit: (msg: unknown) => handler?.(msg),
    async wait(pred: (m: any) => boolean, timeoutMs = 1000): Promise<any> {
      const start = Date.now()
      while (Date.now() - start < timeoutMs) {
        const hit = sent.find(pred)
        if (hit) return hit
        await new Promise((r) => setTimeout(r, 5))
      }
      throw new Error('等待消息超时：已收到 ' + JSON.stringify(sent))
    },
  }
}

describe('node-delegate-worker-core', () => {
  it('执行点名节点 合并：outputs 与本地 NODE_EXECUTORS[合并] 严格一致', async () => {
    const p = makePort()
    createDelegateWorker({ executors: NODE_EXECUTORS as unknown as Record<string, unknown>, allowedNodeType: NODE_DELEGATE_TARGET_TYPE, port: p.port })
    p.emit({ type: 'run', runId: 'nd-w1', nodeType: '合并', inputs: { IN: [[1, 2], [3]] }, widgetValues: {} })
    const res = await p.wait((m) => m.type === 'result' && m.runId === 'nd-w1')
    const local = await (NODE_EXECUTORS['合并'] as (i: unknown, w: unknown, c: unknown) => unknown)({ IN: [[1, 2], [3]] }, {}, { log() {}, warn() {} })
    expect(res.ok).toBe(true)
    expect(res.outputs).toStrictEqual(local)
    expect(res.logs).toEqual([])
  })

  it('拒绝未点名节点类型（受控进程只认点名节点）', async () => {
    const p = makePort()
    createDelegateWorker({ executors: NODE_EXECUTORS as unknown as Record<string, unknown>, allowedNodeType: NODE_DELEGATE_TARGET_TYPE, port: p.port })
    p.emit({ type: 'run', runId: 'nd-w2', nodeType: '分裂', inputs: {}, widgetValues: {} })
    const res = await p.wait((m) => m.type === 'result' && m.runId === 'nd-w2')
    expect(res.ok).toBe(false)
    expect(res.error.message).toContain('拒绝未点名节点类型')
  })

  it('执行器抛错：name/message/reason/port 透传，之前产生的 logs 一并带回', async () => {
    const p = makePort()
    const executors = {
      合并: (_i: unknown, _w: unknown, ctx: any) => {
        ctx.log('开始')
        ctx.warn('警告一下')
        const e: any = new RangeError('超过上限')
        e.reason = 'too-many-inputs'
        e.port = 'IN'
        throw e
      },
    }
    createDelegateWorker({ executors, allowedNodeType: '合并', port: p.port })
    p.emit({ type: 'run', runId: 'nd-w3', nodeType: '合并', inputs: {}, widgetValues: {} })
    const res = await p.wait((m) => m.type === 'result' && m.runId === 'nd-w3')
    expect(res.ok).toBe(false)
    expect(res.error).toEqual({ name: 'RangeError', message: '超过上限', reason: 'too-many-inputs', port: 'IN' })
    expect(res.logs).toEqual([
      { level: 'info', message: '开始' },
      { level: 'warn', message: '警告一下' },
    ])
  })

  it('按 runId 取消活跃任务：cancel-ack 带同一 runId，执行器收到 signal abort', async () => {
    const p = makePort()
    let sawAbort = false
    const executors = {
      合并: (_i: unknown, _w: unknown, ctx: any) => new Promise((_resolve, reject) => {
        ctx.signal.addEventListener('abort', () => {
          sawAbort = true
          const e = new Error('被受控进程中止')
          e.name = 'AbortError'
          reject(e)
        })
      }),
    }
    const worker = createDelegateWorker({ executors, allowedNodeType: '合并', port: p.port })
    p.emit({ type: 'run', runId: 'nd-w4', nodeType: '合并', inputs: {}, widgetValues: {} })
    await new Promise((r) => setTimeout(r, 10))
    expect(worker.activeCount()).toBe(1)
    p.emit({ type: 'cancel', runId: 'nd-w4' })
    const ack = await p.wait((m) => m.type === 'cancel-ack' && m.runId === 'nd-w4')
    expect(ack).toMatchObject({ type: 'cancel-ack', runId: 'nd-w4', hadTask: true })
    const res = await p.wait((m) => m.type === 'result' && m.runId === 'nd-w4')
    expect(res.ok).toBe(false)
    expect(res.error.name).toBe('AbortError')
    expect(sawAbort).toBe(true)
    expect(worker.activeCount()).toBe(0)
  })

  it('取消不存在的 runId 也回 cancel-ack（hadTask=false），不抛错', async () => {
    const p = makePort()
    createDelegateWorker({ executors: NODE_EXECUTORS as unknown as Record<string, unknown>, allowedNodeType: '合并', port: p.port })
    p.emit({ type: 'cancel', runId: 'nd-missing' })
    const ack = await p.wait((m) => m.type === 'cancel-ack' && m.runId === 'nd-missing')
    expect(ack).toMatchObject({ type: 'cancel-ack', runId: 'nd-missing', hadTask: false })
  })

  it('serializeDelegateError 对非 Error 值也给出稳定形状', () => {
    expect(serializeDelegateError('plain')).toEqual({ name: 'Error', message: 'plain' })
    expect(serializeDelegateError(new TypeError('bad'))).toEqual({ name: 'TypeError', message: 'bad' })
  })
})
