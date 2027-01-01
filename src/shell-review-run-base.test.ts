// @vitest-environment node
// shell-review-run-base.test.ts — 自审命令取后端地址真源，隔离实例不误打 8201
import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = fs.readFileSync(path.join(__dirname, 'shell-automation-runtime.ts'), 'utf8')

describe('shell_review_run 后端地址真源守卫', () => {
  it('1. 取 resolveConfig().httpBase，不硬编码 8201 / process.env.MOCK_PORT', () => {
    const start = SRC.indexOf("if (command === 'shell_review_run')")
    expect(start).toBeGreaterThan(0)
    const body = SRC.slice(start, start + 900)
      .split('\n').filter((line) => !line.trim().startsWith('//')).join('\n')
    expect(body).toContain('resolveConfig().httpBase')
    expect(body).not.toContain('process.env.MOCK_PORT')
    expect(body).not.toContain('8201')
  })
})
