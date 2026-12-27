/**
 * blueprint-ref.ts — 蓝图（可复用子图定义）与引用节点之间的唯一形状判据（用户 2026-10-04 HDA 口径）。
 * 三条选择：① 定义与实例子图同一形状（inputs/outputs/nodes/links + id/name/version；分开会出现 save 包一层、
 * sync 不包的两种形状）；② 引用节点文档里只有 blueprintId、无内容，上屏/跑时按 defs 水合（bpHydrated），
 * 落盘前 stripBlueprintHydration（否则每页复制一份定义）；③ 引用默认 locked:true，退出不写回共享定义，
 * 右键给「解锁（写回蓝图）」与「解包成本页实例」两条出路。
 */
import type { ShellPort } from './node-subgraph-container.ts'
// 端口名的唯一取法（三段把手 `type:<名>:<类型>` 与 `widget:<名>` 都在它那儿）。
// 形状指纹要读端口名，自己再拼一份 split(':') 就是第二真相源 —— 端口名可以带冒号时两边会分叉。
import { parsePortName } from './node-port-types.ts'
import { blueprintUpgradeNotice, applyBlueprintVersionChoice } from './node-blueprint-versioning.ts'
import { readBlueprintHdaMeta, compareBlueprintTypeVersions, normalizeBlueprintNamespace, findBlueprintVariant, parseBlueprintInternalName, type BlueprintHdaVariant } from './blueprint-hda.ts'
/** 一份蓝图定义 —— 与实例子图同形，额外带归属（name/category）与版本 */
export interface BlueprintDef {
  id: string
  name: string
  display_name?: string
  category?: string
  version: number
  inputs: ShellPort[]
  outputs: ShellPort[]
  nodes: unknown[]
  links: unknown[]
  /**
   * 这一层自己的分组矩形（①）。可选：09-26 起落在盘上的那些定义没有这一格，
   * 读成「这一层没有组」是对的，读成「继续用外面那份」就是他实拍里那四块空框。
   */
  groups?: unknown[]
  params?: Record<string, unknown>
  defaults?: Record<string, unknown>
  /** 参数接口（HDA 1:1 拆轴后的新形态；旧定义可能只有 promotedParams 或 inputs[].promotedFrom） */
  paramInterface?: unknown[]
  /** 旧形态参数提升列表（只读兼容；写回时迁到 paramInterface） */
  promotedParams?: unknown[]
  /** HDA min/max 输入口（HDA 1:1 Basic 页可编辑；缺省 = 不设限） */
  minInputs?: number
  maxInputs?: number
}

const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])

/**
 * 内容段连线的取法：`links` 是真源、`edges` 是历史别名，两者都可能缺席。
 * 写成 `inner.links.length ? … : …` 会在缺席时抛「reading 'length' of undefined」——
 * 而这个函数的调用方是"载入一份别人的存档"，抛在这里的表现是整页打不开。
 * canonical 与 definitionFromContainer 两处共读这一份（各写一遍就会一边修好一边还坏着）。
 */
const linksOf = (src: Record<string, unknown>): unknown[] => {
  const links = arr(src.links)
  return links.length ? links : arr(src.edges)
}

/**
 * 蓝图 id 的消毒：id 同时是**文件名的一部分语义**（落在 subgraphs.json 的键）与创建口回给
 * 前端的凭据，所以不许出现路径分隔符与控制字符。中文与 `_-.` 保留（他要的中文蓝图名就靠这个
 * 认得出），其余折成 `_`。空串 ⇒ 调用方自己决定回落什么，这里不猜一个。
 */
export function sanitizeBlueprintId(raw: unknown): string {
  const s = String(raw ?? '').replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_').trim()
  return s.slice(0, 96)
}

/** 认不出就不造一份空定义（调用方要说「没找到这份蓝图」，不能说「这份蓝图是空的」） */
export function canonicalBlueprintDef(raw: unknown, idHint = ''): BlueprintDef | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const src = raw as Record<string, unknown>
  // 而 /api/subgraph/sync 存的是**没有壳**的那一份 —— 同一个键空间里两种形状并存，
  // 读者必然有一半时候读到空。这里把壳认下来并拆掉，旧档不至于读不出来。
  const inner = (src.definition && typeof src.definition === 'object' && !Array.isArray(src.definition))
    ? (src.definition as Record<string, unknown>)
    : src
  const nodes = arr(inner.nodes)
  const links = linksOf(inner)
  const inputs = arr(inner.inputs) as ShellPort[]
  const outputs = arr(inner.outputs) as ShellPort[]
  const name = String(inner.name || src.name || src.display_name || idHint || '')
  // 三样都没有 = 这份东西里既没有图也没有接口，不是"蓝图暂时没内容"而是读坏了
  if (!nodes.length && !inputs.length && !outputs.length) return null
  const id = String(inner.id || src.id || idHint || name)
  return {
    id,
    name,
    display_name: String(inner.display_name || src.display_name || name),
    category: String(inner.category || src.category || '用户'),
    version: Number(inner.version || src.version || 1) || 1,
    inputs,
    outputs,
    nodes,
    links,
    groups: arr(inner.groups),
    params: (inner.params && typeof inner.params === 'object') ? inner.params as Record<string, unknown> : undefined,
    defaults: (inner.defaults && typeof inner.defaults === 'object') ? inner.defaults as Record<string, unknown> : undefined,
    ...(Array.isArray(inner.paramInterface) ? { paramInterface: arr(inner.paramInterface) }
      : Array.isArray(src.paramInterface) ? { paramInterface: arr(src.paramInterface) } : {}),
    ...(Array.isArray(inner.promotedParams) ? { promotedParams: arr(inner.promotedParams) }
      : Array.isArray(src.promotedParams) ? { promotedParams: arr(src.promotedParams) } : {}),
    ...(Number.isInteger(inner.minInputs) && Number(inner.minInputs) >= 1 ? { minInputs: Number(inner.minInputs) } : {}),
    ...(Number.isInteger(inner.maxInputs) && Number(inner.maxInputs) >= 1 ? { maxInputs: Number(inner.maxInputs) } : {}),
  }
}

/** 这份 defs 表里按 id、归属/名字找定义；无归属时只认唯一名字匹配，歧义宁可报找不到也不替用户猜 */
export function findBlueprintDef(defs: Record<string, unknown> | null | undefined, idOrName: unknown, opts: { namespace?: string } = {}): BlueprintDef | null {
  if (!defs || typeof defs !== 'object') return null
  const key = String(idOrName ?? '').trim()
  if (!key) return null
  // 内部名（Houdini 类型身份）：`归属::名字` 默认取最高 typeVersion；`归属::名字::N` 精确取该版
  const internal = key.includes('::') ? parseBlueprintInternalName(key) : null
  if (internal) {
    // 写了第三段（整数 ::2 或点分 ::2.0/::19.1.3）就是精确取该版；两段才是「默认最高版」
    const explicit = key.split('::').length >= 3
    const wanted = opts.namespace ? normalizeBlueprintNamespace(opts.namespace) : ''
    if (wanted && internal.namespace !== wanted) return null
    const hits: Array<{ def: BlueprintDef; typeVersion: number | string }> = []
    for (const [k, raw] of Object.entries(defs)) {
      const c = canonicalBlueprintDef(raw, k)
      if (!c) continue
      const meta = readBlueprintHdaMeta(c)
      if (meta.namespace !== internal.namespace) continue
      if (c.name !== internal.name && c.display_name !== internal.name) continue
      if (explicit && compareBlueprintTypeVersions(meta.typeVersion, internal.typeVersion) !== 0) continue
      hits.push({ def: c, typeVersion: meta.typeVersion })
    }
    if (!hits.length) return null
    if (explicit) return hits.length === 1 ? hits[0].def : null
    const maxV = hits.reduce((m, h) => (compareBlueprintTypeVersions(h.typeVersion, m) > 0 ? h.typeVersion : m), hits[0].typeVersion)
    const top = hits.filter((h) => compareBlueprintTypeVersions(h.typeVersion, maxV) === 0)
    return top.length === 1 ? top[0].def : null
  }
  const slash = key.indexOf('/')
  const qualNs = slash > 0 ? normalizeBlueprintNamespace(key.slice(0, slash)) : ''
  const bare = slash > 0 ? key.slice(slash + 1) : key
  const wantedNs = opts.namespace ? normalizeBlueprintNamespace(opts.namespace) : ''
  const direct = canonicalBlueprintDef((defs as Record<string, unknown>)[key], key)
  if (direct) {
    const ns = readBlueprintHdaMeta(direct).namespace
    if ((!qualNs || ns === qualNs) && (!wantedNs || ns === wantedNs)) return direct
  }
  const matches: BlueprintDef[] = []
  for (const [k, raw] of Object.entries(defs)) {
    const c = canonicalBlueprintDef(raw, k)
    if (!c) continue
    const ns = readBlueprintHdaMeta(c).namespace
    if (qualNs && ns !== qualNs) continue
    if (wantedNs && ns !== wantedNs) continue
    if (qualNs || wantedNs) {
      if (c.id === bare || c.name === bare || c.display_name === bare) matches.push(c)
    } else if (c.name === key || c.display_name === key) matches.push(c)
  }
  return matches.length === 1 ? matches[0] : null
}

/**
 * 类型名的**家族无关**折法：指纹要比的是「里面是哪几型」，不是「这一页归哪一族」。
 * `krea2r/QwenTE_ModelLoader`、`qwen21r/QwenTE_ModelLoader` 与原版 `QwenTE_ModelLoader`
 * 必须折成同一串 —— 同一份内容在两个复刻族里各有一个命名空间前缀，带着前缀比就永远不相等。
 * 通用件同理（`media-io/load-image` 与 `LoadImage` 都是 `loadimage`）。
 */
export function blueprintTypeFold(t: unknown): string {
  const s = String(t ?? '')
  const tail = s.includes('/') ? s.slice(s.lastIndexOf('/') + 1) : s
  return tail.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g, '')
}

/**
 * 一份子图的**形状指纹** = 内部是哪几型（折叠后排序）+ 接口上有哪些端口名（排序）。
 *
 * 两处刻意都用「排序集合」而不是原序：接口的顺序只决定壳上那几行的摆法，
 * 运行时按**端口名**注入（`subgraph-run.ts` 的 `portKeyOf`），而「别人的图里的接口顺序」
 * 与「用户在我们应用里自己点出来的顺序」本来就可能不同 —— 按原序比就会判成两份不同的蓝图。
 * 内部节点同理按集合比：ComfyUI 存的顺序是摆放顺序，不是语义。
 */
export function blueprintShapeOf(sg: unknown): string {
  if (!sg || typeof sg !== 'object' || Array.isArray(sg)) return ''
  const o = sg as Record<string, unknown>
  const inner = arr(o.nodes)
    .map((n) => {
      const node = (n || {}) as Record<string, unknown>
      return blueprintTypeFold(node.type ?? (node.data as Record<string, unknown> | undefined)?.nodeType)
    })
    .filter(Boolean).sort().join(',')
  const names = (list: unknown): string => arr(list).map((p) => {
    const port = (p || {}) as Record<string, unknown>
    return String(port.name || parsePortName(port.id) || parsePortName(port.label) || '').trim()
  }).filter(Boolean).sort().join(',')
  const ins = names(o.inputs)
  const outs = names(o.outputs)
  // 三样全空 = 这份东西没有可比的内容，不配一个「空 == 空」的指纹（那会把两份无关的空壳绑一起）
  if (!inner && !ins && !outs) return ''
  return `${inner}#${ins}#${outs}`
}

/**
 * 「这一页带进来一份 ComfyUI 的子图内容，我们库里是不是已经有同一份」—— 按形状找，不按名字。
 *
 * 为什么按形状：原版把子图正文存在**工作流文件里**（`definitions.subgraphs`），而我们的蓝图
 * 存在共享库里、壳上只留 `blueprintId`。导入时那两个 id 是 ComfyUI 现造的 UUID，库里永远查不到
 * ⇒ 今日读数 = 壳上 `bpMissing`、屏上「找不到这份蓝图」、引擎里那颗容器交不出东西。
 * 用户 2026-10-10 的口径是「我们蓝图里面其实都有了，只是我们的蓝图功能还没做好」⇒ 正确的补法
 * 是**把引用对回库里那一份**，不是再落一份副本（两份定义从此各自演化，谁更新都不认对方）。
 *
 * 含糊就什么也不绑：命中 0 份或 ≥2 份都交回 null，让调用方留着原 UUID 走「找不到」那条如实的路口。
 * 猜一个最近的（比如只按内部节点数相同）就是把别人的蓝图摆到这一页上，改它会改到别人的页。
 */
export function matchBlueprintByShape(
  defs: Record<string, unknown> | null | undefined,
  sg: unknown,
): { key: string; name: string } | null {
  const shape = blueprintShapeOf(sg)
  if (!shape || !defs || typeof defs !== 'object' || Array.isArray(defs)) return null
  let hit: { key: string; name: string } | null = null
  for (const [k, raw] of Object.entries(defs)) {
    const c = canonicalBlueprintDef(raw, k)
    if (!c || blueprintShapeOf(c) !== shape) continue
    if (hit) return null
    hit = { key: c.id || k, name: c.display_name || c.name || k }
  }
  return hit
}

/**
 * 「这颗节点是蓝图引用吗」—— 判据 = **它带不带 blueprintId**。
 *
 * 刻意**不**把「有没有 data.subgraph」放进判据：引用在载图那一步会被水合出一份内容上屏
 * （见头注 ②），如果按"有没有内容"来分，同一颗节点在载入前是引用、载入后就不是了 ——
 * 于是右键那四个引用动作（解锁/更新蓝图/重载/解包）会在用户正要用的时候消失，
 * 而下钻退出时也会把这一颗当实例写回页面而不是写回定义。身份不随水合改变。
 * 本页实例（上一轮那种）没有 blueprintId，它的内容就是它自己的。
 */
export function isBlueprintRef(node: unknown): boolean {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  if (!data) return false
  const id = data.blueprintId
  return typeof id === 'string' && !!id
}

/**
 * 上屏/跑之前：把引用的内容按 defs 水合上去（返回新数组；没有任何引用可水合时交回同一引用）。
 *
 * **起是递归的**：定义里可以再放一颗容器或另一份蓝图的引用（ComfyUI 的子图也能套子图，
 * 用户那句「蓝图套娃我还没测试过，这个也要做」）。旧写法只 `nodes.map` 传进来的那一个数组，
 * 于是「蓝图 A 里引用蓝图 B」这一颗既拿不到内容、也**永远不会**被标 `bpMissing`
 * （那只发生在顶层）—— 它被当成一颗没内容的容器同形透传，界面上那句「这份蓝图没找到」
 * 也就说不出来。这不是误判，是漏判。
 *
 * 环怎么断：只带一份「当前展开链上的 blueprintId」路径进去。链上出现过 ⇒ 这一层**不展开**，
 * 把环写在节点身上（`bpCycle`），界面据此说得出「它转回自己了」。
 * 这条判据顺带也是无深度上限的证明 —— 无环的树必然有限深，所以不需要一个拍脑袋的 maxDepth；
 * 同面积互咬那一类（A→B→A）同样被路径抓住。
 */
export function hydrateBlueprintRefs(nodes: unknown[], defs: Record<string, unknown> | null | undefined): unknown[] {
  if (!Array.isArray(nodes)) return nodes
  return hydrateLevel(nodes, defs, []).nodes
}

/**
 * 一层的水合。`changed` 是为了保住那条既有契约：**没有东西可改时交回同一个数组引用**
 * （调用方与锁都指着它 —— 「载一份没有引用的图不该产生新对象」是性能也是语义）。
 * 递归之后这件事变复杂了一点：顶层没有引用而**里面**有，仍然算 changed。
 */
function hydrateLevel(
  list: unknown[],
  defs: Record<string, unknown> | null | undefined,
  path: string[],
): { nodes: unknown[]; changed: boolean } {
  let changed = false
  const out = list.map((n) => {
    if (!n || typeof n !== 'object') return n
    const node = n as { data?: Record<string, unknown> }
    if (isBlueprintRef(node)) {
      const bid = String(node.data?.blueprintId ?? '')
      if (path.includes(bid)) {
        // 环：这一层不展开。刻意**不**清掉已有的内容 —— 实例子图那种「自己带内容又带 id」
        // 的节点（解包前）展开会无限递归，而它的内容本来就是它的，保留才是真话。
        changed = true
        return { ...node, data: { ...node.data, bpCycle: bid } }
      }
      const def = findBlueprintDef(defs, bid)
      if (!def) {
        // 找不到定义不是「空蓝图」：把这件事写在节点身上，界面据此能说「这份蓝图没找到」，
        // 而不是摆一颗空壳让人以为蓝图被清空了。
        changed = true
        return { ...node, data: { ...node.data, bpMissing: true } }
      }
      changed = true
      // 旧版工作流先说清「升级会改什么」；带快照时继续用旧内容，不带才退回库里最新那份。
      const notice = blueprintUpgradeNotice(node.data, def)
      const pinned = (node.data?.bpPinned && typeof node.data.bpPinned === 'object') ? node.data.bpPinned as Record<string, unknown> : null
      const usePinned = !!(notice && pinned && Array.isArray(pinned.nodes))
      const content = usePinned ? pinned : def
      const shownVersion = usePinned ? notice!.from : def.version
      const inner = JSON.parse(JSON.stringify(content.nodes || [])) as unknown[]
      const deeper = hydrateLevel(inner, defs, [...path, bid])
      const contentInputs = JSON.parse(JSON.stringify(content.inputs || []))
      const contentOutputs = JSON.parse(JSON.stringify(content.outputs || []))
      return {
        ...node,
        data: {
          ...node.data,
          bpHydrated: true,
          bpVersion: shownVersion,
          bpUpgrade: notice || undefined,
          bpLatest: def,
          bpPinned: pinned || undefined,
          bpParams: content.params || node.data?.bpParams,
          bpDefaults: content.defaults || node.data?.bpDefaults,
          bpAssetVersion: readBlueprintHdaMeta(def).assetVersion,
          bpNamespace: readBlueprintHdaMeta(def).namespace,
          bpHistory: readBlueprintHdaMeta(def).history,
          bpIcon: readBlueprintHdaMeta(def).icon || '',
          blueprintName: node.data?.blueprintName || def.display_name || def.name,
          inputs: contentInputs,
          outputs: contentOutputs,
          subgraph: {
            id: def.id,
            name: def.name,
            version: shownVersion,
            params: content.params,
            defaults: content.defaults,
            inputs: contentInputs,
            outputs: contentOutputs,
            nodes: deeper.nodes,
            links: JSON.parse(JSON.stringify(content.links || [])),
            groups: JSON.parse(JSON.stringify(content.groups || [])),
            // HDA 1:1：参数接口与 min/max 输入口随定义水合（旧版/丢字段就是「类型属性里改了不生效」）
            ...(Array.isArray(content.paramInterface) ? { paramInterface: JSON.parse(JSON.stringify(content.paramInterface)) } : {}),
            ...(Array.isArray(content.promotedParams) ? { promotedParams: JSON.parse(JSON.stringify(content.promotedParams)) } : {}),
            ...(Number.isInteger(content.minInputs) && Number(content.minInputs) >= 1 ? { minInputs: Number(content.minInputs) } : {}),
            ...(Number.isInteger(content.maxInputs) && Number(content.maxInputs) >= 1 ? { maxInputs: Number(content.maxInputs) } : {}),
          },
        },
      }
    }
    // 不是引用而它带着内容段（本页实例子图）⇒ 往里探：里面照样可以摆一颗引用。
    const sub = node.data?.subgraph as Record<string, unknown> | undefined
    if (sub && Array.isArray(sub.nodes) && sub.nodes.length) {
      const deeper = hydrateLevel(sub.nodes, defs, path)
      if (deeper.changed) {
        changed = true
        return { ...node, data: { ...node.data, subgraph: { ...sub, nodes: deeper.nodes } } }
      }
    }
    return n
  })
  return { nodes: changed ? out : list, changed }
}

/**
 * 落盘之前：把水合出来的那一身去掉，文档里只留 `blueprintId`。
 * 留着就是「每页各存一份定义」—— 改了别处不会跟着变，正是他这句要的 HDA 的反面。
 *
 * ：递归剥。水合已经会烙到内容段里去，只剥顶层就等于把内层那一身定义档带进盘上，
 * 而它**剥不掉**（下一次载入时那一颗已经不是引用而是带内容的实例了 —— 身份就此改判）。
 */
export function stripBlueprintHydration(nodes: unknown[]): unknown[] {
  if (!Array.isArray(nodes)) return nodes
  let changed = false
  const out = nodes.map((n) => {
    if (!n || typeof n !== 'object') return n
    const node = n as { data?: Record<string, unknown> }
    const data = node.data
    if (!data) return n
    const sub = data.subgraph as Record<string, unknown> | undefined
    // 先往里剥（内层引用只留 id），再看这一颗自己要不要剥 —— 顺序反了就会把内层那份
    // 连同这一颗的 subgraph 一起丢掉，那份内容如果是本页实例的，就真没了。
    let nextSub = sub
    if (sub && Array.isArray(sub.nodes)) {
      const stripped = stripBlueprintHydration(sub.nodes)
      if (stripped !== sub.nodes) nextSub = { ...sub, nodes: stripped }
    }
    if (!data.bpHydrated && nextSub === sub) return n
    changed = true
    if (data.bpHydrated) {
      const { bpHydrated: _h, bpLatest: _l, subgraph: _s, bpDirty: _d, bpIcon: _i, ...rest } = data
      // inputs/outputs 也来自定义 ⇒ 一并剥（引用自己的接口没有独立意义：它**就是**定义的接口）
      delete rest.inputs
      delete rest.outputs
      return { ...node, data: rest }
    }
    return { ...node, data: { ...data, subgraph: nextSub } }
  })
  return changed ? out : nodes
}

/** 票 07：引用节点上随图走的面板定义，与库里那份定义形状一致。 */
export function blueprintParamDefOf(node: unknown): Record<string, unknown> | null {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  const params = data?.bpParams ?? (data?.subgraph as Record<string, unknown> | undefined)?.params
  return params && typeof params === 'object' ? params as Record<string, unknown> : null
}

/** 票 07：引用壳上填的值按键记在宿主袋；面板读值时映射回参数键。 */
export function blueprintParamValuesOf(node: unknown): Record<string, unknown> {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  const defaults = (data?.bpDefaults && typeof data.bpDefaults === 'object') ? data.bpDefaults as Record<string, unknown> : {}
  const host = (data?.widgetValues && typeof data.widgetValues === 'object') ? data.widgetValues as Record<string, unknown> : {}
  const def = blueprintParamDefOf(node) || {}
  const keys = new Set<string>([
    ...Object.keys((def.input as Record<string, unknown> | undefined)?.required || {}),
    ...Object.keys((def.input as Record<string, unknown> | undefined)?.optional || {}),
  ])
  const values: Record<string, unknown> = { ...defaults }
  for (const port of (data?.inputs as Array<Record<string, unknown>> | undefined) || []) {
    const promoted = port?.promotedFrom as { widgetKey?: unknown } | undefined
    const key = String(promoted?.widgetKey ?? '')
    const id = String(port?.id ?? '')
    if (keys.has(key) && id && Object.prototype.hasOwnProperty.call(host, id)) values[key] = host[id]
  }
  return values
}

/** 票 07：参数键 → 引用壳上的端口 id（宿主值袋按端口 id 存，不能按键存）。 */
export function blueprintParamPortIdOf(node: unknown, key: string): string {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  for (const port of (data?.inputs as Array<Record<string, unknown>> | undefined) || []) {
    const promoted = port?.promotedFrom as { widgetKey?: unknown } | undefined
    if (String(promoted?.widgetKey ?? '') === String(key)) return String(port?.id ?? '')
  }
  return ''
}

/** 票 07：右键升级/回退共用的写口，提示文案也只在这里拼。 */
export function applyBlueprintVersionChoiceToNode(node: unknown, choice: 'upgrade' | 'rollback', latest: unknown = null, assetVersion = ''): { ok: boolean; note: string } {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  if (!data) return { ok: false, note: '这颗节点没有数据可改' }
  const r = applyBlueprintVersionChoice(data, choice, latest, assetVersion)
  if (r.ok) data.bpUpgrade = null
  return r
}

/**
 * 引用节点该带的数据（type 仍是 `'容器'`：壳的渲染与把手解析已经只认这一种结构，不另造第二个组件）
 *
 * ⚠ ：这里**立刻过一次真水合**，不是"顺手带一份内容"。为什么必须带：
 * 双击那条口（`subgraphEnterDetail`）与壳上那一屏（`buildShellRows`）读的都是 `data.subgraph`，
 * 而旧写法只写 blueprintId —— 于是「刚存成蓝图的那一颗进不去」，非要等下一次载图
 * （`hydrateBlueprintRefs` 在 loadFromServer 里跑）才有内容。用户在 K2 里打组 →「存为蓝图」
 * 之后双击没反应，就是这一条：屏上那颗壳确实带着 id，而它的内容要等一次刷新才存在。
 * 那条"等一次刷新"的路还顺带让接口段是空的 ⇒ 顶边一颗点都没有 ⇒ 外面也接不进来。
 *
 * 走的是与载图**同一个实现**（hydrateBlueprintRefs），不是在这里再拼一份形状：
 * 两处各拼迟早一边多了 `bpVersion` 一边少了 `groups`，那又是"同一件事两种形状"那一族。
 * 落盘时这一身照样被 `stripBlueprintHydration` 剥回去（`bpHydrated` 就是那把闸的钥匙），
 * 所以文档里仍然只留 blueprintId —— 带内容上屏 ≠ 每页各存一份定义。
 */
export function blueprintRefData(def: BlueprintDef, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const base: Record<string, unknown> = {
    nodeType: '容器',
    blueprintId: def.id,
    blueprintName: def.display_name || def.name,
    blueprintCategory: def.category,
    // Houdini 默认未冻结：未写 locked 即为可编辑态
    locked: false,
    collapsed: false,
    label: def.display_name || def.name,
    ...extra,
  }
  const id = String(def.id || '')
  if (!id) return base // 没有 id 就还不是引用（isBlueprintRef 也判 false），不硬造一份"找不到"
  const [hydrated] = hydrateBlueprintRefs(
    [{ id: '__blueprint_ref_data__', type: '容器', data: base }],
    { [id]: def },
  ) as Array<{ data?: Record<string, unknown> }>
  return hydrated?.data || base
}

/**
 * 造一颗**蓝图引用壳**节点 —— 全仓唯一的造壳口。
 *
 * 为什么要单独有这一函数：库里的右键「添加到画布」与从库里**拖**到画布，是同一个动作的两个入口
 * （那次给右键修过的那句「拿节点那条路摆蓝图 ⇒ createNodeInstance 查不到契约 ⇒ 退成
 * `未知: 子图_2节点` 那颗空壳」，正是拖这一条现在撞的坑）。两处各拼一份 `type/data/position`，
 * 迟早一边多了 `bpVersion` 一边少了 `groups` —— 与上面 `blueprintRefData` 头注同一条理由。
 */
export function blueprintRefNode(
  def: BlueprintDef,
  position: { x: number; y: number },
  id = '',
): { id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> } {
  return {
    id: id || 'bp_' + Date.now().toString(36),
    type: '容器',
    position: { x: Number(position?.x) || 0, y: Number(position?.y) || 0 },
    data: blueprintRefData(def),
  }
}

/** 从一颗（水合过的）引用/实例节点抽出一份可写回后端的定义 */
export function definitionFromContainer(node: unknown, id = ''): BlueprintDef | null {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  const sub = data?.subgraph as Record<string, unknown> | undefined
  if (!sub || typeof sub !== 'object') return null
  const name = String(data?.blueprintName || sub.name || data?.label || '')
  return {
    id: String(data?.blueprintId || id || sub.id || name),
    name,
    display_name: name,
    category: String(data?.blueprintCategory || sub.category || '用户'),
    version: Number(sub.version || 1) || 1,
    inputs: arr(sub.inputs) as ShellPort[],
    outputs: arr(sub.outputs) as ShellPort[],
    nodes: arr(sub.nodes),
    links: linksOf(sub),
    groups: arr(sub.groups),
    params: (sub.params && typeof sub.params === 'object') ? sub.params as Record<string, unknown> : undefined,
    defaults: (sub.defaults && typeof sub.defaults === 'object') ? sub.defaults as Record<string, unknown> : undefined,
    ...(Array.isArray(sub.paramInterface) ? { paramInterface: arr(sub.paramInterface) } : {}),
    ...(Array.isArray(sub.promotedParams) ? { promotedParams: arr(sub.promotedParams) } : {}),
    ...(Number.isInteger(sub.minInputs) && Number(sub.minInputs) >= 1 ? { minInputs: Number(sub.minInputs) } : {}),
    ...(Number.isInteger(sub.maxInputs) && Number(sub.maxInputs) >= 1 ? { maxInputs: Number(sub.maxInputs) } : {}),
  }
}

/**
 * 「这颗引用为什么现在没有内容」—— 四种情况各说一句（§1.6：合成一句就是让界面替用户猜）。
 * 空串 = 它不是"没解开的引用"（本页实例、或别的域那种本来就空的壳），调用方按自己的旧行为走。
 *
 * 住这里而不是住某个执行器里：画布侧的容器代理与后端那一份要说的是**同一件事**，
 * 两处各写一句迟早一边说「没读到」一边说「没内容」。
 */
export function unresolvedRefReason(node: unknown): string {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  const bpId = typeof data?.blueprintId === 'string' ? data.blueprintId : ''
  if (!bpId || !data) return ''
  if (data?.bpCycle) return `它转回自己了（蓝图「${data.bpCycle}」里面又引用了自己）`
  if (data?.bpDefsFailed) return `蓝图清单没读到（${data.bpDefsFailed}）`
  if (data?.bpMissing) return `找不到这份蓝图「${data.blueprintName || bpId}」—— 可能被删了或改了名`
  // 带 id 而内容没上来 = 载图那一步的水合没跑到这一层（之前的形状）。
  return `这份蓝图「${data.blueprintName || bpId}」的内容还没水合上来`
}

/**
 * 「解包成本页实例」：把水合到的定义搬进这颗节点自己的 data.subgraph，并摘掉 blueprintId。
 * 这是 ComfyUI 的 unbundle / Houdini 的 make editable —— 之后这一页改的就是这一页。
 * 摘干净（连 blueprintName/blueprintCategory 一起）：留着名字而它已经不是引用，
 * 下一句「改动写回哪」就开始两说。
 *
 * ⚠ 还要搬一件事：引用壳上填过的参数值住在这颗壳的 `data.widgetValues`（按壳端口 id 记），
 * 而解包之后这一颗是实例了 —— 实例的读法直接看内部那一格。不搬的结果是
 * 「我在这页填的三个值，一解包全没了」，那是静默丢用户的输入。
 * 搬完把这些键从宿主袋里删掉：留着就是一格两处各有一份值，下一次读谁优先没人说得清。
 */
export function unbundledContainerData(data: Record<string, unknown>): Record<string, unknown> {
  const name = String(data?.blueprintName || data?.label || '子图')
  const {
    blueprintId: _b,
    blueprintName: _bn,
    blueprintCategory: _bc,
    bpHydrated: _h,
    bpMissing: _m,
    bpVersion: _v,
    locked: _l,
    ...rest
  } = data
  const host = (rest.widgetValues && typeof rest.widgetValues === 'object' ? rest.widgetValues : {}) as Record<string, unknown>
  const sub = rest.subgraph as { inputs?: unknown[]; nodes?: unknown[] } | undefined
  const inner = Array.isArray(sub?.nodes) ? (sub!.nodes as Array<Record<string, unknown>>) : []
  const ports = Array.isArray(sub?.inputs) ? (sub!.inputs as Array<Record<string, unknown>>) : []
  let moved = 0
  for (const p of ports) {
    const pid = String(p?.id ?? '')
    const pf = p?.promotedFrom as { nodeId?: unknown; widgetKey?: unknown } | undefined
    if (!pid || !pf || !(pid in host)) continue
    const target = inner.find((n) => String(n?.id ?? '') === String(pf.nodeId))
    const wv = (target?.data as { widgetValues?: Record<string, unknown> } | undefined)?.widgetValues
    if (!wv) continue
    wv[String(pf.widgetKey)] = host[pid]
    delete host[pid]
    moved++
  }
  if (moved) rest.widgetValues = host
  return { ...rest, label: name, locked: false }
}

/** 引用节点身上可用的蓝图变体：优先水合后的定义，回落 bpParams 里的保留格。 */
export function blueprintVariantsOfNode(node: unknown): BlueprintHdaVariant[] {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  if (!data) return []
  const latest = data.bpLatest as Record<string, unknown> | undefined
  const sub = data.subgraph as Record<string, unknown> | undefined
  const source = latest && Object.keys(latest).length
    ? latest
    : (sub && Array.isArray(sub.nodes) ? sub : { params: data.bpParams })
  return readBlueprintHdaMeta(source).variants
}

/** 按 id 取引用节点所属蓝图的变体（来源判据与列表同一处）。 */
export function findBlueprintVariantOfNode(node: unknown, variantId: string): BlueprintHdaVariant | null {
  const data = (node as { data?: Record<string, unknown> } | null | undefined)?.data
  if (!data) return null
  const latest = data.bpLatest as Record<string, unknown> | undefined
  const sub = data.subgraph as Record<string, unknown> | undefined
  const source = latest && Object.keys(latest).length
    ? latest
    : (sub && Array.isArray(sub.nodes) ? sub : { params: data.bpParams })
  return findBlueprintVariant(source, variantId)
}

/** 把蓝图变体落到引用节点（参数键换算成壳端口 id）；只动参数值袋与变体来源，不动身份与定义。 */
export function applyBlueprintVariantToNode<T extends { id?: string; type?: string; data?: Record<string, any> }>(
  node: T,
  variant: BlueprintHdaVariant,
): T {
  if (!variant?.id || !variant.widgetValues) throw new Error('蓝图变体缺少 id 或 widgetValues')
  const data = { ...(node.data || {}) }
  const host = { ...(data.widgetValues && typeof data.widgetValues === 'object' ? data.widgetValues : {}) }
  for (const [key, value] of Object.entries(variant.widgetValues)) {
    const pid = blueprintParamPortIdOf(node, key) || key
    host[pid] = JSON.parse(JSON.stringify(value ?? null))
  }
  data.widgetValues = host
  data.variantId = variant.id
  data.bpVariantAssetVersion = variant.assetVersion || null
  return { ...node, data }
}
