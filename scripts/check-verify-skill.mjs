#!/usr/bin/env node
/**
 * S3 gate: 校验 S2 的 .workbuddy/skills/verify-aziya/SKILL.md 六段硬流程齐全且有序。
 * 只读，不写盘、不联网、不启进程。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SKILL = path.join(ROOT, '.workbuddy', 'skills', 'verify-aziya', 'SKILL.md')
const SECTIONS = ['Precheck', 'Launch', 'Doctor', 'Drive', 'Evidence', 'Cleanup']

function main() {
  const failures = []
  const pass = (what, detail) => console.log(`[PASS] ${what} — ${detail}`)
  const fail = (what, detail) => {
    failures.push(`${what}: ${detail}`)
    console.error(`[FAIL] ${what} — ${detail}`)
  }

  if (!fs.existsSync(SKILL)) {
    fail('SKILL.md', `缺失 ${SKILL}`)
    console.error(`VERDICT=FAIL (${failures.length} 项失败)`)
    return 1
  }
  const text = fs.readFileSync(SKILL, 'utf8')
  pass('SKILL.md', `存在，${text.length} 字符`)

  const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/)
  if (!fm) fail('frontmatter', '缺少 YAML frontmatter 分隔符')
  else {
    const name = fm[1].match(/^name:\s*(\S+)\s*$/m)?.[1]
    const desc = fm[1].match(/^description:\s*(.+)$/m)?.[1]?.trim()
    if (name !== 'verify-aziya') fail('frontmatter.name', `期望 verify-aziya，实得 '${name}'`)
    else pass('frontmatter.name', name)
    if (!desc) fail('frontmatter.description', '缺失')
    else pass('frontmatter.description', `${desc.length} 字符`)
  }

  const body = fm ? text.slice(fm[0].length) : text
  const headings = [...body.matchAll(/^##\s+([^\r\n]+?)\s*$/gm)].map((m) => m[1])
  const positions = SECTIONS.map((s) => headings.indexOf(s))
  if (positions.some((i) => i < 0)) {
    fail('六段齐全', `缺段：${SECTIONS.filter((_, i) => positions[i] < 0).join(', ')}；实得标题 ${headings.join(' / ')}`)
  } else {
    pass('六段齐全', SECTIONS.join(' → '))
  }

  const ordered = positions.every((i, k) => k === 0 || i > positions[k - 1])
  if (!positions.some((i) => i < 0) && !ordered) fail('六段顺序', `实际顺序：${headings.join(' → ')}`)
  else if (!positions.some((i) => i < 0)) pass('六段顺序', 'Precheck → Launch → Doctor → Drive → Evidence → Cleanup')

  const dup = headings.filter((h, i) => headings.indexOf(h) !== i)
  if (dup.length) fail('标题唯一', `重复二级标题：${dup.join(', ')}`)
  else pass('标题唯一', `${headings.length} 个二级标题无重复`)

  const lineOffsets = [...body.matchAll(/^##\s+[^\r\n]+$/gm)].map((m) => m.index)
  for (let i = 0; i < SECTIONS.length; i++) {
    const idx = positions[i]
    if (idx < 0) continue
    const start = lineOffsets[idx]
    const end = lineOffsets[idx + 1] ?? body.length
    const sectionBody = body.slice(start, end).replace(/^##\s+[^\r\n]+\r?\n/, '').trim()
    if (sectionBody.length < 40) fail(`${SECTIONS[i]} 正文`, `过短（${sectionBody.length} 字符）`)
    else pass(`${SECTIONS[i]} 正文`, `${sectionBody.length} 字符`)
  }

  console.log(failures.length ? `VERDICT=FAIL (${failures.length} 项失败)` : 'VERDICT=PASS (六段齐全且有序)')
  return failures.length ? 1 : 0
}

process.exitCode = main()
