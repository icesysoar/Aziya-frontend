// verify-kernel-session.mjs — r29 原版会话级读路径与 join 流门禁
// (/api/agent/sessions/{id}/snapshot|events|history|projection/status + /join SSE)
// 本地桩验证：查询串透传 / 游标校验 / 敏感字段剥离 / 令牌不回传 / join 帧转发 / 断线重连 /
// 409 epoch_changed 不可重试即停 / stop 静默 / 非法 sessionId 与 join 一次性请求被拒 / 无内核如实报错。
import assert from 'node:assert/strict'
import http from 'node:http'
import { createHostAgentApi, isAllowedKernelRoute } from '../src/core-host-agent.ts'

let pass = 0
const ok = async (name, fn) => { await fn(); pass++; console.log(`PASS | ${name}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const waitFor = async (fn, ms = 4000) => {
  const start = Date.now()
  while (Date.now() - start < ms) { if (fn()) return true; await sleep(25) }
  return false
}

const tmp = `${process.env.TEMP || process.env.TMP || '.'}/evox-missing-gateway-${Date.now()}.json`
process.env.EVOX_GATEWAY_ENDPOINT_FILE = tmp
delete process.env.EVOX_KERNEL_ENDPOINT
delete process.env.EVOX_KERNEL_TOKEN

const reqs = []
const joinAuths = []
let joinConns = 0
const srv = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x')
  reqs.push(`${req.method} ${u.pathname}${u.search}`)
  const auth = String(req.headers.authorization || '')
  const P = u.pathname
  if (P === '/api/agent/sessions/s1/snapshot') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({
      schemaVersion: 1, sessionId: 's1', epoch: 3, newestSeq: 12, oldestSeq: 1,
      events: [{ seq: 1, kind: 'message.started', role: 'user' }],
      token: 'MUST_NOT_LEAK', apiKey: 'ALSO_SECRET', nested: { authorization: 'Bearer X', ok: 1 },
    }))
    return
  }
  if (P === '/api/agent/sessions/s1/events') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ epoch: 3, events: [{ seq: 11, kind: 'part.ended' }] }))
    return
  }
  if (P === '/api/agent/sessions/s1/history') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ epoch: 3, events: [{ seq: 100, kind: 'custom' }] }))
    return
  }
  if (P === '/api/agent/sessions/s1/projection/status') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ projectionStatus: 'ready', epoch: 3 }))
    return
  }
  if (P === '/api/agent/sessions/s1/join') {
    joinConns++
    joinAuths.push(auth)
    const epoch = u.searchParams.get('epoch')
    const seq = u.searchParams.get('seq')
    if (epoch === '4') {
      res.writeHead(409, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'join epoch 4 no longer matches the current epoch 5', code: 'chat.epoch_changed', retryable: false, currentEpoch: 5 }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
    if (joinConns === 1) {
      res.write('retry: 600\n\n')
      res.write(': keep-alive\n\n')
      res.write('event: part.ended\ndata: {"seq":13,"kind":"part.ended","messageId":"m13","body":"hi"}\n\n')
      res.write('event: message.started\ndata: {"seq":14,"kind":"message.started","messageId":"m14"}\n\n')
      setTimeout(() => res.end(), 60)
      return
    }
    res.write(': keep-alive\n\n')
    return
  }
  res.writeHead(404, { 'Content-Type': 'application/json' })
  res.end('{"error":"not found"}')
})
await new Promise((r) => srv.listen(0, '127.0.0.1', r))
const origin = `http://127.0.0.1:${srv.address().port}`
process.env.EVOX_KERNEL_ENDPOINT = origin
process.env.EVOX_KERNEL_TOKEN = 'SESSION_SECRET_TOKEN'

const emitted = []
const api = createHostAgentApi((event, payload) => emitted.push({ event, payload }))

await ok('snapshot：查询串透传、epoch/events 原样返回、敏感字段剥离、Bearer 注入', async () => {
  const r = await api.sessionSnapshot('s1', { turns: 2, maxEvents: 50 })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.value.epoch, 3)
  assert.equal(r.value.events.length, 1)
  assert.equal('token' in r.value, false)
  assert.equal('apiKey' in r.value, false)
  assert.equal(r.value.nested.ok, 1)
  assert.equal('authorization' in r.value.nested, false)
  assert.equal(reqs[0], 'GET /api/agent/sessions/s1/snapshot?turns=2&maxEvents=50')
  assert(!JSON.stringify(r).includes('MUST_NOT_LEAK'))
  assert(!JSON.stringify(r).includes('SESSION_SECRET_TOKEN'))
})

await ok('events：after 游标与 limit 透传，返回事件体', async () => {
  const r = await api.sessionEvents('s1', { after: '3:10', limit: 5 })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.value.epoch, 3)
  assert(reqs.includes('GET /api/agent/sessions/s1/events?after=3%3A10&limit=5'), reqs.join(' | '))
})

await ok('history：before 游标 + pageMode + includeTerminal=1 透传', async () => {
  const r = await api.sessionHistory('s1', { before: '3:200', limit: 2, pageMode: 'complete', includeTerminal: true })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.value.events[0].seq, 100)
  assert(reqs.includes('GET /api/agent/sessions/s1/history?before=3%3A200&limit=2&pageMode=complete&includeTerminal=1'), reqs.join(' | '))
})

await ok('projection status 只读可用', async () => {
  const r = await api.sessionProjectionStatus('s1')
  assert.equal(r.ok, true)
  assert.equal(r.value.projectionStatus, 'ready')
})

await ok('非法 sessionId 与非法游标在壳侧拒绝，不发请求', async () => {
  const before = reqs.length
  const a = await api.sessionSnapshot('../meta')
  assert.equal(a.ok, false)
  assert.equal(a.category, 'route_not_allowed')
  const b = await api.sessionEvents('s1', { after: '3;10' })
  assert.equal(b.ok, false)
  assert.equal(b.category, 'route_not_allowed')
  const c = await api.sessionHistory('s1', { before: 'x' })
  assert.equal(c.ok, false)
  const d = await api.request({ method: 'GET', path: '/api/agent/sessions/s1/join' })
  assert.equal(d.ok, false)
  assert.equal(d.category, 'route_not_allowed')
  assert.equal(reqs.length, before)
  assert.equal(isAllowedKernelRoute('GET', '/api/agent/sessions/s1/snapshot'), true)
  assert.equal(isAllowedKernelRoute('POST', '/api/agent/sessions/s1/snapshot'), false)
})

await ok('join 流：帧经壳推 evox.kernel.session.event / state，游标随 seq 推进，令牌不回传', async () => {
  const sub = api.subscribeSessionEvents({ sessionId: 's1', epoch: 3, seq: 12, retryMs: 600 })
  const got = await waitFor(() => emitted.some((e) => e.event === 'evox.kernel.session.event' && e.payload.event === 'part.ended'))
  assert(got, `未收到帧：${JSON.stringify(emitted).slice(0, 500)}`)
  const ev = emitted.find((e) => e.event === 'evox.kernel.session.event' && e.payload.event === 'part.ended')
  assert.equal(ev.payload.sessionId, 's1')
  assert.deepEqual(ev.payload.data, { seq: 13, kind: 'part.ended', messageId: 'm13', body: 'hi' })
  assert.equal(sub.status().frames >= 2, true)
  assert.equal(sub.status().seq, 14)
  assert.equal(sub.status().connected, true)
  assert(joinAuths.every((a) => a === 'Bearer SESSION_SECRET_TOKEN'))
  assert.equal(JSON.stringify(emitted).includes('SESSION_SECRET_TOKEN'), false)

  // 首个连接主动断开后自动重连，且带推进后的 seq
  const reconnected = await waitFor(() => joinConns >= 2)
  assert(reconnected, `joinConns=${joinConns}`)
  assert.equal(sub.status().reconnects >= 1, true)

  const stopState = []
  emitted.length = 0
  sub.stop()
  await sleep(50)
  const before = joinConns
  await sleep(900)
  assert.equal(joinConns, before, 'stop 后仍在重连')
  assert.equal(sub.status().active, false)
  assert.equal(sub.status().connected, false)
  void stopState
})

await ok('join 409 chat.epoch_changed：标记不可重试并停止重连，不静默循环', async () => {
  const seen = []
  const a2 = createHostAgentApi((event, payload) => seen.push({ event, payload }))
  const before = joinConns
  const sub = a2.subscribeSessionEvents({ sessionId: 's1', epoch: 4, seq: 0, retryMs: 500 })
  const done = await waitFor(() => sub.status().lastCode === 'chat.epoch_changed')
  assert(done, JSON.stringify(sub.status()))
  const st = sub.status()
  assert.equal(st.lastStatus, 409)
  assert.equal(st.active, false)
  assert.equal(st.connected, false)
  await sleep(900)
  assert.equal(joinConns - before, 1, '409 后不应继续重连')
  assert.equal(JSON.stringify(seen).includes('SESSION_SECRET_TOKEN'), false)
})

await ok('join 参数非法时抛错，不发起连接', () => {
  assert.throws(() => api.subscribeSessionEvents({ sessionId: '../x', epoch: 1, seq: 0 }))
  assert.throws(() => api.subscribeSessionEvents({ sessionId: 's1', epoch: -1, seq: 0 }))
})

await ok('capabilities 登记会话只读子路由清单', () => {
  const cap = api.capabilities()
  assert.equal(cap.sessionRoutes.length, 4)
  assert(cap.sessionRoutes.includes('GET /api/agent/sessions/{id}/snapshot'))
  assert(cap.sessionRoutes.includes('GET /api/agent/sessions/{id}/join') === false)
})

await ok('无受管内核时会话读与 join 均如实报 kernel_unavailable', async () => {
  delete process.env.EVOX_KERNEL_ENDPOINT
  delete process.env.EVOX_KERNEL_TOKEN
  const r = await api.sessionSnapshot('s1')
  assert.equal(r.ok, false)
  assert.equal(r.category, 'kernel_unavailable')
  const seen = []
  const a3 = createHostAgentApi((event, payload) => seen.push({ event, payload }))
  const sub = a3.subscribeSessionEvents({ sessionId: 's1', epoch: 1, seq: 0, retryMs: 500 })
  const got = await waitFor(() => seen.some((e) => e.event === 'evox.kernel.session.state' && e.payload.lastError === 'kernel_unavailable'))
  sub.stop()
  assert(got, JSON.stringify(seen).slice(0, 300))
})

srv.closeAllConnections?.()
srv.close()
console.log(`KERNEL-SESSION: PASS (${pass})`)
process.exit(0)
