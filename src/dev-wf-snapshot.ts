/**
 * dev-wf-snapshot.ts — 开发态「未保存改动」的会话快照（纯逻辑，可单测）
 * ============================================================================
 * 为什么有这一格（用户 2026-10-30：「优化下修改代码会自动刷新相当是重启一样的」）：
 * 改后端代码会让**渲染层整页 reload**（vite 对 .ts 没有 HMR 边界），而未保存的改动
 * 只住在渲染层的内存闭包里 ⇒ 刷新即丢。用户原话里「像重启」最疼的那半就是它。
 */
/**
 * 口径（用户 2026-10-30 选定，四条一条都不许改）：
 *   · **只在开发态**（判据 = 主进程递过来的 `__ICESY_CONFIG__.dev`）；生产档维持现状：丢。
 *   · 存 sessionStorage（不是 localStorage）：跟着这一扇窗走，关窗即清，不留第二份长期真相源。
 *   · 复原后**页签仍带 `*`**：那批改动仍未上盘，界面必须继续提醒要显式保存。
 *   · 不碰「保存 = 纯显式」这条口径：复原只是把内存快照搬回来，一个字都不上盘。
 */
/**
 * 为什么逻辑住在 lib/ 而不是 composable 里：这一格要能被单测直接驱动（造快照 → 复原 → 断言），
 * 而 composable 那一层要 Vue + Pinia + 后端，单测里拉不起来。判据与形状都在这一份，
 * composable 只负责「什么时候写、什么时候读」（见 src/composables/use-workflow-tabs.ts）。
 * ============================================================================
 */

/** sessionStorage 键名 —— 唯一一份（写与读同在仓内，别处不许再抄一遍） */
export const DEV_SNAPSHOT_KEY = 'aziya.dev.wfSnapshot'

/**
 * 复原后的「干净基线」—— 永不相等的哨兵值。
 * 基线在 ⇒ 那颗 `*` 必亮（它确实还没上盘）；哨兵值永远不等于任何真实签名 ⇒ 永亮。
 */
export const DEV_RESTORED_SIG = '\u0000dev-restored'

/** 快照里存的一份图（形状与 use-workflow-tabs 的 WfGraph 同构；此处只保证「有 nodes/edges」） */
export interface DevWfGraph {
  nodes: unknown[]
  edges: unknown[]
  [k: string]: unknown
}

/** 快照整体 */
export interface DevWfSnapshot {
  /** 只有「脏」的那些页签才有份（干净页签下次从盘上重新拉，不用存） */
  graphs: Record<string, DevWfGraph>
  /** 脏页签清单 */
  dirty: string[]
  /** 写下时刻（毫秒） */
  at: number
}

/** 收快照时的输入 */
export interface CollectInput {
  /** 当前脏页签清单 */
  dirtyTypes: string[]
  /** 各页签的内存快照 */
  graphs: Record<string, DevWfGraph>
  /** 当前活动页签 */
  activeType: string
  /** 活动页签的实时内容（它比内存桶新） */
  liveGraph: () => DevWfGraph
}

/**
 * 收一份当前所有「未保存」的图。
 *
 * 活动页签取**实时值**（内存桶可能是上一次切页时的旧副本），其余页签取内存桶里那份。
 * 干净页签一律不收 —— 它们下次从盘上重新拉就对了，存进来只是白占地方。
 */
export function collectDevSnapshot(input: CollectInput): DevWfSnapshot {
  const graphs: Record<string, DevWfGraph> = {}
  for (const type of input.dirtyTypes) {
    let g: DevWfGraph | undefined
    try {
      g = type === input.activeType ? input.liveGraph() : input.graphs[type]
    } catch {
      g = undefined
    }
    if (g && Array.isArray(g.nodes) && Array.isArray(g.edges)) graphs[type] = g
  }
  return { graphs, dirty: Object.keys(graphs), at: Date.now() }
}

/** 复原时的落点 */
export interface ApplyTarget {
  /** 各页签的内存快照（复原结果写进这里） */
  graphs: Record<string, DevWfGraph>
  /** 脏页签清单（复原的页签要加进来） */
  dirtyTypes: string[]
  /** 各页签的干净基线（复原的页签基线置成哨兵 ⇒ 星必亮） */
  cleanSig: Map<string, string>
}

/** 复原的结果 */
export interface ApplyResult {
  /** 复原成功的页签 */
  restored: string[]
  /** 快照里有、但形状不对而跳过的页签 */
  skipped: string[]
}

/**
 * 把一份快照复原进内存。
 *
 * ⚠ 形状不对的条目**跳过**而不是硬塞：一份坏图塞进画布 = 界面炸在半路，
 * 而「跳过这一份、其余照常」用户还能看见其余的改动（不假装成功，也不整份丢弃）。
 */
export function applyDevSnapshot(snap: unknown, target: ApplyTarget): ApplyResult {
  const restored: string[] = []
  const skipped: string[] = []
  if (!snap || typeof snap !== 'object') return { restored, skipped }
  const graphs = (snap as { graphs?: unknown }).graphs
  if (!graphs || typeof graphs !== 'object') return { restored, skipped }
  for (const [type, g] of Object.entries(graphs as Record<string, unknown>)) {
    if (!g || typeof g !== 'object') { skipped.push(type); continue }
    const graph = g as DevWfGraph
    if (!Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) { skipped.push(type); continue }
    target.graphs[type] = graph
    if (!target.dirtyTypes.includes(type)) target.dirtyTypes.push(type)
    // 复原的那批改动**仍未上盘** ⇒ 基线置成永不相等的哨兵 ⇒ 那颗 `*` 必亮
    target.cleanSig.set(type, DEV_RESTORED_SIG)
    restored.push(type)
  }
  return { restored, skipped }
}

/**
 * ⚠ 判据本体在 src/lib/dev-mode.ts（那一格被三个地方读，不许各写一遍）：
 * 「现在是不是开发档」只有一枚真值源 = 主进程经 preload 递进来的 `__ICESY_CONFIG__.dev`。
 */
