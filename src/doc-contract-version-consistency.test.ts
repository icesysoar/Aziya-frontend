// @vitest-environment node
/**
 * 文档-事实一致性门禁（2026-12-23）：agent-facing 第一份地图 CLAUDE.md 声明的契约版本，
 * 必须等于主契约首屏声明行与代码常量——三处同版本，写回旧版本（如 contract-2）即判红。
 * 背景：CLAUDE.md 停在 2026-11-29 的 contract-2，落后代码 9 代，新 Agent 按错误地图行动。
 */
import { describe, expect, it } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { SHELL_PACKAGE_CONTRACT_VERSION } from './shell-contract-version.ts'

const ROOT = path.join(__dirname, '..')
const CLAUDE = fs.readFileSync(path.join(ROOT, 'CLAUDE.md'), 'utf8')
const MASTER_CONTRACT = fs.readFileSync(path.join(ROOT, 'node-packages', 'PACKAGE-CONTRACT.md'), 'utf8')

describe('文档-事实一致性：CLAUDE.md 的契约版本与代码同源', () => {
  it('CLAUDE.md 的契约版本括注（（contract-N，硬规则）/（contract-N））都等于当前契约版本', () => {
    // 只认括注声明（行 4「（contract-2，硬规则）」与行 45「（contract-2）」）；
    // §5.1 证伪记录里的历史字面（contract-99 / contract-6）是证据原文，不参与判定。
    const found = [...CLAUDE.matchAll(/[（(]contract-(\d+)[，,）)]/g)].map((m) => m[1])
    expect(found.length, 'CLAUDE.md 未声明契约为（contract-N）').toBeGreaterThan(0)
    expect([...new Set(found)], 'CLAUDE.md 契约版本与代码不一致').toEqual([SHELL_PACKAGE_CONTRACT_VERSION])
  })

  it('主契约首屏声明行与代码常量同版本', () => {
    const m = MASTER_CONTRACT.match(/契约版本[：:]\s*`?contract-(\d+)`?/)
    expect(m?.[1], '主契约首屏缺「契约版本：contract-N」声明行').toBeTruthy()
    expect(m?.[1]).toBe(SHELL_PACKAGE_CONTRACT_VERSION)
  })
})
