// verify-filewatch.mjs — REQ-06 context.fileWatch + r15 emit 联动门禁
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'evox-fw-'))
const events = []
const api = (await import('../src/core-package-filewatch.ts')).createFileWatchApi(
  (event, payload) => events.push({ event, payload })
)
let pass = 0
const ok = (name, fn) => { fn(); pass++; console.log(`PASS | ${name}`) }

await api.watch('evox-fw', [dir], { debounceMs: 30 })
fs.writeFileSync(path.join(dir, 'a.txt'), 'hello')
await new Promise((r) => setTimeout(r, 250))

ok('实际文件变更触发 evox.file.changed（含文件名与 slug）', () => {
  assert(events.some((e) => e.event === 'evox.file.changed' && e.payload.slug === 'evox-fw' && e.payload.name === 'a.txt'),
    JSON.stringify(events))
})

await api.unwatch('evox-fw')
fs.writeFileSync(path.join(dir, 'b.txt'), 'after-unwatch')
await new Promise((r) => setTimeout(r, 200))

ok('unwatch 后不再推送', () => assert.equal(events.length, 1, JSON.stringify(events)))

ok('壳 context.fileWatch 已接线', () => {
  const src = fs.readFileSync(new URL('../src/sys-shell-package-server.ts', import.meta.url), 'utf8')
  assert(src.includes('fileWatch:'))
})

fs.rmSync(dir, { recursive: true, force: true })
console.log(`FILEWATCH: PASS (${pass})`)
