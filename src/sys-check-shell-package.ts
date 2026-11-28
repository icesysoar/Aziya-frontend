import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { checkShellPackageManifest, type ShellPackageManifest } from './shell-package-manifest.ts'
import { PACKAGE_FILE_EXTS } from './sys-package-protocol.ts'
import { validPorts } from './node-def-schema.ts'
import { COMFY_PORT_FAMILIES } from './node-port-family-comfy.ts'

const MAX_PACKAGE_BYTES = 50 * 1024 * 1024

function argDir(): string {
  const flag = process.argv.find((arg) => arg.startsWith('--dir='))
  return path.resolve(flag ? flag.slice(6) : process.argv[2] || '')
}

function activeSnapshot(): Record<string, number> {
  const out: Record<string, number> = {}
  for (const type of (process as unknown as { getActiveResourcesInfo?: () => string[] }).getActiveResourcesInfo?.() || []) {
    out[type] = (out[type] || 0) + 1
  }
  return out
}

/** 打桩常见副作用 API，记录 import 求值期是否触碰；同时比对活跃 handle 增量。
 *  注意：ESM named import 在实例化时绑定，运行时 patch 对象抓不到那种写法 ——
 *  handle 差是对这条漏网的兜底（fs 写会留下 FSReqCallback / FileHandle）。 */
async function probeSideEffects(fn: () => Promise<void>): Promise<string[]> {
  const hits = new Set<string>()
  const saved: Array<() => void> = []
  const patch = (obj: Record<string, any>, key: string): void => {
    const orig = obj[key]
    if (typeof orig !== 'function') return
    obj[key] = (...args: any[]) => { hits.add(key); return orig.apply(obj, args) }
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

function packageBytes(dir: string): number {
  let total = 0
  const walk = (current: string): void => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name)
      if (entry.isDirectory()) walk(file)
      else if (entry.isFile()) total += fs.statSync(file).size
    }
  }
  walk(dir)
  return total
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
  const errors: string[] = []
  const manifestFile = path.join(dir, 'package.json')
  if (!fs.existsSync(manifestFile)) {
    console.error('PACKAGE=RED 缺 package.json')
    return 1
  }
  let manifest: ShellPackageManifest
  try {
    manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8')) as ShellPackageManifest
  } catch (error) {
    console.error(`PACKAGE=RED package.json 不是合法 JSON：${error instanceof Error ? error.message : String(error)}`)
    return 1
  }
  errors.push(...checkShellPackageManifest(manifest))
  if (manifest.id !== path.basename(dir)) errors.push(`目录名 ${path.basename(dir)} 与 manifest.id ${manifest.id} 不一致`)
  const entry = path.join(dir, manifest.entry || 'index.mjs')
  if (!fs.existsSync(entry)) errors.push('缺 index.mjs')
  if (manifest.server && !fs.existsSync(path.join(dir, manifest.server))) errors.push('manifest 声明了 server.mjs，但文件不存在')
  const assets = path.join(dir, 'assets')
  if (fs.existsSync(assets)) {
    const walk = (current: string): void => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const file = path.join(current, entry.name)
        if (entry.isSymbolicLink()) errors.push(`assets 不允许符号链接：${path.relative(dir, file)}`)
        else if (entry.isDirectory()) walk(file)
        else if (!PACKAGE_FILE_EXTS.includes(path.extname(entry.name).toLowerCase())) errors.push(`assets 文件类型不支持：${path.relative(dir, file)}`)
      }
    }
    walk(assets)
  }
  if (errors.length) {
    for (const error of errors) console.error(`PACKAGE=RED ${error}`)
    return 1
  }

  const bytes = packageBytes(dir)
  if (bytes > MAX_PACKAGE_BYTES) {
    console.error(`PACKAGE=RED 包体积 ${(bytes / 1048576).toFixed(1)}MB 超过 50MB 上限`)
    return 1
  }

  let frontend: { register?: unknown }
  const frontendEffects = await probeSideEffects(async () => {
    frontend = await import(pathToFileURL(entry).href + `?t=${Date.now()}`) as { register?: unknown }
  })
  if (frontendEffects.length) errors.push(`模块求值期副作用：${frontendEffects.join(',')}`)
  if (typeof frontend!.register !== 'function') {
    errors.push('index.mjs 必须导出 register(ctx)')
  } else {
    const definitions: Array<{ type?: string; inputs?: Record<string, { type?: string }>; outputs?: Record<string, { type?: string }> }> = []
    const ctx = {
      h: () => null,
      defineComponent: (value: unknown) => value,
      manifest,
      log: console,
      assetUrl: (relative: string) => relative,
      registerNode: (definition: unknown) => {
        if (definition && typeof definition === 'object') {
          definitions.push(definition as { type?: string; inputs?: Record<string, { type?: string }>; outputs?: Record<string, { type?: string }> })
        }
      },
    }
    try {
      await (frontend!.register as (ctx: unknown) => void | Promise<void>)(ctx)
    } catch (error) {
      errors.push(`register(ctx) 执行失败：${error instanceof Error ? error.message : String(error)}`)
    }
    const legal = legalPortTypes()
    for (const def of definitions) {
      const label = String(def.type || '(未命名节点)')
      for (const [name, port] of Object.entries(def.inputs || {})) {
        const type = String(port?.type || '')
        if (type && !legal.has(type)) errors.push(`端口类型未注册：${label}.inputs.${name}=${type}`)
      }
      for (const [name, port] of Object.entries(def.outputs || {})) {
        const type = String(port?.type || '')
        if (type && !legal.has(type)) errors.push(`端口类型未注册：${label}.outputs.${name}=${type}`)
      }
    }
    const registered = new Set(definitions.map((def) => String(def.type)))
    for (const type of manifest.types) if (!registered.has(type)) errors.push(`manifest.types 声明了未注册节点：${type}`)
  }
  if (manifest.server) {
    let backend: { executors?: Record<string, unknown> }
    const backendEffects = await probeSideEffects(async () => {
      backend = await import(pathToFileURL(path.join(dir, manifest.server!)).href + `?t=${Date.now()}`) as { executors?: Record<string, unknown> }
    })
    if (backendEffects.length) errors.push(`server.mjs 模块求值期副作用：${backendEffects.join(',')}`)
    if (!backend!.executors || typeof backend!.executors !== 'object' || Array.isArray(backend!.executors)) {
      errors.push('server.mjs 必须导出 executors 对象')
    } else {
      for (const [type, executor] of Object.entries(backend!.executors)) {
        if (!manifest.types.includes(type)) errors.push(`server.mjs 执行器类型未在 manifest.types 声明：${type}`)
        if (typeof executor !== 'function') errors.push(`server.mjs executors.${type} 必须是函数`)
      }
    }
  }
  if (errors.length) {
    for (const error of errors) console.error(`PACKAGE=RED ${error}`)
    return 1
  }
  console.log(`PACKAGE=OK id=${manifest.id} version=${manifest.version} types=${manifest.types.join(',')}`)
  return 0
}

process.exit(await main())
