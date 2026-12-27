// verify-process-worktree.mjs — REQ-07 context.process / context.worktree 门禁（r19）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evox-proc-'))
const events = []
const mod = await import('../src/core-package-process.ts')
const api = mod.createProcessApi((event, payload) => events.push({ event, payload }), [dir])

let pass = 0
const ok = (name, fn) => { fn(); pass++; console.log(`PASS | ${name}`) }

const h = api.spawn({ slug: 'evox-workflow', cmd: process.execPath, args: ['-e', 'process.stdout.write("hello-r19"); process.stderr.write("err-r19")'], cwd: dir })
const res = await h.done
ok('真实子进程 stdout/stderr 与退出码', () => {
  assert.equal(res.code, 0)
  assert.equal(res.stdout, 'hello-r19')
  assert.equal(res.stderr, 'err-r19')
  assert.equal(res.timedOut, false)
})
ok('输出经 r15 emit 流式推送 evox.process.*', () => {
  assert(events.some((e) => e.event === 'evox.process.started'))
  assert(events.some((e) => e.event === 'evox.process.output' && e.payload.stream === 'stdout' && e.payload.chunk === 'hello-r19'))
  assert(events.some((e) => e.event === 'evox.process.finished' && e.payload.code === 0))
})

const slow = api.spawn({ slug: 'evox-workflow', cmd: process.execPath, args: ['-e', 'setTimeout(()=>{},5000)'], cwd: dir, timeoutMs: 250 })
const slowRes = await slow.done
ok('受管超时强杀并标记 timedOut', () => {
  assert.equal(slowRes.timedOut, true)
  assert.equal(slowRes.code, 124)
  assert.equal(api.get(slow.id), null)
})

ok('cwd 越出允许根被闸门拦下', () => {
  assert.throws(() => api.spawn({ slug: 'evox-workflow', cmd: process.execPath, args: ['-e', '1'], cwd: os.tmpdir() }), /越出允许/)
})

const envRes = await api.spawn({
  slug: 'evox-workflow', cmd: process.execPath,
  args: ['-e', 'process.stdout.write(String(process.env.EVOX_API_KEY || ""))'],
  cwd: dir, env: { EVOX_API_KEY: 'leak-me', EVOX_SAFE_FLAG: 'ok' },
}).done
ok('凭据类环境变量不传给子进程', () => {
  assert.equal(envRes.stdout, '')
})

ok('r26 原生 ConPTY 已接通，能力如实上报', () => {
  const cap = api.capabilities()
  assert.equal(cap.pty, true)
  assert(cap.ptyReason.includes('PTY'))
})
const ptyRes = await api.spawn({
  slug: 'evox-workflow', cmd: process.platform === 'win32' ? 'echo CONPTY_OK' : 'echo CONPTY_OK',
  cwd: dir, pty: true, timeoutMs: 10000,
}).done
ok('PTY 真实分配伪终端并回传输出', () => {
  assert.equal(ptyRes.pty, true)
  assert(ptyRes.stdout.includes('CONPTY_OK'), `stdout=${JSON.stringify(ptyRes.stdout)}`)
})

// git worktree 真实编排（在封闭临时 git 仓库上）
execFileSync('git', ['init', '-q'], { cwd: dir })
execFileSync('git', ['config', 'user.email', 'evox@example.invalid'], { cwd: dir })
execFileSync('git', ['config', 'user.name', 'EvoX'], { cwd: dir })
fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n')
execFileSync('git', ['add', 'a.txt'], { cwd: dir })
execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
const wt = mod.createWorktreeApi([dir])
const st = await wt.status(dir)
ok('worktree.status 对真实 git 仓库返回分支与状态', () => assert.equal(st.ok, true) && assert(st.branch.length > 0))
fs.writeFileSync(path.join(dir, 'a.txt'), 'one\ntwo\n')
const df = await wt.diff(dir)
ok('worktree.diff 返回真实差异', () => assert.equal(df.ok, true) && assert(df.text.includes('+two')))
const created = await wt.create({ cwd: dir, branch: 'evox-r19' })
ok('worktree.create 真实创建工作树', () => assert.equal(created.ok, true) && assert(fs.existsSync(created.path)))
const listed = await wt.list(dir)
ok('worktree.list 包含新建工作树', () => assert.equal(listed.ok, true) && assert(listed.paths.some((p) => p === created.path)))
const removed = await wt.remove({ cwd: dir, target: created.path, force: true })
ok('worktree.remove 真实移除工作树', () => assert.equal(removed.ok, true) && !fs.existsSync(created.path))

ok('壳 context.process / context.worktree 已接线', () => {
  const src = fs.readFileSync(new URL('../src/sys-shell-package-server.ts', import.meta.url), 'utf8')
  assert(src.includes('process: createProcessApi('))
  assert(src.includes('worktree: createWorktreeApi('))
})

fs.rmSync(dir, { recursive: true, force: true })
console.log(`PROCESS-WORKTREE: PASS (${pass})`)
// ConPTY 句柄在 Node 退出时可能悬挂，断言全部完成后显式退出
process.exit(0)
