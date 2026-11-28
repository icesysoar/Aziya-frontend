/**
 * node-provenance.ts —— 「这颗节点是从哪只包来的」这一格（）。
 * 为什么要单独一叶：可见性过去只剪「未装载的包贡献的类型」，而后端 `/object_info` 那 196 颗里
 * 有一百多颗**不属于任何包**（`auto.*` 63、`comfyui-*` 12、裸名一批）⇒ 它们永远剪不到，
 * 于是出现「节点包 0 / 节点库 197」这种对不上账的读数。这一叶把无出处的按 `category` 折成
 * **兜底包**，让每一颗节点都有包可归 —— 之后「关掉包 ⇒ 节点消失」「没有包 ⇒ 没有节点」才成立。
 * 纯函数 + 一张模块态表（与 package-enablement 的 setHiddenNodeTypes 同一形状，可单测）。
 */

/** 兜底包的 id 前缀 —— 与真包（slug）区分开，面板与禁用集都按这一档认 */
export const BACKEND_PKG_PREFIX = 'backend:'

export interface BackendPackage {
  id: string
  /** 屏上那一行显示的名字（就是节点库现在那个分类词） */
  title: string
  /** 这一枚兜底包接住的节点类型 */
  types: string[]
}

let _backendPackages: BackendPackage[] = []

/** 分类词 → 稳定的包 id（中文原样留着，界面与账上同一份措辞，不另造英文键） */
function packageIdForCategory(category: string): string {
  const c = String(category || '').trim() || '未分类'
  return BACKEND_PKG_PREFIX + c
}

/**
 * 给一张定义表与「所有包声明过的类型」并集，算出兜底包清单。
 * 只吃 `category` 这一维（节点库那几组「自动化 / AGENT / COMFYUI 官方节点」就是它），
 * 不新造一层分组数据 —— 与用户 2026-10-14「不需要专门创建新类型，直接在已有字段里配」同一口径。
 */
export function computeBackendPackages(
  defs: Record<string, { category?: unknown }> | null | undefined,
  declaredTypes: Iterable<string>,
): BackendPackage[] {
  if (!defs || typeof defs !== 'object') return []
  const declared = new Set<string>([...declaredTypes].map((t) => String(t)))
  const byId = new Map<string, BackendPackage>()
  for (const type of Object.keys(defs)) {
    if (declared.has(type)) continue
    const title = String(defs[type]?.category || '').trim() || '未分类'
    const id = packageIdForCategory(title)
    if (!byId.has(id)) byId.set(id, { id, title, types: [] })
    byId.get(id)!.types.push(type)
  }
  return [...byId.values()]
    .map((p) => ({ ...p, types: p.types.sort() }))
    .sort((a, b) => a.title.localeCompare(b.title))
}

/** 装载链每次拉到定义表后写这一格（唯一写点） */
export function setBackendPackages(list: BackendPackage[]): void {
  _backendPackages = Array.isArray(list) ? list : []
}

export function backendPackages(): BackendPackage[] {
  return _backendPackages
}

/** 被禁用的兜底包 ⇒ 它们那些类型要进隐形表（与「未装载的包」同一条口，不另建第二套剪枝） */
export function hiddenTypesOfDisabledBackend(isDisabled: (id: string) => boolean): string[] {
  const out: string[] = []
  for (const p of _backendPackages) if (isDisabled(p.id)) out.push(...p.types)
  return out
}
