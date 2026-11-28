/**
 * stock-board/use-board-result.ts — 炒股 Board 数据读取 composable
 * ============================================================================
 * 统一「运行结果唯一真相源」的读法：执行结果存在于 `ui.executionResults` → 用引擎值；
 * 否则（未连线行情源/未运行）返回 seed 兜底产物。运行后引擎值恒优先。
 *
 * 用法：每个 st-* Board 传入自己的 seed 工厂（返回与引擎输出同形状的对象），未运行时
 * 用它渲染出真实感数据，运行后被引擎输出覆盖。seed 形状由包自己保证与 executor 一致。
 * ============================================================================
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useUiStore } from '../../../src/ui-store.ts'
import { getHttpBase, authHeaders } from '../../../src/core-connection-config.ts'
import { currentPageKey } from '../../../src/wf-workflow-storage.ts'
export interface CapBlock {
  id: string
  nodeId: string
  blockType: string
  title: string
  widgetValues: Record<string, unknown>
  [k: string]: unknown
}

export function useBoardResult(nodeId: string) {
  const ui = useUiStore()
  /** 规范化输出对象（如 st-rsi 的 { VALUE: {...} }，st-prices 的 { KLINE: {...} }）。有执行记录才非 null。 */
  const engine = computed<Record<string, unknown> | null>(() => {
    const m = ui.executionResults
    const r = m && typeof m.get === 'function' ? m.get(nodeId) : null
    return r && typeof r === 'object' ? (r as Record<string, unknown>) : null
  })
  const hasResult = computed(() => engine.value !== null && Object.keys(engine.value ?? {}).length > 0)
  // 数据来源（2026-10-30 专家评审循环 4）：每块板必须说得清「这是本机刚跑的」还是「后端快照回填的」。
  const origin = ref<'未运行' | '后端快照' | '引擎运行'>('未运行')
  const snapshotAt = ref('')
  const partial = ref('')
  let snapObj: Record<string, unknown> | null = null
  // 快照回填后，人又在本机跑了一轮（ui.executionResults 被替换）⇒ 来源改回「引擎运行」，
  // 不能继续挂着「后端快照」的牌子（那会把旧快照当成新结果）。
  watch(engine, (v) => {
    if (!v) return
    if (origin.value === '后端快照' && v !== snapObj) {
      origin.value = '引擎运行'
      snapshotAt.value = ''
      partial.value = ''
      return
    }
    // F-06：本机跑过（或页面里已有执行结果）却还挂「未运行」→ 截图里出现
    // 「数据截至 … · 来源 未运行」同时配着有效读数。有结果就必须说成「引擎运行」。
    if (origin.value === '未运行') origin.value = '引擎运行'
  }, { flush: 'sync' })
  onMounted(() => {
    if (hasResult.value) { origin.value = '引擎运行'; return }
    hydrateLastRun(ui, nodeId, (patch) => {
      origin.value = patch.origin
      snapshotAt.value = patch.at
      partial.value = patch.partial
      snapObj = patch.obj
    })
  })
  /** 数据版本变了 / 人点了刷新：重读最近一次整图快照（本机跑过的那一轮不抢） */
  function refreshSnapshot(): void {
    if (origin.value === '引擎运行') return
    const page = pageKey()
    if (page) hydratedPages.delete(page)
    hydrateLastRun(ui, nodeId, (patch) => {
      origin.value = patch.origin
      snapshotAt.value = patch.at
      partial.value = patch.partial
      snapObj = patch.obj
    }, true)
  }
  return { engine, hasResult, origin, snapshotAt, partial, refreshSnapshot }
}

/** 快照回填的报告：本节点有没有读数 + 覆盖度（纯函数，锁「来源」与「缺节点」两句话） */
export function snapshotReport(
  nodeId: string,
  at: string,
  results: Record<string, unknown>,
  expectedIds: string[],
): { origin: '未运行' | '后端快照'; at: string; partial: string; present: boolean } {
  const cov = snapshotCoverage(expectedIds, results)
  const present = Object.prototype.hasOwnProperty.call(results, nodeId)
  return {
    origin: present ? '后端快照' : '未运行',
    at: String(at || ''),
    partial: cov.total > 0 && cov.missing.length ? `快照缺 ${cov.missing.length}/${cov.total} 个节点` : '',
    present,
  }
}

/** 快照覆盖度：页面里的股票节点有几颗在快照里（缺的要点名，不能拿部分快照冒充整页） */
export function snapshotCoverage(
  expectedIds: string[],
  results: Record<string, unknown>,
): { total: number; present: number; missing: string[] } {
  const present = expectedIds.filter((id) => Object.prototype.hasOwnProperty.call(results, id))
  return { total: expectedIds.length, present: present.length, missing: expectedIds.filter((id) => !present.includes(id)) }
}

function pageKey(): string {
  try { return currentPageKey() } catch { return '' }
}

/** 已问过后端的页（每页一次；失败可再问，成功就不再打） */
const hydratedPages = new Set<string>()

/**
 * 回填判据（纯函数，锁这一格）：本地已有结果（人刚跑的那一轮）就不覆盖；
 * 快照没有节点读数也不回填（空对象不算"跑过"）。
 */
export function shouldHydrate(
  localSize: number,
  snapshot: { ok?: boolean; results?: Record<string, unknown> } | null | undefined,
): boolean {
  if (localSize > 0) return false
  if (!snapshot || snapshot.ok !== true || !snapshot.results) return false
  return Object.keys(snapshot.results).length > 0
}

/**
 * 把后端最近一次整图运行的读数回填进 executionResults。
 * 边界：① 本地已有结果就不覆盖（不抢人刚跑出来的那一轮）；② 后端 404（没跑过）静默退回 seed；
 * ③ 同一页只问一次，失败下回还能重试。读数一律以后端快照为准，界面不另算。
 */
function hydrateLastRun(
  ui: ReturnType<typeof useUiStore>,
  nodeId: string,
  report: (patch: { origin: '未运行' | '后端快照'; at: string; partial: string; obj: Record<string, unknown> | null }) => void,
  force = false,
): void {
  const page = pageKey()
  if (!page || (!force && hydratedPages.has(page))) return
  hydratedPages.add(page)
  void (async () => {
    try {
      const r = await fetch(`${getHttpBase()}/api/run/last?page=${encodeURIComponent(page)}`, { headers: authHeaders() })
      const j = (await r.json().catch(() => null)) as
        | { ok?: boolean; at?: string; results?: Record<string, Record<string, unknown>> }
        | null
      if (!r.ok || !j || j.ok === false || !j.results) {
        hydratedPages.delete(page)
        return
      }
      // 只认页面里真有的股票节点；快照少了谁就点名，不拿部分快照冒充整页
      const expected = ((ui.nodes || []) as Array<{ id?: string; type?: string }>)
        .filter((n) => /^st[._]/.test(String(n.id || '')) || /^st\./.test(String(n.type || '')))
        .map((n) => String(n.id))
      const rep = snapshotReport(nodeId, String(j.at || ''), j.results, expected)
      const here = j.results[nodeId]
      const map = new Map(Object.entries(j.results))
      if (!force && !shouldHydrate(ui.executionResults?.size ?? 0, { ok: j.ok, results: j.results })) return
      ui.setPageResults(map as unknown as Map<string, Record<string, unknown>>, [], [], 0)
      report({ origin: rep.origin, at: rep.at, partial: rep.partial, obj: (here as Record<string, unknown>) || null })
    } catch {
      hydratedPages.delete(page) // 后端不可达：下次挂载再试
    }
  })()
}

/** 取 engine 里的某个输出端口（如 'VALUE'/'SCORE'/'KLINE'）；结构非法返回 null。 */
export function enginePort(engine: Record<string, unknown> | null, port: string): Record<string, unknown> | null {
  const v = engine?.[port]
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null
}

/**
 * memoSeed(key, factory) — seed 兜底计算的有界缓存（MS-7 硬规则 E）。
 * 同一 (nodeId+参数派生 key) 的 seed 计算只执行一次，防高频刷新/多 Board 重复白跑。
 * key 由调用方用「标识 + 参数」派生，如 `mom:${window}` / `bt:${short}:${long}`；
 * 兜底缓存顶格 64 条，越界重头覆盖，避免长期运行无限增长。
 */
const seedCache = new Map<string, unknown>()
const SEED_CACHE_MAX = 64
function memoSeed<T>(key: string, factory: () => T): T {
  if (seedCache.has(key)) return seedCache.get(key) as T
  const v = factory()
  if (seedCache.size >= SEED_CACHE_MAX) {
    const oldest = seedCache.keys().next().value
    if (oldest !== undefined) seedCache.delete(oldest)
  }
  seedCache.set(key, v)
  return v
}