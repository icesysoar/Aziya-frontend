/**
 * Issue-to-PR verify wrapper for Aziya Shell (called by github_flow.py verify).
 * 规则出处：CLAUDE.md §4.2.1（自动流水线）。
 * - `verify` 只 spawn 单条 argv、不走 shell；多步门禁在这里串成脚本。
 * - typecheck（vue-tsc）用 process.execPath 直起（Windows 下 npm.cmd 不经 shell 会 ENOENT）；
 *   棘轮判据：本票改动文件 0 新增类型错误即放行，origin/master 基线存量错误在报告如实计数。
 * - vitest 走仓内受限环境入口 src/dev-vitest-run.ts，并把 vite 内嵌的 esbuild 0.21.5
 *   拷到工作区外 TEMP（工作区内 esbuild.exe 被 ACL 拒执行）。
 * - 测试过滤器来源（优先级从高到低）：
 *   1) 环境变量 ISSUE_VERIFY_FILTERS（空格分隔）
 *   2) .tmp/issue-agent/filters.txt（一行一个过滤串）
 *   3) 相对 origin/master 改动的测试文件
 *   三者皆空判 FAIL（防空跑假绿）。
 * - 报告写 .tmp/issue-agent/ci-report.json，字段对齐 github_flow.py 的 _test_summary()。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = path.join(ROOT, '.tmp', 'issue-agent')
fs.mkdirSync(OUT_DIR, { recursive: true })

const stages = []
const t0 = Date.now()

function runStage(stage, title, cmd, args, extraEnv = {}) {
  const started = Date.now()
  console.log(`\n[verify] >>> ${title}: ${cmd} ${args.join(' ')}`)
  const res = spawnSync(cmd, args, {
    cwd: ROOT,
    stdio: 'inherit',
    env: { ...process.env, ...extraEnv },
    shell: false,
  })
  const duration_s = Math.round(((Date.now() - started) / 1000) * 100) / 100
  const passed = res.status === 0
  stages.push({ stage, title, passed, duration_s })
  console.log(`[verify] <<< ${title}: rc=${res.status} ${duration_s}s`)
  return passed
}

function bootstrapEsbuild0215() {
  const candidates = [
    path.join(ROOT, 'node_modules', 'vite', 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe'),
    path.join(ROOT, 'node_modules', '@esbuild', 'win32-x64', 'esbuild.exe'),
  ]
  const src = candidates.find((p) => fs.existsSync(p))
  if (!src) return {} // 非 Windows 或无本地二进制包：交给 vitest 默认解析
  const destDir = path.join(os.tmpdir(), 'aziya-verify-bin')
  fs.mkdirSync(destDir, { recursive: true })
  const dest = path.join(destDir, 'esbuild-0.21.5.exe')
  fs.copyFileSync(src, dest)
  const ver = execFileSync(dest, ['--version'], { encoding: 'utf8' }).trim()
  if (ver !== '0.21.5') throw new Error(`esbuild 二进制版本异常：期望 0.21.5，实得 ${ver}`)
  return { ESBUILD_BINARY_PATH: dest } // Node spawn 在 Windows 吃反斜杠原生路径
}

// 1. typecheck 棘轮
function changedFiles() {
  const set = new Set()
  const diff = spawnSync('git', ['diff', '--name-only', 'origin/master'], { cwd: ROOT, encoding: 'utf8' })
  if (diff.status !== 0) return null
  const others = spawnSync('git', ['ls-files', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
  for (const out of [diff.stdout, others.stdout]) {
    for (const line of String(out || '').split(/\r?\n/)) {
      if (line.trim()) set.add(line.trim().replace(/\\/g, '/'))
    }
  }
  return set
}
let typecheckOk = false
{
  const started = Date.now()
  const res = spawnSync(process.execPath, ['--max-old-space-size=4096', 'node_modules/vue-tsc/bin/vue-tsc.js', '--noEmit'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: process.env,
    shell: false,
  })
  const raw = `${res.stdout || ''}${res.stderr || ''}`
  process.stdout.write(raw)
  const errs = raw.split(/\r?\n/).filter((l) => /error TS\d+/.test(l))
  const changed = changedFiles()
  let newErrs = errs
  if (changed) {
    newErrs = errs.filter((line) => {
      const m = line.match(/^(.+?)\(\d+,\d+\):\s*error TS/)
      return m ? changed.has(m[1].replace(/\\/g, '/')) : false
    })
  }
  typecheckOk = res.status === 0 || (changed !== null && errs.length > 0 && newErrs.length === 0)
  const note =
    res.status === 0
      ? '零错误'
      : changed === null
        ? `无法对照 origin/master 判定基线，判失败（共 ${errs.length} 条）`
        : `类型错误共 ${errs.length} 条（其中本票改动文件 ${newErrs.length} 条，基线存量 ${errs.length - newErrs.length} 条未触碰）`
  const title = `vue-tsc 类型检查（${note}）`
  const duration_s = Math.round(((Date.now() - started) / 1000) * 100) / 100
  stages.push({ stage: 'typecheck', title, passed: typecheckOk, duration_s })
  console.log(`[verify] <<< typecheck: ${typecheckOk ? 'PASS' : 'FAIL'} ${duration_s}s —— ${note}`)
}

// 2. targeted vitest
let filters = []
if (process.env.ISSUE_VERIFY_FILTERS && process.env.ISSUE_VERIFY_FILTERS.trim()) {
  filters = process.env.ISSUE_VERIFY_FILTERS.trim().split(/\s+/)
} else {
  const filtersFile = path.join(OUT_DIR, 'filters.txt')
  if (fs.existsSync(filtersFile)) {
    filters = fs
      .readFileSync(filtersFile, 'utf8')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s && !s.startsWith('#'))
  }
}
if (filters.length === 0) {
  const out = spawnSync('git', ['diff', '--name-only', 'origin/master'], { cwd: ROOT, encoding: 'utf8' })
  if (out.status === 0) {
    filters = String(out.stdout || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.endsWith('.test.ts'))
  }
}
let vitestOk = true
if (filters.length > 0) {
  const esbuildEnv = bootstrapEsbuild0215()
  vitestOk = runStage('vitest', `相关单测（${filters.length} 组过滤串）`, process.execPath, ['src/dev-vitest-run.ts', ...filters], {
    ...esbuildEnv,
    VITEST: 'true',
  })
} else {
  console.log('[verify] 未配置任何测试过滤器，判失败（避免空跑假绿）')
  stages.push({ stage: 'vitest', title: '相关单测（未配置过滤器）', passed: false, duration_s: 0 })
  vitestOk = false
}

const total_duration_s = Math.round(((Date.now() - t0) / 1000) * 100) / 100
const report = { stages, total_duration_s, all_passed: typecheckOk && vitestOk, filters }
fs.writeFileSync(path.join(OUT_DIR, 'ci-report.json'), JSON.stringify(report, null, 2) + '\n', 'utf8')
console.log(`\n[verify] 汇总：${JSON.stringify(report)}`)
process.exit(report.all_passed ? 0 : 1)
