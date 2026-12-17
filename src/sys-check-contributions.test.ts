// 第 1 步（09 票）：声明层闸的判据测试。闸脚本(sys-check-shell-package.ts)与本测试
// 共读 sys-check-contributions.ts 那一份检查逻辑 —— 闸不是靠"自述通过"，这里用正反样本把关口封死。
import { describe, expect, it } from 'vitest'
import { checkDeclaredContributions, contributionErrors, gapMessage } from './sys-check-contributions.ts'
import { registerOfficialCapability } from './node-capability-requests.ts'

const PKG = 'gate-fixture'

describe('声明层闸 — 菜单槽位贡献', () => {
  it('正例：官方槽位 + 带包前缀 + 合法 kind/label → 不判红', () => {
    const r = checkDeclaredContributions(PKG, {
      slots: [{ word: 'gate-fixture.do', context: 'node', slot: 'flags', kind: 'action', label: '我的动作' }],
    })
    expect(r.errors).toEqual([])
    expect(r.gaps).toEqual([])
  })

  it('反例：越界槽位 / 缺包前缀 / 非法 kind → 逐条判红并指到原因', () => {
    const r = checkDeclaredContributions(PKG, {
      slots: [
        { word: 'gate-fixture.do', context: 'node', slot: 'not-a-slot', kind: 'action', label: 'x' },
        { word: 'other.do', context: 'node', slot: 'flags', kind: 'action', label: 'x' },
        { word: 'gate-fixture.do', context: 'node', slot: 'flags', kind: 'button', label: 'x' },
      ],
    })
    expect(r.errors).toHaveLength(3)
    expect(r.errors[0]).toContain('官方槽位表')
    expect(r.errors[1]).toContain('包前缀')
    expect(r.errors[2]).toContain('kind')
  })

  it('反例：modes 超出槽位可见模式判红', () => {
    const r = checkDeclaredContributions(PKG, {
      slots: [{ word: 'gate-fixture.do', context: 'node', slot: 'flags', kind: 'action', label: 'x', modes: ['observe'] }],
    })
    expect(r.errors[0]).toContain('可见模式')
  })
})

describe('声明层闸 — 能力声明与缺口', () => {
  it('正例：官方已有能力（permission / slot）→ 不判红、不进缺口', () => {
    const r = checkDeclaredContributions(PKG, {
      capabilities: [
        { kind: 'permission', key: 'workspace.read' },
        { kind: 'slot', key: 'node.flags' },
      ],
    })
    expect(r.errors).toEqual([])
    expect(r.gaps).toEqual([])
  })

  it('反例：官方未提供的积木 → 进缺口，写明 key / 状态 / 申请入口（不静默放过）', () => {
    const r = checkDeclaredContributions(PKG, {
      capabilities: [{ kind: 'block', key: 'my-table', reason: '我要一个表格积木' }],
    })
    expect(r.errors).toEqual([]) // 格式合法
    expect(r.gaps).toHaveLength(1)
    expect(r.gaps[0].key).toBe('my-table')
    expect(r.gaps[0].available).toBe(false)
    const line = gapMessage(r.gaps[0])
    expect(line).toContain('block:my-table')
    expect(line).toContain('[pending]')
    expect(line).toContain('我要一个表格积木')
    expect(line).toContain('申请：')
    expect(line).toContain('能力申请票')
  })

  it('反例：能力 key 形状非法 → 判红（不是当缺口放过）', () => {
    const r = checkDeclaredContributions(PKG, {
      capabilities: [{ kind: 'permission', key: 'Bad Key' }],
    })
    expect(r.errors.length).toBeGreaterThan(0)
    expect(r.errors[0]).toContain('小写点分名')
    expect(r.gaps).toEqual([])
  })

  it('缺口与格式错误同时存在 → 两处分列，贡献错误输出顺序稳定（格式在前、缺口在后）', () => {
    const r = checkDeclaredContributions(PKG, {
      slots: [{ word: 'bad', context: 'node', slot: 'flags', kind: 'action', label: 'x' }],
      capabilities: [{ kind: 'block', key: 'my-chart' }],
    })
    const lines = contributionErrors(r)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toContain('菜单贡献')
    expect(lines[1]).toContain('block:my-chart')
    expect(lines[1]).toContain('申请：')
  })

  it('收编转正后同一能力不再是缺口（判据跟随官方目录单一真源）', () => {
    const before = checkDeclaredContributions(PKG, { capabilities: [{ kind: 'block', key: 'adopted-block' }] })
    expect(before.gaps).toHaveLength(1)
    registerOfficialCapability('block', 'adopted-block', '已收编')
    const after = checkDeclaredContributions(PKG, { capabilities: [{ kind: 'block', key: 'adopted-block' }] })
    expect(after.gaps).toEqual([])
    expect(after.errors).toEqual([])
  })
})

describe('空声明不误伤', () => {
  it('未声明任何菜单/能力的包 → 闸不判红', () => {
    const r = checkDeclaredContributions(PKG, {})
    expect(contributionErrors(r)).toEqual([])
  })
})
