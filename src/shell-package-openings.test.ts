/* shell-package-openings.test.ts —— contract-12 三个新开口的守门：
 * ① ctx.controls.menu  壳提供下拉浮层容器（class/role/定位/关闭/token 样式归壳，包只给内容）
 * ② ctx.readFileText   壳读本地文件文本（走 preload IPC，包不再 createElement('input')）
 * ③ ctx.dialog.promptMultiline  壳多行输入弹框（包不再 createElement('textarea') 手搓）
 * 失败测试先行：这三个开口未实现时本文件全红。 */
import { describe, expect, it, vi } from 'vitest'
import { registerShellPackage, shellControls, unregisterShellPackage } from './shell-package-runtime.ts'
import { confirmState, settlePrompt } from './core-app-confirm.ts'
import type { ShellNodeDefinition, ShellPackageManifest, ShellPackageContext } from './shell-package-runtime.ts'

const manifest = { specVersion: 2, id: 'demo', name: 'demo', version: '1.0.0', entry: 'index.mjs', types: ['demo/t'], workflows: ['workflows/w.json'], permissions: ['files.read'] } as unknown as ShellPackageManifest

async function withCtx<T>(electron: unknown, fn: (ctx: ShellPackageContext) => Promise<T>): Promise<T> {
  const g = globalThis as unknown as { window?: { electron?: unknown } }
  const hadWindow = 'window' in g
  const prev = g.window
  g.window = { electron }
  try {
    let captured!: ShellPackageContext
    await registerShellPackage('demo', {
      manifest,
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

describe('contract-12 ① ctx.controls.menu 下拉浮层容器', () => {
  it('工厂存在，调用产出 vnode（容器 type 有名字，不是裸 div 拼装）', () => {
    expect(typeof shellControls.menu).toBe('function')
    const vnode = shellControls.menu({ children: [], role: 'menu', onClose() {} }) as { type?: unknown }
    expect(vnode).toBeTruthy()
    const type = vnode.type
    expect(type && typeof type === 'object' && (type as { name?: string }).name === 'AnMenuPop').toBe(true)
  })
})

describe('contract-12 ② ctx.readFileText 读文件文本', () => {
  it('透传绝对路径给 preload，回文本', async () => {
    const spy = vi.fn(async () => '{"kind":"x"}')
    await withCtx({ readFileText: spy }, async (ctx) => {
      expect(await ctx.readFileText('C:\\docs\\a.json')).toBe('{"kind":"x"}')
      expect(spy).toHaveBeenCalledTimes(1)
      expect(spy).toHaveBeenCalledWith('C:\\docs\\a.json')
    })
  })
  it('无桌面壳 → null；preload 抛错 → null', async () => {
    await withCtx(undefined, async (ctx) => { expect(await ctx.readFileText('x')).toBeNull() })
    await withCtx({ readFileText: vi.fn(async () => { throw new Error('boom') }) }, async (ctx) => {
      expect(await ctx.readFileText('x')).toBeNull()
    })
  })
})

describe('contract-12 ③ ctx.dialog.promptMultiline 多行弹框', () => {
  it('打开 kind=prompt-multiline 的弹框，回文字', async () => {
    await withCtx({}, async (ctx) => {
      const pending = ctx.dialog.promptMultiline({ title: '编辑', default: 'x' })
      expect(confirmState.open).toBe(true)
      expect(confirmState.kind).toBe('prompt-multiline')
      expect(confirmState.value).toBe('x')
      settlePrompt('y')
      expect(await pending).toBe('y')
    })
  })
})
