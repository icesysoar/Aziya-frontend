// sys-shell-code-specs.ts — 后端接入节点包自带的 NodeCodeSpec（定义随包，执行内核归壳）
// 包在 server.mjs 导出 codeSpecs = { 类型: NodeCodeSpec }；这里按 manifest.types 与校验器收编，
// 再以壳的原子内核挂进执行器表 —— 后端预检/机器面与画布读同一份定义、跑同一颗内核。
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { validateNodeCodeSpec, type NodeCodeSpec } from './node-code-spec.ts'
import { executeCodeSpecKernel } from './core-execution-engine.ts'
import { EXECUTOR_MAP } from '../node-packages/executor-loader.ts'

export interface ShellCodeSpecsLoadResult {
  codeSpecs: Record<string, NodeCodeSpec>
  failed: Array<{ slug: string; error: string }>
}

/** 从已装载后端入口的包读取 server.mjs 的 codeSpecs 声明：键须在 manifest.types 内、spec 须通过壳校验 */
export async function loadShellPackageCodeSpecs(root: string, loadedSlugs: string[]): Promise<ShellCodeSpecsLoadResult> {
  const codeSpecs: Record<string, NodeCodeSpec> = {}
  const failed: Array<{ slug: string; error: string }> = []
  for (const slug of loadedSlugs) {
    const dir = path.join(root, slug)
    let manifest: { types?: unknown; server?: unknown }
    try {
      manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { types?: unknown; server?: unknown }
    } catch (error) {
      failed.push({ slug, error: `package.json 读取失败：${error instanceof Error ? error.message : String(error)}` })
      continue
    }
    if (manifest?.server !== 'server.mjs') continue
    let mod: { codeSpecs?: unknown }
    try {
      mod = await import(pathToFileURL(path.join(dir, 'server.mjs')).href) as { codeSpecs?: unknown }
    } catch (error) {
      failed.push({ slug, error: `server.mjs 导入失败：${error instanceof Error ? error.message : String(error)}` })
      continue
    }
    if (mod.codeSpecs === undefined) continue
    if (!mod.codeSpecs || typeof mod.codeSpecs !== 'object' || Array.isArray(mod.codeSpecs)) {
      failed.push({ slug, error: 'codeSpecs 必须是以类型名为键的对象' })
      continue
    }
    const declared = new Set(Array.isArray(manifest.types) ? manifest.types.map(String) : [])
    for (const [type, spec] of Object.entries(mod.codeSpecs as Record<string, unknown>)) {
      if (!declared.has(type)) {
        failed.push({ slug, error: `codeSpecs 类型 ${type} 未在 manifest.types 声明` })
        continue
      }
      const check = validateNodeCodeSpec(spec)
      if (!check.ok) {
        failed.push({ slug, error: `codeSpecs.${type} 非法：${check.issues.join(', ')}` })
        continue
      }
      if (codeSpecs[type] || EXECUTOR_MAP[type]) {
        failed.push({ slug, error: `节点类型 ${type} 已有执行声明（同一事实两处说法）` })
        continue
      }
      codeSpecs[type] = spec as NodeCodeSpec
    }
  }
  return { codeSpecs, failed }
}

/** 把包 codeSpecs 挂进后端执行器表：壳原子内核执行，节点端口值/widget 值仍按引擎两路分开 */
export function installShellCodeSpecExecutors(codeSpecs: Record<string, NodeCodeSpec>): () => void {
  const installed: string[] = []
  for (const [type, spec] of Object.entries(codeSpecs)) {
    if (EXECUTOR_MAP[type]) throw new Error(`节点类型 ${type} 已有执行器，不能再挂 codeSpec 执行器`)
    EXECUTOR_MAP[type] = ((node: unknown, merged: Record<string, unknown>, ctx: Record<string, unknown>) => {
      const data = (node as { data?: { widgetValues?: Record<string, unknown> } } | undefined)?.data
      const widgetKeys = new Set<string>(Array.isArray(spec.shell?.parmInterface?.order) ? spec.shell.parmInterface.order.map(String) : [])
      for (const key of Object.keys(data?.widgetValues || {})) widgetKeys.add(key)
      const widgets: Record<string, unknown> = {}
      const inputs: Record<string, unknown> = {}
      for (const [key, value] of Object.entries(merged || {})) {
        if (widgetKeys.has(key)) widgets[key] = value
        else inputs[key] = value
      }
      return executeCodeSpecKernel(spec, node, inputs, widgets, ctx)
    }) as unknown as (typeof EXECUTOR_MAP)[string]
    installed.push(type)
  }
  return () => {
    for (const type of installed) delete EXECUTOR_MAP[type]
  }
}
