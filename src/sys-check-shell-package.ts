import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as VueRuntime from 'vue'
import type { ShellPackageManifest } from './shell-package-manifest.ts'
import { checkPackageContract, controlSkinErrors, serverNetworkPermissionErrors } from './shell-package-contract.ts'
import { validPorts } from './node-def-schema.ts'
import { COMFY_PORT_FAMILIES } from './node-port-family-comfy.ts'
import { uiTypeOf } from './ui-types.ts'
import { catalogGlyph } from './node-icon-catalog.ts'
import { checkDeclaredContributions, contributionErrors, type DeclaredContributions } from './sys-check-contributions.ts'
import { invokeExportErrors } from './shell-package-invoke-contract.ts'
import { portRuleErrors } from './sys-check-port-rules.ts'
import { appearanceDeclarationErrors } from './node-appearance-contract.ts'
import { validateNodeCodeSpec } from './node-code-spec.ts'

/* `npm run check:package -- <包目录>` —— 交付前自检；静态项（R1/R2/R4/R5、目录形状、体积）全部交给 `shell-package-contract.ts`：那份实现同时是运行时闸，文档说的和装机器上跑的必然是同一套口径；这里只补**必须真跑一次模块**才判得出的项：求值期副作用、register 里声明了什么、；端口类型是否注册、defaults 键是否越界、执行器键是否越界 */

function argDir(): string {
  const flag = process.argv.find((arg) => arg.startsWith('--dir='))
  return path.resolve(flag ? flag.slice(6) : process.argv[2] || '')
}

/* 递归收集 .vue 源码（跳过 node_modules 与隐藏目录）；用于内建 UI 源码目录的控件皮肤检查 */
function collectVueSources(dir: string, base = dir): string[] {
  const out: string[] = []
  const walk = (current: string): void => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(current, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const abs = path.join(current, entry.name)
      if (entry.isDirectory()) walk(abs)
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.vue')) {
        out.push(path.relative(base, abs).split(path.sep).join('/'))
      }
    }
  }
  walk(dir)
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

/* 可安装包 manifest：根有 package.json 且带 specVersion；无 specVersion（如内建 llm 的私有 package.json）不算 */
function hasInstallableManifest(dir: string): boolean {
  const manifestFile = path.join(dir, 'package.json')
  if (!fs.existsSync(manifestFile)) return false
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as unknown
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false
    const spec = (parsed as Record<string, unknown>).specVersion
    return spec !== undefined && spec !== null && String(spec).trim() !== ''
  } catch {
    return false
  }
}

/* 内建 UI 源码目录模式（T4）：递归含 .vue 且不是可安装包（无 package.json 或 package.json 无 specVersion）
 * → 不走 manifest/register 检查，逐个 .vue 跑 controlSkinErrors；有错逐条 PACKAGE=RED CTRL-... 并退出 1 */
function checkUiSourceDir(dir: string, vueFiles: string[]): number {
  const errors: string[] = []
  for (const rel of vueFiles) {
    let source = ''
    try { source = fs.readFileSync(path.join(dir, ...rel.split('/')), 'utf8') } catch (error) {
      errors.push(`CTRL-00 ${rel} 读取失败：${error instanceof Error ? error.message : String(error)}`)
      continue
    }
    errors.push(...controlSkinErrors(source, rel))
  }
  if (errors.length) {
    for (const error of errors) console.error(`PACKAGE=RED ${error}`)
    return 1
  }
  console.log(`PACKAGE=OK (ui-source controls: ${vueFiles.length} files)`)
  return 0
}

/* 去掉行注释与块注释，避免把“context.fetchJson(url)”这种注释里的示例当成真实调用。只用于静态判定，不改变源码。 */
function stripComments(source: string): string {
  return source
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
}

function activeSnapshot(): Record<string, number> {
  const out: Record<string, number> = {}
  for (const type of (process as unknown as { getActiveResourcesInfo?: () => string[] }).getActiveResourcesInfo?.() || []) {
    out[type] = (out[type] || 0) + 1
  }
  return out
}

/* 打桩常见副作用 API，记录 import 求值期是否触碰；同时比对活跃 handle 增量；注意：ESM named import 在实例化时绑定，运行时 patch 对象抓不到那种写法 ——；handle 差是对这条漏网的兜底（fs 写会留下 FSReqCallback / FileHandle） */
async function probeSideEffects(fn: () => Promise<void>, allow: Set<string> = new Set()): Promise<string[]> {
  const hits = new Set<string>()
  const saved: Array<() => void> = []
  const patch = (obj: Record<string, any>, key: string): void => {
    const orig = obj[key]
    if (typeof orig !== 'function') return
    obj[key] = (...args: any[]) => { if (!allow.has(key)) hits.add(key); return orig.apply(obj, args) }
    saved.push(() => { obj[key] = orig })
  }
  const g = globalThis as unknown as Record<string, any>
  for (const key of ['setTimeout', 'setInterval', 'setImmediate', 'fetch']) patch(g, key)
  const fsWrites = ['writeFile', 'writeFileSync', 'appendFile', 'appendFileSync', 'mkdir', 'mkdirSync',
    'rm', 'rmSync', 'unlink', 'unlinkSync', 'rename', 'renameSync', 'copyFile', 'copyFileSync', 'createWriteStream']
  for (const key of fsWrites) patch(fs as unknown as Record<string, any>, key)
  const promises = (fs as unknown as { promises?: Record<string, any> }).promises
  if (promises) for (const key of fsWrites) patch(promises, key)
  const before = activeSnapshot()
  try {
    await fn()
  } finally {
    for (const restore of saved.reverse()) restore()
    const after = activeSnapshot()
    for (const [type, count] of Object.entries(after)) {
      const delta = count - (before[type] || 0)
      if (delta > 0) hits.add(`${type}(handle+${delta})`)
    }
  }
  return [...hits]
}

/** 合法端口类型 = 宿主静态唯一源 ∪ Comfy 运行期注入源；校验器不复制第三份白名单。 */
function legalPortTypes(): Set<string> {
  const set = validPorts()
  for (const type of Object.keys(COMFY_PORT_FAMILIES)) set.add(type)
  return set
}

async function main(): Promise<number> {
  const dir = argDir()
  if (!dir || !fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    console.error('PACKAGE=RED 请传入节点包目录：npm run check:package -- <path>')
    return 1
  }
  // 内建 UI 源码目录（canvas-board/common/comfy/llm 等）：没有可安装包 manifest，但有 .vue 应用源码
  const vueFiles = collectVueSources(dir)
  if (vueFiles.length > 0 && !hasInstallableManifest(dir)) return checkUiSourceDir(dir, vueFiles)
  const contract = checkPackageContract(dir)
  for (const warning of contract.warnings) console.warn(`PACKAGE=WARN ${warning}`)
  if (!contract.ok) {
    for (const error of contract.errors) console.error(`PACKAGE=RED ${error}`)
    return 1
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as ShellPackageManifest
  const errors: string[] = []
  const warnings: string[] = []
  const entry = path.join(dir, manifest.entry || 'index.mjs')

  let frontend: { register?: unknown }
  let declaredSlotCount = 0
  let serverInvokeType = 'undefined'
  const frontendEffects = await probeSideEffects(async () => {
    frontend = await import(pathToFileURL(entry).href + `?t=${Date.now()}`) as { register?: unknown }
  })
  if (frontendEffects.length) errors.push(`模块求值期副作用：${frontendEffects.join(',')}`)
  if (typeof frontend!.register !== 'function') {
    errors.push('index.mjs 必须导出 register(ctx)')
  } else {
    const definitions: Array<{ type?: string; shape?: unknown; flags?: unknown; help?: unknown; inputs?: Record<string, { type?: string }>; outputs?: Record<string, { type?: string }>; widgets?: Record<string, unknown>; defaults?: Record<string, unknown>; execute?: unknown; subgraph?: Record<string, unknown> }> = []
    const tempWidgetWords = new Set<string>()
    // 声明层（09 票）：包在 register 期声明菜单槽位贡献与所需能力；闸在 register 跑完后统一核对。
    // 与运行时共读 checkDeclaredContributions 那一份判据 —— 闸里只收集、不注册（注册是运行时的事）。
    const declaredSlots: unknown[] = []
    const declaredCaps: unknown[] = []
    const declared: DeclaredContributions = { slots: declaredSlots, capabilities: declaredCaps }
    const ctx = {
      h: () => null,
      defineComponent: (value: unknown) => value,
      Vue: VueRuntime,
      manifest,
      log: console,
      assetUrl: (relative: string) => relative,
      // 与运行时 PackageContext 对齐：register 期引用 ctx.panels 不应在本闸里炸/误报
      panels: { sourceControl: () => null, editor: () => null },
      // contract-12 三开口桩：register 期包若取用 controls.menu/readFileText/dialog.promptMultiline 不应炸（本闸只查静态源码，不执行板行为）
      controls: { menu: () => null, text: () => null, select: () => null, number: () => null, toggle: () => null, textarea: () => null, search: () => null, color: () => null },
      readFileText: async () => null,
      readFileDataUrl: async () => null,
      files: { readText: async () => null, writeText: async () => ({ ok: true, path: '', bytes: 0 }) },
      dialog: { confirm: async () => false, prompt: async () => null, promptMultiline: async () => null },
      invoke: async () => null,
      storage: { get: async () => null, set: async () => {} },
      shared: { get: () => null, set: () => {}, on: () => () => {} },
      pickDirectory: async () => null,
      pickFiles: async () => null,
      logCenter: { append: () => null },
      registerNode: (definition: unknown) => {
        if (definition && typeof definition === 'object') {
          definitions.push(definition as { type?: string; inputs?: Record<string, { type?: string }>; outputs?: Record<string, { type?: string }> })
        }
      },
      registerWidget: (word: string, component: unknown, meta?: { title?: string }) => {
        const w = String(word)
        if (!w.startsWith(manifest.id + '.')) {
          errors.push(`registerWidget 的词必须带本包前缀（契约 R11）：${w}（应为 ${manifest.id}.<名>）`)
        }
        tempWidgetWords.add(w)
        return () => {}
      },
      registerSlot: (input: unknown) => { declaredSlots.push(input); return () => {} },
      declareCapability: (input: unknown) => { declaredCaps.push(input); return () => {} },
    }
    try {
      await (frontend!.register as (ctx: unknown) => void | Promise<void>)(ctx)
    } catch (error) {
      errors.push(`register(ctx) 执行失败：${error instanceof Error ? error.message : String(error)}`)
    }
    // 声明层闸（09 票第 1 步）：与运行时共读同一判据。越界槽位/能力格式错判红，
    // 官方未提供的能力（缺口）也判红并写明申请入口与状态 —— 缺能力不静默放过（09 票缺口反馈闭环）。
    for (const msg of contributionErrors(checkDeclaredContributions(manifest.id, declared))) errors.push(msg)
    declaredSlotCount = declaredSlots.length
    const legal = legalPortTypes()
    for (const def of definitions) {
      const label = String(def.type || '(未命名节点)')
      // 契约 §11 端口规则闸（P4 控件不当端口 / P6 输入口必须显式声明 required 布尔）：判据实现在
      // sys-check-port-rules.ts（单测直测同一份），检查器只调用不重写。
      for (const msg of portRuleErrors(def)) errors.push(msg)
      // R8 / DS-01（C05a 收口）：外观归壳 —— shape / flags / 端口坐标角度 / 裸色值一律判红
      for (const msg of appearanceDeclarationErrors(label, def)) errors.push(msg)
      // §8.2（contract-6 转程序检查）：canvas.icon 只准从壳图标目录选 key，未知 key 判红（运行时原本只告警一次）
      const canvas = (def as { canvas?: { icon?: unknown } }).canvas
      if (canvas && canvas.icon !== undefined) {
        const icon = String(canvas.icon || '').trim()
        if (icon && !catalogGlyph(icon).known) errors.push(`§8.2 ${label} 的 canvas.icon="${icon}" 不在壳图标目录 —— 只准选 key（清单见 PACKAGE-CONTRACT.md §8.2），不许自带 SVG 或写错 key`)
      }
      // R10（contract-3）：help 若声明必须是 1–2000 字符的非空字符串
      if (def.help !== undefined) {
        if (typeof def.help !== 'string' || def.help.length === 0) {
          errors.push(`help 必须是字符串且非空（契约 R10）：${label}.help`);
        } else if (def.help.length > 2000) {
          errors.push(`help 超过 2000 字符（契约 R10）：${label}.help`);
        }
      }
      // defaults 只允许写 widgets 里存在的键（写错键 ⇒ 默认值静默失效）。
      // contract-7 窄豁免：大面板模式（节点自带 renderBoard）的参数由板内控件承载、widgets 故意置空，
      // 此时 defaults 由板消费，不要求逐键出现在 widgets —— 不豁免则整个板族误报 79+23 条。
      const hasBoard = typeof (def as { renderBoard?: unknown }).renderBoard === 'function'
      const widgetKeys = new Set(Object.keys(def.widgets || {}))
      if (!hasBoard) {
        for (const key of Object.keys(def.defaults || {})) {
          if (!widgetKeys.has(key)) errors.push(`defaults 键不在 widgets 里：${label}.${key}`)
        }
      }
      // R11（contract-3）：widget 类型必须是词表里的词 —— 类型决定控件，壳统一渲染，包只声明类型词
      for (const [name, w] of Object.entries(def.widgets || {})) {
        const wtype = String((w as { type?: unknown } | null)?.type || '')
        if (!wtype) continue
        if (!uiTypeOf(wtype) && !tempWidgetWords.has(wtype)) {
          errors.push(`widget 类型未注册（契约 R11）：${label}.widgets.${name}=${wtype} —— 只能用官方词表，或用 registerWidget('${manifest.id}.<名>') 注册临时控件`);
        }
      }
      for (const [name, port] of Object.entries(def.inputs || {})) {
        const type = String(port?.type || '')
        if (type && !legal.has(type)) errors.push(`端口类型未注册：${label}.inputs.${name}=${type}`)
      }
      for (const [name, port] of Object.entries(def.outputs || {})) {
        const type = String(port?.type || '')
        if (type && !legal.has(type)) errors.push(`端口类型未注册：${label}.outputs.${name}=${type}`)
      }
      // 复合节点（契约 §9）：subgraph 与 execute/widgets/inputs/outputs 互斥，子图结构必须完整
      if (def.subgraph) {
        if (!Array.isArray(def.subgraph.nodes) || def.subgraph.nodes.length === 0) {
          errors.push(`复合节点 subgraph.nodes 必须是非空数组：${label}`)
        } else {
          for (const inner of def.subgraph.nodes) {
            if (!inner || typeof inner !== 'object' || !inner.type) {
              errors.push(`subgraph.nodes 里有一格内部节点缺 type：${label}`)
              continue
            }
            const innerType = String(inner.type)
            if (!manifest.types.includes(innerType)) {
              errors.push(`复合节点内部节点类型不在本包 manifest.types 里：${label} → ${innerType}（契约 §9 C3）`)
            }
          }
        }
        if (def.subgraph.inputs !== undefined && !Array.isArray(def.subgraph.inputs)) {
          errors.push(`复合节点 subgraph.inputs 须为数组：${label}`)
        }
        if (def.subgraph.outputs !== undefined && !Array.isArray(def.subgraph.outputs)) {
          errors.push(`复合节点 subgraph.outputs 须为数组：${label}`)
        }
        if (def.execute || def.widgets || def.inputs || def.outputs) {
          errors.push(`复合节点不能同时声明 execute/widgets/inputs/outputs（契约 §9 C4/C5）：${label}`)
        }
      }

      // 端口数红线（契约 §11 P1）：普通节点 inputs+outputs 超过 8 个判红；
      // 复合节点算 subgraph.inputs+outputs。Houdini 普通节点输入口基本 0–3 个，
      // 超过 8 个多半是“配置冒充端口”或“流水线冒充节点”，交付前拦下。
      const portCount = def.subgraph
        ? ((Array.isArray(def.subgraph.inputs) ? def.subgraph.inputs.length : 0) +
          (Array.isArray(def.subgraph.outputs) ? def.subgraph.outputs.length : 0))
        : ((def.inputs ? Object.keys(def.inputs).length : 0) +
          (def.outputs ? Object.keys(def.outputs).length : 0));
      if (portCount > 8) {
        errors.push(`节点端口过多（${label}）：共 ${portCount} 口，超过契约 §11 P1 的 8 口红线——把配置挪到 widgets，或拆成复合节点`);
      }
    }
    const registered = new Set(definitions.map((def) => String(def.type)))
    for (const type of manifest.types) if (!registered.has(type)) errors.push(`manifest.types 声明了未注册节点：${type}`)
  }

  if (manifest.server) {
    // contract-7 窄豁免：作者可在 server.mjs 显式写 `/* check:package-ok:unref-timer */` 声明
    // 求值期的 .unref() 诊断定时器是良性的（不阻止进程退出、无外部副作用）。未声明一律照常判红。
    const serverRaw = fs.readFileSync(path.join(dir, manifest.server!), 'utf8')
    const allowUnrefTimer = /check:package-ok:unref-timer/.test(serverRaw)
    const allow = allowUnrefTimer ? new Set(['setInterval', 'Timeout(handle+1)']) : new Set<string>()
    let backend: { executors?: Record<string, unknown>; invoke?: unknown; codeSpecs?: unknown } | undefined
    const backendEffects = await probeSideEffects(async () => {
      backend = await import(pathToFileURL(path.join(dir, manifest.server!)).href + `?t=${Date.now()}`) as { executors?: Record<string, unknown>; invoke?: unknown; codeSpecs?: unknown }
    }, allow).then((effects) => allowUnrefTimer ? effects.filter((e) => !e.includes('Timeout(handle+1)')) : effects)
    if (backendEffects.length) errors.push(`server.mjs 模块求值期副作用：${backendEffects.join(',')}`)
    serverInvokeType = typeof backend?.invoke
    // 契约 §9 B4：server.mjs 用了 fetchJson，就必须登记 network.fetch；没登记，运行时 fetchJson 直接抛错，节点“连不上”
    const serverSource = stripComments(fs.readFileSync(path.join(dir, manifest.server!), 'utf8'))
    const permissions = Array.isArray(manifest.permissions) ? manifest.permissions.map(String) : []
    for (const msg of serverNetworkPermissionErrors(serverSource, permissions)) errors.push(msg)
    if (!backend!.executors || typeof backend!.executors !== 'object' || Array.isArray(backend!.executors)) {
      errors.push('server.mjs 必须导出 executors 对象')
    } else {
      for (const [type, executor] of Object.entries(backend!.executors)) {
        if (!manifest.types.includes(type)) errors.push(`server.mjs 执行器类型未在 manifest.types 声明：${type}`)
        if (typeof executor !== 'function') errors.push(`server.mjs executors.${type} 必须是函数`)
      }
    }
    if (backend!.codeSpecs !== undefined) {
      const codeSpecs = backend!.codeSpecs as Record<string, unknown> | null
      if (!codeSpecs || typeof codeSpecs !== 'object' || Array.isArray(codeSpecs)) {
        errors.push('server.mjs codeSpecs 必须是以类型名为键的对象')
      } else {
        for (const [type, spec] of Object.entries(codeSpecs)) {
          if (!manifest.types.includes(type)) errors.push(`server.mjs codeSpecs 类型未在 manifest.types 声明：${type}`)
          const check = validateNodeCodeSpec(spec)
          if (!check.ok) errors.push(`server.mjs codeSpecs.${type} 非法：${check.issues.join(', ')}`)
        }
      }
    }
  }
  // 菜单动作的执行口契约：声明了动作就必须有 server.mjs + 函数 invoke，否则真点击必 404
  for (const msg of invokeExportErrors({ slotCount: declaredSlotCount, hasServer: !!manifest.server, invokeType: serverInvokeType })) errors.push(msg)
  if (errors.length) {
    for (const error of errors) console.error(`PACKAGE=RED ${error}`)
    return 1
  }
  for (const warning of warnings) console.warn(`PACKAGE=WARN ${warning}`)
  console.log(`PACKAGE=OK id=${manifest.id} version=${manifest.version} types=${manifest.types.length} 型 workflows=${contract.workflows.length} 张（包 ${(contract.bytes / 1024).toFixed(1)} KB）`)
  return 0
}

process.exit(await main())
