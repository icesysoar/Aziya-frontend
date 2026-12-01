import { defineComponent, h, type Component, type VNodeChild } from 'vue'
import { registerNodeCapability, type BoardCapability } from './node-capability.ts'
import { registerUsageRenderer } from './core-capability-renderers.ts'
import type { ContainerSubgraph } from './node-subgraph-container.ts'
// 临时控件（第三方版本）：官方控件目录不够用时，包自行登记临时样式，仅供暂时使用；攒够后官方审核升级进 UI_TYPES（机制与升级通道见 node-widget-temp.ts / 契约 §8.4）
import { registerTempWidget, unregisterTempWidgetsByPkg } from './node-widget-temp.ts'
import { checkShellPackageManifest, type ShellPackageManifest } from './shell-package-manifest.ts'
import { panelFieldsOfWidgets } from './ui-panel-field.ts'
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
  /**
   * 复合节点（Houdini HDA 对应物）：这个节点本身不是普通执行器，而是一整棵子图。
   * 壳会把它当成容器节点实例化（data.subgraph / data.inputs / data.outputs），
   * 画布用容器壳渲染，引擎递归执行内部节点。声明了 subgraph 的节点不应再声明
   * widgets / inputs / outputs / execute —— 它的接口就是 subgraph.inputs / subgraph.outputs。
   */
  subgraph?: ContainerSubgraph
}

export interface ShellPackageContext {
  h: typeof h
  defineComponent: typeof defineComponent
  manifest: ShellPackageManifest
  log: Pick<Console, 'info' | 'warn' | 'error'>
  assetUrl: (relativePath: string) => string
  registerNode: (definition: ShellNodeDefinition) => void
  /* 临时控件登记（第三方版本，2026-11-29 用户令）：官方控件目录（11 型）不够用时；包自带控件临时注册 —— word 必须带本包前缀 `<manifest.id>.<名字>`（防撞名）；包卸载自动注销。widget 声明里 `type: '<word>'` 即用。仅供暂时使用：攒够后由壳方审核，值得的并入官方 UI_TYPES（下一版叠加）；组件契约：props 收 modelValue，emit update:modelValue（与官方控件同一条值链） */
  registerWidget: (word: string, component: Component, meta?: { title?: string }) => () => void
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
      // 复合节点：子图本身即接口；画布按容器壳渲染（判据是 data.subgraph），
      // 普通 ports/widgets 对容器节点不生效，但保留不伤（引擎按 isContainerNode 递归）。
      ...(definition.subgraph ? { subgraph: definition.subgraph } : {}),
    },
    app: { panel: { fields: panelFieldsOfWidgets(definition.widgets || {}) } },
    usage: { block, layout: { strategy: 'standalone', standalone: true } },
    data: { defaults: definition.defaults || {} },
    ...(definition.execute ? { executor: definition.execute } : {}),
  }
  if (definition.renderBoard) {
    const renderBoard = definition.renderBoard
    capability.__shellBoard = defineComponent({
      name: `ShellPackageBoard-${manifest.id}-${definition.type}`,
      /* 2026-11-30 修：NodeContent 是 Board 的唯一挂载点，它传的是 `block`（buildNodeBlock 载荷：{ nodeId, blockType, nodeType, title, widgetValues }）；旧声明只收 value/node/outputs/widgetValues，未声明 block 会落进 attrs，包内 renderBoard 拿到的 props 里一个字段都没有 —— 表现为「所有面板恒定空/尚未运行」。此处按壳实际传参声明 block，并把 block.widgetValues 抬到顺位第一 */
      props: ['block', 'value', 'node', 'outputs', 'widgetValues'],
      setup(props) {
        return () => {
          const p = props as unknown as Record<string, unknown>
          const block = (p.block || null) as { widgetValues?: Record<string, unknown> } | null
          const own = (p.widgetValues || {}) as Record<string, unknown>
          const merged = { ...((block && block.widgetValues) || {}), ...own }
          return renderBoard({ ...p, block, widgetValues: merged })
        }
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
      // 复合节点与普通节点互斥：有 subgraph 的节点由引擎递归执行，不能自带 execute；
      // 也不能再声明普通 widgets/inputs/outputs —— 它的接口就是 subgraph.inputs/outputs。
      if (definition.subgraph && (definition.execute || definition.widgets || definition.inputs || definition.outputs)) {
        throw new Error(`节点 ${definition.type} 同时声明了 subgraph 与普通字段（execute/widgets/inputs/outputs）：复合节点只能用 subgraph.inputs/outputs 作为接口`)
      }
      const capability = nodeCapability(definition, manifest!)
      const dispose = registerNodeCapability(capability)
      if (!dispose) throw new Error(`节点 ${definition.type} 被宿主拒绝注册`)
      localDisposers.push(dispose)
      const board = (capability as BoardCapability & { __shellBoard?: Component }).__shellBoard
      if (board) localDisposers.push(registerUsageRenderer(capability.usage!.block, board))
      localTypes.add(definition.type)
      registeredTypes.add(definition.type)
    },
    registerWidget(word, component, meta) {
      // 前缀闸在 registerTempWidget 里（word 必须 = `<manifest.id>.<名字>`）；注销函数挂进 localDisposers —— 包被卸载（或装载中途报错回滚）时临时件一起走
      const dispose = registerTempWidget(word, manifest!.id, component, meta)
      localDisposers.push(dispose)
      return dispose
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
  unregisterTempWidgetsByPkg(slug)
  for (const type of entry.types) registeredTypes.delete(type)
  disposers.delete(slug)
  return true
}

export function unregisterAllShellPackages(): void {
  for (const slug of [...disposers.keys()]) unregisterShellPackage(slug)
  registeredTypes.clear()
}
