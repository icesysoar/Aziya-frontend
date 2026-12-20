// node-packages/index.ts — 节点包**唯一装载器**（nodes-24 统一落点 + nodes-19 自包含标准）。包根路径已固化：全仓节点包只认 `src/node-packages/<slug>/` 这一个目录，
// 一节点 = 一文件夹（`index.ts` 能力包 + `Board.vue` 使用态渲染 + `node.json` + `executor.ts`）。原语与板块不再分家（原 `src/primitives/` 与 `src/workflow-engine/nodes/` 两根已并入此处），
// 二者只是 id 命名空间之差（`primitives:<slug>` = 原语）—— 一张池、一次 define+load；顺序不再是硬约束：`defineAndLoadAll` 的不动点重试会让原语先于依赖它的板块装载。新增节点：
// `npm run new:node -- <slug>`（落点即此目录）或手工建 `<slug>/`；装配统一经 `loadNodePackage()` —— manifest → inject 依赖 → invariant 强自检（fail-fast）→ apply(scope)，
// 包内所有注册走 `scope.effect`、`scope.dispose()` 级联全清。热装卸：池收敛到 `node-graph.ts` 单例后装载与卸载运行时对称成一对 —— define（启动期全量做完）→ load(id) → unload(id)（级联撤销 + 依赖方挂起）→ 再 load 被依赖的包时依赖方自动重载，故单节点可反复装卸验证零残留、不必刷页面。「卸载后刷新又装回来」**不是漏清**：
// 包清单由 `import.meta.glob` 在编译期写进产物，刷新必重跑 `registerAllPackages` 且原先无过滤口 ⇒ 跨刷新保持卸下须走 disable/enable（禁用集在 `package-enablement.ts`，
// 经 ui-state 白名单镜像到 `data/ui-state.json`）。未装载/被禁用的包 = 它的节点类型**整套隐形**（`syncHiddenNodeTypes`）：节点库不再列它、画布上它的既有节点不再渲染、依赖它而被挡下的包一并隐形；**隐形只作用于呈现层，文档数据不删**，重新启用即原样回来。
// 环境兼容（C6）：纯 Node（type-stripping）下无 `import.meta.env`/glob ⇒ 跳过装载（node:test 不依赖节点注册）；Vite/Vitest 下 glob 被静态改写，装载各包 `index.ts` 后再经 `registerAllPackages` 统一装配。
// glob 是编译期展开，新建 `<slug>/` 需 Vite 重扫（dev 保存即触发）才进表；不重扫也可用 `loadNodeModuleInline(id, mod)` 直接登记并装载。
import {
  canUnloadNode,
  computeRefCounts,
  type CapabilityScope,
  type PackageManifest,
  type LoadedPackageRecord,
  type NodePackageModule,
} from './../src/node-package.ts'
import {
  nodeGraph,
  isPrimitiveId,
  defineAndLoadAll,
  registerPackageSlug,
  resolvePackageId,
  slugOfPackageId,
  packageSlugEntries,
} from './../src/node-graph.ts'
// 持久化禁用集 (跨刷新的「卸载」): define 全量、load 前过滤; 兼承「隐形节点类型」表的存放 (见其头注)
import {
  disabledIds,
  isDisabled,
  setDisabled,
  setHiddenNodeTypes,
  hiddenNodeTypes,
} from './../src/sys-package-enablement.ts'
// 无出处节点的「包可归」判据（兜底包按 category 折，与上面那条隐形口共用）
import {
  BACKEND_PKG_PREFIX,
  backendPackages,
  computeBackendPackages,
  hiddenTypesOfDisabledBackend,
  setBackendPackages,
} from './../src/node-provenance.ts'
// Fiber 状态机（叶子模块）—— 全局表即唯一真相，本模块不再自持镜像池
import {
  FiberState,
  getFiber,
  listFibers as listAllFibers,
  subscribeFibers,
  type NodeFiber,
} from './../src/node-fiber.ts'
import { logger } from './../src/core-logger.ts'

// 用 import.meta.env 区分构建环境: Vite/Vitest 会静态改写下述 glob 调用; 纯 Node 走空装载。
const _isVite =
  typeof import.meta !== 'undefined' &&
  typeof (import.meta as { env?: { MODE?: string } }).env?.MODE === 'string'

/**
 * 节点模块表 (Node 环境为空对象; Vite/Vitest 下为 glob 静态装载结果)。
 * 路径固化在此一行: 只扫包根一级子目录的 index.ts, 原语与板块同表。
 */
// 编译期包表**不再在本文件求值**（eager glob 会被 Vite 改写成顶部静态 import，加三元开关拦不住）：
// 它搬去了 bundled-registry.ts，由那一份在被 import 时调 adoptBundledPackages() 注进来。
// 外置模式（预览包 / 装机包）根本不 import 那个文件 ⇒ 138 只包的代码不在求值期被拉起。
let packageModules: unknown = {}
/**
 * 当前这张包表来自哪一路：`disk`（盘上扫到的）> `bundled`（编译期 glob）> `none`（还没交表）。
 * **只有一张表、只有一个来源**（用户 2026-10-21：「以后就只有一个状态，不要有多个状态」）。
 * ⚠ 编译期那张在打包产物里是**无条件求值**的：eager glob 被 Rollup 摊进主 chunk 的顶层，
 * 于是 `adoptBundledPackages` 在开机代码跑之前就发生过（2026-10-21 端到端量到：外置档下
 * `[NodeCapability] 节点包自装载注册: 138 个`，而盘上只有 6 枚）。所以拦不住求值，只能
 * 让**后交来的盘表覆盖它**，并且编译期那张之后再交都不算（下面两条口的优先级就这一处定义）。
 */
let adopted = false
let diskAdopted = false
/** 注入编译期包表（只给 bundled-registry 用；已有表——尤其是盘上那张——时不再覆盖） */
export function adoptBundledPackages(mods: unknown): void {
  if (adopted || diskAdopted) return
  adopted = true
  packageModules = mods
}
/** 注入**盘上扫到**的包表：外置档里节点只从这一张来，编译期那张作废 */
export function adoptDiskPackages(mods: Record<string, unknown>): void {
  diskAdopted = true
  adopted = true
  packageModules = mods
}
/** 编译期包表交过来了吗——装载闩用它判断「装不到是还没交表，还是本来就该 0 枚」 */
export function bundledTableAdopted(): boolean {
  return adopted
}
/** 盘上那张交过来了吗 */
export function diskTableAdopted(): boolean {
  return diskAdopted
}
/** 当前表来源（面板那一格「吃的是哪张表」与锁共读它，不另推一遍） */
export function packageTableSource(): 'disk' | 'bundled' | 'none' {
  return diskAdopted ? 'disk' : adopted ? 'bundled' : 'none'
}

/** glob 键 (`./<slug>/index.ts`) → 目录名 */
function slugOfGlobKey(key: string): string {
  return key.replace(/^\.\//, '').split('/')[0]
}

/** 已装载节点包的 scope 池现由 node-graph 单例统一持有 (跨包根同一本账)。 */
function pool(): Map<string, LoadedPackageRecord> {
  const m = new Map<string, LoadedPackageRecord>()
  for (const r of nodeGraph.recordsLoaded()) m.set(r.id, { scope: r.scope, manifest: r.manifest, inject: r.inject })
  return m
}

/**
 * 包 → 节点类型名的写法集合。
 * 一个包对外贡献的类型名可能是包 id (`probe.dbase`)、目录 slug (`probe-dbase`)，
 * 而 node.json 的装配键又常取其中之一 —— 三写法一起入表，才能把界面上的名字全部对上。
 *
 * 但**光靠名字推不出来的一定要声明**：`chat-output` 注册的节点类型是中文 `聊天输出`，
 * 与 id/slug 毫无字面关系 ⇒ 只推名字的话，禁用它时界面上那个类型不会消失。
 * 因此 manifest.types 是这类包的唯一可靠来源 (未装载也可从 moduleOf 取到，define 一直在册)。
 */
function typeNamesOfPackage(id: string, slug: string | null): string[] {
  const out = new Set<string>()
  for (const raw of [id, slug ?? '']) {
    if (!raw) continue
    out.add(raw)
    out.add(raw.split('.').join('-'))
    out.add(raw.split('-').join('.'))
  }
  for (const t of nodeGraph.moduleOf(id)?.manifest?.types ?? []) {
    if (typeof t === 'string' && t) out.add(t)
  }
  return [...out]
}

/**
 * 界面隐形表 (2026-09-23): 名字表里**已知但未装载**的包 → 其节点类型名整套交给
 * `package-enablement.setHiddenNodeTypes`，由节点库剪枝与画布可见性共同消费。
 * 口径是「未装载」而非「在禁用集里」，因此三种情形一次覆盖:
 *   · 被禁用 (跨刷新的卸载)
 *   · 本会话被级联撤销 / 挂起
 *   · 依赖被禁用而装载不上 (依赖方连带隐形)
 * 装载失败但从未登记的类型 (插件节点 / UI 区块 / 蓝图 UUID) 过去**不在名字表内 ⇒ 不受影响** ——
 * 那格就是「节点包 0 / 节点库 197」对不上账的来源。现在给无出处的类型按 `category`
 * 折成兜底包（`node-provenance.ts`），它们与真包走同一条隐形口：关掉那枚兜底包，它接住的节点整套消失。
 * 传 `defs` 的那一次（拉到定义表之后）顺带重算兜底包清单；不传就沿用上一轮。
 */
export function syncHiddenNodeTypes(defs?: Record<string, { category?: unknown }> | null): string[] {
  const hidden = new Set<string>()
  const declared = new Set<string>()
  for (const { slug, id } of packageSlugEntries()) {
    for (const name of typeNamesOfPackage(id, slug)) declared.add(name)
    if (nodeGraph.isResident(id)) continue
    for (const name of typeNamesOfPackage(id, slug)) hidden.add(name)
  }
  if (defs) setBackendPackages(computeBackendPackages(defs, declared))
  for (const t of hiddenTypesOfDisabledBackend(isDisabled)) hidden.add(t)
  const list = [...hidden].sort()
  setHiddenNodeTypes(list)
  return list
}

/** 包清单条目: 已装载 + 仅登记未装载 都在内 */
export interface NodePackageEntry {
  id: string
  slug: string | null
  manifest: PackageManifest | null
  inject: string[]
  resident: boolean
  fiberState: FiberState | null
  /** 禁用态 (跨刷新的卸载)：与 resident 互斥, 禁用者装载器只 define 不 load */
  disabled: boolean
  /** 包版本 (M1 审计字段): 取 manifest.version，旧式无 manifest 包为 '0.0.0' */
  version: string
  /** 当前装载轮次 (M1): 未装载过为 null。与 fiberState 合读才知「第几次装上来是这个态」 */
  runId: number | null
}

/** 全池清单 (原语 + 板块), 含已登记未装载者 → 热装卸的可装/可卸视图 */
export function listNodePackages(): NodePackageEntry[] {
  const seen = new Set<string>()
  const out: NodePackageEntry[] = []
  const entryOf = (id: string, slug: string | null, resident: boolean): NodePackageEntry => {
    const fiber = getFiber(id)
    return {
      id,
      slug,
      manifest: nodeGraph.moduleOf(id)?.manifest ?? null,
      inject: nodeGraph.injectOf(id),
      resident,
      disabled: isDisabled(id),
      version: nodeGraph.moduleOf(id)?.manifest?.version ?? fiber?.version ?? '0.0.0',
      fiberState: fiber?.state ?? null,
      runId: fiber?.runId ?? null,
    }
  }
  for (const r of nodeGraph.recordsLoaded()) {
    seen.add(r.id)
    out.push({ ...entryOf(r.id, slugOfPackageId(r.id), true), manifest: r.manifest, inject: r.inject })
  }
  for (const { slug, id } of packageSlugEntries()) {
    if (seen.has(id)) continue
    out.push(entryOf(id, slug, false))
  }
  // 兜底包也进这张清单 —— 「节点包有几只、节点就该有几颗」这条账要连无出处的类型一起算，
  // 否则面板 0 而库里 197 那种对不上的读数还会回来。它们没有 index.ts 可装载，resident 只看禁用态。
  for (const p of backendPackages()) {
    if (seen.has(p.id)) continue
    out.push({
      id: p.id,
      slug: null,
      manifest: {
        id: p.id,
        version: '0.0.0',
        types: p.types,
        description: `后端定义表里没有包出处的这些，按分类「${p.title}」折成的兜底包`,
      } as PackageManifest,
      inject: [],
      resident: !isDisabled(p.id),
      disabled: isDisabled(p.id),
      version: '0.0.0',
      fiberState: null,
      runId: null,
    })
  }
  return out
}

/** nodes-59: 板块/容器根 Fiber 快照 (原语等其它根经 listAllNodeFibers 取) */
export function listBoardFibers(): NodeFiber[] {
  const ids = new Set(packageSlugEntries().filter((e) => !isPrimitiveId(e.id)).map((e) => e.id))
  return listAllFibers().filter((f) => ids.has(f.id))
}

/** nodes-59: 取单个包 Fiber 快照 (未记录 → undefined) */
export function getBoardFiber(id: string): NodeFiber | undefined {
  return getFiber(id)
}

/** nodes-59: 订阅 Fiber 迁移事件（透传全局订阅，供 UI/诊断消费） */
export function subscribeBoardFibers(cb: (t: import('./../src/node-fiber.ts').FiberTransition) => void): () => void {
  return subscribeFibers(cb)
}

/** nodes-59: 全量 Fiber 快照（含原语等其它包根创建者） */
export function listAllNodeFibers(): NodeFiber[] {
  return listAllFibers()
}

/** 引用计数 (nodes-20): id → 被多少个已装载包 inject 依赖（全池口径, 跨包根可见） */
export function loadedRefCounts(): Record<string, number> {
  return Object.fromEntries(computeRefCounts(pool()))
}

/**
 * 卸载保护判定 (nodes-20): 被任何已装载包 (含跨包根) inject 依赖时拒绝; 未装载返回 false。
 */
export function canUnloadBoard(id: string): { ok: boolean; reason: string } {
  return canUnloadNode(pool(), id)
}

/**
 * 受保护卸载一个已装载包 (nodes-20 语义, 原语/板块同一口径): 被依赖即拒绝, 否则 scope.dispose() 级联全清
 * (Fiber 由 nodeGraph.unload 走 ACTIVE→UNLOADING→DISPOSED)。
 * 与 unloadNodePackageById(id) 的区别: 后者是热装卸用的级联卸载 (依赖方一并撤, 可自动回归)。
 */
export function disposeBoardScope(id: string): { ok: boolean; reason: string } {
  const guard = canUnloadBoard(id)
  if (!guard.ok) return guard
  const res = nodeGraph.unload(id)
  syncHiddenNodeTypes()
  return { ok: res.ok, reason: res.ok ? `节点包 [${id}] 已卸载 (effect 级联撤销, 零残留)` : res.reason }
}

/**
 * 装载一个节点包 (运行时热装)。已装载 → 拒绝 (幂等, 不双注册)。
 * 依赖未齐 → 拒绝并列出缺失项; 装载成功后依赖它的挂起包自动重载。
 */
export function loadNodePackageById(
  idOrSlug: string,
  opts: { config?: Record<string, unknown> } = {},
): { ok: boolean; id: string; reason: string; reloaded: string[] } {
  const id = resolvePackageId(idOrSlug)
  if (!id) return { ok: false, id: String(idOrSlug), reason: `未登记的节点包: ${idOrSlug}`, reloaded: [] }
  if (nodeGraph.isResident(id)) return { ok: false, id, reason: `节点包已装载: ${id}`, reloaded: [] }
  const r = nodeGraph.load(id, { config: opts.config })
  // 显式装载即撤销禁用意图: 否则「已装载 + 在禁用集里」自相矛盾, 下次刷新又会被卸掉
  if (r.ok) setDisabled(id, false)
  syncHiddenNodeTypes()
  return { ok: r.ok, id, reason: r.reason, reloaded: r.reloaded }
}

/**
 * 热卸载一个节点包 (级联语义, nodes-60): 依赖方一并撤销并挂起, 待其依赖重新装载时自动回归。
 * 需要「被依赖即拒绝」的受保护卸货请用 disposeBoardScope(id)。
 */
export function unloadNodePackageById(idOrSlug: string): {
  ok: boolean
  id: string
  unloaded: string[]
  suspended: string[]
  reason: string
} {
  const id = resolvePackageId(idOrSlug)
  if (!id) {
    return { ok: false, id: String(idOrSlug), unloaded: [], suspended: [], reason: `未登记的节点包: ${idOrSlug}` }
  }
  const r = nodeGraph.unload(id)
  syncHiddenNodeTypes()
  return { ok: r.ok, id, unloaded: r.unloaded, suspended: r.suspended, reason: r.reason }
}

/**
 * 持久化卸载 = 禁用 (记入禁用集 + 当场级联卸)。刷新后装载器只 define 不 load, 所以它不再回来。
 * 与 unloadNodePackageById 的差别仅在这一格持久化: 后者纯内存, 刷新必被 glob 清单重装。
 * 禁用被依赖的包会连带级联撤掉依赖方 (它们随后各自因「依赖已禁用」而装不上)。
 */
export function disableNodePackageById(idOrSlug: string): {
  ok: boolean
  id: string
  disabled: boolean
  unloaded: string[]
  suspended: string[]
  reason: string
} {
  // 兜底包（`backend:<分类>`）没有模块可卸：它只是「一批无出处类型的归组」，开关就是禁用集里那一格。
  if (String(idOrSlug).startsWith(BACKEND_PKG_PREFIX)) {
    const id = String(idOrSlug)
    if (!backendPackages().some((p) => p.id === id)) return { ok: false, id, disabled: false, unloaded: [], suspended: [], reason: `没有这枚兜底包: ${id}` }
    const disabled = setDisabled(id, true)
    syncHiddenNodeTypes()
    return { ok: disabled, id, disabled, unloaded: [], suspended: [], reason: `已禁用 [${id}] (它接住的节点整套隐形, 文档不删)` }
  }
  const id = resolvePackageId(idOrSlug)
  if (!id) {
    return {
      ok: false,
      id: String(idOrSlug),
      disabled: false,
      unloaded: [],
      suspended: [],
      reason: `未登记的节点包: ${idOrSlug}`,
    }
  }
  const disabled = setDisabled(id, true)
  const off = nodeGraph.isResident(id) ? nodeGraph.unload(id) : null
  syncHiddenNodeTypes()
  return {
    ok: disabled && (!off || off.ok),
    id,
    disabled,
    unloaded: off?.unloaded ?? [],
    suspended: off?.suspended ?? [],
    reason: `已禁用 [${id}] (刷新后不再装载)` + (off ? ` · ${off.reason}` : ' (本未装载)'),
  }
}

/** 取消禁用并即时装载 (依赖它的挂起包自动回归)。 */
export function enableNodePackageById(idOrSlug: string): {
  ok: boolean
  id: string
  reason: string
  reloaded: string[]
} {
  if (String(idOrSlug).startsWith(BACKEND_PKG_PREFIX)) {
    const id = String(idOrSlug)
    if (!backendPackages().some((p) => p.id === id)) return { ok: false, id, reason: `没有这枚兜底包: ${id}`, reloaded: [] }
    setDisabled(id, false)
    syncHiddenNodeTypes()
    return { ok: true, id, reason: `已启用 [${id}]`, reloaded: [] }
  }
  const id = resolvePackageId(idOrSlug)
  if (!id) return { ok: false, id: String(idOrSlug), reason: `未登记的节点包: ${idOrSlug}`, reloaded: [] }
  setDisabled(id, false)
  if (nodeGraph.isResident(id)) return { ok: true, id, reason: `节点包已装载: ${id}`, reloaded: [] }
  const r = nodeGraph.load(id)
  syncHiddenNodeTypes()
  return { ok: r.ok, id, reason: r.ok ? `已启用 [${id}]` : r.reason, reloaded: r.reloaded }
}

/** 禁用集 (包 id 列表) */
export function listDisabledNodePackages(): string[] {
  return disabledIds()
}

/** 隐形节点类型名集 (未装载包的类型名全套, 含 id/slug/点横杠变体) —— 库与画布共同消费的真相 */
export function listHiddenNodeTypes(): string[] {
  return hiddenNodeTypes()
}

/** 重载一个节点包 = 热卸 (含级联挂起) + 再装 (依赖方自动回归)。单节点反复调试用。 */
export function reloadNodePackageById(idOrSlug: string): {
  ok: boolean
  id: string
  reason: string
  unloaded: string[]
  reloaded: string[]
} {
  const id = resolvePackageId(idOrSlug)
  if (!id) return { ok: false, id: String(idOrSlug), reason: `未登记的节点包: ${idOrSlug}`, unloaded: [], reloaded: [] }
  const off = nodeGraph.unload(id)
  const on = nodeGraph.load(id)
  if (on.ok) setDisabled(id, false) // 与显式装载同一口径: 装载成功就不该再留在禁用集里
  syncHiddenNodeTypes()
  return {
    ok: on.ok,
    id,
    reason: on.ok ? `已重载 [${id}]` : on.reason,
    unloaded: off.unloaded,
    reloaded: [id, ...on.reloaded.filter((x) => x !== id)],
  }
}

/**
 * 直接登记并装载一个包对象 (不走 glob/文件系统)。
 * 供单测与「不落盘的临时节点」使用; 与 glob 包同一套 manifest/inject/invariant/apply 校验。
 */
export function loadNodeModuleInline(id: string, mod: NodePackageModule): { ok: boolean; id: string; reason: string } {
  registerPackageSlug(String(id).split('.').join('-'), id)
  nodeGraph.define(id, mod)
  const r = nodeGraph.load(id)
  syncHiddenNodeTypes()
  return { ok: r.ok, id, reason: r.reason }
}

/** 零残留校验: 已卸载包不得留池 / 其 scope 必须已 dispose / 池中包 scope 不得已 disposed */
export function verifyNodeZeroResidue(): { ok: boolean; residue: string[] } {
  return nodeGraph.verifyZeroResidue()
}

/** 已登记但未装载的包 slug (可热装清单) */
export function listLoadableNodeIds(): string[] {
  return packageSlugEntries().filter((e) => !nodeGraph.isResident(e.id)).map((e) => e.slug)
}

/**
 * 装载并装配包根下的全部节点包 (原语 + 板块一 pass)。
 * 由 node-capability.ts 惰性触发 (规避 ESM 循环期注册表未初始化 + packageModules TDZ)。
 * 幂等: 已在池中的包计成功而不双注册，故可与热装卸/重刷并存。
 * @returns 实际成功装配的包数 (含旧式 register 兼容装载)
 */
export function registerAllPackages(): number {
  const pkgs: Array<{ slug: string; mod: NodePackageModule }> = []
  let legacy = 0
  for (const [key, raw] of Object.entries(packageModules as Record<string, unknown>)) {
    if (!raw || typeof raw !== 'object') continue
    const mod = raw as NodePackageModule
    const slug = slugOfGlobKey(key)

    // 兼容旧式: 未迁移的包只导出 register() —— 无 scope 可撤, 不参与热卸载
    if (typeof mod.apply !== 'function') {
      const reg = (mod as unknown as { register?: () => void }).register
      if (typeof reg === 'function') {
        try {
          reg()
          legacy++
          logger.info('NodePackages', `旧式 register 兼容装载 (不参与热卸载): ${mod.id ?? slug}`)
        } catch (e) {
          logger.warn('NodePackages', '旧式 register 装载失败:', e)
        }
      } else {
        logger.warn('NodePackages', `节点包缺 apply(scope) 唯一出口，跳过: ${slug}`)
      }
      continue
    }
    pkgs.push({ slug, mod })
  }
  // 原语与板块同根后仍可能是 A←B 依赖: glob 序=字序而非拓扑序，靠不动点重试解掉
  const loaded = defineAndLoadAll(
    pkgs,
    (id, reason) => logger.warn('NodePackages', `节点包装配失败，跳过: ${id} → ${reason}`),
    { isDisabled },
  ).length
  // ⚠️ 禁用集自愈不在这里做 —— 见 src/main.ts 启动闸门：装载器可能早于 hydrateUiState 完成，
  // 在那儿剪完会被水合回来的旧盘值覆盖（实测发生过：剪了 5 个死 id，LS 又回到 5 个）。
  syncHiddenNodeTypes()
  return loaded + legacy
}

type AlphaNodeApi = Record<string, unknown>
// ─── 调试入口 (浏览器控制台): 单节点热装卸的实操面 ─────────────────────────
if (typeof window !== 'undefined') {
  ;(window as unknown as { __alphaNodeApi?: AlphaNodeApi }).__alphaNodeApi = {
    list: listNodePackages,
    loadable: listLoadableNodeIds,
    load: loadNodePackageById,
    unload: unloadNodePackageById,
    reload: reloadNodePackageById,
    /** 受保护卸载 (被依赖即拒绝) —— 与 market/meta 侧同一语义 */
    unloadProtected: disposeBoardScope,
    /** 持久化卸载/恢复: 唯一跨刷新的装卸口 (禁用集经 ui-state 上盘) */
    disable: disableNodePackageById,
    enable: enableNodePackageById,
    disabled: listDisabledNodePackages,
    /** 未装载包贡献的节点类型名 (库剪枝 + 画布隐形的共同真相) */
    hiddenTypes: listHiddenNodeTypes,
    refCounts: loadedRefCounts,
    fibers: listBoardFibers,
    verifyZeroResidue: verifyNodeZeroResidue,
  }
}

export { packageModules }
export type { CapabilityScope }
