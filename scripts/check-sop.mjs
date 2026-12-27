// check-sop.mjs — 黏菌治理闸：sop/ 足迹图与敏感信息扫描（接 CLAUDE.md §7.5 规则 2/4/6 的机器强制）
// 用法：node scripts/check-sop.mjs  —— 退出码 0=通过，1=有 error 或扫到敏感内容
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SOP_DIR = path.join(ROOT, 'sop')

if (!fs.existsSync(SOP_DIR)) {
  console.log('[gate:sop] 无 sop/ 目录，跳过')
  process.exit(0)
}

// 本机只有 py 启动器没有 python（Windows Python launcher），按可用性选
function pickPython() {
  for (const cand of ['py', 'python', 'python3']) {
    const probe = spawnSync(cand, ['--version'], { stdio: 'ignore', shell: true })
    if (probe.status === 0) return cand
  }
  return null
}

const py = pickPython()
if (!py) {
  console.log('[gate:sop] 找不到 python 启动器（py/python/python3 均不可用），判红——§7.5 规则要求校验可跑')
  process.exit(1)
}

const env = { ...process.env, PYTHONPATH: path.join(SOP_DIR, 'tools') }

// ① 挂载图 + 足迹账格式校验：有 error 判红（warning 只播报不拦）
const vg = spawnSync(py, ['-m', 'sop_md', 'validate-graph', 'sop'], { cwd: ROOT, env, encoding: 'utf8' })
const vgOut = `${vg.stdout || ''}${vg.stderr || ''}`
const vgFailed = vg.status !== 0
for (const line of vgOut.split(/\r?\n/)) if (line.trim()) console.log(`  ${line}`)

// ② 敏感信息扫描（红线：密钥/token/个人路径绝不进 sop/）：非 CLEAN 判红
const san = spawnSync(py, ['-m', 'sop_md', 'sanitize', 'sop/'], { cwd: ROOT, env, encoding: 'utf8' })
const sanOut = `${san.stdout || ''}${san.stderr || ''}`
const sanClean = san.status === 0 && /CLEAN/.test(sanOut)
if (!sanClean) for (const line of sanOut.split(/\r?\n/)) if (line.trim()) console.log(`  ${line}`)

if (vgFailed || !sanClean) {
  console.log(`[gate:sop] FAIL（validate-graph${vgFailed ? '=失败' : '=通过'}，sanitize${sanClean ? '=CLEAN' : '=检出敏感内容'}）`)
  process.exit(1)
}
console.log('[gate:sop] PASS（足迹图 0 error，sanitize CLEAN）')
process.exit(0)