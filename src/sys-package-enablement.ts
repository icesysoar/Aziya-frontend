/**
 * package-enablement.ts — 节点包「禁用集」= 跨刷新的卸载（持久化真相源）。
 * 池是内存态，刷新会重跑 bundle，光 unload 做不到「卸载后不回来」；本模块记「这个包不要了」，装载器 define 但不 load。
 * 仍要 define：跳过会让 inject 判未登记、slug↔id 反查失效、包从面板彻底消失（看不见也装不回来）。
 * 禁用集照 lib/skills 移除集存 data/ui-state.json（LS 只是离线兜底）；隐形节点类型表仅内存、由装载器重算。
 * 叶子模块：不 import Vue/注册表，Node 无 localStorage 时退化为内存集。
 */
import { pushUiStateKey } from './ui-state.ts'
/** LS/盘 镜像键 (= ui-state 白名单条目)。值为包 id 的 JSON 数组) */
import { nodeAllowlist } from './core-runtime-data.ts'
export const NODE_PACKAGES_DISABLED_KEY = 'alpha_node_packages_disabled'

/**
 * 每次现读存储、不在模块初始化期缓存: main.ts 的 `await hydrateUiState()` 发生在 import 求值
 * 之后 (见 main.ts:140), 若在 import 期读一次就会拿到水合前的旧值 —— 禁用集恰好失效。
 * 无 localStorage 时退化到 _memory (LS 缺失 ≠ 数据缺失, 单测/SSR 同一路语义)。
 */
const _memory = new Set<string>()

function readFromStore(): Set<string> {
  if (typeof localStorage === 'undefined') return new Set(_memory)
  try {
    const raw = localStorage.getItem(NODE_PACKAGES_DISABLED_KEY)
    const arr = raw ? (JSON.parse(raw) as unknown) : []
    return new Set(Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string' && !!x) : [])
  } catch {
    return new Set()
  }
}

function writeToStore(set: Set<string>): void {
  const arr = [...set]
  _memory.clear()
  for (const x of arr) _memory.add(x) // 无 LS 环境即真相源; 有 LS 时同步留一份内存镜像
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(NODE_PACKAGES_DISABLED_KEY, JSON.stringify(arr))
    pushUiStateKey(NODE_PACKAGES_DISABLED_KEY) // 600ms 防抖上盘 (data/ui-state.json)
  } catch {
    /* 隐私模式：内存镜像已生效即可 */
  }
}

/** 当前禁用集 (装载期逐包查询即走此口，故它是水合后的实时视图) */
export function disabledIds(): string[] {
  return [...readFromStore()].sort()
}

/** 某包 id 是否被禁用 (装载器过滤入口) */
/** 白名单外 = 视同禁用。装载器只认 isDisabled 这一个入口 ⇒ 闸加在这里，面板那格「已装载」才会真跟着掉 */
function pkgAllowed(id: string): boolean {
  const allow = nodeAllowlist()
  if (allow === null) return true
  if (!allow.length) return false
  const key = String(id)
  return allow.some((a) => a === key || a.startsWith(key + '/') || key.startsWith(a + '/'))
}

export function isDisabled(id: string): boolean {
  return readFromStore().has(String(id)) || !pkgAllowed(String(id))
}

/**
 * 置/清某包的禁用标记。幂等：值未变也照样回写 (供调用方拿统一返回形状)。
 * @returns 变更后该包是否处于禁用态
 */
export function setDisabled(id: string, on: boolean): boolean {
  const key = String(id)
  if (!key) return false
  const set = readFromStore()
  if (on) set.add(key)
  else set.delete(key)
  writeToStore(set)
  return set.has(key)
}

/** 清空禁用集 (面板「全部恢复」/单测复位用) */
export function clearDisabled(): void {
  writeToStore(new Set())
}

/**
 * 剪掉「已经没有对应包」的禁用 id（自愈），返回被剪掉的 id。
 * 为什么要剪：包被删掉后它的 id 会永远躺在禁用集里 —— 实测 `data/ui-state.json` 与 LS 里
 * 存着 `primitives:text/popup/divider/icon/button` 五个**目录与注册表都不存在**的 id。
 * 宪法 §1.4「删掉它 = 它的一切随之消失」不允许这种鬼影：它既不能恢复也无从解释。
 * `keep` 由调用方（装载器，认识全部已 define 的包 id）给 —— 本模块是叶子，
 * 不去 import 注册表，也不另立第二份清单（§0 硬规则 2）。
 */
export function pruneDisabled(keep: (id: string) => boolean): string[] {
  const cur = readFromStore()
  const dropped = [...cur].filter((id) => !keep(id))
  if (!dropped.length) return []
  writeToStore(new Set([...cur].filter(keep)))
  return dropped.sort()
}

// ─── 隐形节点类型表 (派生态: 未装载的包 ⇒ 它的节点在界面上不存在) ───────────
// 写入方唯一 = src/node-packages/index.ts 的 syncHiddenNodeTypes()；读入方 = 节点库剪枝
// (node-registry) 与画布可见性 (CanvasPanel)。两处各自读一份，才不会各写一套判定而漂移。

let _hiddenTypes = new Set<string>()

/** 全量覆盖隐形类型表 (由装载器在每次池变化后重算推入) */
export function setHiddenNodeTypes(types: string[]): void {
  _hiddenTypes = new Set(types.filter((t) => typeof t === 'string' && !!t))
}

/** 某节点类型是否因所属包未装载而应隐形 */
export function isHiddenNodeType(type: string): boolean {
  return _hiddenTypes.has(String(type))
}

/** 当前隐形类型表 (只读快照; 画布逐节点判定用集合，面板/诊断列名字用这个) */
export function hiddenNodeTypes(): string[] {
  return [..._hiddenTypes].sort()
}
