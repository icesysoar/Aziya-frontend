// check-sop-trail.mjs — 足迹闸：本次暂存的文件必须在 sop/trails.log 有「当日」足迹
// 由 pre-commit 钩子调用；无 sop/ 目录或暂存为空时跳过。豁免：SOAR_TRAIL_SKIP=1 或 git commit --no-verify
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
if (process.env.SOAR_TRAIL_SKIP === '1') process.exit(0)
if (!fs.existsSync(path.join(ROOT, 'sop'))) process.exit(0)

const logPath = path.join(ROOT, 'sop', 'trails.log')
if (!fs.existsSync(logPath)) {
  console.error('[gate:trail] sop/ 存在但没有 trails.log，判红')
  process.exit(1)
}

const staged = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
  cwd: ROOT, encoding: 'utf8',
}).split('\n').map((s) => s.trim()).filter(Boolean)
if (staged.length === 0) process.exit(0)

const d = new Date()
const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

const targets = fs.readFileSync(logPath, 'utf8')
  .split('\n')
  .filter((l) => l.startsWith(today) && !l.startsWith('#'))
  .flatMap((l) => l.split('|').slice(2, 3).join('|').split(',').map((t) => t.trim()))
  .filter(Boolean)

function covered(file) {
  return targets.some((t) => {
    if (t.includes('*')) {
      const re = new RegExp('^' + t.split('*').map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$')
      return re.test(file)
    }
    return file === t || file.startsWith(t.endsWith('/') ? t : t + '/')
  })
}

const missing = staged.filter((f) => !covered(f))
if (missing.length > 0) {
  console.error(`[gate:trail] ${today} 的足迹里没有以下 ${missing.length} 个文件：`)
  for (const f of missing) console.error(`  - ${f}`)
  console.error('处置：往 sop/trails.log 追加一行当日足迹（日期 | 符号 | 目标 | 理由），或确属免记时 git commit --no-verify')
  process.exit(1)
}
console.log(`[gate:trail] PASS（${staged.length} 个暂存文件均有 ${today} 足迹）`)