/**
 * doc-claims.test.ts — 元检查：agent-facing 文档点名的文件必须真实存在。
 *
 * 背景：蓝图 3 处声称 `node-plate-tokens.test.ts` 交叉断言「缺一即红」，
 * 但该文件 git 全历史从未存在；CLAUDE.md 与蓝图各点名一个不存在的 src 路径。
 * 规范写了却没有任何东西拦——本测试就是那道拦「文档撒谎」的闸。
 *
 * 范围：只校验文中以反引号点名的、看起来是「现役文件」的路径。
 * 历史/已删除路径若要留在文档里，必须显式写成「已删除 `src/x.ts`」或
 * 去掉反引号，不能伪装成现役引用。
 */
import { describe, expect, it } from 'vitest'
import { readFileSync, existsSync } from 'node:fs'
import path from 'node:path'

const ROOT = path.resolve(process.cwd())
const DOCS = [
  'docs/node-style-blueprint.md',
  'docs/ROADMAP.md',
  'CLAUDE.md',
  'node-packages/AGENTS.md',
]

const SRC_REF = /`(src\/[A-Za-z0-9._/-]+\.(?:ts|vue|css|mjs))(?:[:#]\d+(?:-\d+)?)?`/g
const TEST_REF = /`([A-Za-z0-9._-]+\.test\.ts)`/g

function refsIn(file: string): { raw: string; target: string }[] {
  const text = readFileSync(path.join(ROOT, file), 'utf8')
  const out: { raw: string; target: string }[] = []
  for (const re of [SRC_REF, TEST_REF]) {
    re.lastIndex = 0
    for (const m of text.matchAll(re)) {
      const target = m[1]
      out.push({ raw: m[0], target })
    }
  }
  return out
}

function resolveTarget(file: string, target: string): string {
  if (target.startsWith('src/')) return path.join(ROOT, target)
  // 裸测试文件名约定落在 src/ 下（仓库实际布局）
  return path.join(ROOT, 'src', target)
}

describe('doc-claims — 文档点名的文件必须存在', () => {
  for (const doc of DOCS) {
    it(`${doc} 的反引号路径全部可解析`, () => {
      const missing = refsIn(doc)
        .filter(({ target }) => !existsSync(resolveTarget(doc, target)))
        .map(({ target }) => target)
      expect(missing, `${doc} 点名了不存在的文件：${missing.join(', ')}`).toEqual([])
    })
  }
})
