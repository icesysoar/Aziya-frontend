/**
 * core-network-kind.ts — 网络类型闭表与准入判据（零依赖叶子，前后端共读）。
 *
 * 为什么独立：判据只认两个字段（容器的 networkType、节点定义的 networkKinds），
 * 不该拖 node-registry（它 import vue + vue-flow，会把纯函数拖进渲染依赖链，
 * 并让执行期校验与界面校验绕成环）。与 core-container-type.ts 同手法。
 *
 * 兼容根：缺省 = generic = 不设限。老图、老节点定义都没有这两个字段 ⇒ 行为零改。
 * Houdini 同构：网络类型决定「哪类节点能进这个网络」（原版 /obj 塞不进 SOP 节点）；
 * 判据结果不测数据内容，只看节点定义对本网络的声明。
 */

/** 网络类型闭表：固定五类。变化走属性扩展，不在运行时造新字符串。 */
export const NETWORK_KINDS = ['generic', 'data', 'control', 'ui', 'task'] as const
export type NetworkKind = typeof NETWORK_KINDS[number]

/** 节点定义侧的最小形状（不依赖 node-registry 的完整 def） */
export interface NetworkKindDef {
  networkKinds?: readonly NetworkKind[] | null
}

/** 缺省/未知一律回落 generic —— 老图零改的关键 */
export function normalizeNetworkType(raw: unknown): NetworkKind {
  return typeof raw === 'string' && (NETWORK_KINDS as readonly string[]).includes(raw)
    ? raw as NetworkKind
    : 'generic'
}

/**
 * 这颗节点能不能放进该类网络。
 *
 * 三条不设限，一条拒：
 *  - generic 网：任何节点都能进（含老容器缺省）；
 *  - 无定义的节点（老节点 / 能力包没装载）：不误伤，放行；
 *  - 定义未声明 networkKinds：视为任意，放行；
 *  - 已声明：必须包含本网络类型，否则拒（含空数组 = 哪都不进）。
 */
export function networkAcceptsNode(
  networkType: NetworkKind | unknown,
  def: NetworkKindDef | null | undefined,
): boolean {
  const kind = normalizeNetworkType(networkType)
  if (kind === 'generic') return true
  if (!def) return true
  const declared = def.networkKinds
  if (!declared) return true
  return Array.isArray(declared) && declared.includes(kind)
}
