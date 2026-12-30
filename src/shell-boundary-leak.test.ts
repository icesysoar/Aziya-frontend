/* shell-boundary-leak.test.ts — 波 2 / T6：src/ → node-packages/ 边界渗漏棘轮闸负例测试。
 * 基线身份为「规范化渗漏行内容 → 次数」多重集合，与 file:line 解耦；
 * 所有注入样本只在 os.tmpdir() 的临时目录内构造与销毁，不污染仓库、不扫禁扫区。
 * 文本锚点由片段拼接，避免测试文件自身成为一条渗漏记录。 */
// @vitest-environment node
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { checkSrcNodePackagesBoundary } from '../scripts/check-boundary-leak.mjs'

const SCRIPT_PATH = fileURLToPath(new URL('../scripts/check-boundary-leak.mjs', import.meta.url))
const REPO_ROOT = fileURLToPath(new URL('..', import.meta.url))
const NP = ['node', 'packages'].join('-') + '/'
const BASE_LINE = `import { ping } from '../${NP}agent/core/ping.ts'`

function writeFile(root: string, rel: string, content: string): string {
  const abs = path.join(root, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, content, 'utf8')
  return abs
}

function runCli(root: string, baselineFile: string, ...args: string[]) {
  return spawnSync(process.execPath, [SCRIPT_PATH, '--root', root, '--baseline-file', baselineFile, ...args], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    timeout: 60000,
  })
}

function makeFixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-boundary-t6-'))
  const baselineFile = path.join(dir, 'baseline.txt')
  writeFile(dir, 'src/entry.ts', [
    BASE_LINE,
    'export const use = ping',
    `// 纯注释提及 ${NP}doc.md 不是渗漏`,
    `/* 块注释提及 ${NP}doc.md 也不是渗漏 */`,
  ].join('\n') + '\n')
  fs.writeFileSync(baselineFile, `${BASE_LINE}\n`, 'utf8')
  // 禁扫区：即使写入渗漏样本，也绝不进入清单
  for (const zone of ['node_modules', 'out', 'dist', '.scratch', '.tmp', 'build', 'src/.scratch']) {
    writeFile(dir, `${zone}/forbidden.ts`, `import '../${NP}pkg/forbidden.ts'\n`)
  }
  return { dir, baselineFile }
}

describe('T6 · src → node-packages 边界渗漏棘轮闸', () => {
  it('纯函数扫描：基线判绿、注释/禁扫区豁免，行搬家不误判；复制已有渗漏行与新增渗漏均判红', () => {
    const { dir } = makeFixture()
    try {
      const base = checkSrcNodePackagesBoundary(dir, { baselineLeaks: [BASE_LINE], maxLeaks: 1 })
      expect(base.pass).toBe(true)
      expect(base.leaks).toEqual(['src/entry.ts:1'])
      expect(base.newLeaks).toEqual([])
      expect(base.leakingFiles).toEqual(['src/entry.ts'])
      expect(base.baselineCount).toBe(1)
      expect(base.forbiddenSkipped.length).toBeGreaterThan(0)
      expect(base.leaks.some((x) => x.includes('forbidden'))).toBe(false)
      expect(checkSrcNodePackagesBoundary(dir, { baselineLeaks: [BASE_LINE], maxLeaks: 0 }).pass).toBe(false)

      // 负例 1：在既有文件内复制已有渗漏行 —— 内容多重集合次数由 1→2 必须判红
      fs.appendFileSync(path.join(dir, 'src/entry.ts'), `${BASE_LINE}\n`, 'utf8')
      const afterDuplicate = checkSrcNodePackagesBoundary(dir, { baselineLeaks: [BASE_LINE], maxLeaks: 2 })
      expect(afterDuplicate.pass).toBe(false)
      expect(afterDuplicate.newLeaks).toEqual([`src/entry.ts:5 | ${BASE_LINE}`])

      // 负例 2：新增一个带全新渗漏内容的文件
      writeFile(dir, 'src/injected.ts', `const p = '${NP}pkg/new.ts'\n`)
      const afterNewFile = checkSrcNodePackagesBoundary(dir, { baselineLeaks: [BASE_LINE], maxLeaks: 3 })
      expect(afterNewFile.pass).toBe(false)
      expect(afterNewFile.newLeaks).toEqual([
        `src/entry.ts:5 | ${BASE_LINE}`,
        `src/injected.ts:1 | const p = '${NP}pkg/new.ts'`,
      ])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('行号/文件搬家且缩进与行尾注释变化时不误判（T5 路由拆分场景）', () => {
    const { dir } = makeFixture()
    try {
      fs.rmSync(path.join(dir, 'src/entry.ts'))
      writeFile(dir, 'src/entry-moved.ts', 'export const other = 1\n  ' + BASE_LINE + '  // moved\n')
      const report = checkSrcNodePackagesBoundary(dir, { baselineLeaks: [BASE_LINE], maxLeaks: 1 })
      expect(report.pass).toBe(true)
      expect(report.newLeaks).toEqual([])
      expect(report.leaks).toEqual(['src/entry-moved.ts:2'])
      expect(report.leakContents).toEqual([BASE_LINE])
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('CLI 负例：基线判绿 BOUNDARY=OK 且新增渗漏=0；注入新增渗漏判红 exit=1', () => {
    const { dir, baselineFile } = makeFixture()
    try {
      const base = runCli(dir, baselineFile, '--max-leaks=1')
      assert.equal(base.status, 0, `基线应判绿：${base.stdout}${base.stderr}`)
      assert.match(base.stdout, /BOUNDARY=OK/)
      assert.match(base.stdout, /新增渗漏=0/)

      fs.appendFileSync(path.join(dir, 'src/entry.ts'), `${BASE_LINE}\n`, 'utf8')
      writeFile(dir, 'src/injected.ts', `import '../${NP}pkg/new.ts'\n`)
      const after = runCli(dir, baselineFile, '--max-leaks=2')
      assert.equal(after.status, 1, '注入新增渗漏必须判红 exit=1')
      assert.match(after.stdout, /BOUNDARY=FAIL/)
      assert.match(after.stdout, /新增渗漏=2/)
      assert.match(after.stdout, /src\/entry\.ts:5/)
      assert.match(after.stdout, /src\/injected\.ts:1/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('真实仓默认闸判绿：新增渗漏=0，且存量渗漏与锁定基线一致', () => {
    const report = checkSrcNodePackagesBoundary(REPO_ROOT)
    expect(report.pass).toBe(true)
    expect(report.newLeaks).toEqual([])
    expect(report.leaks.length).toBe(report.baselineCount)
    expect(report.leaks.length).toBeLessThanOrEqual(report.maxLeaks)
    for (const key of report.leaks) {
      expect(key).not.toMatch(/(^|\/)(node_modules|out|dist[^/]*|build|\.scratch|\.tmp|\.git)\//)
    }
    const cli = spawnSync(process.execPath, [SCRIPT_PATH], { cwd: REPO_ROOT, encoding: 'utf8', timeout: 60000 })
    assert.equal(cli.status, 0, `真实仓 CLI 应判绿：${cli.stdout}${cli.stderr}`)
    assert.match(cli.stdout, /BOUNDARY=OK/)
    assert.match(cli.stdout, /新增渗漏=0/)
  })
})
