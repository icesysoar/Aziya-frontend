/**
 * check-package-size.test.mjs —— 安装包进包体积/白名单闸门负例测试（无第三方依赖）。
 *
 * 在 os.tmpdir() 下复制真实 electron-builder.yml，注入「新增大头进包项」与
 * 「已有条目超上界」样本，验证 CLI 判红（exit=1）；同时验证真实仓判绿（exit=0）。
 * 不写仓内任何文件，不碰 out/、build/、dist/ 与 node_modules/。
 *
 * 用法：node scripts/check-package-size.test.mjs
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { measurePackageFootprint } from './check-package-size.mjs'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..')
const MAIN_ROOT = path.resolve(REPO_ROOT, '..', 'Aziya_frontend')
const CLI = path.join(SCRIPT_DIR, 'check-package-size.mjs')
const YML_REL = path.join('dist-electron', 'electron-builder.yml')
const TMP_ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-package-size-'))

function runCli(root) {
  return spawnSync(process.execPath, [CLI, '--root', root], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
}

function makeFixture(name, mutate) {
  const dir = path.join(TMP_ROOT, name)
  fs.mkdirSync(path.join(dir, 'dist-electron'), { recursive: true })
  fs.copyFileSync(path.join(REPO_ROOT, YML_REL), path.join(dir, YML_REL))
  fs.copyFileSync(path.join(REPO_ROOT, 'package.json'), path.join(dir, 'package.json'))
  fs.writeFileSync(path.join(dir, 'dist-electron', 'probe.txt'), 'x'.repeat(1024))
  if (mutate) mutate(dir)
  return dir
}

function editYml(dir, fn) {
  const file = path.join(dir, YML_REL)
  // 仓库 yml 为 CRLF；夹具统一转 LF，便于精确插入锚点
  const text = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n')
  fs.writeFileSync(file, fn(text), 'utf8')
}

function insertAfter(text, marker, addition) {
  const idx = text.indexOf(marker)
  assert.ok(idx >= 0, `找不到 yml 锚点：${marker}`)
  const pos = idx + marker.length
  return text.slice(0, pos) + addition + text.slice(pos)
}

const cases = []
function check(name, fn) {
  cases.push({ name, fn })
}

// 0) 临时夹具本身必须判绿（同时验证 measurePackageFootprint 与 CLI 一致）
check('真实配置夹具判 GREEN（exit=0）', () => {
  const dir = makeFixture('baseline')
  const report = measurePackageFootprint(dir)
  assert.equal(report.ok, true, `基线夹具应通过：${report.violations.join(' | ')}`)
  assert.equal(report.added.length, 0)
  const cli = runCli(dir)
  assert.equal(cli.status, 0, `基线 CLI 应为 0：${cli.stdout}${cli.stderr}`)
  assert.match(cli.stdout + cli.stderr, /SIZE=OK/)
})

// 1) 新增大头进包项（extraResources 注入 2 MiB 样本）必须判红
check('新增大头进包项判 RED（exit=1）', () => {
  const dir = makeFixture('new_big_entry', (d) => {
    fs.mkdirSync(path.join(d, 'payload'), { recursive: true })
    fs.writeFileSync(path.join(d, 'payload', 'big.bin'), Buffer.alloc(2 * 1024 * 1024, 0x41))
  })
  editYml(dir, (text) => insertAfter(
    text,
    '  - from: node-packages/_template\n    to: node-packages/_template\n',
    '  - from: payload/big.bin\n    to: big.bin\n',
  ))
  const report = measurePackageFootprint(dir)
  assert.equal(report.ok, false, '新增进包项必须判红')
  assert.ok(report.added.some((k) => k.includes('payload/big.bin')), `应报新增白名单项：${report.added.join(' | ')}`)
  const cli = runCli(dir)
  assert.equal(cli.status, 1, '新增大头进包项 CLI 必须 exit=1')
  assert.match(cli.stdout + cli.stderr, /SIZE=FAIL/)
  assert.match(cli.stdout + cli.stderr, /NEW_ENTRY/)
})

// 2) 新增 files glob 进包项也必须判红（白名单锁死所有 section）
check('新增 files glob 判 RED（exit=1）', () => {
  const dir = makeFixture('new_files_glob', (d) => {
    fs.mkdirSync(path.join(d, 'payload'), { recursive: true })
    fs.writeFileSync(path.join(d, 'payload', 'extra.txt'), 'abc')
  })
  editYml(dir, (text) => insertAfter(text, '  - dist/**\n', '  - payload/**\n'))
  const cli = runCli(dir)
  assert.equal(cli.status, 1, '新增 files glob CLI 必须 exit=1')
  assert.match(cli.stdout + cli.stderr, /NEW_ENTRY/)
})

// 3) 已有进包条目体积超过上界必须判红
check('已有条目超上界判 RED（exit=1）', () => {
  const dir = makeFixture('over_cap', (d) => {
    fs.writeFileSync(path.join(d, 'package.json'), Buffer.alloc(512 * 1024, 0x42))
  })
  const report = measurePackageFootprint(dir)
  assert.equal(report.ok, false, '超上界必须判红')
  assert.ok(report.violations.some((v) => /OVER_CAP/.test(v)), `应报 OVER_CAP：${report.violations.join(' | ')}`)
  const cli = runCli(dir)
  assert.equal(cli.status, 1, '超上界 CLI 必须 exit=1')
  assert.match(cli.stdout + cli.stderr, /SIZE=FAIL/)
  assert.match(cli.stdout + cli.stderr, /OVER_CAP/)
})

// 4) 真实仓双环境均须判绿：干净检出（缺舞台物料）与主仓全物料（只读测量）
check('真实仓判 GREEN（干净检出 + 主仓全物料，exit=0）', () => {
  for (const [label, root] of [['干净检出', REPO_ROOT], ['主仓全物料', MAIN_ROOT]]) {
    if (!fs.existsSync(path.join(root, YML_REL))) continue
    const report = measurePackageFootprint(root)
    assert.equal(report.ok, true, `${label}应通过：${report.violations.join(' | ')}`)
    assert.ok(report.totalBytes > 0, `${label}应有实测字节`)
    assert.ok(report.entries.length > 0, '应解析出逐项明细')
    const cli = runCli(root)
    assert.equal(cli.status, 0, `${label} CLI 应为 0：${cli.stdout}${cli.stderr}`)
    assert.match(cli.stdout + cli.stderr, /SIZE=OK/)
    assert.match(cli.stdout + cli.stderr, /TOTAL_BYTES=/)
    assert.match(cli.stdout + cli.stderr, /METRIC=/)
  }
})

let failed = 0
for (const item of cases) {
  try {
    item.fn()
    console.log(`PASS ${item.name}`)
  } catch (err) {
    failed++
    console.error(`FAIL ${item.name}: ${err.message}`)
  }
}
console.log(`PACKAGE_SIZE_TESTS ${cases.length - failed}/${cases.length} passed`)
if (failed) process.exitCode = 1
