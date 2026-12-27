/* shell-package-runtime.test.ts —— v2 包装载的**派生语义**对比测试（契约 §11/§15 机器可判面的守门）；
 * 分组①：端口 zone 强制派生（§11：包声明什么 zone 都不算数，输入恒 top、输出恒 bottom——左右不提供接口，机制保证）；
 * 分组②：§15 归属前缀 block = `shell:<manifest.id>:<type>`（注册归属的真源形状）；
 * 分组③：widgets 缺省值链（definition.defaults 覆盖 widget.default，包侧 defaults 键越界由 check:package 判）；
 * 分组④：ctx.pickFiles 透传（multi 多选、[{path,name,size?}]、取消/空/坏形状/无桌面壳 null） */
import { describe, expect, it, vi } from 'vitest'
import { nodeCapability, registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'
import { capabilityToNodeDef } from './node-capability.ts'
import type { ShellNodeDefinition, ShellPackageManifest, ShellPackageContext } from './shell-package-runtime.ts'

const manifest = { specVersion: 2, id: 'demo', name: 'demo', version: '1.0.0', entry: 'index.mjs', types: ['demo/t'], workflows: ['workflows/w.json'] } as unknown as ShellPackageManifest

describe('§11 端口 zone 强制派生（包声明不算数）', () => {
  it('输入恒 top、输出恒 bottom——包声明的 left/right/top 全被改写', () => {
    const def = { type: 'demo/t', title: 'T', widgets: {}, inputs: { a: { type: 'string', zone: 'left' }, b: { type: 'number', zone: 'right' } }, outputs: { r: { type: 'string', zone: 'top' } } } as unknown as ShellNodeDefinition
    const cap = nodeCapability(def, manifest)
    const ports = cap.canvas!.ports! as Record<string, Record<string, { zone: string }>>
    expect(ports.input.a.zone).toBe('top')
    expect(ports.input.b.zone).toBe('top')
    expect(ports.output.r.zone).toBe('bottom')
  })
})

describe('§15 归属前缀（注册归属真源形状）', () => {
  it('block = shell:<包id>:<type>', () => {
    const def = { type: 'demo/t', title: 'T', widgets: {} } as unknown as ShellNodeDefinition
    const cap = nodeCapability(def, manifest)
    expect(cap.usage!.block).toBe('shell:demo:demo/t')
  })
})

describe('widgets 缺省值链', () => {
  it('defaults 覆盖 widget.default（包侧 defaults 键越界由 check:package 判）', () => {
    const def = { type: 'demo/t', title: 'T', widgets: { n: { type: 'number', default: 1 } }, defaults: { n: 42 } } as unknown as ShellNodeDefinition
    const cap = nodeCapability(def, manifest)
    const widget = (cap.canvas!.widgets!.n as [string, { default?: unknown }])[1]
    expect(widget).toMatchObject({ default: 42 })
  })
})

describe('contract-11 ctx.pickFiles 透传', () => {
  // 断言在 window.electron 仍挂载时执行：ctx.pickFiles 是调用时才读 window，不能先还原环境
  async function withCtx<T>(electron: unknown, fn: (ctx: ShellPackageContext) => Promise<T>): Promise<T> {
    const g = globalThis as unknown as { window?: { electron?: unknown } }
    const hadWindow = 'window' in g
    const prev = g.window
    g.window = { electron }
    try {
      let captured!: ShellPackageContext
      await registerShellPackage('demo', {
        manifest: manifest as ShellPackageManifest,
        register(ctx) {
          captured = ctx
          ctx.registerNode({ type: 'demo/t', title: 'T', widgets: {} } as ShellNodeDefinition)
        },
      })
      return await fn(captured)
    } finally {
      unregisterShellPackage('demo')
      if (hadWindow) g.window = prev; else delete g.window
    }
  }

  const files = [
    { path: 'C:\\docs\\a.md', name: 'a.md', size: 12 },
    { path: 'C:\\docs\\b.png', name: 'b.png', size: 340 },
  ]

  it('多选：opts 原样透传 preload，返回 [{path,name,size?}]', async () => {
    const spy = vi.fn(async () => files)
    await withCtx({ pickFiles: spy }, async (ctx) => {
      const filters = [{ name: 'Markdown', extensions: ['md'] }]
      const picked = await ctx.pickFiles({ title: '导入', filters, multi: true })
      expect(spy).toHaveBeenCalledTimes(1)
      expect(spy).toHaveBeenCalledWith({ title: '导入', filters, multi: true })
      expect(picked).toEqual(files)
    })
  })

  it('取消：preload 返回 null → ctx 返回 null', async () => {
    await withCtx({ pickFiles: vi.fn(async () => null) }, async (ctx) => {
      expect(await ctx.pickFiles({ multi: true })).toBeNull()
    })
  })

  it('空数组等同取消', async () => {
    await withCtx({ pickFiles: vi.fn(async () => []) }, async (ctx) => {
      expect(await ctx.pickFiles({ multi: true })).toBeNull()
    })
  })

  it('旧形状（字符串数组）被挡：不冒到包侧，返回 null', async () => {
    await withCtx({ pickFiles: vi.fn(async () => ['/tmp/a.md']) }, async (ctx) => {
      expect(await ctx.pickFiles({ multi: true })).toBeNull()
    })
  })

  it('无桌面壳：window.electron 缺失 → 恒 null', async () => {
    await withCtx(undefined, async (ctx) => {
      expect(await ctx.pickFiles({ multi: true })).toBeNull()
    })
  })

  it('preload 抛错 → 安静返回 null（不冒到包侧）', async () => {
    await withCtx({ pickFiles: vi.fn(async () => { throw new Error('boom') }) }, async (ctx) => {
      expect(await ctx.pickFiles({ multi: true })).toBeNull()
    })
  })
})

describe('HDA 参数界面声明透传（parmInterface）', () => {
  it('registerNode 的 parmInterface 原样进 capability，再带进节点定义', () => {
    const decl = { order: ['b', 'a'], entries: { a: { label: '甲', nolabel: true } } }
    const def = { type: 'demo/t', title: 'T', widgets: {}, parmInterface: decl } as unknown as ShellNodeDefinition
    const cap = nodeCapability(def, manifest)
    expect(cap.parmInterface).toEqual(decl)
    const nodeDef = capabilityToNodeDef('demo/t', cap) as Record<string, unknown>
    expect(nodeDef.parmInterface).toEqual(decl)
  })

  it('未声明 parmInterface 时节点定义不带该字段', () => {
    const def = { type: 'demo/t', title: 'T', widgets: {} } as unknown as ShellNodeDefinition
    const nodeDef = capabilityToNodeDef('demo/t', nodeCapability(def, manifest)) as Record<string, unknown>
    expect('parmInterface' in nodeDef).toBe(false)
  })
})
