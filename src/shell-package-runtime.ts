import { defineComponent, h, type Component, type VNodeChild } from 'vue'
import { registerNodeCapability, type BoardCapability } from './node-capability.ts'
import { registerUsageRenderer } from './core-capability-renderers.ts'
import { checkShellPackageManifest, type ShellPackageManifest } from './shell-package-manifest.ts'
export type { ShellPackageManifest } from './shell-package-manifest.ts'

export interface ShellNodeDefinition {
  type: string
  title: string
  category?: string
  icon?: string
  color?: string
  description?: string
  widgets?: Record<string, { type: string; default?: unknown; [key: string]: unknown }>
  inputs?: Record<string, { type: string; required?: boolean; [key: string]: unknown }>
  outputs?: Record<string, { type: string; [key: string]: unknown }>
  defaults?: Record<string, unknown>
  execute?: (inputs: Record<string, unknown>, widgets: Record<string, unknown>, context: unknown) => unknown
  renderBoard?: (props: Record<string, unknown>) => VNodeChild
}

export interface ShellPackageContext {
  h: typeof h
  defineComponent: typeof defineComponent
  manifest: ShellPackageManifest
  log: Pick<Console, 'info' | 'warn' | 'error'>
  assetUrl: (relativePath: string) => string
  registerNode: (definition: ShellNodeDefinition) => void
}

export interface ShellPackageModule {
  manifest?: ShellPackageManifest
  register?: (context: ShellPackageContext) => void | Promise<void>
}

const disposers = new Map<string, { cleanup: Array<() => void>; types: string[] }>()
const registeredTypes = new Set<string>()

function nodeCapability(definition: ShellNodeDefinition, manifest: ShellPackageManifest): BoardCapability {
  const widgets: Record<string, unknown> = {}
  for (const [name, widget] of Object.entries(definition.widgets || {})) {
    widgets[name] = [widget.type, { ...widget, default: definition.defaults?.[name] ?? widget.default }]
  }
  const inputs: Record<string, { type: string; zone: string }> = {}
  for (const [name, port] of Object.entries(definition.inputs || {})) inputs[name] = { ...port, zone: 'top' }
  const outputs: Record<string, { type: string; zone: string }> = {}
  for (const [name, port] of Object.entries(definition.outputs || {})) outputs[name] = { ...port, zone: 'bottom' }
  const block = `shell:${manifest.id}:${definition.type}`
  const capability: BoardCapability = {
    type: definition.type,
    canvas: {
      title: definition.title,
      icon: definition.icon || 'puzzle',
      category: definition.category || '通用',
      color: definition.color || '#4F8CFF',
      description: definition.description || manifest.description || definition.title,
      widgets,
      ports: { input: inputs, output: outputs },
    },
    app: { panel: { fields: Object.keys(definition.widgets || {}) } },
    usage: { block, layout: { strategy: 'standalone', standalone: true } },
    data: { defaults: definition.defaults || {} },
    ...(definition.execute ? { executor: definition.execute } : {}),
  }
  if (definition.renderBoard) {
    const renderBoard = definition.renderBoard
    capability.__shellBoard = defineComponent({
      name: `ShellPackageBoard-${manifest.id}-${definition.type}`,
      props: ['value', 'node', 'outputs', 'widgetValues'],
      setup(props) {
        return () => renderBoard(props as unknown as Record<string, unknown>)
      },
    }) as Component
  }
  return capability
}

function assetUrl(slug: string, relativePath: string): string {
  const segments = String(relativePath || '').split(/[\\/]/).filter(Boolean)
  if (!segments.length || segments.some((segment) => segment === '.' || segment === '..')) throw new Error('assetUrl 只接受包内相对路径')
  const encoded = segments.map(encodeURIComponent).join('/')
  const config = (globalThis as unknown as { __ICESY_CONFIG__?: { packagesUrlBase?: string; httpBase?: string } }).__ICESY_CONFIG__ || {}
  if (config.packagesUrlBase) return config.packagesUrlBase.replace(/\/+$/, '') + `/${encodeURIComponent(slug)}/${encoded}`
  if (config.httpBase) return config.httpBase.replace(/\/+$/, '') + `/api/node-packages/file?slug=${encodeURIComponent(slug)}&name=${encoded}`
  throw new Error('当前运行环境没有外置包资源地址')
}

export async function registerShellPackage(slug: string, module: ShellPackageModule): Promise<number> {
  const manifest = module?.manifest
  const errors = checkShellPackageManifest(manifest)
  if (errors.length) throw new Error(errors.join('；'))
  if (manifest!.id !== slug) throw new Error(`目录名 ${slug} 与 manifest.id ${manifest!.id} 不一致`)
  if (typeof module.register !== 'function') throw new Error('index.mjs 必须导出 register(ctx)')
  if (disposers.has(slug)) throw new Error(`包 ${slug} 已装载`)

  const localDisposers: Array<() => void> = []
  const localTypes = new Set<string>()
  const context: ShellPackageContext = {
    h,
    defineComponent,
    manifest: manifest!,
    log: console,
    assetUrl: (relativePath) => assetUrl(slug, relativePath),
    registerNode(definition) {
      if (!definition || typeof definition.type !== 'string' || !definition.type) throw new Error('registerNode 缺少 type')
      if (!definition.title || typeof definition.title !== 'string') throw new Error(`节点 ${definition.type} 缺少 title`)
      if (!manifest!.types.includes(definition.type)) throw new Error(`节点 ${definition.type} 未在 manifest.types 中声明`)
      if (localTypes.has(definition.type)) throw new Error(`包内节点类型重复：${definition.type}`)
      if (registeredTypes.has(definition.type)) throw new Error(`节点类型冲突：${definition.type}`)
      const capability = nodeCapability(definition, manifest!)
      const dispose = registerNodeCapability(capability)
      if (!dispose) throw new Error(`节点 ${definition.type} 被宿主拒绝注册`)
      localDisposers.push(dispose)
      const board = (capability as BoardCapability & { __shellBoard?: Component }).__shellBoard
      if (board) localDisposers.push(registerUsageRenderer(capability.usage!.block, board))
      localTypes.add(definition.type)
      registeredTypes.add(definition.type)
    },
  }

  try {
    await module.register!(context)
    if (!localTypes.size) throw new Error('register(ctx) 没有注册任何节点')
    for (const type of manifest!.types) if (!localTypes.has(type)) throw new Error(`manifest.types 声明了未注册节点：${type}`)
    disposers.set(slug, { cleanup: localDisposers, types: [...localTypes] })
    return localTypes.size
  } catch (error) {
    for (const dispose of localDisposers.reverse()) {
      try { dispose() } catch { /* 继续清理 */ }
    }
    for (const type of localTypes) registeredTypes.delete(type)
    throw error
  }
}

export function unregisterShellPackage(slug: string): boolean {
  const entry = disposers.get(slug)
  if (!entry) return false
  for (const dispose of entry.cleanup.reverse()) {
    try { dispose() } catch { /* 继续清理 */ }
  }
  for (const type of entry.types) registeredTypes.delete(type)
  disposers.delete(slug)
  return true
}

export function unregisterAllShellPackages(): void {
  for (const slug of [...disposers.keys()]) unregisterShellPackage(slug)
  registeredTypes.clear()
}
