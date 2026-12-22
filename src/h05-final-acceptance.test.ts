// @vitest-environment node
/** H05 final acceptance: parity document, full test/typecheck evidence, WIP guard, audit. */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { auditEvidence } from './g04-evidence-audit.ts'

const ROOT = path.join(__dirname, '..')
const E = path.join(ROOT, '.scratch', 'verify-aziya', '111615-H05')
const DOC = path.join(ROOT, 'docs', 'aziya-houdini-parity-h05.md')
const WIP = [
  'node-packages/registry.json',
  'node-packages/workbuddy-workflow',
  '还原 Houdini 合并节点逻辑.miora',
  'src/node-chip-progress.test.ts',
  'src/node-alpha-node-layout-fix.css',
]

describe('H05 最终对标与总验收', () => {
  it('对标文档含改动清单/提交清单/证据目录索引/Houdini矩阵/未验证项', () => {
    expect(fs.existsSync(DOC)).toBe(true)
    const text = fs.readFileSync(DOC, 'utf8')
    for (const sec of [
      '## 总状态', '## 提交清单', '## 证据目录', '## 精确改动文件清单',
      '## Houdini 对标矩阵', '## 未验证项与 blockers', '## 验收命令',
    ]) expect(text, sec).toContain(sec)
    expect(text).toContain('gap-target-packages')
    expect(text).toContain('gap-f02-comment-node')
    expect(text).toContain('185 文件 / 1405 用例')
  })

  it('全量单测、typecheck、底账独立校验、版本互校均有实跑证据', () => {
    const full = fs.readFileSync(path.join(E, 'full-test-2.txt'), 'utf8')
    expect(full.replace(/\u001b\[[0-9;]*m/g, '')).toContain('Test Files  185 passed (185)')
    expect(full.replace(/\u001b\[[0-9;]*m/g, '')).toContain('Tests  1405 passed (1405)')
    const tc = fs.readFileSync(path.join(E, 'typecheck.txt'), 'utf8')
    expect(tc).toContain('vue-tsc.js --noEmit')
    expect(tc).not.toContain('error TS')
    const bv = fs.readFileSync(path.join(E, 'baseline-verify.txt'), 'utf8')
    expect(bv).toContain('PASS')
    expect(bv).toContain('gaps=44')
    const rel = fs.readFileSync(path.join(E, 'release-config-check.txt'), 'utf8')
    expect(rel).toContain('[release-config] OK')
  })

  it('G04 证据审计零硬缺口，模板唯一，证据未入库', () => {
    const r = auditEvidence(ROOT)
    expect(r.issues).toEqual([])
    expect(r.templateCount).toBe(1)
    expect(r.withEvidence).toBe(r.total)
    expect(r.tasks.every((t) => t.issues.length === 0)).toBe(true)
    expect(execFileSync('git', ['ls-files', '.scratch'], { cwd: ROOT, encoding: 'utf8' }).trim()).toBe('')
  })

  it('用户 WIP 路径未出现在任何任务提交或当前工作树', () => {
    const log = execFileSync('git', ['log', '--format=%h %s'], { cwd: ROOT, encoding: 'utf8' }).trim().split(/\r?\n/)
    const hashes = log.filter((l) => /^[0-9a-f]+ (feat|fix)\([A-Z][0-9]/.test(l) || l.startsWith('0c12231 ')).map((l) => l.split(' ')[0])
    const touched = new Set<string>()
    for (const h of hashes) {
      const out = execFileSync('git', ['show', '--pretty=format:', '--name-only', h], { cwd: ROOT, encoding: 'utf8' })
      for (const f of out.split(/\r?\n/)) if (f.trim()) touched.add(f.trim())
    }
    for (const w of WIP) {
      expect([...touched].some((f) => f === w || f.startsWith(w + '/')), `${w} 被任务提交触碰`).toBe(false)
    }
  })
})
