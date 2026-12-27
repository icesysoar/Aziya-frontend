// verify-approval-policy.mjs — REQ-09 context.approvalPolicy 并发队列门禁（r20）
import assert from 'node:assert/strict'
import fs from 'node:fs'

const events = []
const api = (await import('../src/core-package-approval-policy.ts')).createApprovalPolicyApi(
  (event, payload) => events.push({ event, payload })
)
let pass = 0
const ok = (name, fn) => { fn(); pass++; console.log(`PASS | ${name}`) }

const r1 = api.request({ slug: 'evox-workflow', sessionId: 's1', callId: 'c1', name: 'bash', args: { command: 'echo a' }, summary: 'echo a', timeoutMs: 250 })
const r2 = api.request({ slug: 'evox-workflow', sessionId: 's1', callId: 'c2', name: 'bash', args: { command: 'echo b' }, summary: 'echo b', timeoutMs: 5000 })
const r3 = api.request({ slug: 'evox-workflow', sessionId: 's2', callId: 'c3', name: 'write_file', args: { path: 'x.txt' }, summary: 'x.txt', timeoutMs: 5000 })
ok('并发请求计数与原版「还有 N 个待确认」一致', () => {
  assert.equal(r1.queueCount, 1); assert.equal(r1.queueMore, 0)
  assert.equal(r2.queueCount, 2); assert.equal(r2.queueMore, 1)
  assert.equal(r3.queueCount, 3); assert.equal(r3.queueMore, 2)
  assert(events.some((e) => e.event === 'evox.approval.requested' && e.payload.queueCount === 1))
  assert(events.filter((e) => e.event === 'evox.approval.queued').length === 2)
})

const wait2 = api.wait({ slug: 'evox-workflow', id: r2.id })
const d1 = api.decide({ slug: 'evox-workflow', id: r1.id, verdict: 'approved', grant: 'once' })
ok('批准队首后队列前移并广播剩余计数', () => {
  assert.equal(d1.ok, true)
  assert.equal(d1.queueCount, 2)
  assert.equal(d1.queueMore, 1)
  assert(events.some((e) => e.event === 'evox.approval.resolved' && e.payload.id === r1.id))
  assert(events.some((e) => e.event === 'evox.approval.promoted' && e.payload.id === r2.id))
})

const exp = api.expire({ slug: 'evox-workflow', id: r2.id })
const waitVerdict = await wait2
ok('到期自动过期并唤醒等待者，队列再前移', () => {
  assert.equal(exp.ok, true)
  assert.equal(exp.queueCount, 1)
  assert.equal(waitVerdict, 'expired')
  assert(events.some((e) => e.event === 'evox.approval.expired' && e.payload.callId === 'c2'))
  assert(events.some((e) => e.event === 'evox.approval.promoted' && e.payload.id === r3.id))
})

const replay = api.rerequest({ slug: 'evox-workflow', id: r2.id })
ok('「重新发起」重放原审批（原 callId/name/args 不变，非整轮重发）', () => {
  assert.equal(replay.ok, true)
  assert.notEqual(replay.request.id, r2.id)
  assert.equal(replay.request.queueCount, 2)
  const raised = events.find((e) => e.event === 'evox.approval.rerequested')
  assert(raised && raised.payload.callId === 'c2' && raised.payload.name === 'bash')
  assert.deepEqual(raised.payload.summary, 'echo b')
})
ok('同一已过期审批不可重复重放', () => {
  assert.equal(api.rerequest({ slug: 'evox-workflow', id: r2.id }).ok, false)
})

const pend = api.pending({ slug: 'evox-workflow' })
ok('pending 快照反映真实队列顺序与计数', () => {
  assert.equal(pend.length, 2)
  assert.equal(pend[0].callId, 'c3')
  assert.equal(pend[0].queueCount, 2)
  assert.equal(pend[1].position, 2)
})

api.cancel({ slug: 'evox-workflow', id: r3.id })
ok('cancel 退订队列并清空', () => assert.equal(api.pending({ slug: 'evox-workflow' }).length, 1))

// 独立自动过期定时器实证
const auto = api.request({ slug: 'evox-auto', sessionId: 's9', callId: 'c9', name: 'bash', summary: 'sleep', timeoutMs: 150 })
const autoWait = api.wait({ slug: 'evox-auto', id: auto.id })
assert.equal(await autoWait, 'expired')
ok('壳定时器到时自动 expire（无需包内轮询触发）', () => {
  assert.equal(api.pending({ slug: 'evox-auto' }).length, 0)
})

ok('壳 context.approvalPolicy 已接线', () => {
  const src = fs.readFileSync(new URL('../src/sys-shell-package-server.ts', import.meta.url), 'utf8')
  assert(src.includes('approvalPolicy: createApprovalPolicyApi('))
})

console.log(`APPROVAL-POLICY: PASS (${pass})`)
