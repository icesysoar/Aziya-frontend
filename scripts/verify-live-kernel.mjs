// verify-live-kernel.mjs — r26 原版受管内核 / Hub 凭据授权真机对账门禁
// 前置：evox.exe --evox-cli gateway start（写 ~/.evox/agent/gateway.endpoint.json + gateway.token）
// 只读探测真实 /api/*；凭据始终壳内，断言返回值不含令牌。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { discoverGateway } from '../src/core-evox-gateway.ts'
import { createHostAgentApi } from '../src/core-host-agent.ts'
import { createHubApi } from '../src/core-hub-proxy.ts'

let pass = 0
const ok = async (name, fn) => { await fn(); pass++; console.log(`PASS | ${name}`) }

const gw = discoverGateway()
assert(gw, '未发现原版受管内核，请先运行 evox.exe --evox-cli gateway start')
assert(gw.token, '原版网关令牌不可读')
const token = gw.token
const hostAgent = createHostAgentApi()
const hub = createHubApi()

await ok('壳自动发现原版网关端点与令牌（令牌不进 capabilities）', () => {
  const cap = hostAgent.capabilities()
  assert.equal(cap.connected, true)
  assert.equal(cap.endpoint, gw.origin)
  assert.equal(cap.tokenAuthorized, true)
  assert(cap.kernelVersion && cap.kernelVersion.length > 0)
  assert(cap.routes.includes('GET /api/models'))
  assert.equal(JSON.stringify(cap).includes(token), false)
  const ep = JSON.parse(fs.readFileSync(process.env.EVOX_GATEWAY_ENDPOINT_FILE || `${process.env.USERPROFILE}/.evox/agent/gateway.endpoint.json`, 'utf8'))
  assert.equal(ep.http_base, gw.origin)
})

await ok('hostAgent.request 真实对账 /api/health 与 /api/models', async () => {
  const health = await hostAgent.request({ method: 'GET', path: '/api/health' })
  assert.equal(health.ok, true, health.reason)
  assert.equal(health.value.ok, true)
  assert.equal(health.value.version, gw.version)
  assert.equal(JSON.stringify(health).includes(token), false)

  const models = await hostAgent.request({ method: 'GET', path: '/api/models' })
  assert.equal(models.ok, true, models.reason)
  assert(Array.isArray(models.value.models) && models.value.models.length > 0)
  assert(models.value.models.some((m) => m.id))
})

await ok('hostAgent.call SessionMetaAPI.All 真实返回原版会话行', async () => {
  const rows = await hostAgent.call({ apiClass: 'SessionMetaAPI', method: 'All' })
  assert.equal(rows.ok, true, rows.reason)
  assert(Array.isArray(rows.value.sections) && rows.value.sections.length > 0)
  const first = rows.value.sections[0].rows?.[0]
  assert(first && first.id && typeof first.title === 'string')
})

await ok('未开放 Wails 方法如实报未接入，不伪造结果', async () => {
  const r = await hostAgent.call({ apiClass: 'CodeRunsAPI', method: 'Snapshot' })
  assert.equal(r.ok, false)
  assert.equal(r.category, 'kernel_unavailable')
  assert(r.reason.includes('HTTP 路由'))
})

await ok('r27 只读路由已按真机探测入册，本机令牌路由仍被拒', async () => {
  const cap = hostAgent.capabilities()
  assert(cap.routes.length >= 40, `routes=${cap.routes.length}`)
  for (const r of ['GET /api/sessions', 'GET /api/skills', 'GET /api/swarm', 'GET /api/extensions', 'GET /api/mcp/servers']) {
    assert(cap.routes.includes(r), `缺 ${r}`)
  }
  const tok = await hostAgent.request({ method: 'GET', path: '/api/local-token' })
  assert.equal(tok.ok, false)
  assert.equal(tok.category, 'route_not_allowed')
})

await ok('r27 新增只读路由真机返回（sessions/skills/swarm/extensions/mcp）', async () => {
  for (const path of ['/api/sessions', '/api/skills', '/api/swarm', '/api/extensions', '/api/mcp/servers', '/api/evolution/savings']) {
    const r = await hostAgent.request({ method: 'GET', path })
    assert.equal(r.ok, true, `${path} → ${r.status} ${r.reason || ''}`)
    assert.equal(JSON.stringify(r).includes(token), false, `${path} 泄漏令牌`)
  }
})

await ok('白名单外的内核路由与 Hub 端点一律拒绝', async () => {
  const r = await hostAgent.request({ method: 'GET', path: '/api/secret' })
  assert.equal(r.ok, false)
  assert.equal(r.category, 'route_not_allowed')
  const h = await hub.request({ endpoint: '/evil', method: 'GET' })
  assert.equal(h.ok, false)
  assert.equal(h.category, 'endpoint_not_allowed')
})

await ok('Hub 经原版内核已登录凭据代理，返回真实 evolution/events', async () => {
  const cap = hub.capabilities()
  assert.equal(cap.kernelAuthorized, true)
  assert.equal(cap.authorized, true)
  const ev = await hub.request({ endpoint: '/api/evolution/events', method: 'GET' })
  assert.equal(ev.ok, true, ev.reason)
  assert(Array.isArray(ev.value.items))
  assert.equal(JSON.stringify(ev).includes(token), false)
})

await ok('原版此构建未开放的 Hub 端点如实返回 404，不伪造成功', async () => {
  const r = await hub.request({ endpoint: '/api/hub/a2a', method: 'POST', body: { ping: true } })
  assert.equal(r.status, 404)
  assert.equal(r.ok, false)
})

await ok('r28 真机订阅原版全局事件流收到 stream_hello（令牌不回传）', async () => {
  const sub = hostAgent.subscribeEvents({ retryMs: 800 })
  const deadline = Date.now() + 6000
  while (Date.now() < deadline && !sub.status().streamId) {
    await new Promise((r) => setTimeout(r, 50))
  }
  await new Promise((r) => setTimeout(r, 200))
  const st = sub.status()
  sub.stop()
  assert.equal(typeof st.streamId === 'string' && st.streamId.startsWith('st_'), true, `streamId=${st.streamId}`)
  assert.equal(st.helloCount >= 1, true)
  assert.equal(st.connected, true)
  assert.equal(JSON.stringify(st).includes(token), false)
  assert.equal(sub.status().active, false)
})

await ok('r29 真机会话读路径：snapshot / projection status / events / history 全通', async () => {
  const rows = await hostAgent.call({ apiClass: 'SessionMetaAPI', method: 'All' })
  const sid = rows.value.sections[0].rows[0].id
  const snap = await hostAgent.sessionSnapshot(sid, { maxEvents: 2000 })
  assert.equal(snap.ok, true, `${snap.status} ${snap.reason || ''}`)
  assert.equal(snap.value.sessionId, sid)
  assert(Number.isInteger(snap.value.epoch) && snap.value.epoch >= 1)
  assert(Array.isArray(snap.value.events) && snap.value.events.length > 0)
  assert(['message.started', 'part.ended', 'message.ended'].includes(snap.value.events[0].kind))
  assert.equal(JSON.stringify(snap).includes(token), false)

  const ps = await hostAgent.sessionProjectionStatus(sid)
  assert.equal(ps.ok, true, ps.reason)
  assert.equal(typeof ps.value.projectionStatus, 'string')

  const ev = await hostAgent.sessionEvents(sid, { after: `${snap.value.epoch}:${snap.value.oldestSeq}`, limit: 2 })
  assert.equal(ev.ok, true, `${ev.status} ${ev.reason || ''}`)
  assert(Array.isArray(ev.value.events) && ev.value.events.length >= 1)

  const hi = await hostAgent.sessionHistory(sid, { before: `${snap.value.epoch}:${snap.value.newestSeq}`, limit: 2 })
  assert.equal(hi.ok, true, `${hi.status} ${hi.reason || ''}`)
  assert(Array.isArray(hi.value.events) && hi.value.events.length >= 1)
  assert.equal(JSON.stringify(hi).includes(token), false)
})

await ok('r29 真机会话 join 流：正确 epoch/seq 建立连接，帧状态经壳推进且不回传令牌', async () => {
  const rows = await hostAgent.call({ apiClass: 'SessionMetaAPI', method: 'All' })
  const sid = rows.value.sections[0].rows[0].id
  const snap = await hostAgent.sessionSnapshot(sid)
  const seen = []
  const sub = hostAgent.subscribeSessionEvents({ sessionId: sid, epoch: snap.value.epoch, seq: snap.value.newestSeq, retryMs: 800 })
  const deadline = Date.now() + 5000
  while (Date.now() < deadline && !sub.status().connected) await new Promise((r) => setTimeout(r, 50))
  await new Promise((r) => setTimeout(r, 300))
  const st = sub.status()
  sub.stop()
  assert.equal(st.connected, true, `status=${JSON.stringify(st)}`)
  assert.equal(st.lastStatus, 200)
  assert.equal(st.sessionId, sid)
  assert.equal(st.epoch, snap.value.epoch)
  assert.equal(st.seq >= snap.value.newestSeq, true)
  assert.equal(JSON.stringify(st).includes(token), false)
  assert.equal(sub.status().active, false)
  assert.equal(JSON.stringify(seen).includes(token), false)
})

await ok('r29 真机 join 过期 epoch：收到 chat.epoch_changed 即停，不反复重连', async () => {
  const rows = await hostAgent.call({ apiClass: 'SessionMetaAPI', method: 'All' })
  const sid = rows.value.sections[0].rows[0].id
  const snap = await hostAgent.sessionSnapshot(sid)
  const sub = hostAgent.subscribeSessionEvents({ sessionId: sid, epoch: snap.value.epoch + 9999, seq: 0, retryMs: 500 })
  const deadline = Date.now() + 5000
  while (Date.now() < deadline && !sub.status().lastCode) await new Promise((r) => setTimeout(r, 50))
  const st = sub.status()
  assert.equal(st.lastStatus, 409, JSON.stringify(st))
  assert.equal(st.lastCode, 'chat.epoch_changed')
  assert.equal(st.active, false)
  const rec = st.reconnects
  await new Promise((r) => setTimeout(r, 900))
  assert.equal(sub.status().reconnects, rec)
  sub.stop()
})

console.log(`LIVE-KERNEL: PASS (${pass})`)
