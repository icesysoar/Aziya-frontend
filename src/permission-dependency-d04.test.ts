import { afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { checkPackageContract, checkPackageRoot, loadOrderOf } from './shell-package-contract.ts'
import { bootstrapNodePackages } from './sys-node-package-bootstrap.ts'
import { createShellServerContext } from './sys-shell-package-server.ts'
import { registerShellPackage, unregisterShellPackage } from './shell-package-runtime.ts'
import { SHELL_PERMISSION_CATALOG, hasShellPermission, requireShellPermission } from './node-permission-contract.ts'
import type { ShellNodeDefinition, ShellPackageManifest, ShellPackageContext } from './shell-package-runtime.ts'

/* D04 权限 / 依赖 / 版本：
 * ① 权限目录至少覆盖 network.fetch、文件读取（files.read）、settings.read；缺权限调用 100% 被拦（后端 context + 前端 ctx.readFileText + 静态闸 CN-01/CN-02）；
 * ② 冲突 100% 报错且 ok=false（类型撞名 / 依赖缺失 / 版本不符 / 成环 / 未声明跨包引用 / 未导出被引用 / 页面撞名）；
 * ③ 依赖声明正确时按拓扑序装载，exports 收窄只拦真正引用未导出节点的包（不再误伤只引用导出节点的依赖方）。 */
const repo = process.cwd()
const contractSource = fs.readFileSync(path.join(repo, 'node-packages', 'PACKAGE-CONTRACT.md'), 'utf8')
const tempDirs: string[] = []

interface PkgOpts {
  types?: string[]
  version?: string
  permissions?: string[]
  dependencies?: Array<{ id: string; version: string }>
  exports?: string[]
  workflowTypes?: string[]
  page?: string
  source?: string
}

function makePkg(root: string, id: string, opts: PkgOpts = {}): string {
  const dir = path.join(root, id)
  fs.mkdirSync(path.join(dir, 'workflows'), { recursive: true })
  const types = opts.types ?? [`${id}.n`]
  const manifest: Record<string, unknown> = {
    specVersion: 2,
    id,
    name: id,
    version: opts.version ?? '1.0.0',
    entry: 'index.mjs',
    types,
    workflows: ['workflows/w.json'],
    permissions: opts.permissions ?? [],
  }
  if (opts.dependencies) manifest.dependencies = opts.dependencies
  if (opts.exports) manifest.exports = opts.exports
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(manifest, null, 2), 'utf8')
  fs.writeFileSync(path.join(dir, 'index.mjs'), opts.source ?? `export function register(ctx) {\n  ctx.registerNode({ type: '${types[0]}', title: 'T', widgets: {} })\n}\n`, 'utf8')
  fs.writeFileSync(path.join(dir, 'PACKAGE-CONTRACT.md'), contractSource, 'utf8')
  const wfTypes = opts.workflowTypes ?? [types[0]]
  fs.writeFileSync(path.join(dir, 'workflows', 'w.json'), JSON.stringify({
    name: id,
    page: opts.page ?? `page-${id}`,
    nodes: wfTypes.map((type, i) => ({ id: `n${i + 1}`, type, position: { x: 0, y: 0 }, data: {} })),
    edges: [],
  }), 'utf8')
  return dir
}

function makeRoot(): { base: string; root: string; workflows: string; privateRoot: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'aziya-d04-'))
  tempDirs.push(base)
  const root = path.join(base, 'node-packages')
  const workflows = path.join(base, 'workflows')
  const privateRoot = path.join(base, 'private')
  for (const d of [root, workflows, privateRoot]) fs.mkdirSync(d, { recursive: true })
  return { base, root, workflows, privateRoot }
}

function errorsOf(checks: ReturnType<typeof checkPackageRoot>, id: string): { ok: boolean; errors: string[] } {
  const hit = checks.find((c) => c.id === id)
  if (!hit) throw new Error(`缺包检查结果：${id}`)
  return { ok: hit.ok, errors: hit.errors }
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('D04 权限目录与越权拦截', () => {
  it('权限目录覆盖 network.fetch / files.read / settings.read，判定与报错统一出处', () => {
    const names = SHELL_PERMISSION_CATALOG.map((p) => p.name)
    expect(names).toEqual(expect.arrayContaining(['network.fetch', 'network.stream', 'files.read', 'settings.read']))
    expect(hasShellPermission(['network.fetch'], 'network.stream')).toBe(false)
    expect(hasShellPermission(['network.stream'], 'network.stream')).toBe(true)
    expect(hasShellPermission(['network.fetch'], 'network.fetch')).toBe(true)
    expect(hasShellPermission(['network.fetch'], 'files.read')).toBe(false)
    expect(hasShellPermission({ permissions: ['files.read'] }, 'files.read')).toBe(true)
    expect(hasShellPermission({}, 'files.read')).toBe(false)
    expect(() => requireShellPermission([], 'network.fetch', '联网')).toThrow('未在 manifest.permissions 登记 network.fetch，禁止联网')
    expect(() => requireShellPermission(['files.read'], 'files.read', '读用户文件')).not.toThrow()
  })

  it('后端 context：fetchJson 缺 network.fetch 被拦，登记后放行；settings.read 缺权限被拦', async () => {
    const { root } = makeRoot()
    const dir = makePkg(root, 'perm-pkg', { permissions: [] })
    const ctx = createShellServerContext(dir)
    await expect(ctx.fetchJson('https://example.invalid')).rejects.toThrow('未在 manifest.permissions 登记 network.fetch，禁止联网')
    expect(() => ctx.settings.read('nope')).toThrow('未在 manifest.permissions 登记 settings.read，禁止读用户设置')

    const manifestFile = path.join(dir, 'package.json')
    const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as Record<string, unknown>
    manifest.permissions = ['network.fetch', 'settings.read']
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2), 'utf8')
    const ctx2 = createShellServerContext(dir)
    const origFetch = globalThis.fetch
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ got: 1 }) })) as unknown as typeof fetch
    try {
      await expect(ctx2.fetchJson('https://example.com/api')).resolves.toEqual({ got: 1 })
    } finally {
      globalThis.fetch = origFetch
    }
    // 权限已过：settings 名校验错误不再提权限
    expect(() => ctx2.settings.read('../escape')).toThrow('settings 名只允许')
  })

  it('后端 context：包内文件只读包内、工作区私有目录不可越界', () => {
    const { root } = makeRoot()
    const dir = makePkg(root, 'path-pkg', { permissions: [] })
    fs.writeFileSync(path.join(dir, 'asset.txt'), 'inside', 'utf8')
    fs.writeFileSync(path.join(root, 'secret.txt'), 'outside', 'utf8')
    const ctx = createShellServerContext(dir)
    expect(ctx.readPackageFile('asset.txt').toString('utf8')).toBe('inside')
    expect(() => ctx.readPackageFile('../secret.txt')).toThrow('package 路径越界')
    expect(() => ctx.readPackageFile('C:\\secret.txt')).toThrow('package 路径越界')
    expect(() => ctx.readWorkspace('../secret.txt')).toThrow('package 路径越界')
  })

  it('前端 ctx.readFileText：缺 files.read 被拦且不触达 preload；登记后透传', async () => {
    const g = globalThis as unknown as { window?: { electron?: unknown } }
    const hadWindow = 'window' in g
    const prevWindow = g.window
    const spy = vi.fn(async () => 'file-text')
    const img = { path: 'C:\\docs\\a.png', name: 'a.png', mime: 'image/png', dataUrl: 'data:image/png;base64,AA==', bytes: 1 }
    const imgSpy = vi.fn(async () => img)
    g.window = { electron: { readFileText: spy, readFileDataUrl: imgSpy } }
    const ids: string[] = []
    const withCtx = async (permissions: string[], fn: (ctx: ShellPackageContext) => Promise<void>): Promise<void> => {
      const id = `demo-${ids.length}-${Date.now()}`
      ids.push(id)
      const manifest = { specVersion: 2, id, name: id, version: '1.0.0', entry: 'index.mjs', types: [`${id}/t`], workflows: ['workflows/w.json'], permissions } as unknown as ShellPackageManifest
      let captured!: ShellPackageContext
      await registerShellPackage(id, {
        manifest,
        register(ctx) {
          captured = ctx
          ctx.registerNode({ type: `${id}/t`, title: 'T', widgets: {} } as ShellNodeDefinition)
        },
      })
      await fn(captured)
    }
    try {
      await withCtx([], async (ctx) => {
        await expect(ctx.readFileText('C:\\docs\\a.json')).rejects.toThrow('files.read')
        await expect(ctx.readFileDataUrl('C:\\docs\\a.png')).rejects.toThrow('files.read')
      })
      expect(spy).not.toHaveBeenCalled()
      expect(imgSpy).not.toHaveBeenCalled()
      await withCtx(['files.read'], async (ctx) => {
        await expect(ctx.readFileText('C:\\docs\\a.json')).resolves.toBe('file-text')
        await expect(ctx.readFileDataUrl('C:\\docs\\a.png')).resolves.toEqual(img)
      })
      expect(spy).toHaveBeenCalledWith('C:\\docs\\a.json')
      expect(imgSpy).toHaveBeenCalledWith('C:\\docs\\a.png', undefined)
    } finally {
      for (const id of ids) unregisterShellPackage(id)
      if (hadWindow) g.window = prevWindow; else delete g.window
    }
  })

  it('静态闸：用 fetch 缺 network.fetch → CN-01；用 readFileText 缺 files.read → CN-02', () => {
    const { root } = makeRoot()
    const netBad = makePkg(root, 'net-bad', { permissions: [], source: "export function register() { fetch('https://x.test') }\n" })
    const netCheck = checkPackageContract(netBad)
    expect(netCheck.ok).toBe(false)
    expect(netCheck.errors.join('\n')).toContain('CN-01')
    expect(netCheck.errors.join('\n')).toContain('network.fetch')

    const { root: root2 } = makeRoot()
    const netGood = makePkg(root2, 'net-good', { permissions: ['network.fetch'], source: "export function register() { fetch('https://x.test') }\n" })
    expect(checkPackageContract(netGood).errors).toEqual([])

    const { root: root3 } = makeRoot()
    const fileBad = makePkg(root3, 'file-bad', { permissions: [], source: "export function register(ctx) { ctx.readFileText('C:\\\\a.txt') }\n" })
    const fileCheck = checkPackageContract(fileBad)
    expect(fileCheck.ok).toBe(false)
    expect(fileCheck.errors.join('\n')).toContain('CN-02')
    expect(fileCheck.errors.join('\n')).toContain('files.read')

    const { root: root4 } = makeRoot()
    const fileGood = makePkg(root4, 'file-good', { permissions: ['files.read'], source: "export function register(ctx) { ctx.readFileText('C:\\\\a.txt') }\n" })
    expect(checkPackageContract(fileGood).errors).toEqual([])

    const { root: root5 } = makeRoot()
    const imgBad = makePkg(root5, 'img-bad', { permissions: [], source: "export function register(ctx) { ctx.readFileDataUrl('C:\\\\a.png') }\n" })
    const imgCheck = checkPackageContract(imgBad)
    expect(imgCheck.ok).toBe(false)
    expect(imgCheck.errors.join('\n')).toContain('CN-02')
    expect(imgCheck.errors.join('\n')).toContain('files.read')

    const { root: root6 } = makeRoot()
    const imgGood = makePkg(root6, 'img-good', { permissions: ['files.read'], source: "export function register(ctx) { ctx.readFileDataUrl('C:\\\\a.png') }\n" })
    expect(checkPackageContract(imgGood).errors).toEqual([])
  })
})

describe('D04 依赖/版本冲突与 exports 收窄', () => {
  it('基线：干净包过闸；依赖声明正确时按拓扑序装载', () => {
    const { root } = makeRoot()
    makePkg(root, 'base-pkg', { types: ['base.pub', 'base.secret'], exports: ['base.pub'] })
    makePkg(root, 'app-pkg', {
      types: ['app.pub'],
      dependencies: [{ id: 'base-pkg', version: '1.0.0' }],
      workflowTypes: ['base.pub', 'app.pub'],
    })
    const checks = checkPackageRoot(root)
    expect(errorsOf(checks, 'base-pkg')).toEqual({ ok: true, errors: [] })
    expect(errorsOf(checks, 'app-pkg')).toEqual({ ok: true, errors: [] })
    const order = loadOrderOf(checks).map((c) => c.id)
    expect(order.indexOf('base-pkg')).toBeLessThan(order.indexOf('app-pkg'))
  })

  it('版本不符 / 依赖缺失 / 循环依赖 100% 判红且 ok=false', () => {
    const { root } = makeRoot()
    makePkg(root, 'ver-dep', { types: ['verd.n'], version: '1.0.0' })
    makePkg(root, 'ver-user', {
      types: ['veru.n'],
      dependencies: [{ id: 'ver-dep', version: '2.0.0' }],
    })
    makePkg(root, 'miss-user', {
      types: ['miss.n'],
      dependencies: [{ id: 'ghost-pkg', version: '1.0.0' }],
    })
    makePkg(root, 'cyc-a', { types: ['cyca.n'], dependencies: [{ id: 'cyc-b', version: '1.0.0' }] })
    makePkg(root, 'cyc-b', { types: ['cycb.n'], dependencies: [{ id: 'cyc-a', version: '1.0.0' }] })

    const checks = checkPackageRoot(root)
    const verUser = errorsOf(checks, 'ver-user')
    expect(verUser.ok).toBe(false)
    expect(verUser.errors.join('\n')).toContain('依赖版本不符：ver-dep 需要 2.0.0，实际 1.0.0')
    expect(errorsOf(checks, 'ver-dep').ok).toBe(true)

    const missUser = errorsOf(checks, 'miss-user')
    expect(missUser.ok).toBe(false)
    expect(missUser.errors.join('\n')).toContain('依赖的包不存在：ghost-pkg')

    for (const id of ['cyc-a', 'cyc-b']) {
      const c = errorsOf(checks, id)
      expect(c.ok).toBe(false)
      expect(c.errors.join('\n')).toContain('依赖成环')
    }
  })

  it('类型撞名 / 未声明跨包引用 / 页面撞名 100% 判红且 ok=false', () => {
    const { root } = makeRoot()
    makePkg(root, 'dup-a', { types: ['dup.t'] })
    makePkg(root, 'dup-b', { types: ['dup.t'] })
    const checks = checkPackageRoot(root)
    for (const id of ['dup-a', 'dup-b']) {
      const c = errorsOf(checks, id)
      expect(c.ok).toBe(false)
      expect(c.errors.join('\n')).toContain('类型撞名：dup.t')
    }

    const { root: root2 } = makeRoot()
    makePkg(root2, 'own-pkg', { types: ['own.n'] })
    makePkg(root2, 'steal-pkg', { types: ['steal.n'], workflowTypes: ['own.n'] })
    const checks2 = checkPackageRoot(root2)
    const steal = errorsOf(checks2, 'steal-pkg')
    expect(steal.ok).toBe(false)
    expect(steal.errors.join('\n')).toContain('manifest.dependencies')
    expect(errorsOf(checks2, 'own-pkg').ok).toBe(true)

    const { root: root3 } = makeRoot()
    makePkg(root3, 'page-a', { types: ['pa.n'], page: 'same-page' })
    makePkg(root3, 'page-b', { types: ['pb.n'], page: 'same-page' })
    const checks3 = checkPackageRoot(root3)
    const pageErrors = [errorsOf(checks3, 'page-a'), errorsOf(checks3, 'page-b')]
    expect(pageErrors.some((c) => !c.ok && c.errors.join('\n').includes('撞名'))).toBe(true)
  })

  it('exports 收窄：只拦真正引用未导出节点的依赖方', () => {
    const { root } = makeRoot()
    makePkg(root, 'base-pkg', { types: ['base.pub', 'base.secret'], exports: ['base.pub'] })
    makePkg(root, 'ok-user', {
      types: ['okuser.n'],
      dependencies: [{ id: 'base-pkg', version: '1.0.0' }],
      workflowTypes: ['base.pub'],
    })
    makePkg(root, 'bad-user', {
      types: ['baduser.n'],
      dependencies: [{ id: 'base-pkg', version: '1.0.0' }],
      workflowTypes: ['base.secret'],
    })
    const checks = checkPackageRoot(root)
    expect(errorsOf(checks, 'ok-user')).toEqual({ ok: true, errors: [] })
    const bad = errorsOf(checks, 'bad-user')
    expect(bad.ok).toBe(false)
    expect(bad.errors.join('\n')).toContain('未导出的节点 base.secret')
  })

  it('bootstrap：跨包冲突的包进 blocked（registry 状态不是 active），干净依赖方照常 active', () => {
    const { root, workflows, privateRoot } = makeRoot()
    makePkg(root, 'ver-dep', { types: ['verd.n'], version: '1.0.0' })
    makePkg(root, 'ver-user', {
      types: ['veru.n'],
      dependencies: [{ id: 'ver-dep', version: '9.9.9' }],
    })
    const report = bootstrapNodePackages({ root, workflowsRoot: workflows, privateRoot })
    expect(report.active).toContain('ver-dep')
    expect(report.active).not.toContain('ver-user')
    const blocked = report.blocked.find((b) => b.id === 'ver-user')
    expect(blocked).toBeTruthy()
    expect(blocked?.errors.join('\n')).toContain('依赖版本不符')
    const registry = JSON.parse(fs.readFileSync(path.join(root, 'registry.json'), 'utf8')) as { packages: Array<{ id: string; state: string; blockedBy: string[] }> }
    const entry = registry.packages.find((p) => p.id === 'ver-user')
    expect(entry?.state).toBe('blocked')
    expect((entry?.blockedBy || []).join('\n')).toContain('依赖版本不符')
    expect(fs.existsSync(path.join(workflows, 'page-ver-user.json'))).toBe(false)
  })
})
