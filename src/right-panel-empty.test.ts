// @vitest-environment node
/**
 * 票 10B · 右栏空态回归（H21：界面不许说反话）
 *
 * 锁三条已有口径，防摘要/布局改动把空态碰坏：
 *  1. 真无可配参数 → 「无输入」；搜索无命中 → 「没有符合搜索条件的参数」；
 *  2. 报错节点走统一错误视图，绝不同时说「无输入」（!rightNodeError 闸）；
 *  3. 节点内容预览与空态互斥的既有判据（hasParamSection）不被改动。
 * 源码契约断言（本仓守卫通行做法），不挂真机。
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC = readFileSync(resolve(__dirname, 'ui-RightPanel.vue'), 'utf8')

describe('票10B · 空态回归', () => {
  it('真空态说「无输入」，搜索无命中有专门文案', () => {
    expect(SRC).toContain("'无输入'")
    expect(SRC).toContain("'没有符合搜索条件的参数'")
    // 两个文案挂在同一空态出口上，按有无搜索串分流
    expect(SRC).toMatch(/searchQuery\s*\?\s*'没有符合搜索条件的参数'\s*:\s*'无输入'/)
  })

  it('报错节点不说「无输入」：空态出口带 !rightNodeError 闸', () => {
    expect(SRC).toMatch(/PanelFrameEmpty[^>]*!rightNodeError/)
    // 报错分支自身仍在（统一错误视图）
    expect(SRC).toMatch(/rightNodeError|报错节点/)
  })

  it('空态与参数区互斥的判据（hasParamSection）还在', () => {
    expect(SRC).toContain('hasParamSection')
    expect(SRC).toMatch(/!hasParamSection[\s\S]{0,240}无输入/)
  })
})
