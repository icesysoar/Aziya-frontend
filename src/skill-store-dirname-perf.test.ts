import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { findSkillDocInRoot } from '../node-packages/skill/core/skill-store.ts'

const makeRoot = (prefix: string) => fs.mkdtempSync(path.join(os.tmpdir(), prefix))
const put = (root: string, relDir: string, frontName: string) => {
  const dir = path.join(root, relDir)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${frontName}\n---\n# ${frontName}\n`, 'utf-8')
}

describe('findSkillDocInRoot 目录名直判语义等价', () => {
  it('目录名精确优先于 frontmatter，且大小写不敏感', () => {
    const root = makeRoot('aziya-skill-sem-')
    try {
      put(root, 'dir-alpha', 'front-other')
      put(root, 'Dir-Beta', 'front-beta')
      expect(findSkillDocInRoot(root, 'dir-alpha')).toBe(path.join(root, 'dir-alpha', 'SKILL.md'))
      expect(findSkillDocInRoot(root, 'DIR-BETA')).toBe(path.join(root, 'Dir-Beta', 'SKILL.md'))
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })

  it('目录名未命中才读 frontmatter；垃圾目录跳过；相对路径 dir 精确命中', () => {
    const root = makeRoot('aziya-skill-sem2-')
    try {
      put(root, 'a/b/inner', 'by-frontmatter-name')
      put(root, '__pycache__/poison', 'poison')
      expect(findSkillDocInRoot(root, 'by-frontmatter-name')).toBe(path.join(root, 'a/b/inner', 'SKILL.md'))
      expect(findSkillDocInRoot(root, 'poison')).toBeNull()
      expect(findSkillDocInRoot(root, 'a/b/inner')).toBe(path.join(root, 'a/b/inner', 'SKILL.md'))
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
})

describe('findSkillDocInRoot 目录名直判性能', () => {
  it('300 个技能目录下按目录名命中不逐个读解析 SKILL.md', () => {
    const root = makeRoot('aziya-skill-perf-')
    const n = 300
    const target = `skill-${String(n - 1).padStart(4, '0')}`
    try {
      for (let i = 0; i < n; i++) {
        const name = `skill-${String(i).padStart(4, '0')}`
        put(root, name, name)
      }
      const t0 = performance.now()
      const hit = findSkillDocInRoot(root, target)
      const ms = performance.now() - t0
      expect(hit).toBe(path.join(root, target, 'SKILL.md'))
      // 基线实测 58.97ms（逐个 readFileSync+parseSkillDoc），目录名直判 ~0.6ms，15ms 留 >20x 余量
      expect(ms).toBeLessThan(15)
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
})
