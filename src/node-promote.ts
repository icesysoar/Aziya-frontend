/**
 * node-promote.ts — 参数提升契约层 (nodes-14 §2 V2/V3)
 * ============================================================================
 * 节点 = 壳 + 内容 + 接口。接口 = 壳 `inputs[]` / `outputs[]`(子图入口/出口)。
 * 本模块负责「内部 widget → 壳输入端口」的提升(ComfyUI 式参数穿透):
 *
 *   提升      promoteWidgetToInput():  子图内某节点 widget → 壳 inputs[] 增一条,
 *                                      并标记 promotedFrom { nodeId, widgetKey }。
 *                                      幂等: 同 nodeId+widgetKey 不重复提升。
 *   撤销      revokePromotedInput():   移除壳 inputs[] 某提升端口。
 *                                      返回被移除端口 hook (调用方负责断开已挂连线并提示)。
 *   取值解析  resolvePromotedValue():  唯一解析函数 —— 连线值 > widget 自身值
 *                                      (ComfyUI 语义, 未接线时取 widget 自身值)。
 *                                      执行引擎与渲染共用, 防止两处解析漂移。
 *
 * 位置: 契约层(node-promote.ts), 不在引擎侧写按 type 特例 (P3)。
 * 数据真源: 壳 inputs[] 数组 (容器节点 data 内), 本模块全部纯函数不改外部状态。
 * ============================================================================
 */

/** 提升端口条目 (壳 inputs[] 中带 promotedFrom 标记者) */
export interface PromotedInput {
  id: string
  label: string
  type?: string
  promotedFrom: { nodeId: string; widgetKey: string }
  [k: string]: unknown
}

/** 壳 inputs[] 的宽松元素 (普通接口端口可能只有 id/label/type, 无 promotedFrom) */
type ShellInput = Record<string, unknown>

/** 提升描述 */
export interface PromoteTarget {
  nodeId: string
  widgetKey: string
  label?: string
  type?: string
}

// ─── 提升 ────────────────────────────────────────────────────────────────

/**
 * 给接口段的一格挑一个不撞车的 id（同名把手不同节点 / 同名端口重复暴露都靠它分开）。
 * 导出理由：`promoteWidgetToInput`（输入侧新格）与子图边界块「拖一根线长一格」（，
 * 输入/输出两侧都要）问的是同一件事 —— 「这一串名字已经被谁占了」。两处各写一遍 while
 * 去重，早晚一份肯加 `_1` 一份不肯，那时界面上两格同名而边数据里只有一个落点。
 */
export function uniquePortId(taken: Array<{ id?: unknown }> | null | undefined, base: string): string {
  const list = Array.isArray(taken) ? taken : []
  const seed = String(base || '').trim() || 'port'
  let id = seed
  let n = 1
  while (list.some((p) => String(p?.id ?? '') === id)) id = `${seed}_${n++}`
  return id
}

/**
 * 提升: 把子图内某节点的 widget 暴露为壳输入端口。
 *  - inputs 为壳当前的 inputs[] (不会被原地修改, 返回新数组);
 *  - 幂等: 已存在同 (nodeId, widgetKey) 的提升端口 → 直接返回原数组 (added=false);
 *  - id 冲突时追加序号避免重复 (杜绝对同一约束的隐性覆盖)。
 * @param inputs 壳 inputs[] (可能 undefined → 按空处理)
 * @param target 提升目标 { nodeId, widgetKey, label?, type? }
 * @returns { inputs, added } added=true 表示新增一条提升端口
 */
export function promoteWidgetToInput(
  inputs: ShellInput[] | null | undefined,
  target: PromoteTarget,
): { inputs: ShellInput[]; added: boolean } {
  const src = Array.isArray(inputs) ? inputs : []
  const dup = src.findIndex(
    (i) =>
      typeof i === 'object' &&
      i.promotedFrom &&
      (i.promotedFrom as { nodeId?: string; widgetKey?: string }).nodeId === target.nodeId &&
      (i.promotedFrom as { nodeId?: string; widgetKey?: string }).widgetKey === target.widgetKey,
  )
  if (dup >= 0) return { inputs: src, added: false }

  const id = uniquePortId(src, target.widgetKey || `in-${target.nodeId}-${src.length}`)
  const entry: PromotedInput = {
    id,
    label: target.label ?? target.widgetKey,
    type: target.type ?? 'STRING',
    promotedFrom: { nodeId: target.nodeId, widgetKey: target.widgetKey },
  }
  return { inputs: [...src, entry], added: true }
}

// ─── 撤销 ────────────────────────────────────────────────────────────────

/**
 * 撤销提升: 移除壳 inputs[] 中的一条提升端口。
 *  - 返回被移除端口本身 (revoked 真源 → undefined), 调用方应据此断开该端口上已挂的连线并提示,
 *    禁止静默丢数据 (V3);
 *  - 非提升端口 (无 promotedFrom) 也可被移除 (返回该端口), 语义一致。
 * @param inputs 壳 inputs[]
 * @param inputId 要移除的端口 id
 * @returns { inputs, revoked } revoked = 被移除的端口 (未找到 → undefined)
 */
export function revokePromotedInput(
  inputs: ShellInput[] | null | undefined,
  inputId: string,
): { inputs: ShellInput[]; revoked: ShellInput | undefined } {
  const src = Array.isArray(inputs) ? inputs : []
  const idx = src.findIndex((i) => i && i.id === inputId)
  if (idx < 0) return { inputs: src, revoked: undefined }
  const revoked = src[idx]
  const next = src.slice()
  next.splice(idx, 1)
  return { inputs: next, revoked }
}

// ─── 取值解析 (连线值 > widget 自身值, 唯一真相) ───────────────────────

/**
 * 解析某提升端口的最终取值:
 *  - 该端口有连线输入 (hasHookConnection=true) → 用连线值 (hookValue);
 *  - 未接线 → 回退 widget 自身值 (widgetValue, ComfyUI 语义, 功能不回归);
 * @param hookValue          连线输入值 (壳端口被外部接线时)
 * @param hasHookConnection 该端口当前是否有连线
 * @param widgetValue       内部 widget 自身值 (未接线时兜底)
 * @returns { value, source: 'wire' | 'widget' }
 */
function resolvePromotedValue(
  hookValue: unknown,
  hasHookConnection: boolean,
  widgetValue: unknown,
): { value: unknown; source: 'wire' | 'widget' } {
  if (hasHookConnection) return { value: hookValue, source: 'wire' }
  return { value: widgetValue, source: 'widget' }
}

/** 判断某壳端口是否为提升端口 (带 promotedFrom 标记) */
export function isPromotedInput(input: ShellInput | null | undefined): boolean {
  return !!(input && typeof input === 'object' && input.promotedFrom)
}

/**
 * 执行引擎接线 (V2/V3): 批量把「壳提升端口被接线」的值注入内部 widget 取值表。
 *  - 遍历壳 inputs[], 取带 promotedFrom 且「在该次执行已被连线提供值」的条目;
 *  - 命中 → 对该 widgetKey 用连线值覆盖 (ComfyUI 语义 连线值>widget 自身值);
 *  - 返回新对象, 不污染原 wv (提升取值是执行期快照, 不改节点持久 widgetValues);
 *  - 未接线的提升端口不写入 → executor 自然回落 widget 自身值 (功能不回归)。
 * @param wv              执行期 widget 取值表 (节点 data.widgetValues 引用, 仅读)
 * @param shellInputs     壳 inputs[] (含 promotedFrom 标记)
 * @param hookInputs      本节点从连线收集到的输入 { 端口id: hookValue }
 * @returns 应用提升覆盖后的新 widget 取值表 (纯值, 无提升命中等同原对象浅拷贝)
 */

/**
 * 判断某壳 inputs[] 是否存在指向指定内部 widget 的提升端口
 * (UI/引擎共用: 判断「该 widget 是否已被提升暴露为壳输入」)。
 */
export function findPromotionForWidget(
  shellInputs: ShellInput[] | null | undefined,
  nodeId: string,
  widgetKey: string,
): ShellInput | undefined {
  if (!Array.isArray(shellInputs)) return undefined
  return shellInputs.find(
    (i) =>
      i &&
      typeof i === 'object' &&
      (i as { promotedFrom?: { nodeId?: string; widgetKey?: string } }).promotedFrom?.nodeId === nodeId &&
      (i as { promotedFrom?: { nodeId?: string; widgetKey?: string } }).promotedFrom?.widgetKey === widgetKey,
  )
}

/**
 * 子图执行前按节点浅拷（`data` 与 `data.widgetValues` 各拷一层）。
 * 提升注入语义是「本轮执行期快照」，就地写入会污染节点持久数据 —— 下一轮运行、或另一个
 * 引用同一子图对象的节点，会拿到上一轮的连线值（跨 run / 跨实例串值）。
 */
export function cloneNodesForRun(
  nodes: { id?: string; data?: Record<string, unknown> }[] | undefined | null,
): { id?: string; data?: Record<string, unknown> }[] {
  if (!Array.isArray(nodes)) return []
  return nodes.map((n) => {
    if (!n || typeof n !== 'object') return n
    const copy: { id?: string; data?: Record<string, unknown> } = { ...n }
    if (copy.data && typeof copy.data === 'object') {
      copy.data = { ...copy.data }
      const wv = copy.data.widgetValues
      if (wv && typeof wv === 'object') copy.data.widgetValues = { ...(wv as Record<string, unknown>) }
    }
    return copy
  })
}

/**
 * 容器子图执行接线 (V2/V3): 把壳提升端口在本次执行收到的连线值, 写进子图内对应节点
 * 的 widgetValues (执行期快照)。ComfyUI 语义: 连线值 > widget 自身值 —— 只有被接线的
 * 提升端口才覆盖; 未接线的保持原 widget 值 (功能不回归)。
 *  - 纯读壳 inputs[] 里所有 promotedFrom, 不做任何按 type 分支 (P3);
 *  - ⚠️ 就地写入 ⇒ 调用方必须先经 cloneNodesForRun 传副本 (stream-01 P1)，
 *    否则写穿到节点持久数据;
 * @param subNodes        子图节点数组 (将被就地写入对应节点 data.widgetValues)
 * @param shellInputs     壳 inputs[] (含 promotedFrom)
 * @param hookInputs      容器本次执行从连线收集到的输入 { 端口id: value }
 * @returns 被覆盖的内部节点 id 列表 (空数组 = 无提升命中)
 */
export function injectPromotedValuesIntoSubgraph(
  subNodes: { id?: string; data?: Record<string, unknown> }[],
  shellInputs: ShellInput[] | null | undefined,
  hookInputs: Record<string, unknown> | null | undefined,
): string[] {
  if (!Array.isArray(subNodes)) return []
  if (!Array.isArray(shellInputs)) return []
  const hooks = hookInputs && typeof hookInputs === 'object' ? hookInputs : {}
  const injected: string[] = []
  for (const input of shellInputs) {
    if (!input || typeof input !== 'object') continue
    const promotedFrom = (input as { promotedFrom?: { nodeId?: string; widgetKey?: string } }).promotedFrom
    if (!promotedFrom || typeof promotedFrom !== 'object') continue
    const { nodeId, widgetKey } = promotedFrom
    if (!nodeId || !widgetKey) continue
    const inputId = (input as { id?: string }).id
    // 只有该端口在本轮执行被连线提供值才覆盖 (连线值>widget 自身值)
    if (!inputId || !(inputId in hooks)) continue
    const target = subNodes.find((n) => n && String(n.id) === String(nodeId))
    if (!target) continue
    if (!target.data || typeof target.data !== 'object') target.data = {}
    if (!target.data.widgetValues || typeof target.data.widgetValues !== 'object') target.data.widgetValues = {}
    ;(target.data.widgetValues as Record<string, unknown>)[widgetKey] = hooks[inputId]
    injected.push(String(nodeId))
  }
  return injected
}

/** 依据传入解析 src_string 的引用 (供调试/治理) */
