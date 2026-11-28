/**
 * node-graph.ts — 全仓唯一节点包池 (nodes-60 `createInjectGraph` 单例)
 * ============================================================================
 * 板块/容器包与原语包过去各持一张 scope 池，因此板块声明 `inject: ['primitives:button']`
 * 永远解析不到 —— 依赖判定只看自己那张池。共用本单例后：跨命名空间依赖可解析、引用计数与
 * 卸载门禁看到全体装载记录、级联卸载 + 依赖恢复自动重载只有一本账。
 *
 * 包根也已合一 (2026-09-23): 唯一的 src/node-packages/ 由 registerAllPackages 一次
 * define+load，原语与板块只差在 id 命名空间 (`primitives:<slug>`)。同根内的 A←B 依赖
 * 不再需要「原语先装载」的显式前置 —— defineAndLoadAll 的不动点重试会把它解开。
 * 本模块同时是 slug↔id 名字表的唯一持有者 (热装卸既收 id 也收目录名)。
 * 本模块是叶子 (只依赖 node-package.ts)，不得引入注册表/组件依赖。
 * ============================================================================
 */
import { createInjectGraph, type NodePackageModule } from './node-package.ts'
/** 全仓唯一节点包池：define(登记) → load(生效) → unload(级联撤销) */
export const nodeGraph = createInjectGraph()

/** 原语包 id 前缀（`primitives:<slug>`），用于按包根划分池内记录 */
const PRIMITIVES_PREFIX = 'primitives:'

export function isPrimitiveId(id: string): boolean {
  return String(id).startsWith(PRIMITIVES_PREFIX)
}

/**
 * 包 id：模块 `id` 导出优先，其次 manifest.id，最后回落到目录 slug。
 * 与装载管线取值口径一致（loadNodePackage 以 manifest.id 为准，二者本就要求相同）。
 */
export function packageIdOf(mod: NodePackageModule, slug: string): string {
  const fromMod = typeof mod.id === 'string' && mod.id ? mod.id : ''
  const fromManifest = typeof mod.manifest?.id === 'string' && mod.manifest.id ? mod.manifest.id : ''
  return fromMod || fromManifest || slug
}

/**
 * 目录 slug ↔ 包 id 名字表：全仓一张，于是热装卸 API 既收 `primitives:button`
 * 也收 `button`，且清单条目能反查出处目录。装载器在 define 前登记。
 */
const _idBySlug = new Map<string, string>()

export function registerPackageSlug(slug: string, id: string): void {
  if (slug) _idBySlug.set(slug, id)
}

export function slugOfPackageId(id: string): string | null {
  for (const [slug, pid] of _idBySlug) if (pid === id) return slug
  return null
}

export function packageSlugEntries(): Array<{ slug: string; id: string }> {
  return [..._idBySlug.entries()].map(([slug, id]) => ({ slug, id }))
}

/** 热装卸入参解析：包 id 或目录 slug 都收，未登记返回 null */
export function resolvePackageId(idOrSlug: string): string | null {
  const q = String(idOrSlug || '').trim()
  if (!q) return null
  if (nodeGraph.moduleOf(q) || nodeGraph.isResident(q)) return q
  return _idBySlug.get(q) ?? null
}

/**
 * 装载器唯一出口：先全量 define (使同根 inject 可被解析)，再按「依赖就绪度」多轮装载。
 * glob 展开顺序=目录名字序而非拓扑序，故 A←B 同根依赖必须靠不动点重试，
 * 否则 `primitives:a` inject `primitives:z` 会在启动期被判依赖缺失。
 * 装载幂等：已在池中的 (重复调用 registerAll*) 计成功，不再双注册。
 *
 * `opts.isDisabled` = 持久化禁用集的过滤口 (见 package-enablement.ts)：命中的包
 * **照样 define + 登记 slug，只是不 load** —— 于是它仍在面板清单上、仍能被按 slug 重新装载、
 * 依赖它的包能给出「依赖已禁用」而不是「未登记」这类误导原因。禁用者不计失败。
 * @returns 成功装载 (含本已装载) 的包 id
 */
export function defineAndLoadAll(
  pkgs: Array<{ slug: string; mod: NodePackageModule }>,
  onFail: (id: string, reason: string) => void = () => {},
  opts: { isDisabled?: (id: string) => boolean } = {},
): string[] {
  const isDisabled = opts.isDisabled ?? (() => false)
  const ids = pkgs.map(({ slug, mod }) => {
    const id = packageIdOf(mod, slug)
    registerPackageSlug(slug, id)
    nodeGraph.define(id, mod)
    return id
  })
  const done = new Set<string>()
  /** 禁用集命中者：不装载、不计失败 (与「装载失败」是两回事，混在一起会误导面板) */
  const disabledSkipped = new Set<string>()
  const reasons = new Map<string, string>()
  let progressed = true
  while (progressed) {
    progressed = false
    for (const id of ids) {
      if (done.has(id) || disabledSkipped.has(id)) continue
      if (isDisabled(id)) {
        disabledSkipped.add(id)
        continue
      }
      if (nodeGraph.isResident(id)) {
        done.add(id)
        progressed = true
        continue
      }
      const r = nodeGraph.load(id)
      if (r.ok) {
        done.add(id)
        progressed = true
      } else {
        reasons.set(id, r.reason)
      }
    }
  }
  for (const id of ids) {
    if (done.has(id) || disabledSkipped.has(id)) continue
    const base = reasons.get(id) ?? '依赖未就绪'
    // 依赖里若有被禁用的包，把原因挑明：否则用户看到的是「依赖未装载」，无从知道是被禁用的
    const blockedBy = nodeGraph.injectOf(id).filter((dep) => isDisabled(dep))
    onFail(id, blockedBy.length ? `${base}（依赖已禁用: ${blockedBy.join(', ')}）` : base)
  }
  return [...done]
}
