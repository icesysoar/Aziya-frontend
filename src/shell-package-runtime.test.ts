/* shell-package-runtime.test.ts —— v2 包装载的**派生语义**对比测试（契约 §11/§15 机器可判面的守门）；
 * 分组①：端口 zone 强制派生（§11：包声明什么 zone 都不算数，输入恒 top、输出恒 bottom——左右不提供接口，机制保证）；
 * 分组②：§15 归属前缀 block = `shell:<manifest.id>:<type>`（注册归属的真源形状）；
 * 分组③：widgets 缺省值链（definition.defaults 覆盖 widget.default，包侧 defaults 键越界由 check:package 判） */
import { describe, expect, it } from 'vitest'
import { nodeCapability } from './shell-package-runtime.ts'
import type { ShellNodeDefinition, ShellPackageManifest } from './shell-package-runtime.ts'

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
