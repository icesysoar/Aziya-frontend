// verify-hub-proxy.mjs — REQ-08 context.hub 受控网络代理门禁（r22）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'

const events = []
const { createHubApi } = await import('../src/core-hub-proxy.ts')
const api = createHubApi((event, payload) => events.push({ event, payload }))
let pass = 0
const ok = (name, fn) => { fn(); pass++; console.log(`PASS | ${name}`) }

delete process.env.EVOX_HUB_TOKEN
delete process.env.EVOMAP_TOKEN
delete process.env.EVOX_HUB_ORIGIN
// 确定性门禁：隔离本机真实内核网关，专测无凭据路径
process.env.EVOX_GATEWAY_ENDPOINT_FILE = '/nonexistent/evox-gateway-endpoint.json'
ok('按原版路由登记端点白名单', () => {
  const cap = api.capabilities()
  assert(cap.endpoints.includes('/api/evolution/commands/execute'))
  assert(cap.endpoints.includes('/a2a/committee/run'))
  assert.equal(cap.authorized, false)
})

const bad = await api.request({ endpoint: 'https://evil.example.invalid/steal' })
ok('非白名单端点一律 403 拒绝', () => {
  assert.equal(bad.status, 403)
  assert.equal(bad.category, 'endpoint_not_allowed')
})

const unauth = await api.request({ endpoint: '/api/evolution/commands/validate', body: {} })
ok('无凭据时如实 401，不伪造 Hub 结果', () => {
  assert.equal(unauth.status, 401)
  assert.equal(unauth.category, 'hub_unauthorized')
  assert.equal(unauth.value, undefined)
  assert(events.some((e) => e.event === 'evox.hub.request' && e.payload.status === 'hub_unauthorized'))
})

process.env.EVOX_HUB_ORIGIN = 'https://evil.example.invalid'
process.env.EVOX_HUB_TOKEN = 'HUB_SECRET_TOKEN'
const badHost = await api.request({ endpoint: '/a2a/committee/run', body: {} })
ok('非白名单主机被拒（防 SSRF）', () => assert.equal(badHost.category, 'host_not_allowed'))

let seenAuth = ''
let seenBody = ''
const srv = http.createServer((req, res) => {
  seenAuth = String(req.headers.authorization || '')
  let body = ''
  req.on('data', (c) => { body += c })
  req.on('end', () => {
    seenBody = body
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true, node_secret: 'MUST_NOT_LEAK', data: { accepted: true } }))
  })
})
await new Promise((r) => srv.listen(0, '127.0.0.1', r))
process.env.EVOX_HUB_TRUST_ORIGIN = `http://127.0.0.1:${srv.address().port}`
process.env.EVOX_HUB_ORIGIN = process.env.EVOX_HUB_TRUST_ORIGIN
const sent = await api.request({ endpoint: '/a2a/committee/run', body: { topic: 'test', node_secret: 'CLIENT_SECRET' } })
ok('壳注入凭据真实转发，且凭据不回传包内', () => {
  assert.equal(sent.ok, true)
  assert.equal(sent.value.data.accepted, true)
  assert.equal(seenAuth, 'Bearer HUB_SECRET_TOKEN')
  assert(!JSON.stringify(sent.value).includes('MUST_NOT_LEAK'))
  assert(!seenBody.includes('CLIENT_SECRET'))
})
ok('capabilities 报告已授权', () => assert.equal(api.capabilities().authorized, true))

srv.close()
delete process.env.EVOX_HUB_ORIGIN
delete process.env.EVOX_HUB_TRUST_ORIGIN
delete process.env.EVOX_HUB_TOKEN

ok('壳 context.hub 已接线', () => {
  const src = fs.readFileSync(new URL('../src/sys-shell-package-server.ts', import.meta.url), 'utf8')
  assert(src.includes('hub: createHubApi('))
})

console.log(`HUB-PROXY: PASS (${pass})`)
