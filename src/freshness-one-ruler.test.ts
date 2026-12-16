// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { judgeDistFreshness, scanRendererSources, parityFreshnessOf, type SourceFileStamp } from './sys-dist-freshness.ts'

const stamps: SourceFileStamp[] = [
  { relPath: 'src/a.ts', mtimeMs: 1000 },
  { relPath: 'src/b.vue', mtimeMs: 2000 },
]

describe('新鲜度一把尺 · 闸与横幅同源', () => {
  it('闸说新鲜 iff 横幅判据说新鲜（同一组文件）', () => {
    const v = judgeDistFreshness(3000, stamps)
    const p = parityFreshnessOf(3000, stamps, true)
    expect(v.stale).toBe(false)
    expect(p.ok).toBe(true)
    expect(parityFreshnessOf(1000, stamps, true).ok).toBe(judgeDistFreshness(1000, stamps).stale ? false : true)
  })

  it('闸判旧时点名 offending 文件，给出重建指引', () => {
    const p = parityFreshnessOf(1500, stamps, true)
    expect(p.ok).toBe(false)
    expect(p.detail).toContain('src/b.vue')
    expect(p.detail).toContain('npm run build')
  })

  it('build-info 缺失/时间无效：闸仍判红，横幅不判旧（发布闸更严，判据同源）', () => {
    expect(parityFreshnessOf(0, stamps, false).detail).toContain('build-info.json 不在')
    expect(parityFreshnessOf(0, stamps, false).ok).toBe(false)
    expect(parityFreshnessOf(Number.NaN, stamps, true).detail).toContain('不是有效时间')
    expect(parityFreshnessOf(Number.NaN, stamps, true).ok).toBe(false)
    expect(judgeDistFreshness(0, stamps).stale).toBe(false)
  })
})

describe('新鲜度一把尺 · 扫描过滤是可替换插口', () => {
  it('注入 includeFile 后只收指定文件，relPath 相对根目录', () => {
    const root = process.cwd()
    const md = scanRendererSources(root, (rel) => rel.endsWith('.md'))
    expect(md.length).toBeGreaterThan(0)
    expect(md.every((f) => f.relPath.endsWith('.md'))).toBe(true)
    expect(md.some((f) => f.relPath.startsWith('/'))).toBe(false)
    const ts = scanRendererSources(root, (rel) => rel.endsWith('.ts'))
    expect(ts.length).toBeGreaterThan(0)
    expect(ts.every((f) => f.relPath.endsWith('.ts'))).toBe(true)
  })

  it('不注入过滤时保留原行为（src/ 与 node-packages/ 全收）', () => {
    const all = scanRendererSources(process.cwd())
    expect(all.some((f) => f.relPath.startsWith('src/'))).toBe(true)
  })
})
