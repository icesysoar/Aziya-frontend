// verify-package-events.mjs — REQ-01 后端→前端事件通道纯加法接口门禁
// 红灯：接口不存在时失败；绿灯：emit→缓冲→WS 广播→前端 on/drain 全链通。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as ws from '../node-packages/net/core/net-ws-server.ts'
import * as srv from '../src/sys-shell-package-server.ts'
import * as bus from '../src/core-package-events.ts'

let pass = 0
const ok = (name, fn) => { fn(); pass++; console.log(`PASS | ${name}`) }

ok('WS 广播器：createWsServer 返回 broadcastPackageEvent 且导出 getPackageEventBroadcaster', () => {
  assert.equal(typeof ws.createWsServer, 'function')
  assert.equal(typeof ws.getPackageEventBroadcaster, 'function')
  assert.equal(ws.getPackageEventBroadcaster(), null) // WS 未创建时如实返回 null
  const src = fs.readFileSync(new URL('../node-packages/net/core/net-ws-server.ts', import.meta.url), 'utf8')
  assert(src.includes('broadcastNodeAgentOp, broadcastPackageEvent'))
})

ok('事件总线按 slug 分桶并支持 on / once / 通配 / drain', () => {
  const got = []
  const un = bus.on('evox.test', 'evox.stream.delta', (p) => got.push(['delta', p]))
  const once = bus.once('evox.test', 'evox.approval.expired', (p) => got.push(['expired', p]))
  const any = bus.on('evox.test', '*', (p, rec) => got.push(['any', rec.event, p]))
  bus.push('evox.test', 'evox.stream.delta', { text: 'a' })
  bus.push('evox.test', 'evox.approval.expired', { reason: 'timeout' })
  bus.push('evox.test', 'evox.stream.delta', { text: 'b' })
  assert.deepEqual(got, [
    ['delta', { text: 'a' }],
    ['any', 'evox.stream.delta', { text: 'a' }],
    ['expired', { reason: 'timeout' }],
    ['any', 'evox.approval.expired', { reason: 'timeout' }],
    ['delta', { text: 'b' }],
    ['any', 'evox.stream.delta', { text: 'b' }],
  ])
  un(); once(); any()
  const drained = bus.drain('evox.test', 0)
  assert.equal(drained.events.length, 3)
  assert.equal(drained.events[0].event, 'evox.stream.delta')
  assert.equal(drained.events[1].event, 'evox.approval.expired')
})

ok('context.emit 写入缓冲并经 host.emitPackageEvent 推送', () => {
  const pushed = []
  const ctx = srv.createShellServerContext(process.cwd(), {
    emitPackageEvent: (slug, event, payload) => pushed.push({ slug, event, payload }),
  }, { slug: 'evox.probe' })
  assert.equal(typeof ctx.emit, 'function')
  ctx.emit('evox.approval.requested', { tool: 'bash' })
  assert.deepEqual(pushed, [{ slug: 'evox.probe', event: 'evox.approval.requested', payload: { tool: 'bash' } }])
  const d = bus.drain('evox.probe', 0)
  assert.equal(d.events.length, 1)
  assert.equal(d.events[0].payload.tool, 'bash')
})

ok('WS 帧 dispatchFromWs 只分发给匹配 slug 的订阅者', () => {
  const got = []
  const un = bus.on('evox.dispatch', 'evox.job.finished', (p) => got.push(p))
  bus.dispatchFromWs({ type: 'package_event', slug: 'evox.other', event: 'evox.job.finished', payload: { n: 0 } })
  bus.dispatchFromWs({ type: 'package_event', slug: 'evox.dispatch', event: 'evox.job.finished', payload: { n: 1 } })
  assert.deepEqual(got, [{ n: 1 }])
  un()
})

console.log(`PACKAGE-EVENTS: PASS (${pass})`)
