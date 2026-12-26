// verify-evox-data.mjs — REQ-03 `~/.evox` 受控只读查询门禁（封闭夹具，不碰真实 ~/.evox）
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.join(os.tmpdir(), `evox-data-verify-${process.pid}`)
fs.rmSync(root, { recursive: true, force: true })
fs.mkdirSync(path.join(root, 'agent', 'sessions'), { recursive: true })
fs.writeFileSync(path.join(root, 'agent', 'settings.json'), JSON.stringify({ defaultModel: 'stub-model' }))
fs.writeFileSync(path.join(root, 'agent', 'auth.yaml'), 'local-llm:\n  api_key: SECRET\n')
fs.writeFileSync(path.join(root, 'secret.txt'), 'OUTSIDE')
const { DatabaseSync } = (await import('node:module')).createRequire(import.meta.url)('node:sqlite')
const db = new DatabaseSync(path.join(root, 'agent', 'sessions', 'meta.sqlite'))
db.exec('CREATE TABLE session_meta (id TEXT, pinned_at INTEGER)')
db.prepare('INSERT INTO session_meta VALUES (?, ?)').run('s-1', 123)
db.close()
process.env.EVOX_HOME = root

const mod = await import('../src/core-evox-data.ts')
const api = mod.createEvoxDataApi()

let pass = 0
const ok = (name, fn) => { fn(); pass++; console.log(`PASS | ${name}`) }
const throws = (fn) => assert.throws(fn)

ok('白名单 JSON 文本与 settings 读取', () => {
  assert.equal(api.settings('settings').defaultModel, 'stub-model')
  assert.equal(api.read('agent/settings.json').includes('stub-model'), true)
})

ok('只读 SQLite SELECT 返回列与行', () => {
  const r = api.querySql('agent/sessions/meta.sqlite', 'SELECT id, pinned_at FROM session_meta WHERE id = ?', ['s-1'])
  assert.deepEqual(r.columns, ['id', 'pinned_at'])
  assert.deepEqual(r.rows, [{ id: 's-1', pinned_at: 123 }])
})

ok('凭据与越界路径一律拒绝', () => {
  throws(() => api.read('agent/auth.yaml'))
  throws(() => api.read('../secret.txt'))
  throws(() => api.read('/etc/passwd'))
  throws(() => api.settings('auth'))
  throws(() => api.read('agent/settings.json', { maxBytes: 1 }))
})

ok('SQL 只允许单条 SELECT/WITH，禁写与多句', () => {
  throws(() => api.querySql('agent/sessions/meta.sqlite', 'DELETE FROM session_meta'))
  throws(() => api.querySql('agent/sessions/meta.sqlite', 'SELECT 1; SELECT 2'))
  throws(() => api.querySql('agent/sessions/meta.sqlite', 'PRAGMA table_info(session_meta)'))
})

ok('list 仅列白名单目录', () => {
  assert(api.list('agent/sessions').includes('agent/sessions/meta.sqlite'))
  throws(() => api.list('agent'))
})

fs.rmSync(root, { recursive: true, force: true })
console.log(`EVOX-DATA: PASS (${pass})`)

ok('壳 context.evoxData 开口已接线', () => {
  const src = fs.readFileSync(new URL('../src/sys-shell-package-server.ts', import.meta.url), 'utf8')
  assert(src.includes('evoxData:'))
  const srv = fs.readFileSync(new URL('../src/sys-server.ts', import.meta.url), 'utf8')
  assert(srv.includes('createEvoxDataApi()'))
})
