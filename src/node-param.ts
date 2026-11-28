/**
 * 节点参数（`node.data.widgetValues`）的读写口 —— 用户 2026-10-09 要的「参数独立」就落在这一格：
 * `widgetValues` 的 key 是**图里这颗节点的 id**（拖出/粘贴都是深拷，14 张图零跨文件重名），
 * 所以它天然一张图一份、一颗板一份。对照物是 `kb-store` 那批按 `'kb'|'tasks'` 两档分片的全局 ref ——
 * 两张图里同名的那一档永远共用一套，这边调过那边跟着动。
 *
 * 三条口径（与 `kb-doc-list` 那一份原始实现逐字一致，这一轮只是把它从一块板里提出来给四块板共用）：
 *  ① 只认调用方列出来的取值（`oneOf`）—— 认不出的输入不许往节点上塞一个没人读的野字段，
 *     也不许拿默认值冒充"用户选过"（所以 `readNodeParam` 分得出「没设过」与「设成空串」）；
 *  ② 写的是 `node.data.widgetValues`（序列化与执行器读的就是这一格），整体换新引用再 bump
 *     那颗节点的修订号 —— `ui.nodes` 是 shallowRef，不 bump 就是「改了参数而这一屏还摆着旧的」那种静默；
 *  ③ **没有节点**（dock 面板那种独立实例）⇒ 只改手上传进来的那份副本，返回 false，
 *     让调用方自己决定退回哪儿（界面不许假装"存进图里了"）。
 */
import { useUiStore } from './ui-store.ts'
import { bumpNodeDataRev, nodeDataRev } from './node-data-rev.ts'
/** 一块板手上那份「本节点」的副本：能力包 props.block 的形状（`id` 与 `nodeId` 两种叫法都在用） */
export type NodeParamHost = {
  id?: string
  nodeId?: string
  widgetValues?: Record<string, unknown>
}

/** 这颗节点在图里的 id（没有节点 = 空串） */
export function nodeIdOf(block?: NodeParamHost): string {
  return String(block?.nodeId ?? block?.id ?? '')
}

/** 有节点可以写回吗（dock 面板那种独立实例 = false） */
export function hasNode(block?: NodeParamHost): boolean {
  return nodeIdOf(block) !== ''
}

/**
 * 读一格参数。「没设过」返回 null（调用方要退回别处 —— 全局读数 / 盘上默认 / 上一个存储），
 * 「设成空串」返回 ''。把这两件事混成一件，就是"没人碰过的默认值被读成一个选过的值"。
 */
export function readNodeParam(block: NodeParamHost | undefined, key: string): string | null {
  const raw = block?.widgetValues?.[key]
  if (raw === undefined || raw === null) return null
  return String(raw)
}

/** 读不到就算空串的那一版（下拉/开关那些只有"要么是哪个、要么是默认"的格子用它） */
export function nodeParamString(block: NodeParamHost | undefined, key: string): string {
  return readNodeParam(block, key) ?? ''
}

/** 白名单取值：读回来不在名单里 ⇒ 默认值（图是手改过 / 别的版本写过的，都退回默认而不是画一个假的选中） */
export function oneOf<T extends string>(raw: string, choices: readonly T[], def: T): T {
  return (choices as readonly string[]).includes(raw) ? (raw as T) : def
}

/**
 * 写一格参数。返回有没有真落到节点上（false = 这块板没有对应节点，只动了那份副本）。
 * 只在**真要把参数写回节点**时才取 ui-store：渲染这块板本来不需要 pinia
 * （早先试过顶层 `useUiStore()`，结果一块与节点毫无关系的独立挂载就炸 "no active Pinia"）。
 */
/**
 * 「这一页有没存盘的东西」那枚星号的接线口（2026-10-10 用户实拍：四条设置类的问题**全都还在**）。
 *
 * 根因不在四块板上：`CanvasPanel` 的脏标记由 `watch([nodes, edges], {deep:true})` 维护，吃的是
 * **vue-flow 那份节点**（属性面板与拖拽都写那一侧，所以它们一直有星号）。而四块知识库板走这文件的
 * `writeNodeParam` → `ui.nodes`（Pinia 那份），deep watch 看不见这一侧 ⇒ **不点脏、不提示未保存、
 * 也不会存盘** —— 会话里各视图各一份是真的，一刷新图文件里连 `views`/`viewTools` 这两个键都没有，
 * 于是全部回默认。沙盒实测：必须手动调一次 `__canvasSave()` 才落盘，就是这么发现的。
 *
 * 所以：谁拥有那枚脏标记，谁把回调注册进来；这一层不自己造第二份脏判据。
 * ⚠ 2026-10-10 真浏览器实拍改判：**订阅者有两个，两个都得接**。
 *  `node-editor/canvas-panel.ts` 那份 `workspaces[].isDirty` 是「人正在编辑时助手不能改图」那道闸读的；
 *  而**顶栏页签上那枚 `*` 读的是 `composables/use-workflow-tabs.ts` 的 `dirtyTypes`**（由
 *  `markDirtyFromLive(t)` 拿活图与已存快照比出来，它那个 watch 看不见 `widgetValues` 换引用）。
 *  我第一版只接了前者，实测「参数确实落进 `ui.nodes`（tasks→kb）而屏上那颗星没亮」——
 *  没人渲染的旗标等于没修，所以这里改成**多方订阅**（一个槽位的写法会把第二个接进来的人顶掉）。
 * ⚠ 只在**真的落进了节点**且**这一格确实变了**时才响 —— 板块挂载会把手上的值原样回写一遍，
 *  按值比一比就不会「什么都没动而顶上一颗星」。
 */
const dirtySinks = new Set<() => void>()
const dirtySink = (): void => { for (const fn of [...dirtySinks]) fn() }
export function setNodeParamDirtySink(fn: (() => void) | null): void {
  if (fn) dirtySinks.add(fn)
  else dirtySinks.clear()
}

export function writeNodeParam(block: NodeParamHost | undefined, key: string, value: string): boolean {
  const nodeId = nodeIdOf(block)
  const ui = nodeId ? useUiStore() : null
  const node = ui
    ? ui.nodes.find((n: { id?: string }) => String(n.id) === nodeId) as { data?: Record<string, unknown> } | undefined
    : undefined
  let wrote = false
  if (node) {
    const data = (node.data ||= {}) as { widgetValues?: Record<string, unknown> }
    const prev = data.widgetValues || {}
    const changed = !(key in prev) || String(prev[key] ?? '') !== value
    data.widgetValues = { ...prev, [key]: value }
    bumpNodeDataRev(nodeId)
    nodeDataRev.value++
    wrote = true
    if (changed) dirtySink?.()
  }
  if (block?.widgetValues) block.widgetValues[key] = value
  return wrote
}

/** 一格装一份结构化读数（图谱那整组选项就是结构化的一份）：存成 JSON 文本，序列化与执行器读法不变 */
export function writeNodeParamJson(block: NodeParamHost | undefined, key: string, value: unknown): boolean {
  return writeNodeParam(block, key, JSON.stringify(value))
}

/** 读回那份 JSON；「没设过」与「坏 JSON」都返回 null —— 由调用方决定退回哪一档，不在这里猜 */
export function readNodeParamJson<T = unknown>(block: NodeParamHost | undefined, key: string): T | null {
  const raw = block?.widgetValues?.[key]
  if (raw === undefined || raw === null) return null
  if (typeof raw === 'object') return raw as T
  try { return JSON.parse(String(raw)) as T } catch { return null }
}
