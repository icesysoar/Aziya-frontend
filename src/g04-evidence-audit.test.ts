// @vitest-environment node
/** G04 证据汇总复核：只汇总 A01 证据模板与各任务证据目录，不另建模板。 */
import { describe, expect, it } from 'vitest'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import {
  EVIDENCE_TEMPLATE,
  TEMPLATE_SECTIONS,
  auditEvidence,
  listTaskCommits,
} from './g04-evidence-audit.ts'

const ROOT = path.join(__dirname, '..')
const report = auditEvidence(ROOT)

describe('G04 证据汇总复核', () => {
  it('A01 证据模板唯一且七段完整，未另建模板', () => {
    expect(report.template).toBe(EVIDENCE_TEMPLATE)
    expect(report.templateSectionsOk).toBe(true)
    expect(report.templateCount).toBe(1)
    expect(report.issues).toEqual([])
  })

  it('全部任务提交均有对应 EVIDENCE.md；无历史任务提交时如实报 0，不虚构任务', () => {
    const commits = listTaskCommits(ROOT)
    expect(report.total).toBe(commits.length)
    expect(report.withEvidence).toBe(report.total)
    for (const t of report.tasks) {
      expect(t.evidenceFile, `${t.taskId} evidenceDir`).toBeTruthy()
      expect(t.commit).toBeTruthy()
      expect(t.subject).toBeTruthy()
    }
  })

  it('逐任务 before 失败证据 / after 通过证据齐全；豁免项须在 EVIDENCE.md 明示', () => {
    const exempt = report.tasks.filter((t) => t.beforeRedExempt).map((t) => t.taskId)
    expect(report.beforeAfterOk + exempt.length).toBe(report.total)
    expect(report.tasks.filter((t) => t.issues.length).map((t) => `${t.taskId}: ${t.issues.join(';')}`)).toEqual([])
    for (const t of report.tasks) {
      expect(t.afterFiles.length, `${t.taskId} after 证据`).toBeGreaterThan(0)
      if (!t.beforeRedExempt) expect(t.beforeFiles.length, `${t.taskId} before 证据`).toBeGreaterThan(0)
    }
  })

  it('模板字段合规如实统计，不把非逐节格式伪装成严格合规', () => {
    const strict = report.tasks.filter((t) => t.templateStrict)
    expect(strict.length).toBeLessThanOrEqual(report.total)
    expect(report.tasks.every((t) => t.templateFieldsPresent >= 0)).toBe(true)
    expect(report.tasks.filter((t) => t.warnings.some((w) => w.includes('非模板逐节格式'))).length).toBe(report.total - strict.length)
  })

  it('.scratch 证据目录只作本地证据，不入库', () => {
    const tracked = execFileSync('git', ['ls-files', '.scratch'], { cwd: ROOT, encoding: 'utf8' }).trim()
    expect(tracked).toBe('')
    expect(listTaskCommits(ROOT).length).toBe(report.total)
  })
})
