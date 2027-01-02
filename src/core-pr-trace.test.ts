/* core-pr-trace.test.ts — PR 流程追溯闸分类用例（issue #34）。 */
import { describe, expect, it } from 'vitest'
import { classifyCommitSubject, violationSubjects } from './core-pr-trace.ts'

describe('追溯分类：pr（挂卡号）', () => {
  it('squash 合并标题以 (#N) 结尾 → pr', () => {
    expect(classifyCommitSubject('fix(gates): 注释按端口真源口径改写 (#25)')).toBe('pr')
  })

  it('同步合并提交（(#N) 为说明性引用非收尾）按 merge: 前缀归 sync', () => {
    expect(classifyCommitSubject('merge: 同步 origin/master (#23 Issue→PR 流水线) 后合入主线')).toBe('sync')
  })

  it('流水线提交 feat(...) (#34) → pr', () => {
    expect(classifyCommitSubject('feat(gate): PR 流程追溯闸收口 (#34)')).toBe('pr')
  })
})

describe('追溯分类：release（发版脚本）', () => {
  it('release: v0.1.27 → release', () => {
    expect(classifyCommitSubject('release: v0.1.27')).toBe('release')
  })

  it('release: 0.2.0（无 v 前缀）→ release', () => {
    expect(classifyCommitSubject('release: 0.2.0')).toBe('release')
  })

  it('非发版的 release 字样不算发版（缺版本号）→ violation', () => {
    expect(classifyCommitSubject('release: 更新说明')).toBe('violation')
  })
})

describe('追溯分类：sync（分支同步合并）', () => {
  it('merge: 前缀（中文仓同步合并约定）→ sync', () => {
    expect(classifyCommitSubject('merge: 同步 origin/master（基线门禁转绿）')).toBe('sync')
  })

  it('git 默认 Merge branch 前缀 → sync', () => {
    expect(classifyCommitSubject("Merge branch 'master' into feat/x")).toBe('sync')
  })
})

describe('追溯分类：violation（绕过流程直推）', () => {
  it('直推 chore 无任何追溯标记 → violation', () => {
    expect(classifyCommitSubject('chore(packages): 测试重扫刷新 registry.json 时间戳')).toBe('violation')
  })

  it('全角括号卡号（#30）不算 ASCII 卡号引用 → violation', () => {
    expect(classifyCommitSubject('fix: 修复（#30）遗漏')).toBe('violation')
  })

  it('纯描述性标题 → violation', () => {
    expect(classifyCommitSubject('update stuff')).toBe('violation')
  })
})

describe('批量违例提取', () => {
  it('混合列表只返回违例标题，保持顺序', () => {
    const commits = [
      { subject: 'feat(gate): 追溯闸 (#34)' },
      { subject: 'chore: 直推无记录' },
      { subject: 'release: v0.1.27' },
      { subject: 'another direct push' },
    ]
    expect(violationSubjects(commits)).toEqual(['chore: 直推无记录', 'another direct push'])
  })

  it('全合规列表返回空数组', () => {
    expect(
      violationSubjects([
        { subject: 'fix: x (#21)' },
        { subject: 'merge: 同步 master' },
        { subject: 'release: v0.2.0' },
      ]),
    ).toEqual([])
  })
})
