// @vitest-environment jsdom
// 第 3 步运行时接缝：包经 ctx 声明菜单槽位/能力，装载期用第 1 步同一份判据拦截，删包即净。
import { afterEach, describe, expect, it } from 'vitest'
import { registerShellPackage, unregisterShellPackage, type ShellNodeDefinition, type ShellPackageManifest } from './shell-package-runtime.ts'
import { registerOfficialBlock, clearOfficialBlock } from './node-block-catalog.ts'
import { menuContributionsFor } from './node-mode-slots.ts'
import { capabilityGaps } from './node-capability-requests.ts'

const manifest = (id: string, types: string[]) => ({ specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs', types, workflows: ['workflows/demo.json'] }) as unknown as ShellPackageManifest
const node = (type: string) => ({ type, title: 'T', widgets: {} } as ShellNodeDefinition)

function load(id: string, declare: (ctx: any) => void) {
  const type = `${id}/t`
  return registerShellPackage(id, {
    manifest: manifest(id, [type]),
    register(ctx) {
      ctx.registerNode(node(type))
      declare(ctx)
    },
  })
}

afterEach(() => {
  unregisterShellPackage('demo-a')
  unregisterShellPackage('demo-b')
  for (const k of ['list', 'table', 'form']) clearOfficialBlock(k as 'list')
})

describe('运行时声明接缝', () => {
  it('合法槽位+已开放权限声明：装载成功，槽位表查得到贡献，删包即净', async () => {
    await load('demo-a', (ctx) => {
      ctx.registerSlot({ word: 'demo-a.act', context: 'node', slot: 'flags', kind: 'action', label: '动作' })
      ctx.declareCapability({ kind: 'permission', key: 'workspace.read' })
    })
    expect(menuContributionsFor('edit', 'node').some((s) => s.word === 'demo-a.act')).toBe(true)
    expect(unregisterShellPackage('demo-a')).toBe(true)
    expect(menuContributionsFor('edit', 'node').some((s) => s.word === 'demo-a.act')).toBe(false)
  })

  it('越界槽位：装载被拒，节点注册一起回滚', async () => {
    await expect(load('demo-a', (ctx) => {
      ctx.registerSlot({ word: 'demo-a.bad', context: 'node', slot: 'not-a-slot', kind: 'action', label: '坏' })
    })).rejects.toThrow(/not-a-slot/)
    expect(unregisterShellPackage('demo-a')).toBe(false)
  })

  it('官方未提供的能力（缺口）：装载被拒并写明申请入口', async () => {
    await expect(load('demo-a', (ctx) => {
      ctx.declareCapability({ kind: 'block', key: 'my-table', reason: '要个表格' })
    })).rejects.toThrow(/申请/)
    expect(unregisterShellPackage('demo-a')).toBe(false)
  })

  it('积木启用后声明不再是缺口，可装载；两包同名临时件不串', async () => {
    registerOfficialBlock('list')
    await load('demo-a', (ctx) => ctx.declareCapability({ kind: 'block', key: 'list', reason: '列表' }))
    await load('demo-b', (ctx) => ctx.declareCapability({ kind: 'block', key: 'list', reason: '列表' }))
    expect(capabilityGaps('demo-a')).toEqual([])
    expect(capabilityGaps('demo-b')).toEqual([])
  })
})
