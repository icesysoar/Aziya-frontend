// verify-kernel-events.mjs — r28 原版全局事件流订阅门禁（/api/agent/events SSE）
// 本地 SSE 桩验证：帧解析 / stream_hello / 业务事件转发 / 断线重连 / stop 后静默 / 令牌不回传 / 无内核如实报错。
import assert from 'node:assert/strict'
import http from 'node:http'
import { createSseParser, createKernelStream } from '../src/core-host-stream.ts'
import { createHostAgentApi } from '../src/core-host-agent.ts'

let pass = 0
const ok = async (name, fn) => { await fn(); pass++; console.log(`PASS | ${name}`) }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const waitFor = async (fn, ms = 4000) => {
  const start = Date.now()
  while (Date.now() - start < ms) { if (fn()) return true; await sleep(25) }
  return false
}

await ok('SSE 帧解析：retry/注释/CRLF/多行 data 按规范处理', () => {
  const frames = []
  const p = createSseParser((f) => frames.push(f))
  p.push('retry: 500\n\n')
  p.push(': keep-alive\n\nevent: hello\r\ndata: {"a":1}\r\n\r\n')
  p.push('event: multi\ndata: line1\ndata: line2\n\n')
  assert.equal(frames.length, 3)
  assert.equal(frames[0].retry, 500)
  assert.equal(frames[0].event, '')
  assert.equal(frames[1].event, 'hello')
  assert.equal(frames[1].data, '{"a":1}')
  assert.equal(frames[2].event, 'multi')
  assert.equal(frames[2].data, 'line1\nline2')
})

const tmp = `${process.env.TEMP || process.env.TMP || '.'}/evox-missing-gateway-${Date.now()}.json`
process.env.EVOX_GATEWAY_ENDPOINT_FILE = tmp
delete process.env.EVOX_KERNEL_ENDPOINT
delete process.env.EVOX_KERNEL_TOKEN

const events = []
const auths = []
let conns = 0
let srvUrl = ''
const srv = http.createServer((req, res) => {
  conns++
  auths.push(String(req.headers.authorization || ''))
  if (req.url !== '/api/agent/events') { res.writeHead(404); res.end(); return }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
  res.write(': keep-alive\n\n')
  res.write('event: stream_hello\ndata: {"streamId":"st_test","generation":1,"heartbeatMs":15000}\n\n')
  if (conns === 1) {
    res.write('event: session_updated\ndata: {"sessionId":"s1","seq":7}\n\n')
    setTimeout(() => res.end(), 80)
  }
})
await new Promise((r) => srv.listen(0, '127.0.0.1', r))
srvUrl = `http://127.0.0.1:${srv.address().port}`

process.env.EVOX_KERNEL_ENDPOINT = srvUrl
process.env.EVOX_KERNEL_TOKEN = 'STREAM_SECRET_TOKEN'
const stream = createKernelStream((event, payload) => events.push({ event, payload }))({ retryMs: 600 })

await ok('收到 stream_hello 与业务事件并经 r15 推 evox.kernel.event / evox.kernel.state', async () => {
  const done = await waitFor(() => events.some((e) => e.event === 'evox.kernel.event' && e.payload.event === 'session_updated'))
  assert(done, `未收到业务事件：${JSON.stringify(events).slice(0, 400)}`)
  const ev = events.find((e) => e.event === 'evox.kernel.event' && e.payload.event === 'session_updated')
  assert.deepEqual(ev.payload.data, { sessionId: 's1', seq: 7 })
  const helloState = events.find((e) => e.event === 'evox.kernel.state' && e.payload.streamId === 'st_test')
  assert(helloState, '状态事件缺 stream_hello 的 streamId')
  assert.equal(helloState.payload.connected, true)
  assert.equal(helloState.payload.generation, 1)
})

await ok('壳自动带 Bearer 令牌请求事件流，令牌不进入事件或状态负载', () => {
  assert.equal(auths[0], 'Bearer STREAM_SECRET_TOKEN')
  assert.equal(JSON.stringify(events).includes('STREAM_SECRET_TOKEN'), false)
})

await ok('服务端断流后自动重连并刷新状态', async () => {
  const reconnected = await waitFor(() => conns >= 2)
  assert(reconnected, `conns=${conns}`)
  assert(stream.status().reconnects >= 1)
  const again = await waitFor(() => stream.status().helloCount >= 2)
  assert(again, `helloCount=${stream.status().helloCount}`)
})

await ok('stop 后不再重连、状态如实置停', async () => {
  const before = conns
  stream.stop()
  const st = stream.status()
  assert.equal(st.active, false)
  assert.equal(st.connected, false)
  await sleep(900)
  assert.equal(conns, before)
})

await ok('无受管内核时如实报 kernel_unavailable，不伪造连接', async () => {
  delete process.env.EVOX_KERNEL_ENDPOINT
  delete process.env.EVOX_KERNEL_TOKEN
  const seen = []
  const s = createKernelStream((event, payload) => seen.push({ event, payload }))({ retryMs: 500 })
  const got = await waitFor(() => seen.some((e) => e.event === 'evox.kernel.state' && e.payload.lastError === 'kernel_unavailable'))
  s.stop()
  assert(got, JSON.stringify(seen).slice(0, 300))
  assert.equal(s.status().connected, false)
})

await ok('壳 context.hostAgent 暴露 subscribeEvents', () => {
  const api = createHostAgentApi()
  assert.equal(typeof api.subscribeEvents, 'function')
  const sub = api.subscribeEvents({ retryMs: 500 })
  assert.equal(typeof sub.stop, 'function')
  assert.equal(typeof sub.status, 'function')
  sub.stop()
})

srv.closeAllConnections?.()
srv.close()
console.log(`KERNEL-EVENTS: PASS (${pass})`)
process.exit(0)
