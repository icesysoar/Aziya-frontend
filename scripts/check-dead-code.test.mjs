// T3 · check-dead-code.mjs 负例测试：先写失败负例，再补实现到通过。
// 不触碰仓库源码：所有样本在 os.tmpdir() 的临时目录内构造与销毁。
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'

const SCRIPT_PATH = fileURLToPath(new URL('./check-dead-code.mjs', import.meta.url))
const SCRIPT_URL = new URL('./check-dead-code.mjs', import.meta.url)
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))

function writeFile(root, rel, content) {
  const abs = path.join(root, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content, 'utf8')
}

function runCli(root, ...args) {
  return spawnSync(process.execPath, [SCRIPT_PATH, '--root', root, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 60000,
  })
}

function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-dead-code-t3-'))
  writeFile(dir, 'package.json', JSON.stringify({ name: 'fixture', scripts: { start: 'node src/entry.ts' } }))
  writeFile(dir, 'src/entry.ts', [
    "import { used, type UsedType } from './lib.ts'",
    'const main: UsedType = used',
    'export default main',
  ].join('\n') + '\n')
  writeFile(dir, 'src/lib.ts', [
    'export type UsedType = number',
    'export const used: UsedType = 1',
    'export const unusedBaseline = 2',
  ].join('\n') + '\n')
  // 禁扫区样本：即便含未引用导出，也绝不进入清单
  for (const zone of ['node_modules', 'out', 'dist', '.scratch', '.tmp', 'build', 'src/.scratch']) {
    writeFile(dir, `${zone}/forbidden.ts`, 'export const forbiddenDead = 1\n')
  }
  return dir
}

describe('T3 · check-dead-code 负例闸门', () => {
  it('scanDeadExports 是纯函数：基线只报出唯一未引用导出，且不扫禁扫区', async () => {
    const dir = makeFixture()
    try {
      const mod = await import(SCRIPT_URL.href)
      assert.equal(typeof mod.scanDeadExports, 'function')
      const a = mod.scanDeadExports(dir)
      const b = mod.scanDeadExports(dir)
      assert.deepEqual(a, b)
      assert.notEqual(a, b)
      assert.deepEqual(a.deadExports, ['src/lib.ts::unusedBaseline'])
      assert.deepEqual(a.deadFiles, [])
      assert.equal(a.forbiddenSkipped.length > 0, true)
      assert.equal(a.deadExports.some((x) => x.includes('forbiddenDead')), false)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('基线 --check 判绿（DEAD=OK），注入新增未引用导出后 --check 判红（exit=1）', () => {
    const dir = makeFixture()
    try {
      const base = runCli(dir, '--check', '--max-dead-exports=1', '--max-dead-files=0')
      assert.equal(base.status, 0, `基线应判绿：${base.stdout}${base.stderr}`)
      assert.match(base.stdout, /DEAD=OK/)

      // 负例 1：在既有模块中新增一枚未引用导出（模拟「旧死代码样本」回流）
      fs.appendFileSync(path.join(dir, 'src/lib.ts'), 'export const injectedOldDead = 3\n', 'utf8')
      const afterExport = runCli(dir, '--check', '--max-dead-exports=1', '--max-dead-files=0')
      assert.equal(afterExport.status, 1, '新增未引用导出必须判红')
      assert.match(afterExport.stdout, /DEAD=FAIL/)
      assert.match(afterExport.stdout, /injectedOldDead/)

      // 负例 2：新增一个完全无人引用的死文件（同时带死导出）
      writeFile(dir, 'src/orphan.ts', 'export const orphanDead = 4\n')
      const afterFile = runCli(dir, '--check', '--max-dead-exports=1', '--max-dead-files=0')
      assert.equal(afterFile.status, 1, '新增死文件必须判红')
      assert.match(afterFile.stdout, /DEAD=FAIL/)
      assert.match(afterFile.stdout, /src\/orphan\.ts/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('真实仓 --check 判绿，且实测死代码数不超过棘轮上界', () => {
    const res = runCli(REPO_ROOT, '--check')
    assert.equal(res.status, 0, `真实仓应判绿：${res.stdout}${res.stderr}`)
    assert.match(res.stdout, /DEAD=OK/)
  })
})
