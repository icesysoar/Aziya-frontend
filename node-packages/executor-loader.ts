/**
 * index.mjs — 执行器 glob 装配（nodes-17）
 * ============================================================================
 * 取代 mock-server.ts 手写 NODE_EXEC 字典（nodes-17：消灭「定义与执行器相距
 * 两千行靠字符串配对」）。
 *
 * 约定（对标 plan-node-app-unification §2.5 L8）：
 *  - 每个节点类型一个自包含包目录 `nodes/<slug>/executor.ts`
 *  - 每个 executor.ts 必须声明：
 *      export const runtime   // 'node' | 'browser' | 'electron-main' | 'comfyui'
 *      export const requires  // 能力声明，如 ['llm'] —— 由引擎适配器经 ctx.abilities 提供
 *      export const type      // 节点类型名（缺省用目录名）
 *      export default         // (node, inputs, ctx) => Record<portName, value>
 *  - 装配为轻量 fail-fast：缺 runtime/requires/默认执行器 / 类型重复 → 直接抛错，
 *    保证「删一个目录即少一个执行器、零手写字典」的可机测语义。
 * ============================================================================
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { guardExecutor } from './takeover/core/takeover-permissions.ts'
import type { NodeExecutor } from './executor-types'

const __dirname = pathMod.dirname(fileURLToPath(import.meta.url))

function listExecutorDirNames() {
  // （市场检测标志 + 系统默认工作流）即识别为节点包，其下 `nodes/<节点>/` 各为一格
  // （node.json 契约 + index.ts 装配口 + Board.vue 应用状态 + executor.ts 执行语义）。
  // 旧的 175 个 aziya 单层包已被此判据天然屏蔽（它们没有 workflow.json）——
  // 「空壳不预置任何节点」的裁定不变：现在唯一能进表的是我们自己的工作流包。
  // 返回值是相对 node-packages/ 的目录路径（新格式含 `/nodes/` 两级），
  // 下方 readNodePermissions / buildAlphaNodes / buildExecutorMap 全部按
  // pathMod.join(__dirname, dir, 'node.json') 取件，嵌套路径天然兼容。
  const out: string[] = []
  let tops: fs.Dirent[] = []
  try {
    tops = fs.readdirSync(__dirname, { withFileTypes: true }).filter((e) => e.isDirectory())
  } catch {
    return []
  }
  for (const top of tops) {
    const pkgRoot = pathMod.join(__dirname, top.name)
    if (!fs.existsSync(pathMod.join(pkgRoot, 'workflow.json'))) continue
    const nodesDir = pathMod.join(pkgRoot, 'nodes')
    if (!fs.existsSync(nodesDir)) continue
    for (const n of fs.readdirSync(nodesDir, { withFileTypes: true })) {
      if (!n.isDirectory()) continue
      if (!fs.existsSync(pathMod.join(nodesDir, n.name, 'node.json'))) continue
      out.push(`${top.name}/nodes/${n.name}`)
    }
  }
  return out.sort()
}

/** 目录 → 该目录装配出的节点类型名（家族包一个目录多型；审计展示用） */
export const EXECUTOR_DIRS_OF_TYPES: Record<string, string[]> = {}

/**
 * 「参数持有块」名单 —— 由包自己在 `executor.ts` 里用 `export const passthroughTypes` 声明。
 *
 * 为什么要有这份名单：蓝图族里大量类型是**喂给主执行节点的参数块**（模型选择、采样器参数、
 * 参考图/视频、保存路径），它们没有任何后端语义，浏览器侧同样没有 executor，
 * 由引擎 `_passthrough` 透传。此前通用运行面只能整图判「不可跑」，因为它的 map 里
 * 连 `_passthrough` 都没有 —— 那些节点真跑起来会在 `await executor(...)` 处炸。
 * 有了声明源就能同时做到：① 机器面补齐同一只透传口（人机同行为，§1.6）；
 * ② 能力面把「声明过的块」算作可满足，而**没声明也没执行器的类型照旧算缺**
 * （打错字的类型不会被悄悄放过）。
 */
export const PASSTHROUGH_TYPES = new Set<string>()

/**
 * 壳内置的遗留透传类型（2026-12-19）。
 * 这 5 类来自 `~/.aziya/workflows/chat.json`（旧聊天工作流）：`comfyui-nodes` / `krea2r`
 * 两个节点包早已从前端仓移除（见 `node-packages/comfy/core/comfy-import-types.ts` 空桩注释），
 * 装机 `resources/node-packages/` 下也没有它们的 executor.ts ⇒ 后端能力面 `capabilities()`
 * 把这张图判「缺执行器 ⇒ 不可跑」，点运行报未实现。它们没有后端语义，浏览器侧也按透传处理，
 * 故由壳在此集中声明为「参数持有块」，让预检不再误报。
 * 与包自声明的区别：这里声明的是**包已删除、只剩旧图引用**的遗留类型，归属壳而非任何现存包。
 * 真要复活 comfy/krea 时，把对应类型从这份常量删掉、改由该包的 executor.ts 声明（同一事实一处）。
 */
const LEGACY_PASSTHROUGH_TYPES = [
  'comfyui-nodes/load-image',
  'comfyui-nodes/te-text-display',
  'krea2r/QwenTE_ImageInfer',
  'krea2r/QwenTE_ModelLoader',
  'krea2r/TE_prompt_text',
] as const
for (const t of LEGACY_PASSTHROUGH_TYPES) PASSTHROUGH_TYPES.add(t)

async function buildExecutorMap() {
  const map: Record<string, NodeExecutor> = {}
  // 跨包声明去重 —— 两个包声明同一个 passthrough 类型 = 同一事实两处说法，
  const declaredPassthrough = new Set<string>()
  for (const dir of listExecutorDirNames()) {
    const file = pathMod.join(__dirname, dir, 'executor.ts')
    if (!fs.existsSync(file)) continue
    // file:// URL 需先解百分号编码再交给 import(): Vite/Vitest 侧按解码后的真实路径解析模块
    // (项目目录含中文时 pathToFileURL 会编码, 直接 import 报 "Failed to load url"),
    // Node 侧 new URL() 会自行把非 ASCII 重新编码回百分号, 两边同一写法皆可。
    const mod = await import(decodeURI(pathToFileURL(file).href))
    if (!mod.runtime) throw new Error(`nodes/${dir}: 缺 runtime 声明`)
    if (!Array.isArray(mod.requires)) throw new Error(`nodes/${dir}: 缺 requires 声明`)
    const granted = readNodePermissions(dir)
    // 三种形状：**单型包** `export const type + default`；
    // **家族包（蓝图族 = 一文件夹多型）** `export const executors: { [type]: fn }`；
    // **纯 UI 面板声明包**：只导非空 `passthroughTypes`、无任何执行器 ——
    // 这块牌子就是面板的机器面自证（方案②）：能力面据此把面板类型算作可满足、
    // 不再报「缺执行器」，机器面整图跑按透传处理；面板零端口，node.json 契约无从写起，
    // R3 同轮豁免该形状（豁免只认「无任何真执行器」——面板包长出执行器就必须补契约）。
    // 家族包不能再拆成 9 个目录（§1.4 一实体一位置：一族节点同住一个文件夹），
    // 而 §2.7 的「零登记即自动可达」要求后端执行器也只能由包自己声明 ——
    // 于是装配口必须认得这张表，而不是让宿主为每个族硬写一行（wq 族那样的宿主特例已有账）。
    const hasSingle = typeof mod.default === 'function'
    const family = mod.executors && typeof mod.executors === 'object' ? mod.executors as Record<string, unknown> : null
    const passthroughOnly = !hasSingle && !family && Array.isArray(mod.passthroughTypes)
      && (mod.passthroughTypes as unknown[]).length > 0
    if (!hasSingle && !family && !passthroughOnly) {
      throw new Error(`nodes/${dir}: 缺默认执行器（单型导 default，家族包导 executors 表；纯 UI 面板包导非空 passthroughTypes 自我声明）`)
    }
    if (hasSingle) {
      const type = mod.type || dir
      if (map[type]) throw new Error(`nodes: 节点类型 '${type}' 重复装配 (${dir} 与既有冲突)`)
      map[type] = wrapExecutorWithGuard(type, mod.requires, granted, mod.default)
      ;(EXECUTOR_DIRS_OF_TYPES[dir] ||= []).push(type)
    }
    if (family) {
      for (const [t, fn] of Object.entries(family)) {
        if (typeof fn !== 'function') throw new Error(`nodes/${dir}: executors['${t}'] 不是函数`)
        if (map[t]) throw new Error(`nodes: 节点类型 '${t}' 重复装配 (${dir} 与既有冲突)`)
        map[t] = wrapExecutorWithGuard(t, mod.requires, granted, fn as NodeExecutor)
        ;(EXECUTOR_DIRS_OF_TYPES[dir] ||= []).push(t)
      }
    }
    if (mod.passthroughTypes !== undefined) {
      if (!Array.isArray(mod.passthroughTypes) || mod.passthroughTypes.some((t: unknown) => typeof t !== 'string' || !t)) {
        throw new Error(`nodes/${dir}: passthroughTypes 必须是非空字符串数组（声明本包的「参数持有块」类型名）`)
      }
      for (const t of mod.passthroughTypes as string[]) {
        if (map[t]) throw new Error(`nodes/${dir}: '${t}' 既有执行器又被声明为 passthroughTypes（同一事实两处说法）`)
        if (declaredPassthrough.has(t)) throw new Error(`nodes/${dir}: '${t}' 被第二个包声明为 passthroughTypes（同一事实两处说法；要挪归属请先删旧声明）`)
        declaredPassthrough.add(t)
        PASSTHROUGH_TYPES.add(t)
      }
    }
  }
  return map
}

/**
 * nodes-61: 用 guardExecutor 包裹执行器，使 EXECUTOR_MAP 真实执行路径带权限拦截。
 * required（executor.requires 数组）须被 granted（node.json.permissions）全部包含，否则抛 permission_denied。
 * 抽成独立函数便于单测（无需依赖整张 EXECUTOR_MAP 单例）。
 */
export function wrapExecutorWithGuard(
  type: string,
  requires: string[],
  grantedPermissions: string[],
  fn: NodeExecutor
): NodeExecutor {
  return guardExecutor({ required: requires, grantedPermissions, nodeId: type, fn }) as NodeExecutor
}

/** 读取节点目录 node.json 的 permissions 字段作为该节点的授权集（缺省 []） */
function readNodePermissions(dir: string): string[] {
  const jf = pathMod.join(__dirname, dir, 'node.json')
  if (!fs.existsSync(jf)) return []
  try {
    const def = JSON.parse(fs.readFileSync(jf, 'utf8'))
    return Array.isArray(def?.permissions) ? def.permissions : []
  } catch {
    return []
  }
}

/** 后端执行器装配结果：`{ [nodeType]: (node, inputs, ctx) => outputs }` */
export const EXECUTOR_MAP = await buildExecutorMap()

// ─── nodes-16: 定义单一真相源 —— 后端 alphaNodes 由 node.json 生成，消灭手写字典 ───
function buildAlphaNodes() {
  const nodes: Record<string, unknown> = {}
  for (const dir of listExecutorDirNames()) {
    const jf = pathMod.join(__dirname, dir, 'node.json')
    if (!fs.existsSync(jf)) continue
    const parsed = JSON.parse(fs.readFileSync(jf, 'utf8'))
    // 家族包一个文件多契约（数组）；单型包仍是单个对象
    for (const def of (Array.isArray(parsed) ? parsed : [parsed])) {
      const key = def && def.name ? def.name : dir
      if (nodes[key]) throw new Error(`nodes/${dir}: 节点类型 '${key}' 定义重复 (node.json)`)
      nodes[key] = def
    }
  }
  return nodes
}

/** 后端节点定义（/object_info 数据源）：`{ [nodeType]: nodeDef }`，全部由 node.json 装配 (nodes-16) */
export const ALPHA_NODES = buildAlphaNodes()

/** 已装配的节点定义数量 */
export const ALPHA_NODES_COUNT = Object.keys(ALPHA_NODES).length

/** 已装配的执行器数量（供测试/状态展示） */
export const EXECUTOR_COUNT = Object.keys(EXECUTOR_MAP).length

/** 查询某节点类型的执行器（未装配返回 null，由引擎兜底透传） */
export const getNodeExecutor = (type: string): NodeExecutor | null => EXECUTOR_MAP[type] || null

/** 罗列已装配的执行器（type(s) + 目录名），供审计展示 */
export function listExecutors() {
  return listExecutorDirNames()
    .filter((d) => fs.existsSync(pathMod.join(__dirname, d, 'executor.ts')))
    .map((d) => {
      const types = EXECUTOR_DIRS_OF_TYPES[d] || []
      // type 字段保留 = 旧单型消费方的口径（一个目录一个型时两者等价）
      return { slug: d, type: types.length === 1 ? types[0] : d, types }
    })
}