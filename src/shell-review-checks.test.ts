import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { declaredCommandCount, declaredContractVersion, commandCountCheck } from './shell-review-checks.ts'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })

function tree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(os.tmpdir(), 'review-'))
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(root, rel)
    mkdirSync(path.dirname(full), { recursive: true })
    writeFileSync(full, content)
  }
  dirs.push(root)
  return root
}

describe('declaredCommandCount：从 AGENTS.md 实读「N 条 shell_* 命令」', () => {
  it('读出 AGENTS.md 声明的命令数', () => {
    const md = '壳自带 **36 条 `shell_*` 自动化命令**（建图 / 改参）。\n'
    expect(declaredCommandCount(md)).toBe(36)
  })
  it('声明数改了必须被读到（不再自比较蒙混）', () => {
    const md = '壳自带 **99 条 `shell_*` 自动化命令**。\n'
    expect(declaredCommandCount(md)).toBe(99)
  })
  it('无声明 → null，检查跳过而非误判相等', () => {
    expect(declaredCommandCount('没有命令数声明。\n')).toBeNull()
  })
})

describe('declaredContractVersion：只认首屏声明行', () => {
  it('首屏 contract-7 + 正文 contract-99 → 7', () => {
    expect(declaredContractVersion('契约版本：`contract-7`\n\n迁移：contract-99 待定。\n')).toBe(7)
  })
  it('无声明行 + 正文 contract-7 → null（不许蒙混）', () => {
    expect(declaredContractVersion('正文提到 contract-7。\n')).toBeNull()
  })
})

describe('commandCountCheck：服务端真闸，声明数与真表数比较', () => {
  it('声明 36 / 真表 36 → 通过', () => {
    const c = commandCountCheck(36, 36)
    expect(c.ok).toBe(true)
  })
  it('声明 99 / 真表 36 → 判红（假闸修复的核心断言）', () => {
    const c = commandCountCheck(99, 36)
    expect(c.ok).toBe(false)
    expect(c.detail).toContain('99')
    expect(c.detail).toContain('36')
  })
  it('声明缺失 → 跳过，ok=true', () => {
    expect(commandCountCheck(null, 36).ok).toBe(true)
  })
})
