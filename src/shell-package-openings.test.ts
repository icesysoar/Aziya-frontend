/* shell-package-openings.test.ts —— contract-12 三个新开口的守门：
 * ① ctx.controls.menu  壳提供下拉浮层容器（class/role/定位/关闭/token 样式归壳，包只给内容）
 * ② ctx.readFileText   壳读本地文件文本（走 preload IPC，包不再 createElement('input')）
 * ③ ctx.dialog.promptMultiline  壳多行输入弹框（包不再 createElement('textarea') 手搓）
 * 失败测试先行：这三个开口未实现时本文件全红。 */
import { describe, expect, it, vi } from 'vitest'
import { registerShellPackage, shellControls, unregisterShellPackage } from './shell-package-runtime.ts'
import { confirmState, settlePrompt } from './core-app-confirm.ts'
import { auxPanelOpen, auxPanelTab, auxPanelCategory, closeAuxPanel } from './core-app-aux.ts'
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

describe('图片附件 ctx.readFileDataUrl 读取', () => {
  it('透传绝对路径与上限参数给 preload，回结构化 data URL', async () => {
    const payload = { path: 'C:\\docs\\a.png', name: 'a.png', mime: 'image/png', dataUrl: 'data:image/png;base64,AA==', bytes: 1 }
    const spy = vi.fn(async () => payload)
    await withCtx({ readFileDataUrl: spy }, async (ctx) => {
      expect(await ctx.readFileDataUrl('C:\\docs\\a.png', { maxBytes: 1024 })).toEqual(payload)
      expect(spy).toHaveBeenCalledWith('C:\\docs\\a.png', { maxBytes: 1024 })
    })
  })
  it('无桌面壳 → null；preload 抛错 → 抛明确错误供包侧提示', async () => {
    await withCtx(undefined, async (ctx) => { expect(await ctx.readFileDataUrl('x.png')).toBeNull() })
    await withCtx({ readFileDataUrl: vi.fn(async () => { throw new Error("Error invoking remote method 'file:read-data-url': Error: 图片超过 5MB 上限，请压缩后重试") }) }, async (ctx) => {
      await expect(ctx.readFileDataUrl('x.png')).rejects.toThrow('图片超过 5MB 上限，请压缩后重试')
    })
    await withCtx({ readFileDataUrl: vi.fn(async () => ({ dataUrl: 'data:text/plain;base64,AA==' })) }, async (ctx) => {
      expect(await ctx.readFileDataUrl('x.txt')).toBeNull()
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

describe('P1-11 飞书连接桥：ctx.integrations.lark', () => {
  it('经 preload IPC 取状态/授权/文档/通讯录/文档正文并归一化', async () => {
    const electron = {
      larkStatus: vi.fn(async () => ({ configured: true, docsAuthorized: true, contactsAuthorized: false, source: 'settings/lark.json' })),
      larkAuthorize: vi.fn(async () => ({ ok: true })),
      larkListDocs: vi.fn(async () => [{ id: 'doc1', title: 'PRD', url: 'https://x/doc1', token: 'doc1', ignored: 1 }]),
      larkListContacts: vi.fn(async () => [{ id: 'ou_1', name: '张三', dept: 'd1' }]),
      larkFetchDoc: vi.fn(async () => ({ id: 'doc1', title: 'PRD', content: '正文' })),
    }
    await withCtx(electron, async (ctx) => {
      const st = await ctx.integrations.lark.status()
      expect(st).toMatchObject({ configured: true, docsAuthorized: true, contactsAuthorized: false })
      expect(await ctx.integrations.lark.authorize('docs')).toEqual({ ok: true })
      expect(await ctx.integrations.lark.listDocs({ query: 'PRD' })).toEqual([{ id: 'doc1', title: 'PRD', url: 'https://x/doc1', token: 'doc1' }])
      expect(await ctx.integrations.lark.listContacts({ query: '张' })).toEqual([{ id: 'ou_1', name: '张三', dept: 'd1' }])
      expect(await ctx.integrations.lark.fetchDoc('doc1')).toEqual({ id: 'doc1', title: 'PRD', content: '正文' })
    })
  })

  it('无桌面壳时状态如实未授权、查询抛明确原因', async () => {
    await withCtx({}, async (ctx) => {
      const st = await ctx.integrations.lark.status()
      expect(st.configured).toBe(false)
      expect(st.reason).toContain('无桌面壳')
      expect((await ctx.integrations.lark.authorize('docs')).ok).toBe(false)
      await expect(ctx.integrations.lark.listDocs()).rejects.toThrow('无桌面壳')
      await expect(ctx.integrations.lark.fetchDoc('x')).rejects.toThrow('无桌面壳')
    })
  })
})

describe('B3 Web 预览 + 元素/console 送对话：ctx.preview', () => {
  it('open 走 AI 浏览器窗（path/html/url 归一），无桌面壳如实回 ok:false', async () => {
    const spy = vi.fn(async () => ({ ok: true }))
    await withCtx({ openShellBrowser: spy }, async (ctx) => {
      expect(await ctx.preview.open({ url: 'localhost:5173' })).toEqual({ ok: true, url: 'https://localhost:5173', target: 'shell-browser' })
      expect(spy).toHaveBeenLastCalledWith('https://localhost:5173')
      const html = await ctx.preview.open({ html: '<h1>hi</h1>' })
      expect(html.ok).toBe(true)
      expect(html.url).toMatch(/^data:text\/html;charset=utf-8,/)
      expect(html.target).toBe('shell-browser')
      const file = await ctx.preview.open({ path: 'E:\\WorkBuddy\\Aziya_node\\Trae\\index.html' })
      expect(file.url).toMatch(/^file:\/\/\/E:\/WorkBuddy\/Aziya_node\/Trae\/index\.html$/)
    })
    await withCtx({}, async (ctx) => {
      const r = await ctx.preview.open({ url: 'https://example.com' })
      expect(r.ok).toBe(false)
      expect(r.reason).toContain('预览不可用')
      expect((await ctx.preview.open({})).ok).toBe(false)
    })
  })

  it('onElementPick/onConsole 订阅浏览器窗上报并归一化字段；取消/无 selector 忽略；返回退订', async () => {
    const listeners: Record<string, (p: Record<string, unknown>) => void> = {}
    const offs: string[] = []
    const electron = {
      onShellBrowserElementPick(cb: (p: Record<string, unknown>) => void) {
        listeners.pick = cb
        return () => { offs.push('pick') }
      },
      onShellBrowserConsole(cb: (p: Record<string, unknown>) => void) {
        listeners.console = cb
        return () => { offs.push('console') }
      },
    }
    await withCtx(electron, async (ctx) => {
      const picks: unknown[] = []
      const logs: unknown[] = []
      const offPick = ctx.preview.onElementPick((p) => picks.push(p))
      const offConsole = ctx.preview.onConsole((e) => logs.push(e))
      listeners.pick({ selector: '#go', xpath: '//*[@id="go"]', text: '去', tag: 'A', url: 'https://x', title: 'X', anchor_count: 1 })
      listeners.pick({ cancelled: true, selector: '#x' })
      listeners.pick({ selector: '' })
      listeners.console({ level: 'error', message: 'boom', line: 12, sourceId: 'https://x/app.js', url: 'https://x/' })
      offPick(); offConsole()
      expect(offs).toEqual(['pick', 'console'])
      expect(picks).toEqual([{ selector: '#go', xpath: '//*[@id="go"]', text: '去', tag: 'A', url: 'https://x', title: 'X', anchorCount: 1 }])
      expect(logs).toEqual([{ level: 'error', text: 'boom', url: 'https://x/', line: 12, sourceId: 'https://x/app.js' }])
    })
    await withCtx({}, async (ctx) => {
      expect(typeof ctx.preview.onElementPick(() => {})).toBe('function')
      expect(typeof ctx.preview.onConsole(() => {})).toBe('function')
    })
  })
})

describe('D1 / Agent 页桥：ctx.navigate 壳内导航开口', () => {
  it('settings 分节映射到设置分类并打开设置浮窗（providers→modelService / agents→agent / mcp→general）', async () => {
    await withCtx({}, async (ctx) => {
      const r1 = await ctx.navigate({ view: 'settings', section: 'providers' })
      expect(r1).toEqual({ ok: true, view: 'settings', category: 'modelService' })
      expect(auxPanelOpen.value).toBe(true)
      expect(auxPanelTab.value).toBe('settings')
      expect(auxPanelCategory.value).toBe('modelService')

      const r2 = await ctx.navigate({ view: 'settings', section: 'agents', agentId: 'a1' })
      expect(r2.category).toBe('agent')
      expect(auxPanelCategory.value).toBe('agent')

      const r3 = await ctx.navigate({ view: 'settings', section: 'mcp' })
      expect(r3.category).toBe('general')

      const r4 = await ctx.navigate({ view: 'settings', section: 'skills' })
      expect(r4.category).toBe('skills')
      closeAuxPanel()
    })
  })

  it('浏览器视图走 electron.openShellBrowser；无桌面壳如实回 ok:false + reason', async () => {
    const spy = vi.fn(async () => true)
    await withCtx({ openShellBrowser: spy }, async (ctx) => {
      const r = await ctx.navigate({ view: 'browser', url: 'http://localhost:5173/' })
      expect(r).toEqual({ ok: true, view: 'browser' })
      expect(spy).toHaveBeenCalledWith('http://localhost:5173/')
    })
    await withCtx({}, async (ctx) => {
      const r = await ctx.navigate({ view: 'browser' })
      expect(r.ok).toBe(false)
      expect(r.reason).toContain('无桌面壳')
    })
  })

  it('workbench 即当前页回 ok:true；agent 打开设置→助手管理页并落到指定助手', async () => {
    await withCtx({}, async (ctx) => {
      expect(await ctx.navigate({ view: 'workbench' })).toEqual({ ok: true, view: 'workbench' })
      const r = await ctx.navigate({ view: 'agent', agentId: 'a1', sessionId: 's1' })
      expect(r).toEqual({ ok: true, view: 'agent', category: 'agent', target: 'settings.agent' })
      expect(auxPanelOpen.value).toBe(true)
      expect(auxPanelTab.value).toBe('settings')
      expect(auxPanelCategory.value).toBe('agent')
      closeAuxPanel()
    })
  })
})
