<!--
  NodePackagesPanel.vue — 统一节点包面板（本地包 + 远程市场）
  ============================================================================
  盘上包、注册表包与远程目录合并展示；组可展开，包可展开。
  操作包含装载/禁用、安装、卸载、重载与远程索引拉取。
  三个动作的分工 (前两个是「卸了就不回来」与「只是这一次」的区别):
    · 卸载   → disable  持久化禁用: 记入禁用集 (data/ui-state.json) + 当场级联卸, 刷新后装载器
              只 define 不 load ⇒ 仍在清单「已禁用」组, 可一键启用
    · 本会话 → unload / unloadProtected 纯内存撤销: 包清单由 import.meta.glob 编译期写死,
              整页刷新必然重装 ⇒ 只用于「这一会儿先卸掉试试」的热装卸调试
    · 有依赖方时两者都先二次确认 (级联撤销依赖方)
  「卸了就看不见」由同一真相兜住: 未装载的包 ⇒ 它的节点类型整套进隐形表, 节点库当场不列、
  画布上既有节点同时隐形 (文档数据不删, 重新启用即原样回来), 依赖方连带一并隐形。
  ============================================================================
-->
<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { AnSearch } from './node-widgets.ts'
import { PanelFrameActionButton, PanelFrameEmpty, PanelFrameHeader, PanelFrameRow, PanelFrameSearchRow, PanelFrameTitle } from './ui-panel-frame.ts'
import { fiberStateName, type FiberState } from './node-fiber.ts'
import { putPackagesState, fetchWorkflowUsage, isExternalPackagesMode } from './node-package-host.ts'
import { groupOfPackage, groupStateOf } from './node-package-group.ts'
import { pagesUsing, variantTypeNames, matchesQuery, type UsageHit, type WorkflowTypeUsage } from './node-package-usage.ts'
import { nodeRegistry } from './node-package-registry.ts'
import { marketItemsFromRegistry } from '../node-packages/stock/core/stock-market.ts'
import { installer, installBuiltin, installRemote } from './sys-installer.ts'
import { fetchRemoteCatalog } from './sys-remote.ts'
import catalog from './core-catalog.ts'
// 连接配置单一真相源（platform-12）：网页档下 __ICESY_CONFIG__.httpBase 是空的，
// 裸读那枚会把「明明连着同源后端」读成「还没连上后端」——装载开关与关联读数全闸死
import { getHttpBase, buildConnectionConfig } from './core-connection-config.ts'
// .azpkg 导入 / 盘上卸载（2026-12-07 分发标准）：走后端统一闸（契约不过不落盘）
import { restFetch } from '../node-packages/net/core/net-rest.ts'
import { askConfirm } from './core-app-confirm.ts'
type Entry = {
  id: string
  slug?: string
  resident: boolean
  enabled?: boolean
  inject: string[]
  manifest?: { types?: string[]; version?: string; description?: string; category?: string; [key: string]: unknown }
}

const props = defineProps<{
  onBack?: () => void
  onClose?: () => void
  /** 嵌进节点库的「节点包」标签页时为 true：不自带头/搜索行（那两样由库提供），高度铺满 */
  embedded?: boolean
  /** 嵌入时过滤词由库的搜索框给（同一把尺子，不另开一个搜索口） */
  query?: string
  /** 节点定义表（与节点库同一份）：折叠状态也要能说清一枚包是干什么的 —— 描述只能从这里来 */
  nodeDefs?: Record<string, { description?: string; display_name?: string }>
}>()

/** 一句话截短：跳过 markdown 标题行、取首个句读、再按长度截 —— 行里只放一句，全文留给悬停 */
function shorten(text: string, max = 48): string {
  const lines = String(text || '').split('\n').map((l) => l.trim()).filter(Boolean)
  // 说明常是 markdown（第一行 "## 用途"）：标题行本身不解释任何事，取第一个正文行
  // 全是标题（说明只写了 "## 用途" 那种）⇒ 退回第一行去掉井号，至少给得出一个词
  const body = lines.find((l) => !/^#{1,6}\s/.test(l) && !/^[-*]\s*$/.test(l)) || (lines[0] || '').replace(/^#{1,6}\s*/, '')
  const one = body.replace(/^[-*+]\s*/, '').replace(/\*\*/g, '')
  if (!one) return ''
  const cut = one.search(/[。；;]/)
  let head = cut > 0 ? one.slice(0, cut + 1) : one
  if (head.length > max) head = head.slice(0, max - 1) + '…'
  return head
}

/** 某个节点类型的一句话说明（取第一行；没有就空串，不编） */
function nodeDesc(type: string): string {
  const d = props.nodeDefs?.[type]
  // 整段交出去（常是 markdown 多行）：取哪一行由 shorten 决定 —— 先在这里切第一行会把
  // "## 用途" 这种标题当成说明（common/seed 实测就只剩「用途」两个字）
  return String(d?.description || '').trim()
}

/**
 * 一枚包的一句话说明（悬停看全文、行上只看第一行）：
 *   ① 包自己的 manifest.description（外置包可以自带）；
 *   ② 否则取它带的第一个有描述的节点类型 —— 与节点库里那一行同源，不另写文案；
 *   ③ 都没有（未装载且没有定义表）⇒ 如实给「N 颗节点」+ 类型名，不编用途。
 */
function descOf(m: GroupRow): string {
  const own = String(m.market?.description || m.entry?.manifest?.description || '').trim()
  if (own) return shorten(own)
  for (const t of m.types) {
    const d = shorten(nodeDesc(t))
    if (d) return d
  }
  return m.known ? `${m.types.length} 颗节点` : '清单未登记'
}

/** 悬停说明：包名 / 分类与读数 / 说明全文 / 它带的节点（各带一句说明）/ 哪几张图在用 */
function tipOf(m: GroupRow, group: GroupView): string {
  const lines: string[] = [m.market?.name || m.slug, `${group.title} · ${m.installed ? (m.opened ? '已装载' : '未装载') : '可安装'}${m.market?.version ? ' v' + m.market.version : ''}${m.known ? ' · ' + m.types.length + ' 颗节点' : ' · 清单未登记'}${m.hits.length ? ` · ${m.hits.length} 张图在用` : ''}`]
  const own = String(m.market?.description || m.entry?.manifest?.description || '').trim()
  if (own) lines.push(own)
  const typed = m.types.filter((t) => t)
  if (typed.length) {
    lines.push('节点：')
    for (const t of typed.slice(0, 6)) {
      const d = nodeDesc(t)
      lines.push(`  ${t}${d ? ' — ' + shorten(d, 60) : ''}`)
    }
    if (typed.length > 6) lines.push(`  …等 ${typed.length} 颗`)
  }
  if (!m.opened) lines.push('（未装载：装载后节点才会出现在节点库）')
  return lines.join('\n')
}

const entries = ref<Entry[]>([])
const refCounts = ref<Record<string, number>>({})
const loadable = ref<string[]>([])
const disabled = ref<string[]>([])
const residue = ref<{ ok: boolean; residue: string[] } | null>(null)
const notice = ref<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null)
/** 等待级联确认的包 id (一次只放行一个, 避免连点误卸) */
const confirmId = ref('')
const apiMissing = ref(false)
/** 盘上有、但没开启的那些（：扫到 ≠ 装上）—— 面板必须列出来，不能当它不存在 */
const notOpened = ref<string[]>([])
const packagesRoot = ref('')
/** 扫盘带回来的每一枚包（含没开的）+ 它的 category 与它带的节点类型，分组与关联工作流都要用 */
const onDisk = ref<Array<{ slug: string; category: string; types: string[] }>>([])
/** 契约没过的包（slug + 逐条原因）：包作者要知道自己错在哪 —— 被拦的包不在装载列表里，这里必须列出来（2026-12-14） */
const blockedPkgs = ref<Array<{ slug: string; errors: string[] }>>([])
/** 开启名单（= 盘上有的减去没开的）；编译期档下盘上清单为空，退回"池子里 resident 即开着" */
const openedSet = computed(() => new Set(onDisk.value.map((d) => d.slug).filter((s) => !notOpened.value.includes(s))))
/** 高级区（热装卸 / 依赖 / 级联确认）默认收起，日常只需要上面那两级开关 */
const showAdvanced = ref(false)
/** 盘上每张工作流用到哪些节点类型（「关联工作流」那一格的数据源，）。读不到 ≠ 「没有图用它」 */
const usage = ref<WorkflowTypeUsage[]>([])
const usageError = ref('')
/** .azpkg 导入进行中（按钮转文案，防连点） */
const importing = ref(false)
/** 展开看详情的大包（可同时展开多组；默认全收起 —— 13 组摊开 138 行就是原来那面"看不出什么"的墙） */
const expanded = ref<Set<string>>(new Set())
/** 按包名 / 组名 / 节点类型名过滤，外加一档「只看没开启的」 */
const localQuery = ref('')
const onlyClosed = ref(false)
const remoteUrl = ref('')
const remoteCatalog = ref<any[]>([])
const remoteLoading = ref(false)
const installedBump = ref(0)
const expandedPackages = ref<Set<string>>(new Set())
/** 过滤词：独立页用自己的搜索框，嵌进库时用库那一枚（同一把尺子） */
const effectiveQuery = computed(() => (props.embedded ? String(props.query || '') : localQuery.value))
const marketItems = computed(() => {
  void installedBump.value
  const available = [...(catalog.catalog || []), ...remoteCatalog.value] as any[]
  const assembled = (marketItemsFromRegistry as any)({ registry: nodeRegistry, available }) as any[]
  return assembled.map((item) => ({
    ...item,
    inline: remoteCatalog.value.find((entry) => entry.id === item.id)?.inline,
  }))
})

const api = (): any => (window as unknown as { __alphaNodeApi?: any }).__alphaNodeApi

/** 扫盘 + 读关联：**新开的包就是在这一步被 import 进来的**（装载器按开启名单挑） */
async function scanDisk() {
  // 外置档：重新扫盘（丢进 node-packages\ 的包、删掉的包，都在这一步生效）。
  // 没挂这个钩子（编译期档）就是 undefined，行为与改之前逐字相同。
  try {
    const rep = (await (window as unknown as { __aziyaRescanPackages?: () => Promise<unknown> }).__aziyaRescanPackages?.()) as
      | { notOpened?: string[]; root?: string; onDisk?: Array<{ slug: string; category: string; types?: string[] }>; blocked?: Array<{ slug: string; errors?: string[] }> }
      | undefined
    notOpened.value = Array.isArray(rep?.notOpened) ? rep.notOpened : []
    onDisk.value = Array.isArray(rep?.onDisk)
      ? rep.onDisk.map((d) => ({ slug: String(d.slug), category: String(d.category || ''), types: Array.isArray(d.types) ? d.types.map(String) : [] }))
      : []
    blockedPkgs.value = Array.isArray(rep?.blocked) ? rep.blocked.map((b) => ({ slug: String(b.slug), errors: Array.isArray(b.errors) ? b.errors.map(String) : [] })) : []
    if (rep?.root) packagesRoot.value = String(rep.root)
  } catch { /* 扫盘失败不拦读数：下面照旧按池子显示 */ }
  // 关联工作流那格的数据源（盘上的图现算，不是第二份索引）。读不到就明说读不到。
  const cfg = buildConnectionConfig()
  if (cfg.httpBase) {
    const u = await fetchWorkflowUsage(String(cfg.httpBase), String(cfg.token || 'mock'))
    usage.value = u.workflows
    usageError.value = u.error
  } else {
    usage.value = []
    usageError.value = '没连上后端'
  }
}

/** 读池子状态（装载结果、隐形表、残留）—— 与扫盘分开是因为「装载完 → 刷库 → 再读一遍」这条链要能单独叫 */
function readPool() {
  const a = api()
  if (!a) {
    apiMissing.value = onDisk.value.length === 0 && nodeRegistry.listPackages().length === 0
    entries.value = nodeRegistry.listPackages().map((pkg) => ({
      id: pkg.id,
      slug: pkg.id,
      resident: pkg.enabled,
      enabled: pkg.enabled,
      inject: [],
      manifest: { id: pkg.id, name: pkg.name, version: pkg.version, types: pkg.nodeTypes || [], category: '其他' },
    })) as Entry[]
    refCounts.value = {}
    loadable.value = entries.value.map((entry) => entry.id)
    disabled.value = entries.value.filter((entry) => !entry.enabled).map((entry) => entry.id)
    hiddenTypeCount.value = 0
    residue.value = { ok: true, residue: [] }
    return
  }
  apiMissing.value = false
  entries.value = a.list()
  refCounts.value = a.refCounts()
  loadable.value = a.loadable()
  disabled.value = a.disabled()
  hiddenTypeCount.value = a.hiddenTypes ? a.hiddenTypes().length : 0
  residue.value = a.verifyZeroResidue()
}

async function refresh() {
  await scanDisk()
  readPool()
}

const resident = computed(() => entries.value.filter((e) => e.resident))
const absent = computed(() => entries.value.filter((e) => !e.resident))
/** 兜底包（后端定义表里无出处那批折出来的）不是"包目录里的一枚包"，单独一组摆 */
const backendEntries = computed(() => entries.value.filter((e) => String(e.id).startsWith('backend:')))
const poolEntries = computed(() => entries.value.filter((e) => !String(e.id).startsWith('backend:')))

/**
 * 两级视图（立的形，把它做成能看的详情）：大包 = 域（判据在 `node-package-group.ts` 一处），
 * 行 = 小节点包。成员取「盘上扫到的」∪「池子里已登记的」的并集 —— 只看池子的话，没开启的那批根本不进来，
 * 用户就永远没有机会开启它（那正是这一格要修的事）。
 * 每行还挂两格读数：**带几颗节点**（开着取池子 manifest，没开着取盘上 package.json 的 types）
 * 与 **哪几张图用到它**（`GET /api/node-packages/usage` 现算，不是第二份索引）。
 */
interface GroupRow {
  slug: string
  entry?: Entry
  market?: {
    id: string
    name: string
    version: string
    author: string
    description: string
    category: string
    installed: boolean
    enabled: boolean
    inline?: unknown
  }
  installed: boolean
  opened: boolean
  types: string[]
  /** 这份类型清单是真来的（manifest / 盘上 package.json），还是按名字猜的变体 */
  known: boolean
  hits: UsageHit[]
}
interface GroupView {
  id: string
  title: string
  members: GroupRow[]
  onCount: number
  state: 'all-on' | 'some' | 'none'
  /** 这一组带进节点库的颗数（只数**清单真登记过**的那些） */
  typeCount: number
  /** 有几枚包没带类型清单（屏上要单独说出来，不混进上面那个数冒充精确） */
  unknownCount: number
  /** 用到这一组节点的图（成员命中的并集，按图去重） */
  hits: UsageHit[]
}

/** 一枚包带的类型名与「这份清单是不是真来的」：池子 manifest 优先，其次盘上 package.json 带的 types；
 *  两处都没有时只能按点↔杠变体去**猜**它可能叫什么 —— 猜来的名字不许冒充精确读数（屏上写「清单未登记」）。 */
function typesOfPackage(slug: string, entry?: Entry, market?: GroupRow['market']): { types: string[]; known: boolean } {
  const fromEntry = (entry?.manifest?.types || []).map(String).filter(Boolean)
  if (fromEntry.length) return { types: [...new Set(fromEntry)].sort(), known: true }
  const fromDisk = (onDisk.value.find((d) => d.slug === slug)?.types || []).map(String).filter(Boolean)
  if (fromDisk.length) return { types: [...new Set(fromDisk)].sort(), known: true }
  const inline = market?.inline as { manifest?: { types?: string[] }; nodeDefs?: Record<string, unknown> } | undefined
  const fromInline = (inline?.manifest?.types || Object.keys(inline?.nodeDefs || {})).map(String)
  if (fromInline.length) return { types: [...new Set(fromInline.map(String))].sort(), known: true }
  return { types: variantTypeNames(slug), known: false }
}

const groups = computed<GroupView[]>(() => {
  const bySlug = new Map<string, { slug: string; category: string; entry?: Entry; market?: GroupRow['market']; onDisk?: boolean }>()
  for (const d of onDisk.value) bySlug.set(d.slug, { slug: d.slug, category: d.category, onDisk: true })
  for (const item of marketItems.value) {
    const cur: { slug: string; category: string; entry?: Entry; market?: GroupRow['market']; onDisk?: boolean } = bySlug.get(item.id) || { slug: item.id, category: item.category || '其他' }
    cur.market = item as GroupRow['market']
    bySlug.set(item.id, cur)
  }
  for (const e of poolEntries.value) {
    const slug = e.slug || slugOf(String(e.id).replace(/^primitives:/, ''))
    const cur: { slug: string; category: string; entry?: Entry; market?: GroupRow['market']; onDisk?: boolean } = bySlug.get(slug) || { slug, category: String((e.manifest as { category?: string } | null)?.category || '') }
    cur.entry = e
    bySlug.set(slug, cur)
  }
  const opened = openedSet.value
  const map = new Map<string, GroupView>()
  for (const m of bySlug.values()) {
    const g = groupOfPackage(m.slug, m.category)
    if (!map.has(g.id)) map.set(g.id, { id: g.id, title: g.title, members: [], onCount: 0, state: 'none', typeCount: 0, unknownCount: 0, hits: [] })
    const view = map.get(g.id)!
    const installed = !!m.onDisk || !!m.entry || !!m.market?.installed
    const on = opened.has(m.slug) || !!m.entry?.resident || (installed && !!m.market?.enabled)
    const t = typesOfPackage(m.slug, m.entry, m.market)
    view.members.push({ slug: m.slug, entry: m.entry, market: m.market, installed, opened: on, types: t.types, known: t.known, hits: pagesUsing(t.types, usage.value) })
  }
  for (const v of map.values()) {
    v.members.sort((a, b) => a.slug.localeCompare(b.slug))
    const installedMembers = v.members.filter((x) => x.installed)
    v.onCount = installedMembers.filter((x) => x.opened).length
    v.state = groupStateOf(installedMembers.map((x) => x.slug), new Set(installedMembers.filter((x) => x.opened).map((x) => x.slug)))
    v.typeCount = new Set(v.members.filter((x) => x.known).flatMap((x) => x.types)).size
    v.unknownCount = v.members.filter((x) => !x.known).length
    const byPage = new Map<string, UsageHit>()
    for (const h of v.members.flatMap((x) => x.hits)) {
      const cur = byPage.get(h.page)
      if (!cur) byPage.set(h.page, { ...h, types: [...h.types] })
      else for (const t of h.types) if (!cur.types.includes(t)) cur.types.push(t)
    }
    v.hits = [...byPage.values()].map((h) => ({ ...h, hits: h.types.length })).sort((a, b) => b.hits - a.hits || a.name.localeCompare(b.name))
  }
  return [...map.values()].sort((a, b) => a.title.localeCompare(b.title))
})

/** 组卡与成员行都按同一把尺子过滤（搜「遮罩」能同时命中组名、包名与节点类型名） */
const visibleGroups = computed(() =>
  groups.value
    .map((g) => {
      const members = g.members.filter((m) => {
        if (onlyClosed.value && m.opened) return false
        return matchesQuery(effectiveQuery.value, [g.title, m.slug, m.market?.name || '', m.market?.description || '', ...m.types])
      })
      if (!members.length && !matchesQuery(effectiveQuery.value, [g.title])) return null
      if (onlyClosed.value && !members.length) return null
      return { ...g, members }
    })
    .filter((g): g is GroupView => !!g),
)

/** 顶栏那三个总数读的是**过滤后**的那些（人要能看出"搜出来的是这些"，不是全账） */
const tallyPackages = computed(() => visibleGroups.value.reduce((n, g) => n + g.members.length, 0))
const tallyNodes = computed(() => visibleGroups.value.reduce((n, g) => n + g.typeCount, 0))

function toggleGroup(id: string) {
  const next = new Set(expanded.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expanded.value = next
}

/** 屏上「打开那张图」那一步：与节点库工作流 Tab 同一个事件，不另开第二条通路 */
function openWorkflow(hit: UsageHit) {
  window.dispatchEvent(new CustomEvent('openaziya:open-workflow', { detail: { type: hit.page, name: hit.name } }))
}

/**
 * 开或关一枚/一组的完整三步（把它收成一条口 —— 旧的组级「全关」只写了名单，
 * 池子里那些还是 resident ⇒ 屏上点了关闭、节点库里的节点并不会消失，要等下次重启才生效）。
 * ① 写开启名单（跨刷新的状态）② 关的那些当场 disable（级联卸，节点立刻从库与画布隐形）
 * ③ 重扫装载（新开的在这一步 import 进来）→ 重建节点定义 → 再读一遍池子。
 */
async function applyOpened(slugs: string[], want: boolean, okText: string) {
  const set = new Set(slugs)
  const next = [...new Set([...[...openedSet.value].filter((s) => !set.has(s)), ...(want ? slugs : [])])].sort()
  const apiBase = getHttpBase()
  if (!apiBase) {
    notice.value = { kind: 'err', text: '还没连上后端 ⇒ 开启状态改不了' }
    return
  }
  try {
    await putPackagesState(apiBase, String(buildConnectionConfig().token || 'mock'), next)
  } catch (e) {
    notice.value = { kind: 'err', text: `写开启状态失败：${String((e as Error)?.message || e)}` }
    return
  }
  const a = api()
  let cascaded = 0
  if (!want && a) {
    for (const s of slugs) {
      const id = a.list().find((e: Entry) => (e.slug || slugOf(e.id)) === s)?.id
      if (!id) continue
      const r = a.disable(id)
      if (r.ok) cascaded += r.unloaded?.length || 0
    }
  }
  await scanDisk()
  // 开的那些：外置档在 scanDisk 那一步就被 import + 交表 + 装配了（，光 import 不算装上）；
  // 编译期档没有那条通道，得当场 enable 才回来
  // （两档都走这一个口，谁 resident 谁就不用再动 —— 否则开发实例里"装载"点了没反应）。
  let loadedBack = 0
  if (want && a) {
    for (const s of slugs) {
      const e = a.list().find((x: Entry) => (x.slug || slugOf(x.id)) === s)
      if (e && !e.resident && a.enable(e.id).ok) loadedBack++
    }
  }
  try {
    await window.__canvasReloadNodeDefs?.()
  } catch { /* 画布未挂载 (测试/其它视图) → 下次开面板自然同步 */ }
  readPool()
  notice.value = {
    kind: 'ok',
    text:
      okText +
      (loadedBack ? `（当场装回 ${loadedBack} 枚）` : '') +
      (cascaded ? ` · 连带级联卸下 ${cascaded} 枚依赖方` + ' · 它们的节点一并隐形' : ''),
  }
}

/** 当前界面吃哪份包表：'external' = 盘上那一格（交表 → 装配也在那一步）；其余 = 编译期包表。
 *  档位判断只此一支口（`node-package-host.isExternalPackagesMode`），别在这里再读一遍 config。 */
const externalMode = computed(() => isExternalPackagesMode())

/** 大包那一行的整组开关 */
function setGroupOpened(g: GroupView, want: boolean) {
  const slugs = g.members.filter((m) => m.installed).map((m) => m.slug)
  if (!slugs.length) {
    notice.value = { kind: 'info', text: '这一组还没有已安装的节点包' }
    return Promise.resolve()
  }
  return applyOpened(slugs, want, want ? `已装载整组「${g.title}」（${slugs.length} 枚）` : `已卸载整组「${g.title}」（${slugs.length} 枚）`)
}

/** 单行开关 */
function setSlugOpened(slug: string, want: boolean) {
  return applyOpened([slug], want, want ? `已装载 ${slug}` : `已卸载 ${slug}`)
}

function togglePackageExpanded(slug: string) {
  const next = new Set(expandedPackages.value)
  if (next.has(slug)) next.delete(slug)
  else next.add(slug)
  expandedPackages.value = next
}

async function installMarketItem(m: GroupRow) {
  try {
    if (m.market?.inline) await installRemote(m.market, { registry: nodeRegistry })
    else await installBuiltin(m.slug, { registry: nodeRegistry })
    installedBump.value++
    notice.value = { kind: 'ok', text: `已安装 ${m.market?.name || m.slug}` }
    await refresh()
  } catch (e) {
    notice.value = { kind: 'err', text: `安装失败：${String((e as Error)?.message || e)}` }
  }
}

async function uninstallItem(m: GroupRow) {
  try {
    if (m.entry) {
      try { installer.uninstall(m.entry.id) } catch (e) {
        if ((e as { code?: string }).code !== 'package-in-use') throw e
        notice.value = { kind: 'err', text: `卸载失败：${m.market?.name || m.slug} 正在使用` }
        return
      }
    }
    if (onDisk.value.some((item) => item.slug === m.slug)) await applyOpened([m.slug], false, `已卸载 ${m.slug}`)
    installedBump.value++
    notice.value = { kind: 'ok', text: `已卸载 ${m.market?.name || m.slug}` }
    await refresh()
  } catch (e) {
    notice.value = { kind: 'err', text: `卸载失败：${String((e as Error)?.message || e)}` }
  }
}

async function toggleInstalled(m: GroupRow) {
  if (!m.installed) return installMarketItem(m)
  if (m.opened) {
    if (m.entry && !onDisk.value.some((item) => item.slug === m.slug)) {
      try {
        installer.setEnabled(m.entry.id, false)
        installedBump.value++
        notice.value = { kind: 'ok', text: `已禁用 ${m.market?.name || m.slug}` }
        await refresh()
      } catch (e) {
        notice.value = { kind: 'err', text: `操作失败：${String((e as Error)?.message || e)}` }
      }
    } else await setSlugOpened(m.slug, false)
  } else if (m.entry && !onDisk.value.some((item) => item.slug === m.slug)) {
    try {
      installer.setEnabled(m.entry.id, true)
      installedBump.value++
      notice.value = { kind: 'ok', text: `已启用 ${m.market?.name || m.slug}` }
      await refresh()
    } catch (e) {
      notice.value = { kind: 'err', text: `操作失败：${String((e as Error)?.message || e)}` }
    }
  } else await setSlugOpened(m.slug, true)
}

/** 导入 .azpkg（2026-12-07 分发标准）：pickFile → POST /api/node-packages/import → 契约闸/落盘/物化全在后端；
 *  同 id 已存在 → needsForce 弹确认（写明升级/降级）→ 带 force 重发；桌面壳没有 pickFile 时如实说明 */
async function importAzpkgFlow(force = false, pickedPath?: string, forceBlueprints = false) {
  const electron = (window as unknown as { electron?: { pickFile?: (p?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }) => Promise<string | null> } }).electron
  let file = pickedPath || ''
  if (!file) {
    if (!electron?.pickFile) {
      notice.value = { kind: 'info', text: '导入 .azpkg 需在桌面应用进行 · 网页态请把包解压进节点包目录后点 ⟳' }
      return
    }
    file = (await electron.pickFile({ title: '选择节点包（.azpkg）', filters: [{ name: 'Aziya 节点包', extensions: ['azpkg'] }] })) || ''
    if (!file) return
  }
  const cfg = buildConnectionConfig()
  if (!cfg.httpBase) { notice.value = { kind: 'err', text: '还没连上后端 ⇒ 导入不了' }; return }
  importing.value = true
  notice.value = { kind: 'info', text: '正在校验导入…' }
  try {
    const r = await (restFetch(cfg, '/api/node-packages/import', { method: 'POST', timeout: 60000, body: { file, force, forceBlueprints, allowBlueprintDowngrade: forceBlueprints } }) as Promise<{ ok?: boolean; needsForce?: boolean; id?: string; version?: string; oldVersion?: string; newVersion?: string; downgrade?: boolean; workflows?: number; blueprintErrors?: string[]; blueprintReport?: Array<{ note?: string }>; error?: string }>)
    if (r.needsForce && r.blueprintErrors?.length) {
      const go = await askConfirm({ title: '蓝图撞版本', body: r.blueprintErrors.join('\n') + '\n\n确定覆盖本机蓝图（旧版会保留进历史表）？', cta: '覆盖蓝图', destructive: true })
      if (go) await importAzpkgFlow(force, file, true)
      else notice.value = { kind: 'info', text: '已取消蓝图覆盖' }
      return
    }
    if (r.needsForce) {
      const dir = r.downgrade ? '降级' : '升级'
      const go = await askConfirm({ title: `覆盖安装 ${r.id}`, body: `已装 v${r.oldVersion || '—'} · 导入 v${r.newVersion || '—'}` + ` (${dir}) · 将覆盖包目录` + ' · 预设工作流与用户改过的图保留 · 确定覆盖?', cta: '覆盖安装', destructive: true })
      if (go) await importAzpkgFlow(true, file, forceBlueprints)
      else notice.value = { kind: 'info', text: '已取消覆盖' }
      return
    }
    if (r.ok) {
      const bpNotes = (r.blueprintReport || []).map((x) => x.note).filter(Boolean)
      notice.value = {
        kind: 'ok',
        text: `已导入 ${r.id} v${r.version}` +
          ` · 预设工作流 ${r.workflows || 0} 张` +
          (bpNotes.length ? ' · 蓝图 ' + bpNotes.join(' / ') : '') +
          ' · 点 ⟳ 或重启后装载',
      }
      await refresh()
    } else {
      notice.value = { kind: 'err', text: `导入失败：${r.error || '未知错误'}` }
    }
  } catch (e) {
    notice.value = { kind: 'err', text: `导入失败：${String((e as Error)?.message || e)}` }
  } finally {
    importing.value = false
  }
}

/** 盘上物理删除（区别于「禁用/池内卸载」）：删 node-packages/<id> 目录 + package-data + 开启状态，后端一并重建登记表 */
async function removeOnDisk(slug: string) {
  const go = await askConfirm({ title: `删除 ${slug}`, body: `将从节点包目录删除 ${slug}` + ' · 含其节点 预设工作流与私有数据' + ` package-data/${slug}` + ' · 不可恢复 · 确定删除?', cta: '删除', destructive: true })
  if (!go) return
  const cfg = buildConnectionConfig()
  if (!cfg.httpBase) { notice.value = { kind: 'err', text: '还没连上后端 ⇒ 删不了' }; return }
  try {
    const r = await (restFetch(cfg, `/api/node-packages/${encodeURIComponent(slug)}`, { method: 'DELETE', timeout: 30000 }) as Promise<{ ok?: boolean; error?: string; removedData?: boolean }>)
    if (r.ok) {
      notice.value = { kind: 'ok', text: `已删除 ${slug}${r.removedData ? '（私有数据一并清除）' : ''}` }
      await refresh()
    } else {
      notice.value = { kind: 'err', text: `删除失败：${r.error || '未知错误'}` }
    }
  } catch (e) {
    notice.value = { kind: 'err', text: `删除失败：${String((e as Error)?.message || e)}` }
  }
}

async function pullRemoteCatalog() {
  const url = remoteUrl.value.trim()
  if (!url) {
    notice.value = { kind: 'err', text: '请输入远程索引 URL' }
    return
  }
  remoteLoading.value = true
  notice.value = { kind: 'info', text: '拉取远程目录…' }
  try {
    const result = await fetchRemoteCatalog(url)
    if (result.errors.length) notice.value = { kind: 'err', text: result.errors.join('；') }
    else {
      remoteCatalog.value = result.catalog
      notice.value = { kind: 'ok', text: `已拉取远程目录（${result.catalog.length} 个包）` }
    }
  } catch (e) {
    notice.value = { kind: 'err', text: `拉取失败：${String((e as Error)?.message || e)}` }
  } finally {
    remoteLoading.value = false
  }
}
/** 界面上隐形的节点类型名数 (未装载包贡献, 库与画布同源) */
const hiddenTypeCount = ref(0)
/** 宽度与节点库共用同一把键：切「节点库 / 节点包」时左栏不该跳宽（用户 2026-10-21：「跟节点库那样」） */
const LIB_WIDTH_KEY = 'alpha_node_library_width'
const panelWidth = ref(240)
try {
  const w = parseInt(localStorage.getItem(LIB_WIDTH_KEY) || '', 10)
  if (!Number.isNaN(w)) panelWidth.value = Math.max(180, Math.min(420, w))
} catch { /* 存储读不到就用默认宽 */ }
const totalPackages = computed(() => groups.value.reduce((n, g) => n + g.members.length, 0))
/** 兜底包那组默认收起 */
const backendOpen = ref(false)
function toggleBackend(): void { backendOpen.value = !backendOpen.value }

/** 已装载且 inject 指向 target 的包 = target 的依赖方 */
function dependentsOf(id: string): Entry[] {
  return entries.value.filter((e) => e.resident && e.inject.some((d) => d === id || d === slugOf(id)))
}

function slugOf(id: string): string {
  return id.split('.').join('-')
}

/** 包根归属: 'primitives:' 前缀 = 原语包根, 其余 = 板块/容器包根 */
function rootOf(id: string): string {
  return id.startsWith('primitives:') ? '原语' : '板块'
}

/**
 * 装卸成功后同步节点库: 池状态变了, 但 _nodesDef 只在 loadAndRegisterAll 时重建,
 * 不刷新的话库里的条目会「卸了还在」。刷新通道由 CanvasPanel 挂在 window 上。
 */
async function syncLibrary() {
  try {
    await window.__canvasReloadNodeDefs?.()
  } catch {
    /* 画布未挂载 (测试/其它视图) → 下次开面板自然同步 */
  }
  refresh()
}

async function onLoad(target: Entry | string) {
  const a = api()
  const key = typeof target === 'string' ? target : target.id
  if (!a) return
  const r = a.load(key)
  notice.value = {
    kind: r.ok ? 'ok' : 'err',
    text: r.ok
      ? `已加载 [${r.id}]${r.reloaded.length > 1 ? ` · 依赖方自动回归 ${r.reloaded.slice(1).join(', ')}` : ''}`
      : `加载失败 [${key}]: ${r.reason}`,
  }
  confirmId.value = ''
  if (r.ok) await syncLibrary()
  else refresh()
}

async function onUnload(e: Entry) {
  const a = api()
  if (!a) return
  const deps = dependentsOf(e.id)
  if (deps.length && confirmId.value !== e.id) {
    confirmId.value = e.id
    notice.value = {
      kind: 'info',
      text:
        `[${e.id}] 被 ${deps.length} 个包依赖: ${deps.map((d) => d.id).join(', ')} —— ` +
        '禁用将级联撤销这些依赖方 (它们的节点也一并从库与画布消失), 且刷新后依赖方因依赖被禁用而装不上',
    }
    return
  }
  const r = a.disable(e.id)
  notice.value = { kind: r.ok ? 'ok' : 'err', text: r.reason }
  confirmId.value = ''
  if (r.ok) await syncLibrary()
  else refresh()
}

/** 会话级撤销: 只动内存池, 刷新即由 glob 清单重装 (热装卸调试用) */
async function onSessionUnload(e: Entry) {
  const a = api()
  if (!a) return
  const deps = dependentsOf(e.id)
  // 有依赖方 → 级联卸载; 无依赖方 → 受保护卸载 (被依赖即拒绝, 此分支下必不触发)
  const r = deps.length ? a.unload(e.id) : a.unloadProtected(e.id)
  notice.value = { kind: r.ok ? 'info' : 'err', text: `${r.reason} —— 刷新后会重新装载` }
  confirmId.value = ''
  if (r.ok) await syncLibrary()
  else refresh()
}

/** 启用 = 清禁用集 + 即时装载 (依赖它的挂起包自动回归) */
async function onEnable(e: Entry) {
  const a = api()
  if (!a) return
  const r = a.enable(e.id)
  notice.value = { kind: r.ok ? 'ok' : 'err', text: r.reason }
  confirmId.value = ''
  if (r.ok) await syncLibrary()
  else refresh()
}

async function onReload(e: Entry) {
  const a = api()
  if (!a) return
  const r = a.reload(e.id)
  notice.value = {
    kind: r.ok ? 'ok' : 'err',
    text: r.ok ? `已重载 [${r.id}]` : `重载失败 [${e.id}]: ${r.reason}`,
  }
  confirmId.value = ''
  await syncLibrary()
}

function onCancelConfirm() {
  confirmId.value = ''
  notice.value = null
}

onMounted(refresh)
</script>

<template>
  <!-- 外观 = 节点库那一套（.alpha-lib__* 同一份规则），不再另起一套卡片样式。
       用户 2026-10-21：「跟节点库那样，别搞特殊」；旁白式说明整段撤掉，只留错误与读数。 -->
  <div
    class="alpha-pkgs"
    :class="embedded ? 'alpha-pkgs--embedded' : 'alpha-lib'"
    :style="embedded ? undefined : { width: panelWidth + 'px' }"
  >
    <div :class="embedded ? 'alpha-pkgs__inner' : 'alpha-lib__inner'">
      <PanelFrameHeader v-if="!embedded" class="alpha-lib__header">
        <PanelFrameTitle class="alpha-lib__title">节点包</PanelFrameTitle>
        <div class="alpha-lib__header-actions">
          <span class="alpha-lib__count">{{ visibleGroups.length }} 组 · {{ tallyPackages }} 枚 · {{ tallyNodes }} 颗</span>
          <PanelFrameActionButton class="alpha-lib__header-btn" title="导入 .azpkg 节点包" aria-label="导入 .azpkg 节点包" @click="importAzpkgFlow()">{{ importing ? '…' : '⤓' }}</PanelFrameActionButton>
          <PanelFrameActionButton class="alpha-lib__header-btn" title="重新扫描" aria-label="重新扫描" @click="refresh">⟳</PanelFrameActionButton>
          <PanelFrameActionButton v-if="onBack" class="alpha-lib__header-btn" title="返回节点库" aria-label="返回节点库" @click="onBack()">←</PanelFrameActionButton>
        </div>
      </PanelFrameHeader>

      <div v-if="embedded" class="alpha-pkgs__tools">
        <span class="alpha-pkgs__tally">{{ visibleGroups.length }} 组 · {{ tallyPackages }} 枚 · {{ tallyNodes }} 颗</span>
        <button class="alpha-pkgs__chip" :class="{ 'is-on': onlyClosed }" :aria-pressed="onlyClosed" title="只看没装载的" @click="onlyClosed = !onlyClosed">未装载</button>
        <button class="alpha-pkgs__chip" title="导入 .azpkg 节点包" @click="importAzpkgFlow()">{{ importing ? '导入中…' : '导入 .azpkg' }}</button>
        <button class="alpha-pkgs__link alpha-pkgs__rescan" title="重新扫描" @click="refresh">⟳</button>
      </div>

      <PanelFrameSearchRow v-if="!embedded" class="alpha-pkgs__search-row">
        <AnSearch v-model="localQuery" class="alpha-lib__search" placeholder="搜组名 / 包名 / 节点名…" />
        <button class="alpha-pkgs__chip" :class="{ 'is-on': onlyClosed }" :aria-pressed="onlyClosed" title="只看没装载的" @click="onlyClosed = !onlyClosed">未装载</button>
      </PanelFrameSearchRow>

      <div class="alpha-pkgs__remote">
        <input
          v-model="remoteUrl"
          class="alpha-pkgs__remote-input"
          placeholder="远程索引 URL（…/index.json）"
          @keyup.enter="pullRemoteCatalog"
        />
        <button class="alpha-pkgs__btn" type="button" :disabled="remoteLoading" @click="pullRemoteCatalog">
          {{ remoteLoading ? '拉取中…' : '拉取目录' }}
        </button>
      </div>

      <div v-if="notice" class="alpha-pkgs__notice" :class="'alpha-pkgs__notice--' + notice.kind">{{ notice.text }}</div>
      <div v-if="apiMissing" class="alpha-pkgs__notice alpha-pkgs__notice--err">节点包 API 未就绪</div>
      <div v-if="usageError" class="alpha-pkgs__notice alpha-pkgs__notice--err">关联工作流没读到（{{ usageError }}）</div>

      <div v-if="blockedPkgs.length" class="alpha-pkgs__blocked">
        <div class="alpha-pkgs__notice alpha-pkgs__notice--err">未通过检查 {{ blockedPkgs.length }} 只 · 修完点 ⟳ 重新扫描 · 规则见 node-packages/PACKAGE-CONTRACT.md</div>
        <div v-for="b in blockedPkgs" :key="b.slug" class="alpha-pkgs__blocked-item">
          <span class="alpha-pkgs__blocked-slug">▸ {{ b.slug }}</span>
          <ul class="alpha-pkgs__blocked-errors"><li v-for="(e, i) in b.errors" :key="i">{{ e }}</li></ul>
        </div>
      </div>

      <div class="alpha-lib__content">
        <PanelFrameEmpty v-if="!visibleGroups.length && !apiMissing" class="alpha-lib__empty" :text="groups.length ? '没有符合条件的包（清空搜索或取消「未装载」）' : '暂无节点包'" />

        <div v-for="g in visibleGroups" :key="g.id" class="alpha-lib__category">
          <div class="alpha-lib__category-header" :title="g.title" @click="toggleGroup(g.id)">
            <span class="alpha-lib__category-chevron alpha-pkgs__fold">{{ expanded.has(g.id) ? '▾' : '▸' }}</span>
            <span class="alpha-lib__category-name">{{ g.title }}</span>
            <span class="alpha-pkgs__sub">{{ g.members.length }} 枚 · {{ g.typeCount }} 颗节点<template v-if="g.unknownCount"> · {{ g.unknownCount }} 枚无清单</template><template v-if="usageError"> · 关联读不到</template><template v-else-if="g.hits.length"> · {{ g.hits.length }} 张图在用</template></span>
            <button
              class="alpha-pkgs__sw"
              :class="{ 'is-on': g.state === 'all-on', 'is-mixed': g.state === 'some' }"
              role="switch"
              :aria-checked="g.state !== 'none'"
              :title="g.state === 'all-on' ? '卸载整组' + (g.hits.length ? '：' + g.hits.length + ' 张图上的这些节点会隐形' : '') : '装载整组'"
              @click.stop="setGroupOpened(g, g.state !== 'all-on')"
            ></button>
          </div>
          <div v-if="expanded.has(g.id)" class="alpha-lib__category-items">
            <template v-for="m in g.members" :key="m.slug">
            <PanelFrameRow class="alpha-lib__item alpha-pkgs__row" :title="tipOf(m, g)">
              <button class="alpha-pkgs__fold" type="button" :aria-expanded="expandedPackages.has(m.slug)" @click.stop="togglePackageExpanded(m.slug)">
                {{ expandedPackages.has(m.slug) ? '▾' : '▸' }}
              </button>
              <span class="alpha-lib__item-icon">▣</span>
              <button class="alpha-pkgs__row-main" type="button" @click.stop="togglePackageExpanded(m.slug)">
                <div class="alpha-lib__item-info">
                  <span class="alpha-lib__item-label"><span class="alpha-lib__item-name">{{ m.market?.name || m.slug }}</span></span>
                  <span class="alpha-lib__item-desc">{{ descOf(m) }}</span>
                </div>
              </button>
              <span class="alpha-pkgs__meta">{{ m.installed ? (m.opened ? '已装载' : '未装载') : '可安装' }}<template v-if="m.known"> · {{ m.types.length }} 颗</template><template v-if="m.hits.length"> · {{ m.hits.length }} 图</template></span>
              <button
                class="alpha-pkgs__sw"
                :class="{ 'is-on': m.opened }"
                role="switch"
                :aria-checked="m.opened"
                :title="m.installed ? (m.opened ? '禁用' : '启用') : '安装'"
                @click.stop="toggleInstalled(m)"
              ></button>
            </PanelFrameRow>
            <div v-if="expandedPackages.has(m.slug)" class="alpha-pkgs__detail">
              <div class="alpha-pkgs__detail-desc">{{ m.market?.description || descOf(m) }}</div>
              <div class="alpha-pkgs__detail-meta">
                <span>v{{ m.market?.version || m.entry?.manifest?.version || '—' }}</span>
                <span>{{ m.installed ? (m.opened ? '已装载' : '未装载') : '未安装' }}</span>
                <span v-if="m.market?.author">{{ m.market.author }}</span>
                <span v-if="m.types.length">{{ m.types.slice(0, 4).join('、') }}{{ m.types.length > 4 ? ` 等 ${m.types.length} 颗` : '' }}</span>
              </div>
              <div class="alpha-pkgs__detail-actions">
                <button v-if="!m.installed" class="alpha-pkgs__btn alpha-pkgs__btn--primary" type="button" @click="installMarketItem(m)">安装</button>
                <template v-else>
                  <button class="alpha-pkgs__btn" type="button" @click="toggleInstalled(m)">{{ m.opened ? '禁用' : '启用' }}</button>
                  <button class="alpha-pkgs__btn alpha-pkgs__btn--danger" type="button" @click="uninstallItem(m)">卸载</button>
                  <button v-if="onDisk.some((d) => d.slug === m.slug)" class="alpha-pkgs__btn alpha-pkgs__btn--danger" type="button" title="物理删除：连包目录与私有数据一起删（不可恢复）" @click="removeOnDisk(m.slug)">删除</button>
                  <button v-if="m.entry" class="alpha-pkgs__btn" type="button" @click="onReload(m.entry)">重载</button>
                </template>
              </div>
            </div>
            </template>
            <div v-if="g.hits.length" class="alpha-pkgs__used">
              <span class="alpha-pkgs__usedlabel">在用</span>
              <button v-for="h in g.hits" :key="h.page" class="alpha-pkgs__wf" :title="h.types.join('、')" @click.stop="openWorkflow(h)">{{ h.name }}</button>
            </div>
          </div>
        </div>

        <div v-if="backendEntries.length" class="alpha-lib__category">
          <div class="alpha-lib__category-header" @click="toggleBackend">
            <span class="alpha-lib__category-chevron">{{ backendOpen ? '▾' : '▸' }}</span>
            <span class="alpha-lib__category-name">后端定义</span>
            <span class="alpha-lib__category-count">{{ backendEntries.length }}</span>
          </div>
          <div v-if="backendOpen" class="alpha-lib__category-items">
            <div v-for="e in backendEntries" :key="e.id" class="alpha-lib__item" :title="e.id">
              <span class="alpha-lib__item-icon">◈</span>
              <div class="alpha-lib__item-info">
                <span class="alpha-lib__item-label"><span class="alpha-lib__item-name">{{ String(e.id).replace(/^backend:/, '') }}</span></span>
                <span class="alpha-lib__item-desc">{{ (e.manifest?.types || []).length }} 颗节点</span>
              </div>
              <button class="alpha-pkgs__sw" :class="{ 'is-on': e.resident }" role="switch" :aria-checked="e.resident" @click.stop="e.resident ? onUnload(e) : onEnable(e)"></button>
            </div>
          </div>
        </div>

        <div class="alpha-pkgs__foot">
          <button class="alpha-pkgs__link" @click="showAdvanced = !showAdvanced">{{ showAdvanced ? '收起高级' : '高级' }}</button>
          <span v-if="residue && !residue.ok" class="alpha-pkgs__warn" :title="residue.residue.join(' / ')">残留 {{ residue.residue.length }}</span>
        </div>

        <template v-if="showAdvanced">
          <div v-for="e in resident" :key="e.id" class="alpha-pkgs__advrow">
            <span class="alpha-pkgs__advname" :title="e.id">{{ e.slug || e.id }}</span>
            <span class="alpha-pkgs__advmeta">{{ e.manifest?.version ? 'v' + e.manifest.version : '—' }}<template v-if="refCounts[e.id]"> · 被依赖 {{ refCounts[e.id] }}</template></span>
            <div class="alpha-pkgs__advacts">
              <template v-if="confirmId === e.id">
                <button class="alpha-pkgs__btn alpha-pkgs__btn--danger" @click="onUnload(e)">确认卸载</button>
                <button class="alpha-pkgs__btn" @click="onCancelConfirm">取消</button>
              </template>
              <template v-else>
                <button class="alpha-pkgs__btn" title="真卸载：跨刷新不再装载" @click="onUnload(e)">卸载</button>
                <button class="alpha-pkgs__btn" title="只在本会话撤销（刷新即回来）" @click="onSessionUnload(e)">本会话</button>
                <button class="alpha-pkgs__btn" title="卸载后立刻重新装载" @click="onReload(e)">重载</button>
              </template>
            </div>
          </div>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* 这面面板不另起皮肤：整体套节点库的 .alpha-lib__*（同一份规则住 alpha-design-tokens.css）。
   这里只补三样：开关、错误条、高级区。 */

/* 嵌进节点库那一页：铺满剩余高度、自成一个滚动区（库的 content 是 overflow:hidden 的） */
.alpha-pkgs--embedded {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  min-height: 0;
  background: transparent;
}
.alpha-pkgs__inner { display: flex; flex-direction: column; flex: 1; min-height: 0; }
.alpha-pkgs .alpha-lib__header { flex-shrink: 0; padding: 0 8px; border-bottom: 1px solid var(--an-border); }
.alpha-pkgs .alpha-lib__content { flex: 1; min-height: 0; overflow-y: auto; display: block; padding: 2px 8px 12px; }
.alpha-pkgs__tally { flex: 1 1 auto; color: var(--an-muted-foreground); font: var(--an-font-micro); letter-spacing: 0.02em; }
.alpha-pkgs__rescan { font-size: var(--an-text-base2); }
.alpha-pkgs__tools {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 10px 4px;
}

/* 排版：与「正规软件」那一档对齐 —— 行高稳、名称半粗、说明一行省略、读数不跳 */
.alpha-pkgs .alpha-lib__category-header { padding: 9px 8px 6px; }
/* 组名不许被挤没：flex:none 保住内容宽，压缩量全部给右侧读数（sub 能省略）。
   实测「界面骨架」四个字被 margin-left:auto 的 sub 顶到零宽，组名整行消失（2026-11-20）。 */
.alpha-pkgs .alpha-lib__category-name {
  flex: none;
  max-width: 60%;
  font: var(--an-font-micro);
  letter-spacing: 0.04em;
  overflow: hidden;
  text-overflow: ellipsis;
}
.alpha-pkgs__sub { flex: 1 1 auto; min-width: 0; }
.alpha-pkgs .alpha-lib__item { min-height: 22px; padding: 0 8px; border-radius: var(--an-radius-sm); }
.alpha-pkgs .alpha-lib__item-info { min-width: 0; }
.alpha-pkgs .alpha-lib__item-label { min-width: 0; font-size: var(--azb-item-title-size); font-weight: 600; line-height: 1.35; }
.alpha-pkgs .alpha-lib__item-name {
  font-size: var(--an-text-lg);
  font-weight: 600;
  letter-spacing: 0.01em;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 芯片与「全部节点」那一页同尺寸（--an-lib-icon 定义在 NodeLibraryPanel 的 .alpha-lib 上，
   这一页嵌在它里面，所以继承得到）；这两行的图标是字符 ▣/◈，所以给的是字号不是 svg 尺寸 */
.alpha-pkgs .alpha-lib__item-icon { width: var(--an-lib-icon); height: var(--an-lib-icon); font-size: var(--an-text-2xl); }
.alpha-pkgs .alpha-lib__item-desc {
  font: var(--an-font-micro);
  line-height: 1.45;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 库里的行是「可拖进画布」的（cursor:grab）；这面是管理列表，不能拖 —— 别让手型骗人 */
.alpha-pkgs .alpha-lib__item { cursor: default; }

/* 成员行右侧的读数（颗数 · 图数）：说明占了 desc 那一行，读数挪到这儿 */
.alpha-pkgs__meta {
  flex: none;
  margin-left: auto;
  color: var(--an-muted-foreground);
  font: var(--an-font-micro);
  white-space: nowrap;
}

/* 组头那行小读数：与成员行的 desc 同一档灰，不抢标题 */
.alpha-pkgs__sub {
  margin-left: auto;
  color: var(--an-muted-foreground);
  font: var(--an-font-micro);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.alpha-pkgs__search-row .alpha-lib__search { flex: 1; min-width: 0; margin: 0; }
.alpha-pkgs__sub + .alpha-pkgs__sw { margin-left: 8px; }

.alpha-pkgs__remote { display: flex; gap: 6px; padding: 0 10px 8px; }
.alpha-pkgs__remote-input {
  flex: 1 1 auto;
  min-width: 0;
  height: 26px;
  padding: 0 8px;
  border-radius: var(--an-radius-sm);
  border: 1px solid var(--an-input-border);
  background: var(--an-input);
  color: var(--an-card-foreground);
  font: var(--an-font-caption);
  outline: none;
}
.alpha-pkgs__remote-input:focus { border-color: var(--an-primary); }
/* 批次 3 · 窄屏下计数/工具/远程输入行不再互挤，仅 <1024 生效 */
@media (max-width: 1023px) {
  .alpha-pkgs__tools { flex-wrap: wrap; }
  .alpha-pkgs__tally { flex: 1 1 100%; }
  .alpha-pkgs__remote { flex-wrap: wrap; }
  .alpha-pkgs__remote-input { flex: 1 1 140px; }
  .alpha-pkgs__sub { white-space: normal; }
}
@media (max-width: 639px) {
  .alpha-pkgs__remote-input { flex: 1 1 100%; }
}
.alpha-pkgs__fold {
  flex: none;
  width: 14px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--an-muted-foreground);
  cursor: pointer;
}
.alpha-pkgs__row-main {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.alpha-pkgs__detail {
  margin: 2px 8px 8px 30px;
  padding: 8px 9px;
  border: 1px solid var(--an-border);
  border-radius: var(--an-radius-sm);
  background: var(--an-hover);
}
.alpha-pkgs__detail-desc { color: var(--an-muted-foreground); font: var(--an-font-caption); line-height: 1.5; }
.alpha-pkgs__detail-meta { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; color: var(--an-muted-foreground); font: var(--an-font-micro); }
.alpha-pkgs__detail-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.alpha-pkgs__btn--primary { color: var(--an-primary); border-color: var(--an-primary); }
.alpha-pkgs__btn:disabled { opacity: 0.55; cursor: default; }

/* 展开后底部一行「在用」：点图名 = 打开那张图 */
.alpha-pkgs__used {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 2px 8px 6px 28px;
}
.alpha-pkgs__usedlabel { color: var(--an-muted-foreground); font: var(--an-font-micro); }
.alpha-pkgs__wf {
  padding: 0 6px;
  border-radius: var(--an-radius-pill);
  border: 1px solid var(--an-input-border);
  background: transparent;
  color: var(--an-muted-foreground);
  font: var(--an-font-micro);
  cursor: pointer;
}
.alpha-pkgs__wf:hover { color: var(--an-primary); border-color: var(--an-primary); }

/* 组 / 包两级开关：一枚胶囊，开 = 主色，半开 = 滑块居中 */
.alpha-pkgs__sw {
  flex: none;
  position: relative;
  width: 26px;
  height: 15px;
  padding: 0;
  border-radius: var(--an-radius-pill);
  border: 1px solid var(--an-input-border);
  background: var(--an-input);
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.alpha-pkgs__sw::after {
  content: '';
  position: absolute;
  top: 1px;
  left: 1px;
  width: 11px;
  height: 11px;
  border-radius: 50%;
  background: var(--an-muted-foreground);
  transition: transform 0.15s ease, background 0.15s ease;
}
.alpha-pkgs__sw.is-on {
  background: var(--an-primary);
  border-color: var(--an-primary);
}
.alpha-pkgs__sw.is-on::after {
  transform: translateX(11px);
  background: #fff;
}
.alpha-pkgs__sw.is-mixed::after {
  transform: translateX(5px);
}

/* 「只看没装载的」小胶囊（与节点库那枚收藏钮同一档） */
.alpha-pkgs__chip {
  flex: none;
  margin-left: 4px;
  padding: 1px 7px;
  border-radius: var(--an-radius-pill);
  border: 1px solid var(--an-input-border);
  background: transparent;
  color: var(--an-muted-foreground);
  font: var(--an-font-micro);
  cursor: pointer;
}
.alpha-pkgs__chip.is-on {
  color: var(--an-primary);
  border-color: var(--an-primary);
}

/* 错误 / 提示：只有真出错才出现（旁白式说明已撤） */
.alpha-pkgs__notice {
  padding: 5px 12px;
  font: var(--an-font-caption);
  border-bottom: 1px solid var(--an-border);
  color: var(--an-muted-foreground);
  word-break: break-all;
}
.alpha-pkgs__notice--ok { color: var(--an-primary); }
.alpha-pkgs__notice--err { color: var(--destructive-background); }

/* 未通过检查区块（2026-12-14）：包作者的错误反馈常驻位 —— slug 加粗、逐条原因缩进列表 */
.alpha-pkgs__blocked { border-bottom: 1px solid var(--an-border); padding-bottom: 6px; }
.alpha-pkgs__blocked .alpha-pkgs__notice--err { font-weight: 600; }
.alpha-pkgs__blocked-slug { display: block; padding: 2px 12px 0; font: var(--an-font-caption); font-weight: 700; color: var(--destructive-background); }
.alpha-pkgs__blocked-errors { margin: 2px 0 4px; padding-left: 28px; }
.alpha-pkgs__blocked-errors li { font: var(--an-font-caption); color: var(--an-muted-foreground); word-break: break-all; }

/* 底部高级区：一行链接 + 收起后的紧凑列表 */
.alpha-pkgs__foot {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 8px 10px 14px;
}
.alpha-pkgs__link {
  border: none;
  background: transparent;
  color: var(--an-muted-foreground);
  font: var(--an-font-caption);
  cursor: pointer;
  padding: 0;
}
.alpha-pkgs__link:hover { color: var(--an-card-foreground); }
.alpha-pkgs__warn { margin-left: auto; font: var(--an-font-micro); color: var(--destructive-background); }
.alpha-pkgs__advrow {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 10px;
  font: var(--an-font-caption);
}
.alpha-pkgs__advname { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.alpha-pkgs__advmeta { flex: none; color: var(--an-muted-foreground); font: var(--an-font-micro); }
.alpha-pkgs__advacts { flex: none; display: flex; gap: 6px; }
.alpha-pkgs__btn {
  padding: 0 8px;
  border-radius: var(--an-radius-sm);
  border: 1px solid var(--an-input-border);
  background: transparent;
  color: var(--an-card-foreground);
  font: var(--an-font-micro);
  cursor: pointer;
}
.alpha-pkgs__btn:hover { background: var(--an-hover); }
.alpha-pkgs__btn--danger { color: var(--destructive-background); border-color: currentColor; }
</style>
