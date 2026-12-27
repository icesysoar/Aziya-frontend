// shell-asset-version.ts — 资产/类型的版本化与命名空间（M4-a，Houdini 式）
// Houdini 怎么做（知识库 09 章 + 21.0.440 实测）：类型身份带版本（`Sop/switch::2.0` —— **版本是类型名的一部分**，不是包的一个字段）；改名/升版不删旧的（旧类型名保留为**别名**指向新版本，已存盘的工作流仍能打开）；命名空间由类型名的前缀段决定（`Sop/` / `Object/` / `Vop/`），资产有自己的命名空间。
// Aziya 现状（2026-12-22 实测）：类型名是 `pkg.type`（点号），没有版本后缀；`shell.agent` 已占壳保留命名空间（`shell.` 前缀，R14 强制包不得占用）；但**没有任何每类型/每资产版本机制**（`typeVersion`/`assetVersion` 全仓零命中）⇒ 资产改版时无法表达「这是 v2 的资产」，也无法让旧引用继续解析。
// 本模块提供**判据与解析**（纯函数，无 IO），供三处共用：① 壳内置资产登记自己的版本（`shell-agent-asset.ts`）；② 契约闸校验包声明的类型/资产版本是否合法（R15）；③ 工作流侧解析带版本的历史引用（别名回落到当前版本）。

/** 版本分隔符：与 Houdini 一致用 `::`。 */
export const ASSET_VERSION_SEPARATOR = '::'

/** 资产/类型版本号的合法形态：点分数字，最多三段（主.次.修），允许带预发布后缀。 */
const ASSET_VERSION_RE = /^\d+(\.\d+){0,2}(-[0-9A-Za-z.-]+)?$/

/** H6 规范身份三段形态 canonical::<bucket>::<version>；桶白名单与 V5 防漂移闸同域守门。 */
export const CANONICAL_ASSET_BUCKETS = ['conversation', 'session-list', 'composer', 'context'] as const
const CANONICAL_ASSET_RE = /^canonical::(conversation|session-list|composer|context)::\d+$/

/** 解析后的资产/类型引用。 */
export interface AssetRef {
  /** 不含版本的基础类型名（如 `shell.agent`） */
  base: string
  /** 版本号（未声明时为空串） */
  version: string
  /** 原样保留的输入 */
  raw: string
}

/** 拆出类型名里的版本段：`shell.agent::1.2.0` → `{ base: 'shell.agent', version: '1.2.0' }`，`shell.agent` → `{ base: 'shell.agent', version: '' }`；多个 `::` 判为非法，仅 canonical::<bucket>::<version> 三段规范身份例外。 */
export function parseAssetRef(raw: unknown): AssetRef | null {
  const text = String(raw ?? '').trim()
  if (!text) return null
  if (CANONICAL_ASSET_RE.test(text)) {
    const cut = text.lastIndexOf(ASSET_VERSION_SEPARATOR)
    return { base: text.slice(0, cut), version: text.slice(cut + ASSET_VERSION_SEPARATOR.length), raw: text }
  }
  const idx = text.indexOf(ASSET_VERSION_SEPARATOR)
  if (idx < 0) return { base: text, version: '', raw: text }
  const base = text.slice(0, idx)
  const version = text.slice(idx + ASSET_VERSION_SEPARATOR.length)
  if (!base) return null
  if (!ASSET_VERSION_RE.test(version)) return null
  if (version.includes(ASSET_VERSION_SEPARATOR)) return null
  return { base, version, raw: text }
}

/** 类型名是否合法：基础名非空，且（若带版本）版本段合法。 */
export function isValidAssetType(raw: unknown): boolean {
  return parseAssetRef(raw) !== null
}

/** 命名空间：类型名第一段（点号前）。`shell.agent` → `shell`；`util.text-trim` → `util`；无点号则为空串。与 Houdini 的「前缀段即族」同构：壳据此派生外观（形状/旗标/颜色）。 */
export function assetNamespace(raw: unknown): string {
  const ref = parseAssetRef(raw)
  if (!ref) return ''
  const dot = ref.base.indexOf('.')
  return dot > 0 ? ref.base.slice(0, dot) : ''
}

/** 去掉版本段，只留基础类型名（登记/查表用）。 */
export function assetBaseType(raw: unknown): string {
  return parseAssetRef(raw)?.base ?? ''
}

/** 取类型名的「干名」：`::` 之前那一段；与 `assetBaseType` 的差别是干名**不做版本形态校验** —— 版本形态非法时也要拿得到干名好报错（`a::b!` → `a`；`a` → `a`）。 */
export function assetTypeStem(raw: unknown): string {
  const text = String(raw ?? '').trim()
  const idx = text.indexOf(ASSET_VERSION_SEPARATOR)
  return idx >= 0 ? text.slice(0, idx) : text
}

/** 版本号是否合法（对外给契约闸用）。 */
export function isValidAssetVersion(version: unknown): boolean {
  const v = String(version ?? '').trim()
  if (!v) return false
  return ASSET_VERSION_RE.test(v)
}

/** 比较两个版本号（点分数字逐段比，预发布后缀视为更小）；供「旧版本 → 当前版本」的升级判定用。 */
export function compareAssetVersions(a: string, b: string): number {
  const pa = String(a || '').split('-')
  const pb = String(b || '').split('-')
  const na = pa[0].split('.').map((x) => Number(x) || 0)
  const nb = pb[0].split('.').map((x) => Number(x) || 0)
  const len = Math.max(na.length, nb.length)
  for (let i = 0; i < len; i++) {
    const x = na[i] ?? 0
    const y = nb[i] ?? 0
    if (x !== y) return x < y ? -1 : 1
  }
  const prea = pa[1]
  const preb = pb[1]
  if (prea && !preb) return -1
  if (!prea && preb) return 1
  if (prea && preb) return prea === preb ? 0 : (prea < preb ? -1 : 1)
  return 0
}

/** 版本别名表：旧版本 → 当前版本。Houdini 的做法是「旧类型名保留为别名指向新版本」，已存盘的文件仍能打开；Aziya 这里照抄：**不删旧版本**，只在解析时把旧版本映射到当前版本，并让调用方知道「这个引用被升级过」（好提示用户，而不是静默改写）。 */
export class AssetVersionRegistry {
  /** 基础类型名 → { current: 当前版本, aliases: 旧版本 → 当前版本 } */
  private readonly entries = new Map<string, { current: string; aliases: Map<string, string> }>()

  /** 登记一个类型的当前版本。重复登记同一基础名视为同一版本（幂等）。 */
  register(baseType: string, version: string): boolean {
    const base = assetBaseType(baseType)
    const v = String(version || '').trim()
    if (!base || !isValidAssetVersion(v)) return false
    const cur = this.entries.get(base)
    if (!cur) { this.entries.set(base, { current: v, aliases: new Map() }); return true }
    cur.aliases.set(cur.current, v)
    cur.current = v
    return true
  }

  /** 把某个旧版本登记为别名（指向该类型的当前版本）。 */
  alias(baseType: string, fromVersion: string): boolean {
    const base = assetBaseType(baseType)
    const cur = this.entries.get(base)
    if (!cur || !isValidAssetVersion(fromVersion)) return false
    cur.aliases.set(fromVersion, cur.current)
    return true
  }

  /** 取某类型的当前版本（未登记返回空串）。 */
  currentVersion(baseType: string): string {
    return this.entries.get(assetBaseType(baseType))?.current ?? ''
  }

  /** 解析历史引用：返回基础类型名、实际生效版本、是否发生了版本升级。 */
  resolve(raw: unknown): { base: string; version: string; upgraded: boolean; known: boolean } | null {
    const ref = parseAssetRef(raw)
    if (!ref) return null
    const entry = this.entries.get(ref.base)
    if (!entry) return { base: ref.base, version: ref.version, upgraded: false, known: false }
    if (!ref.version) return { base: ref.base, version: entry.current, upgraded: false, known: true }
    if (ref.version === entry.current) return { base: ref.base, version: entry.current, upgraded: false, known: true }
    const target = entry.aliases.get(ref.version)
    if (target) return { base: ref.base, version: target, upgraded: true, known: true }
    // 引用了一个没登记的旧版本：如实报「未登记」，不猜、不静默替换。
    return { base: ref.base, version: ref.version, upgraded: false, known: false }
  }
}
