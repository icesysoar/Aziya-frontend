/**
 * check-stack-hygiene.test.mjs —— 栈 hygiene 指纹闸门负例测试（无第三方依赖）。
 *
 * 用 os.tmpdir() 下的临时目录复制仓库真实基线文件，逐项注入漂移样本，
 * 验证 verifyStackFingerprint 与 CLI 均判 RED（exit=1）；不写仓内任何文件。
 *
 * 用法：node scripts/check-stack-hygiene.test.mjs
 */
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { verifyStackFingerprint } from './check-stack-hygiene.mjs'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..')
const CLI = path.join(SCRIPT_DIR, 'check-stack-hygiene.mjs')
const BASELINE_FILES = ['package.json', 'package-lock.json', 'release.config.json', 'README.md']

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-stack-hygiene-'))
const cases = []

function makeCase(name, mutate) {
  const dir = path.join(tmpRoot, name.replace(/[^a-zA-Z0-9_-]/g, '_'))
  fs.mkdirSync(dir, { recursive: true })
  for (const rel of BASELINE_FILES) {
    fs.copyFileSync(path.join(REPO_ROOT, rel), path.join(dir, rel))
  }
  mutate(dir)
  return dir
}

function editJson(dir, rel, fn) {
  const file = path.join(dir, rel)
  const data = JSON.parse(fs.readFileSync(file, 'utf8'))
  fn(data)
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8')
}

/** 同时改 package.json 与 lock 根包，模拟「已同步 npm install」后的版本升级 */
function bumpBoth(dir, section, name, version) {
  editJson(dir, 'package.json', (p) => {
    p[section][name] = version
  })
  editJson(dir, 'package-lock.json', (l) => {
    l.packages[''][section][name] = version
  })
}

function runCli(dir) {
  return spawnSync(process.execPath, [CLI, '--root', dir], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
  })
}

function check(name, fn) {
  cases.push({ name, fn })
}

// 0) 真实基线必须在临时副本上判绿（保证夹具本身可信，非同义反复）
check('真实基线副本判 GREEN', () => {
  const dir = makeCase('baseline', () => {})
  const result = verifyStackFingerprint(dir)
  assert.equal(result.ok, true, `基线副本应通过：${result.issues.join(' | ')}`)
  const cli = runCli(dir)
  assert.equal(cli.status, 0, `基线 CLI 应为 0：${cli.stdout}${cli.stderr}`)
  assert.match(cli.stdout + cli.stderr, /STACK=OK loose=0/)
})

// 1) 松版本（^）注入：即使 lock 同步也须判红
check('松版本 ^ 注入判 RED（exit=1）', () => {
  const dir = makeCase('loose_caret', (d) => bumpBoth(d, 'dependencies', 'vue', '^3.5.40'))
  const result = verifyStackFingerprint(dir)
  assert.equal(result.ok, false, '松版本 ^ 必须判红')
  assert.equal(result.loose, 1)
  const cli = runCli(dir)
  assert.equal(cli.status, 1, '松版本 CLI 必须 exit=1')
  assert.match(cli.stdout + cli.stderr, /STACK=RED/)
})

// 2) 松版本（latest）注入
check('松版本 latest 注入判 RED（exit=1）', () => {
  const dir = makeCase('loose_latest', (d) => bumpBoth(d, 'devDependencies', 'esbuild', 'latest'))
  assert.equal(verifyStackFingerprint(dir).ok, false, 'latest 必须判红')
  assert.equal(runCli(dir).status, 1)
})

// 3) package-lock.json 与 package.json 不同源（只改 package.json）
check('lock 不同源判 RED（exit=1）', () => {
  const dir = makeCase('lock_drift', (d) => {
    editJson(d, 'package.json', (p) => {
      p.dependencies.pinia = '2.3.2'
    })
  })
  const result = verifyStackFingerprint(dir)
  assert.equal(result.ok, false, 'lock 未同步必须判红')
  assert.ok(result.issues.some((i) => /lock/.test(i)), `应报 lock 漂移：${result.issues.join(' | ')}`)
  assert.equal(runCli(dir).status, 1)
})

// 4) electron 主栈与 release.config.json toolchain 不一致
check('electron 与 release.config.json 漂移判 RED（exit=1）', () => {
  const dir = makeCase('electron_drift', (d) => bumpBoth(d, 'devDependencies', 'electron', '45.6.0'))
  const result = verifyStackFingerprint(dir)
  assert.equal(result.ok, false, 'electron 与 release.config 不一致必须判红')
  assert.ok(result.issues.some((i) => /release\.config\.json/.test(i)), `应报 release.config 漂移：${result.issues.join(' | ')}`)
  assert.equal(runCli(dir).status, 1)
})

// 5) esbuild 主栈指纹漂移（精确版本且 lock 同步，但仍须判红）
check('esbuild 主栈指纹漂移判 RED（exit=1）', () => {
  const dir = makeCase('esbuild_drift', (d) => bumpBoth(d, 'devDependencies', 'esbuild', '0.28.3'))
  const result = verifyStackFingerprint(dir)
  assert.equal(result.ok, false, '主栈指纹漂移必须判红')
  assert.equal(runCli(dir).status, 1)
})

// 6) dist 构建产物出现仓内源码说明符
check('dist 仓内源码说明符判 RED（exit=1）', () => {
  const dir = makeCase('dist_specifier', (d) => {
    const out = path.join(d, 'dist', 'assets')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(
      path.join(out, 'app.js'),
      'import{resolveComfyPython}from"../src/mock/comfy-python.ts";console.log(resolveComfyPython);\n',
      'utf8',
    )
  })
  const result = verifyStackFingerprint(dir)
  assert.equal(result.ok, false, 'dist 含仓内源码说明符必须判红')
  assert.ok(result.issues.some((i) => /dist/.test(i) && /src\//.test(i)), `应报 dist 源码说明符：${result.issues.join(' | ')}`)
  assert.equal(runCli(dir).status, 1)
})

function main() {
  let failed = 0
  for (const c of cases) {
    try {
      c.fn()
      console.log(`PASS  ${c.name}`)
    } catch (err) {
      failed++
      console.error(`FAIL  ${c.name}: ${err.message}`)
    }
  }
  console.log(`STACK-HYGIENE-TEST=${failed === 0 ? 'OK' : 'RED'} cases=${cases.length} failed=${failed}`)
  return failed === 0 ? 0 : 1
}

try {
  process.exitCode = main()
} finally {
  fs.rmSync(tmpRoot, { recursive: true, force: true })
}
