// G04 evidence audit: aggregate only the template created by A01 and the
// evidence directories produced by each task. Does NOT create a new template.
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'

export const EVIDENCE_TEMPLATE = 'docs/aziya-evidence-template.md'
export const TEMPLATE_SECTIONS = [
  '## 0. 任务信息',
  '## 1. before 失败证据',
  '## 2. after 通过证据',
  '## 3. 差异对照',
  '## 4. 约束核对',
  '## 5. 未验证项与 blockers',
  '## 6. 子任务返回 JSON',
] as const
export const A00_EVIDENCE_DIR = '211557-single-node-delegate'

export interface TaskEvidenceRecord {
  taskId: string
  commit: string
  subject: string
  evidenceDir: string | null
  evidenceFile: string | null
  beforeFiles: string[]
  afterFiles: string[]
  typecheckFiles: string[]
  status: string
  templateFieldsPresent: number
  templateStrict: boolean
  beforeRedExempt: boolean
  issues: string[]
  warnings: string[]
}

export interface EvidenceAuditReport {
  template: string
  templateSectionsOk: boolean
  templateCount: number
  tasks: TaskEvidenceRecord[]
  total: number
  withEvidence: number
  beforeAfterOk: number
  issues: string[]
}

const TASK_ID_RE = /^\d{6}-([A-Z]\d{2}[a-z]?)$/
const COMMIT_RE = /^[0-9a-f]+ (?:feat|fix)\(([A-Z]\d{2}[a-z]?)\): (.+)$/

export function listTaskCommits(root: string): Array<{ taskId: string; commit: string; subject: string }> {
  const log = execFileSync('git', ['log', '--format=%h %s'], { cwd: root, encoding: 'utf8' })
  const out: Array<{ taskId: string; commit: string; subject: string }> = []
  const seen = new Set<string>()
  for (const line of log.split(/\r?\n/)) {
    const trimmed = line.trim()
    const m = COMMIT_RE.exec(trimmed)
    if (!m && trimmed.startsWith('0c12231 ')) {
      out.push({ taskId: 'A00', commit: '0c12231', subject: trimmed.slice(8) })
      seen.add('A00')
      continue
    }
    if (!m) continue
    // Keep the latest commit for each task-id; extra fix commits are still audited via evidence.
    const key = `${m[1]}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ taskId: m[1], commit: line.slice(0, 7), subject: m[2] })
  }
  return out.sort((a, b) => a.taskId.localeCompare(b.taskId))
}

export function findEvidenceDir(root: string, taskId: string): string | null {
  const base = path.join(root, '.scratch', 'verify-aziya')
  if (!fs.existsSync(base)) return null
  if (taskId === 'A00') {
    const a00 = path.join(base, A00_EVIDENCE_DIR)
    return fs.existsSync(path.join(a00, 'EVIDENCE.md')) ? path.relative(root, a00).replace(/\\/g, '/') : null
  }
  const matches = fs.readdirSync(base).filter((name) => {
    const m = TASK_ID_RE.exec(name)
    return !!m && m[1] === taskId && fs.existsSync(path.join(base, name, 'EVIDENCE.md'))
  }).sort()
  return matches.length ? `.scratch/verify-aziya/${matches[matches.length - 1]}` : null
}

function nonEmptyFiles(dir: string, pattern: RegExp): string[] {
  if (!fs.existsSync(dir)) return []
  return fs.readdirSync(dir).filter((f) => {
    if (!pattern.test(f)) return false
    try { return fs.statSync(path.join(dir, f)).size > 0 } catch { return false }
  }).sort()
}

export function auditEvidence(root: string): EvidenceAuditReport {
  const templatePath = path.join(root, EVIDENCE_TEMPLATE)
  const template = fs.existsSync(templatePath) ? fs.readFileSync(templatePath, 'utf8') : ''
  const templateSectionsOk = TEMPLATE_SECTIONS.every((s) => template.includes(s))
  const docsDir = path.join(root, 'docs')
  const templateCount = fs.existsSync(docsDir)
    ? fs.readdirSync(docsDir).filter((f) => /template/i.test(f) && /evidence/i.test(f)).length
    : 0

  const tasks: TaskEvidenceRecord[] = []
  const topIssues: string[] = []
  if (!templateSectionsOk) topIssues.push('A01 证据模板段落缺失')
  if (templateCount !== 1) topIssues.push(`证据模板数量应为 1，实测 ${templateCount}`)

  for (const c of listTaskCommits(root)) {
    const relDir = findEvidenceDir(root, c.taskId)
    const rec: TaskEvidenceRecord = {
      taskId: c.taskId,
      commit: c.commit,
      subject: c.subject,
      evidenceDir: relDir,
      evidenceFile: relDir ? `${relDir}/EVIDENCE.md` : null,
      beforeFiles: [],
      afterFiles: [],
      typecheckFiles: [],
      status: '',
      templateFieldsPresent: 0,
      templateStrict: false,
      beforeRedExempt: false,
      issues: [],
      warnings: [],
    }
    if (!relDir) {
      rec.issues.push('缺 EVIDENCE.md 证据目录')
    } else {
      const abs = path.join(root, relDir)
      rec.beforeFiles = nonEmptyFiles(abs, /before|red|fail/i)
      rec.afterFiles = nonEmptyFiles(abs, /after|green|pass/i)
      rec.typecheckFiles = nonEmptyFiles(abs, /typecheck/i)
      const text = fs.readFileSync(path.join(abs, 'EVIDENCE.md'), 'utf8')
      const statusMatch = /✅(with_gaps)?已完成|✅已完成|✅with_gaps|🟡部分完成|⬜未开始|❌失败/.exec(text)
      rec.status = statusMatch ? statusMatch[0] : ''
      rec.beforeRedExempt = /^\s*[-*]?\s*(?:无产品侧 before-red|无产品侧失败证据|无 before-red)/m.test(text)
      rec.templateFieldsPresent = [
        'task-id', 'before', 'after', '8201', '未验证', 'gaps',
      ].filter((k) => text.toLowerCase().includes(k.toLowerCase())).length
      rec.templateStrict = TEMPLATE_SECTIONS.every((s) => text.includes(s))
      if (!rec.beforeFiles.length && !rec.beforeRedExempt) rec.issues.push('缺 before 失败证据文件')
      if (!rec.afterFiles.length) rec.issues.push('缺 after 通过证据文件')
      if (!rec.status) rec.warnings.push('EVIDENCE.md 未按模板 §0 标注固定完成状态')
      if (!rec.templateStrict) rec.warnings.push('EVIDENCE.md 非模板逐节格式（含等价 before/after 读数）')
      if (text.includes('未验证') === false) rec.issues.push('EVIDENCE.md 未列未验证项')
    }
    tasks.push(rec)
  }
  const withEvidence = tasks.filter((t) => !!t.evidenceFile).length
  const beforeAfterOk = tasks.filter((t) => t.beforeFiles.length > 0 && t.afterFiles.length > 0).length
  return {
    template: EVIDENCE_TEMPLATE,
    templateSectionsOk,
    templateCount,
    tasks,
    total: tasks.length,
    withEvidence,
    beforeAfterOk,
    issues: topIssues,
  }
}
