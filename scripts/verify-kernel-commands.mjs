// verify-kernel-commands.mjs — r34 原版命令面（会话懒创建 / prompt / 模式 / 回执）壳侧门禁
// 本地桩验证：信封字段由壳生成（schema_version/command_id/request_id）、帧白名单校验、
// 路由闸（仅 POST /api/agent/sessions 与 /commands、GET /commands/{id}）、令牌只注入不回传、
// 非 2xx 如实 kernel_error、无内核 kernel_unavailable。
import assert from 'node:assert/strict'
import http from 'node:http'
import { createHostAgentApi, isAllowedKernelRoute, validateSessionCommandFrame } from '../src/core-host-agent.ts'

let pass = 0
const ok = async (name, fn) => { await fn(); pass++; console.log(`PASS | ${name}`) }

const tmp = `${process.env.TEMP || process.env.TMP || '.'}/evox-missing-gateway-${Date.now()}.json`
process.env.EVOX_GATEWAY_ENDPOINT_FILE = tmp
delete process.env.EVOX_KERNEL_ENDPOINT
delete process.env.EVOX_KERNEL_TOKEN

const captured = []
const srv = http.createServer((req, res) => {
  const chunks = []
  req.on('data', (c) => chunks.push(c))
  req.on('end', () => {
    const raw = Buffer.concat(chunks).toString('utf8')
    let body = null
    try { body = raw ? JSON.parse(raw) : null } catch { body = raw }
    captured.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', body })
    if (req.method === 'POST' && req.url === '/api/agent/sessions') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ schema_version: 1, session_id: 'created-1', surface: body?.surface, token: 'MUST_NOT_LEAK' }))
      return
    }
    if (req.method === 'POST' && req.url === '/api/agent/sessions/s1/commands') {
      const type = body?.frame?.type
      if (type === 'prompt' && body?.frame?.text === 'CONFLICT') {
        res.writeHead(409, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'chat.epoch_changed', retryable: false }))
        return
      }
      res.writeHead(202, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ schema_version: 1, command_id: body?.command_id, session_id: body?.session_id, command: type, state: 'in_flight', proof: { kind: 'turn' } }))
      return
    }
    if (req.method === 'GET' && req.url === '/api/agent/sessions/s1/commands/c1') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ schema_version: 1, command_id: 'c1', state: 'succeeded' }))
      return
    }
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end('{"error":"not found"}')
  })
})
await new Promise((r) => srv.listen(0, '127.0.0.1', r))
process.env.EVOX_KERNEL_ENDPOINT = `http://127.0.0.1:${srv.address().port}`
process.env.EVOX_KERNEL_TOKEN = 'CMD_SECRET_TOKEN'

const api = createHostAgentApi()

await ok('会话懒创建：信封四件套由壳生成、surface/workspace 透传、响应剥离敏感字段', async () => {
  const r = await api.sessionCreate({ surface: 'code', workspace: 'E:/WorkBuddy/Aziya_node/EvoX' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.value.session_id, 'created-1')
  assert.equal('token' in r.value, false)
  const c = captured.at(-1)
  assert.equal(c.method, 'POST')
  assert.equal(c.url, '/api/agent/sessions')
  assert.equal(c.auth, 'Bearer CMD_SECRET_TOKEN')
  assert.equal(c.body.schema_version, 1)
  assert.equal(typeof c.body.creation_request_id, 'string')
  assert.equal(typeof c.body.request_id, 'string')
  assert.notEqual(c.body.creation_request_id, c.body.request_id)
  assert.equal(c.body.surface, 'code')
  assert.equal(c.body.workspace, 'E:/WorkBuddy/Aziya_node/EvoX')
  assert(!JSON.stringify(r).includes('CMD_SECRET_TOKEN') && !JSON.stringify(r).includes('MUST_NOT_LEAK'))
})

await ok('code/cowork 必须给绝对工作区；非法 surface 拒绝且不发请求', async () => {
  const before = captured.length
  const a = await api.sessionCreate({ surface: 'code' })
  assert.equal(a.ok, false); assert.equal(a.category, 'route_not_allowed')
  const b = await api.sessionCreate({ surface: 'cowork', workspace: 'relative/dir' })
  assert.equal(b.ok, false); assert.equal(b.category, 'route_not_allowed')
  const c = await api.sessionCreate({ surface: 'zzz', workspace: 'E:/x' })
  assert.equal(c.ok, false)
  assert.equal(captured.length, before)
})

await ok('prompt 命令：信封闭环（schema_version/command_id/request_id/session_id/frame）且 202 受理', async () => {
  const r = await api.sessionCommand('s1', { type: 'prompt', text: '你好' })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.status, 202)
  assert.equal(r.value.state, 'in_flight')
  const c = captured.at(-1)
  assert.equal(c.url, '/api/agent/sessions/s1/commands')
  assert.equal(c.auth, 'Bearer CMD_SECRET_TOKEN')
  assert.equal(c.body.schema_version, 1)
  assert.equal(c.body.session_id, 's1')
  assert.equal(c.body.frame.type, 'prompt')
  assert.equal(c.body.frame.text, '你好')
  assert.equal(typeof c.body.command_id, 'string')
  assert.equal(typeof c.body.request_id, 'string')
  assert.equal(c.body.command_id, r.value.command_id)
})

await ok('模式命令帧：abort / set_plan_mode / set_approval_mode / set_swarm_mode / set_model / set_mode 透传', async () => {
  const cases = [
    [{ type: 'abort' }, 'abort'],
    [{ type: 'set_plan_mode', mode: 'plan' }, 'set_plan_mode'],
    [{ type: 'set_approval_mode', mode: 'accept-edits' }, 'set_approval_mode'],
    [{ type: 'set_swarm_mode', mode: 'auto' }, 'set_swarm_mode'],
    [{ type: 'set_model', model: 'bonsai2-27b' }, 'set_model'],
    [{ type: 'set_mode', mode: 'code' }, 'set_mode'],
    [{ type: 'approval_response', id: 'appr-1', approved: true }, 'approval_response'],
  ]
  for (const [frame, type] of cases) {
    const r = await api.sessionCommand('s1', frame)
    assert.equal(r.ok, true, `${type}: ${JSON.stringify(r)}`)
    assert.equal(captured.at(-1).body.frame.type, type)
  }
  assert.deepEqual(captured.at(-1).body.frame, { type: 'approval_response', id: 'appr-1', approved: true })
  assert(captured.some((c) => c.body?.frame?.type === 'set_mode' && c.body.frame.mode === 'code'))
})

await ok('计划回复格式：prompt 帧 chat_plan_format html|markdown 透传，其它值拒绝', async () => {
  const r1 = await api.sessionCommand('s1', { type: 'prompt', text: '做个计划', chat_plan_format: 'html' })
  assert.equal(r1.ok, true, JSON.stringify(r1))
  assert.deepEqual(captured.at(-1).body.frame, { type: 'prompt', text: '做个计划', chat_plan_format: 'html' })
  const r2 = await api.sessionCommand('s1', { type: 'prompt', text: '做个计划', chat_plan_format: 'markdown' })
  assert.equal(r2.ok, true, JSON.stringify(r2))
  assert.equal(captured.at(-1).body.frame.chat_plan_format, 'markdown')
  const bad = await api.sessionCommand('s1', { type: 'prompt', text: '做个计划', chat_plan_format: 'pdf' })
  assert.equal(bad.ok, false)
  assert.equal(bad.category, 'route_not_allowed')
})

await ok('帧与 id 白名单：非法帧/非法 sessionId 在壳侧拒绝，不发请求', async () => {
  const before = captured.length
  const bad = [
    { type: 'prompt', text: '   ' },
    { type: 'prompt', text: 'x'.repeat(262145) },
    { type: 'prompt', text: 'x', chat_plan_format: 'pdf' },
    { type: 'set_plan_mode', mode: 'turbo' },
    { type: 'set_approval_mode', mode: 'yolo' },
    { type: 'set_swarm_mode', mode: 'max' },
    { type: 'set_model', model: '' },
    { type: 'nope' },
    { type: 'approval_response', id: '', approved: true },
    { type: 'approval_response', id: 'appr-1', approved: 'yes' },
    { type: 'approval_response', id: 'appr-1' },
  ]
  for (const frame of bad) {
    const r = await api.sessionCommand('s1', frame)
    assert.equal(r.ok, false, JSON.stringify(frame).slice(0, 80))
    assert.equal(r.category, 'route_not_allowed')
  }
  const s = await api.sessionCommand('../x', { type: 'abort' })
  assert.equal(s.ok, false)
  const st = await api.sessionCommandStatus('s1', '../c')
  assert.equal(st.ok, false)
  assert.equal(captured.length, before)
  assert.equal(validateSessionCommandFrame({ type: 'set_plan_mode', mode: 'plan' }).ok, true)
})

await ok('命令回执查询：GET /commands/{command_id} 透传', async () => {
  const r = await api.sessionCommandStatus('s1', 'c1')
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.value.state, 'succeeded')
  assert.equal(captured.at(-1).url, '/api/agent/sessions/s1/commands/c1')
  assert.equal(captured.at(-1).method, 'GET')
})

await ok('路由闸：仅放行命令面/懒创建/回执精确形态', () => {
  assert.equal(isAllowedKernelRoute('POST', '/api/agent/sessions'), true)
  assert.equal(isAllowedKernelRoute('POST', '/api/agent/sessions/s1/commands'), true)
  assert.equal(isAllowedKernelRoute('GET', '/api/agent/sessions/s1/commands/c1'), true)
  assert.equal(isAllowedKernelRoute('POST', '/api/agent/sessions/s1/commands?x=1'), false)
  assert.equal(isAllowedKernelRoute('GET', '/api/agent/sessions'), false)
  assert.equal(isAllowedKernelRoute('DELETE', '/api/agent/sessions/s1'), false)
  assert.equal(isAllowedKernelRoute('POST', '/api/local-token'), false)
})

await ok('非 2xx 如实 kernel_error 并保留响应体；capabilities 登记命令面路由', async () => {
  const r = await api.sessionCommand('s1', { type: 'prompt', text: 'CONFLICT' })
  assert.equal(r.ok, false)
  assert.equal(r.category, 'kernel_error')
  assert.equal(r.status, 409)
  assert.equal(r.value.error, 'chat.epoch_changed')
  const cap = api.capabilities()
  assert.deepEqual(cap.sessionCommandRoutes, [
    'POST /api/agent/sessions',
    'POST /api/agent/sessions/{id}/commands',
    'GET /api/agent/sessions/{id}/commands/{commandId}',
  ])
})

await ok('无受管内核：命令/懒创建/回执均如实 kernel_unavailable', async () => {
  delete process.env.EVOX_KERNEL_ENDPOINT
  delete process.env.EVOX_KERNEL_TOKEN
  const a = await api.sessionCommand('s1', { type: 'abort' })
  assert.equal(a.ok, false); assert.equal(a.category, 'kernel_unavailable')
  const b = await api.sessionCreate({ surface: 'chat' })
  assert.equal(b.ok, false); assert.equal(b.category, 'kernel_unavailable')
  const c = await api.sessionCommandStatus('s1', 'c1')
  assert.equal(c.ok, false); assert.equal(c.category, 'kernel_unavailable')
})

srv.closeAllConnections?.()
srv.close()
console.log(`KERNEL-COMMANDS: PASS (${pass})`)
process.exit(0)
