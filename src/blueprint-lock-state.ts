// blueprint-lock-state.ts — HDA 1:1 锁/写回状态机与会话内存定义（SPEC §4.2）
//
// 三种状态由 data 上的两位决定：locked（默认 false，Houdini 未冻结）、bpDirty（未保存改动）。
//   locked            → 只读，徽标：小圆点实心（锁）
//   unlocked + clean  → 允许编辑内容，徽标：小圆点空心（开锁）
//   unlocked + dirty  → 有未保存改动，徽标：小圆点空心 + 蓝点（未保存点）
// 票05：徽标是 Houdini 原版「名字下一行的小圆点」（.alpha-node__bp-badge），不再是锁图标；
// 点击圆点 = 切换锁定/解锁，与右键 Allow Editing of Contents / 回锁走同一份数据位与同一语义。
// 解锁后的编辑只进会话内存定义（本模块的 Map），保存唯一入口是 Save Node Type（落库），
// Match Current Definition 丢弃改动并回锁。页面刷新即丢（内存 Map 不持久化）。

export type BlueprintBadgeState = 'locked' | 'unlocked' | 'dirty'

/** 小圆点徽标的三种读数（渲染层只认这一档，不自己推导）。 */
export type BlueprintBadgeDot = 'solid' | 'hollow' | 'unsaved'

/** 点击徽标 / 右键切锁的结果：解锁 / 回锁 / 被拒（有未保存改动，不静默丢）。 */
export type BlueprintLockAction = 'unlock' | 'lock' | 'blocked'

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {})
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v ?? null)) as T

/** 该节点当前处于哪一态（三种，互斥）。 */
export function blueprintBadgeStateOf(data: unknown): BlueprintBadgeState {
  const d = obj(data)
  if (d.locked === true) return 'locked'
  return d.bpDirty === true ? 'dirty' : 'unlocked'
}

export interface BlueprintBadgeInfo {
  state: BlueprintBadgeState
  icon: 'lock' | 'unlock' | 'dirty'
  /** 名字下一行小圆点的形状（票05）：实心 = 锁定只读，空心 = 可写，空心+点 = 有未保存改动 */
  dot: BlueprintBadgeDot
  /** 点击圆点要做的锁切换；dirty 时 null（不静默丢改动，须先 Save / Match） */
  toggle: 'unlock' | 'lock' | null
  /** 悬停说明（无文字牌，只进 title） */
  title: string
  aria: string
}

/** 徽标图标与文案的唯一判据（容器节点渲染与测试共用）。 */
export function blueprintBadgeOf(data: unknown): BlueprintBadgeInfo {
  const state = blueprintBadgeStateOf(data)
  if (state === 'locked') {
    return {
      state,
      icon: 'lock',
      dot: 'solid',
      toggle: 'unlock',
      title: '已锁定（只读）· 点击圆点或右键 Allow Editing of Contents 允许编辑内容',
      aria: '已锁定（点击解锁）',
    }
  }
  if (state === 'dirty') {
    return {
      state,
      icon: 'dirty',
      dot: 'unsaved',
      toggle: null,
      title: '已解锁 · 有未保存改动（Save Node Type 保存，Match Current Definition 丢弃）· 点圆点不会丢改动',
      aria: '已解锁，有未保存改动',
    }
  }
  return {
    state,
    icon: 'unlock',
    dot: 'hollow',
    toggle: 'lock',
    title: '已解锁 · 无未保存改动 · 点击圆点回锁',
    aria: '已解锁（点击回锁）',
  }
}

/** 点击徽标 / 右键切锁的唯一动作（与右键 Allow Editing of Contents / 回锁同一语义）。
 *  锁定 → allowEditingData（解锁并清未保存标记）；解锁且干净 → 回锁；有未保存改动 → 拒绝（不静默丢）。 */
export function toggleBlueprintLock(data: Record<string, unknown>): BlueprintLockAction {
  const state = blueprintBadgeStateOf(data)
  if (state === 'locked') {
    allowEditingData(data)
    return 'unlock'
  }
  if (state === 'unlocked') {
    data.locked = true
    return 'lock'
  }
  return 'blocked'
}

// ── 节点数据迁移（纯函数，原地改 data） ─────────────────────────────

/** 进入 Allow Editing of Contents：解锁并清未保存标记。 */
export function allowEditingData(data: Record<string, unknown>): void {
  data.locked = false
  data.bpDirty = false
}

/** 解锁态发生定义改动：记未保存。 */
export function markBlueprintDirty(data: Record<string, unknown>): void {
  data.bpDirty = true
}

/** Save Node Type 成功：清未保存标记，保持解锁态。 */
export function markBlueprintClean(data: Record<string, unknown>): void {
  data.bpDirty = false
}

/** Match Current Definition：丢弃本地改动回库内定义并重新锁定。 */
export function discardBlueprintEdit(data: Record<string, unknown>, def: unknown): void {
  const d = obj(def)
  data.subgraph = clone(d)
  data.inputs = clone(Array.isArray(d.inputs) ? d.inputs : [])
  data.outputs = clone(Array.isArray(d.outputs) ? d.outputs : [])
  data.bpVersion = Number(d.version) || 1
  if (d.params) data.bpParams = clone(d.params)
  if (d.defaults) data.bpDefaults = clone(d.defaults)
  data.locked = true
  data.bpDirty = false
  data.bpUpgrade = null
}

// ── 会话内存定义（同一 blueprintId 的引用共享） ──────────────────────

interface SessionEntry {
  def: Record<string, unknown>
  dirty: boolean
}

const session = new Map<string, SessionEntry>()

/** 写入/更新会话内存定义；dirty 缺省 true。返回隔离副本。 */
export function putSessionBlueprint(id: unknown, def: unknown, opts: { dirty?: boolean } = {}): Record<string, unknown> {
  const key = String(id ?? '').trim()
  const copy = clone(obj(def))
  if (!key) return copy
  session.set(key, { def: copy, dirty: opts.dirty !== false })
  return clone(copy)
}

/** 读会话内存定义；没有返回 null（调用方回落到蓝图库定义）。 */
export function getSessionBlueprint(id: unknown): Record<string, unknown> | null {
  const key = String(id ?? '').trim()
  const hit = session.get(key)
  return hit ? clone(hit.def) : null
}

export function isSessionBlueprintDirty(id: unknown): boolean {
  const key = String(id ?? '').trim()
  return session.get(key)?.dirty === true
}

/** Save Node Type 落库成功后调用：清掉会话覆盖（库成为唯一出处）。 */
export function clearSessionBlueprint(id: unknown): void {
  session.delete(String(id ?? '').trim())
}

/** Match Current Definition / 删除定义时调用：丢弃未保存覆盖。 */
export function discardSessionBlueprint(id: unknown): void {
  session.delete(String(id ?? '').trim())
}

/** 仅测试用：重置会话（不暴露给运行时）。 */
export function resetBlueprintSession(): void {
  session.clear()
}
