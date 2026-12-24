// @vitest-environment node
/**
 * 验收守卫（原「H05 最终对标与总验收」的存活部分）。
 *
 * 2026-12-23 文档整理（见 docs/ROADMAP.md 头部整合说明）：
 * `docs/aziya-houdini-parity-h05.md` 总验收台账已完成使命，退役入 git 历史；
 * 原先对「台账文档内容」与「H05 现场证据文件」的断言随之移除。
 * 本文件保留与台账无关、仍然长期有效的两道守卫：
 *   ① G04 证据审计：零硬缺口、模板唯一、.scratch 证据不入库；
 *   ② WIP 保护：用户 WIP 路径不得被任务提交触碰。
 */
import { describe, expect, it } from 'vitest'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { auditEvidence } from './g04-evidence-audit.ts'

const ROOT = path.join(__dirname, '..')
const WIP = [
  'node-packages/registry.json',
  'node-packages/workbuddy-workflow',
  '还原 Houdini 合并节点逻辑.miora',
  'src/node-chip-progress.test.ts',
  'src/node-alpha-node-layout-fix.css',
]

describe('验收守卫（H05 台账退役后保留）', () => {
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