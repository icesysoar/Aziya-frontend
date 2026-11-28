/**
 * node-data-rev.ts — 节点 data 外部变更信号（全局 + 按节点两档，零依赖防 ESM 环）
 * ============================================================================
 * vue-flow 对 node.data 无深响应: 右栏面板等「组件外」写入 widgetValues 后
 * 卡片不会自动重渲染。写入方 bump 信号, 卡片/NodeContent 渲染函数订阅 → 强制重 diff。
 * 单独成文件: node-content / node-registry / node-editor 三方都要引用,
 * 放任何一处都会拼出 rollup 环 (历史上环内 TDZ 两次白屏)。
 *
 * 2026-10-05 性能收口（用户报「节点多时卡」）：原先只有全局 `nodeDataRev` 一档 ——
 * 任何一颗节点的 data 写入都 bump 全局，**全部 N 颗节点卡**跟着重 diff 一次
 * （编辑一个 widget = O(N) 张卡重渲染，节点越多越卡的主放大器）。
 * 新增 `nodeDataRevMap`（reactive Map，按 nodeId 记修订号）：卡片渲染只读**自己的**键，
 * Vue 按键粒度追踪 ⇒ 写哪颗只有那颗重渲染（O(1)）。
 * 全局 `nodeDataRev` 保留：RightPanel 等面板级消费方仍读它（单组件，成本可忽略）。
 * ============================================================================
 */
import { reactive, ref } from 'vue'
/** 全局信号（面板级消费方；卡片渲染不要再读它 —— 那会退回 O(N)） */
export const nodeDataRev = ref(0)

/** 按节点修订号：nodeId → 该节点 data 的写入次数（reactive Map = 按键粒度追踪） */
export const nodeDataRevMap = reactive(new Map<string, number>())

/** 只 bump 某一颗节点的修订号 —— 与它连线渲染的卡片（且只有它）会重 diff */
export function bumpNodeDataRev(nodeId: string): void {
  const key = String(nodeId || '')
  if (!key) return
  nodeDataRevMap.set(key, (nodeDataRevMap.get(key) || 0) + 1)
}
