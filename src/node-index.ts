import type { ComputedRef, InjectionKey } from 'vue'
/**
 * 工作区面板共享的「节点 id → 节点」索引。
 * 由 AppDockLayout 建一次 provide；面板只读这一份 —— 每个面板各自 `nodes.find()` 是 O(N²)
 * （拖一根线 / 改一个参数都会让全部面板重算，N 个面板 × N 个节点）。
 */
export const NODE_INDEX_KEY: InjectionKey<ComputedRef<Map<string, unknown>>> = Symbol('aziya:node-index')
