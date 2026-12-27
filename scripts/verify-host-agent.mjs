// verify-host-agent.mjs — REQ-02 context.hostAgent 受管内核代理门禁（r21）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'

const events = []
const { createHostAgentApi } = await import('../src/core-host-agent.ts')
const api = createHostAgentApi((event, payload) => events.push({ event, payload }))
let pass = 0
const ok = async (name, fn) => { await fn(); pass++; console.log(`PASS | ${name}`) }

const cap = api.capabilities()
await ok('按原版 go-api-methods-exact 登记白名单类与方法', () => {
  assert(cap.classes.SessionMetaAPI >= 10)
  assert(cap.classes.CodeRunsAPI >= 10)
  assert(cap.classes.WorktreeAPI >= 20)
  assert(cap.methodCount >= 80)
})

delete process.env.EVOX_KERNEL_ENDPOINT
const unavailable = await api.call({ apiClass: 'SessionMetaAPI', method: 'SetPinned', params: { sessionId: 's1', pinned: true } })
await ok('内核未接入时如实返回 kernel_unavailable，不伪造结果', () => {
  assert.equal(unavailable.ok, false)
  assert.equal(unavailable.category, 'kernel_unavailable')
  assert.equal(unavailable.value, undefined)
  assert(events.some((e) => e.event === 'evox.hostAgent.called' && e.payload.status === 'kernel_unavailable'))
})

const denied = await api.call({ apiClass: 'SessionMetaAPI', method: 'DropDatabase', params: {} })
await ok('非白名单方法一律拒绝', () => {
  assert.equal(denied.ok, false)
  assert.equal(denied.category, 'method_not_allowed')
})

process.env.EVOX_KERNEL_ENDPOINT = 'https://evil.example.invalid'
const ssrf = await api.call({ apiClass: 'SessionMetaAPI', method: 'SetPinned', params: {} })
await ok('非 loopback 且未信任的内核端点被拒', () => assert.equal(ssrf.category, 'kernel_unavailable'))

let seenAuth = ''
let seenUrl = ''
const srv = http.createServer((req, res) => {
  seenAuth = String(req.headers.authorization || '')
  seenUrl = String(req.url || '')
  let body = ''
  req.on('data', (c) => { body += c })
  req.on('end', () => {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true, sections: [{ rows: [{ id: 's1' }] }], node_secret: 'MUST_NOT_LEAK' }))
  })
})
await new Promise((r) => srv.listen(0, '127.0.0.1', r))
process.env.EVOX_KERNEL_ENDPOINT = `http://127.0.0.1:${srv.address().port}`
process.env.EVOX_KERNEL_TOKEN = 'KERNEL_SECRET_TOKEN'
const called = await api.call({ apiClass: 'SessionMetaAPI', method: 'All' })
await ok('已接内核时映射到真实 HTTP 路由的方法转发并注入壳凭据', () => {
  assert.equal(called.ok, true, called.reason)
  assert.equal(seenUrl, '/api/sessions/rows')
  assert.equal(called.value.sections[0].rows[0].id, 's1')
  assert.equal(seenAuth, 'Bearer KERNEL_SECRET_TOKEN')
  assert(!JSON.stringify(called.value).includes('MUST_NOT_LEAK'))
})
await ok('未映射到 HTTP 路由的 Wails 方法如实报未开放，不伪造结果', async () => {
  const r = await api.call({ apiClass: 'SessionMetaAPI', method: 'SetPinned', params: { pinned: true } })
  assert.equal(r.ok, false)
  assert.equal(r.category, 'kernel_unavailable')
  assert(r.reason.includes('HTTP 路由'))
})
await ok('审计事件仅记类名/方法/状态，不泄漏凭据', () => {
  const ev = events.find((e) => e.event === 'evox.hostAgent.called' && e.payload.status === 'ok')
  assert(ev && !JSON.stringify(ev).includes('KERNEL_SECRET_TOKEN'))
})
await ok('capabilities 报告已连接', () => assert.equal(api.capabilities().connected, true))

srv.close()
delete process.env.EVOX_KERNEL_ENDPOINT
delete process.env.EVOX_KERNEL_TOKEN

await ok('壳 context.hostAgent 已接线', () => {
  const src = fs.readFileSync(new URL('../src/sys-shell-package-server.ts', import.meta.url), 'utf8')
  assert(src.includes('hostAgent: createHostAgentApi('))
})

console.log(`HOST-AGENT: PASS (${pass})`)
