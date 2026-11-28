/**
 * run-surface.ts — 机器调用面（MCP / REST）的统一执行入口
 * ============================================================================
 * 立宪依据：CLAUDE.md §1.6 调用面公理 + §2.7 落点表。
 *
 * 为什么要有这个文件：后端「可被机器驱动地跑节点/跑整链」的能力此前只在 WQ 一个域成立
 * （routes-wq-run.ts 手写死读 `data/workflows/wq.json`、只注入 WQ 12 个执行器），
 * 于是第 51 个节点包要能被 MCP 驱动，就得再抄一个 *-run.ts —— 那正好违反 §1.4 一实体一位置。
 * 本文件把「装配后端执行器 + 跑整链 + 跑单节点 + 读 STATE」收成一个**按类型自动可达**的面：
 * 新包只要按约定提供后端执行器，这里零登记即可运行。
 *
 * ⚠️ 边界（用户 2026-09-26 拍板 B1）：**只读 + 运行**。本模块不提供任何改图能力
 *   （增删节点 / 连线 / 写 workflow json）—— 机器盲写会毁掉人正在画的画布。
 *   需要写图时走既有人用路径（前端画布 + /api/nodes 乐观锁），不归机器调用面。
 *
 * ⚠️ platform-05 改判（用户 2026-09-26 拍板 A1）：后端图执行**只作为机器调用面**恢复；
 *   人用路径仍一律走前端 executeGraph，`POST /api/prompt` 保持 410 不变。
 */
import fs from 'node:fs'
import os from 'node:os'
import pathMod from 'node:path'
import { writeJsonAtomic } from '../../../src/core-atomic-write.ts'
import { executeGraph } from '../../../src/core-execution-engine.ts'
// 助手活动可视链路（用户 2026-10-05）：机器面跑图/跑节点时记录「正在操作哪张图/哪颗节点」，
// 状态单点住叶子一处 —— runWorkflow/runNode 写，GET /api/run/activity 给前端轮询读。
import { setAssistantActivity, clearAssistantActivity } from '../../agent/core/agent-assistant-activity.ts'
// : 「忽略」与「单独输出」的判据住在两个纯函数叶子里，浏览器面（引擎内部）与机器面
// （本文件的整链体检）共读同一处 —— 两处各判一次就会出现「画布跳过了它而机器面仍因为它拒跑」。
import { applyBypass, isNodeBypassed } from '../../../src/node-bypass.ts'
import { ancestorClosure } from '../../../src/node-graph-scope.ts'
import { isContainerNode, runContainerSubgraph } from '../../../src/node-subgraph-run.ts'
// : 蓝图引用的内容在定义里，不在页面文档里 —— 水合判据与浏览器侧共读这一处
import { hydrateBlueprintRefs, stripBlueprintHydration } from '../../../src/node-blueprint-ref.ts'
// W0 判据复位：旧型名 → 新型名的**唯一**一张表（画布读入时走的就是它）。机器面不跟着走，
// 就会出现「画布能跑、助手/MCP 说缺执行器」——同一个图两种判据。
import { migrateNodeType } from '../../../src/node-type-names.ts'
import { readBlueprintDefs } from '../../../src/node-subgraph-defs.ts'
// wq-blueprint 包已移除 —— 执行器适配桩（空集：WQ 板不进映射，走 loader-wrapped 语义）
const WQ_EXECUTORS: Record<string, unknown> = {}
const adaptExecutor = (_t: string): null => null
const withState = (_t: string, inputs: Record<string, unknown>): Record<string, unknown> => inputs
import { getNodeExecutor, EXECUTOR_MAP, PASSTHROUGH_TYPES } from '../../executor-loader.ts'
// ：「容器」实例子图执行器 —— 子图含 st.* 子节点才执行+落库，其他域容器保持透传同形。
// 执行器住 src/mock/（'容器' 是 CJK id，R18/R3 门禁禁它走 node-packages 契约路径）。
import { createContainerExecutor, CONTAINER_TYPE, type RunnerExecutor } from '../../stock/core/stock-pipeline-container.ts'
// wq-blueprint state 桩（空态语义）
const WQ_STATE_KEY = 'wq.state'
const createEmptyWqState = (): Record<string, unknown> => ({})
import { installNodeLocalStorageShim } from '../../../src/node-local-storage.ts'
import { mutateUiStateDoc, readUiStateDoc } from '../../../src/ui-state-doc.ts'
// §4：路径常量与越权解析一律走 runtime-data（此前从 ui-state-doc 取 WORKFLOWS_DIR/PROJECT_ROOT，
// 那是同域第二定义处；2026-09-27 已收口）
import { ORDER_SLIP_ROOT, PRIVATE_ROOT, DATA_ROOT, PROJECT_ROOT, RUN_LAST_ROOT, WORKFLOWS_ROOT, workflowArchiveDir, resolveUnder } from '../../../src/core-runtime-data.ts'
// 依赖预检（2026-11-05）：`runnable` 只答"有没有执行器"，齐不齐材料由这里另答 ready/blockedBy。
// 语义分家、不改 runnable，既有断言继续绿。
import { workflowReadiness } from './task-run-readiness.ts'
const NODE_PACKAGES_DIR = pathMod.join(PROJECT_ROOT, 'node-packages')

/**
 * 页名校验：只允许「字母数字开头 + 字母数字下划线连字符」，**不接受点号**。
 * 现有 8 张图（wq / krea2 / automation / nv / stock / wf-*）没有一个带点，
 * 所以禁掉点号既不伤害真实用法，又顺手挡死 `..`、`wq.json`（会被拼成 wq.json.json）、
 * `.hidden` 这一类畸形输入；再加一道「解析后必须仍落在 data/workflows/ 内」兜底。
 */
export function isSafePageName(page: string): boolean {
  if (typeof page !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(page)) return false
  // §4：越权判定用 resolveUnder（path.relative 口径），不用 startsWith
  // —— Windows 下盘符/分隔符一变，startsWith 就成了恒真或恒假的摆设
  return resolveUnder(WORKFLOWS_ROOT, `${page}.json`) !== null
}

/**
 * 能力面文案里的本机路径 → 可读占位（2026-11-07 合并验收）。
 *
 * blockedBy / missingExecutors 会原样出现在首屏清单、运行栏与 Agent 回包里，
 * 而 run-readiness 拼进去的是 `C:\Users\...` 这种本机绝对路径：用户读不懂，也不该看到装机位置。
 * 只在**能力面出口**换写法，不动 `run-readiness` 内部拼装（那里的测试按真路径断言），
 * 也不动返回结构（字段与条数一个不变）。
 *   · 已知根 → 仓库既有占位符（`<隐私根>` / `<数据根>` / `<安装目录>` / `<用户目录>`）；
 *   · 其余绝对路径 → 只留末段文件名（「缺的是哪份文件」仍在，"去哪配"由同一句里的设置项承担）。
 */
function displayPathText(text: string): string {
  let out = String(text || '')
  // 先长根后短根：DATA_ROOT 住在 PRIVATE_ROOT 下，反序会先被切成 `<隐私根>/data/...`
  const roots: Array<[string, string]> = [
    [DATA_ROOT, '<数据根>'],
    [PRIVATE_ROOT, '<隐私根>'],
    [PROJECT_ROOT, '<安装目录>'],
    [os.homedir(), '<用户目录>'],
  ]
  for (const [root, label] of roots) {
    if (!root) continue
    for (const form of new Set([root, root.replace(/\\/g, '/')])) {
      if (form) out = out.split(form).join(label)
    }
  }
  // 别的盘/别的机器：`C:\...`、`\\server\...` 一律只留末段，保住文件名、去掉本机目录
  return out.replace(/(?:[A-Za-z]:[\\/]|\\\\)[^"'\s;；，,）)]*/g, (m) => {
    const base = pathMod.basename(m.replace(/[\\/]+$/, ''))
    return base ? `…/${base}` : m
  })
}

export type RunnerProvenance = 'wq-adapted' | 'loader-wrapped' | 'pipeline-container'

export interface RunCapabilities {
  /** data/workflows 下可被机器驱动的页（含尚不可跑的，用 runnable 标注） */
  workflows: Array<{
    page: string
    nodes: number
    edges: number
    /** 原语义不动：后端有没有这套执行器（2026-11-05 仍只有这一层含义） */
    runnable: boolean
    missingExecutors: string[]
    /** 新增：runnable 且依赖（媒体目录/输入图/ComfyUI/LLM）全部齐备 */
    ready: boolean
    /** 新增：为什么没就绪 —— 缺什么 + 去哪配 + 试过哪些路径（人话，可直接展示/记日志） */
    blockedBy: string[]
  }>
  /** 后端有执行器、引擎形状可调用的类型 */
  runnableTypes: string[]
  /** 每个类型的执行器来源家族（签名不同，混表迟早炸，必须可观测） */
  provenance: Record<string, RunnerProvenance>
  /** 有 node.json 契约但后端没有执行器的类型 = MCP 暂时够不着（技术债账本读这个） */
  unrunnableTypes: string[]
  notes: string[]
}

/**
 * 装配引擎形状 (inputs, widgetValues, ctx) 的后端执行器表。
 * 两个家族签名不同，必须显式适配，不能直接并表：
 *   · WQ 族：`executors.ts`（复数）是 (inputs, wv, ctx)，经 adaptExecutor 已是引擎形状；
 *   · 冷扫描族：`executor.ts`（单数）由 executor-loader 装配为 (node, inputs, ctx)，
 *     这里用 ctx.__currentNode 桥回引擎形状。
 */
export function assembleRunners(): { map: Record<string, (inputs: Record<string, unknown>, wv: Record<string, unknown>, ctx: Record<string, unknown>) => unknown>; provenance: Record<string, RunnerProvenance> } {
  const map: Record<string, (i: Record<string, unknown>, w: Record<string, unknown>, c: Record<string, unknown>) => unknown> = {}
  const provenance: Record<string, RunnerProvenance> = {}

  // ① WQ 族（每轮现造，保证 STATE 读最新盘）
  for (const t of Object.keys(WQ_EXECUTORS)) {
    map[t] = adaptExecutor(t) as unknown as (i: Record<string, unknown>, w: Record<string, unknown>, c: Record<string, unknown>) => unknown
    provenance[t] = 'wq-adapted'
  }

  // ② 冷扫描族：loader 的 (node, inputs, ctx) 包成引擎的 (inputs, wv, ctx)
  for (const t of Object.keys(EXECUTOR_MAP)) {
    if (map[t]) continue // 同类型以已注册的引擎形状实现为准
    const fn = getNodeExecutor(t)
    if (!fn) continue
    map[t] = ((inputs: Record<string, unknown>, _wv: Record<string, unknown>, ctx: Record<string, unknown>) => {
      const node = (ctx && (ctx as { __currentNode?: unknown }).__currentNode) ?? { data: { widgetValues: _wv } }
      // 引擎把「边产物端口值」与「widget 值袋」分两路传；loader 执行器的 inputs 形参
      // 只收端口值。单节点跑（无边）时引擎 inputs 为空 ⇒ widget 值袋并入端口缺省，
      // widget 口（kb.search 的 q）与结构化端口（kb.extract 的 DOCS，）都取得到。
      // 边产物优先于值袋（真上游 > 面板默认，与 computeInputs 语义一致）。
      const merged = { ...(_wv || {}), ...(inputs || {}) }
      return (fn as (n: unknown, i: unknown, c: unknown) => unknown)(node, merged, ctx)
    })
    provenance[t] = 'loader-wrapped'
  }

  // ③ 「容器」实例子图（）：闭包自引 map —— 嵌套容器递归、st.* 冷扫描执行器
  //    都从同一张表解析（引擎注入模式 :223 不回落 nodeRegistry）。gating 在执行器内：
  //    子图含 st.* 子节点 → 执行 + 落三表；不是炒股流水线的容器 → 交回**通用递归口**
  //    （runContainerSubgraph，那份），因为「同形透传」等于让这颗容器显示跑完了
  //    而里面一颗都没执行 —— 那是本仓数过的那类假成功，不是"对其他域零行为变化"。
  map[CONTAINER_TYPE] = createContainerExecutor({
    executors: map as never,
    runGeneric: runContainerSubgraph as unknown as RunnerExecutor,
  }) as unknown as (
    i: Record<string, unknown>,
    w: Record<string, unknown>,
    c: Record<string, unknown>,
  ) => unknown
  provenance[CONTAINER_TYPE] = 'pipeline-container'

  // ④ 参数持有块的透传口 —— 与浏览器侧 NODE_EXECUTORS._passthrough 同一实现口径
  // （execution-engine 对没有执行器的节点走 `executors._passthrough`；机器面注入自己的 map 时
  //  若不补这一只，那些节点会直接在 `await executor(...)` 处炸，人机行为就分叉了）。
  map._passthrough = ((inputs: Record<string, unknown>) => {
    const vals = Object.values(inputs || {})
    return { OUTPUT: vals[0], ALL: vals }
  }) as (i: Record<string, unknown>, w: Record<string, unknown>, c: Record<string, unknown>) => unknown

  return { map, provenance }
}

/**
 * 图里哪些类型机器够不着：既没有执行器、也没被包声明为「参数持有块」的类型。
 * 声明过的块算可满足（它们本就该透传）；**没声明也没执行器的照旧算缺** ——
 * 打错字的类型不会被悄悄放过（§1.6「禁止用空结果冒充成功」）。
 *
 * : 带 `data.subgraph` 的节点不算缺 —— 它由**引擎自己**递归执行（execution-engine 里
 * 那条结构判据），本来就不需要按型号注册执行器。把它报成「后端没有它的执行器」会当场
 * 拦掉整链（`runWorkflow` 缺执行器 ⇒ 拒绝跑整张图），而那句话是假的：图里那颗容器能跑，
 * 只是跑法是进内部而不是调某张表。
 */
export function missingTypesInGraph(nodes: Record<string, unknown>[], map: Record<string, unknown>): string[] {
  const structural = new Set(
    nodes.filter((n) => isContainerNode(n)).map((n) => typeOfNode(n)),
  )
  return typesInGraph(nodes).filter((t) => !map[t] && !PASSTHROUGH_TYPES.has(t) && !structural.has(t))
}

/** 列出全部有 node.json 契约的节点类型（= 机器调用面应当覆盖的目标集合） */
export function contractTypes(): string[] {
  const out: string[] = []
  try {
    for (const e of fs.readdirSync(NODE_PACKAGES_DIR, { withFileTypes: true })) {
      if (!e.isDirectory()) continue
      const p = pathMod.join(NODE_PACKAGES_DIR, e.name, 'node.json')
      if (!fs.existsSync(p)) continue
      try {
        const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'))
        // 家族包一个文件多契约（数组）—— 目标集合要数全，否则「有契约却没执行器」的账会漏
        for (const def of (Array.isArray(parsed) ? parsed : [parsed])) {
          if (def && typeof def.name === 'string' && def.name) out.push(def.name)
        }
      } catch { /* 畸形 node.json 由 verify:nodes 负责报，这里不重复报错源 */ }
    }
  } catch { /* 包根不存在 = 装配环境不对，交上层如实报 */ }
  return [...new Set(out)].sort()
}

/** 契约集合（缓存一次；包目录在进程生命周期内不变，重复扫盘纯浪费） */
let contractCache: Set<string> | null = null
function contractSet(): Set<string> {
  if (!contractCache) contractCache = new Set(contractTypes())
  return contractCache
}

function readGraph(page: string): { nodes: Record<string, unknown>[]; edges: Record<string, unknown>[]; version?: unknown } | { error: string } {
  const abs = pathMod.join(WORKFLOWS_ROOT, `${page}.json`)
  // 三条拒因原本都硬写 `data/workflows/<页>.json` —— 而 之后这张图真正的落点是
  // WORKFLOWS_ROOT（现在在 .aziya/ 下）。一个人按着界面说的路径去找文件，找到的是不存在的路径，
  // 于是"读不到"被他读成"我没有这张图"。既然 abs 就在手边，就说这一个真路径。
  if (!fs.existsSync(abs)) return { error: `工作流文档不存在: ${abs}` }
  let doc: unknown
  try {
    doc = JSON.parse(fs.readFileSync(abs, 'utf-8'))
  } catch (e) {
    // 缺失与「半个文件」不能混成同一个错误，否则轮次会静默从 1 重来
    return { error: `${abs} 解析失败（文件被截断或非法 JSON）: ${e instanceof Error ? e.message : String(e)}` }
  }
  const d = doc as { nodes?: unknown; edges?: unknown; version?: unknown }
  if (!Array.isArray(d.nodes) || !Array.isArray(d.edges)) return { error: `${abs} 缺少 nodes/edges 数组` }
  // : 蓝图引用在文档里**只有 blueprintId**（内容住在定义那一份，见 blueprint-ref.ts 的 ② ），
  // 所以机器面载入这一处必须先把定义水合上去 —— 不水合的后果不是报错而是「容器里没有东西」：
  // 引擎按透传跑完、调用方读到一次成功的整链，而里面那几颗一次都没执行（§1.6 那个反面）。
  // 浏览器那一侧走同一份判据（workflow-storage 的载图口），两侧共读 blueprint-ref 一处。
  const hydrated = hydrateBlueprintRefs(
    d.nodes as Record<string, unknown>[],
    readBlueprintDefs(),
  ) as Record<string, unknown>[]
  // 2026-10-05 交叉验证修复：回**全量文档**而不是 {nodes,edges,version} 三键投影 ——
  // setGraphParams 曾用 `{...g}` 组装落盘文档，page/name/appLayout/groups/uiState/layoutRev/
  // stashed/lastActor 等顶层字段**每次写参都被整批剥掉**（实测 lastActor 消失、画布布局/分组
  // 也会丢）。多出的字段对既有消费方（只读 .nodes/.edges/.version）无害。
  return { ...(doc as Record<string, unknown>), nodes: hydrated, edges: d.edges as Record<string, unknown>[], version: d.version }
}

/**
 * 从图里挑出节点类型（data.nodeType 优先，回落 node.type —— 与引擎口径一致）。
 *
 * : **容器里面的节点也要算进来**。体检只看顶层的话，一颗容器把里面那串节点藏进
 * `data.subgraph`，机器面就再也看不见它们：没有执行器的那一格照样被漏过，
 * 而递归执行会落到引擎那条「没执行器就透传」的兜底上 —— 调用方读到一次「整链跑通」，
 * 里面却有一颗节点根本没跑（§1.6「拿部分成功冒充全部」的图内版本）。
 */
function typeOfNode(n: Record<string, unknown>): string {
  const data = n?.data as { nodeType?: unknown } | undefined
  const raw = typeof data?.nodeType === 'string' && data.nodeType
    ? data.nodeType
    : (typeof n?.type === 'string' ? n.type : '')
  // W0：能力面与画布共用同一张迁移表（不新增第二套）。迁移表之外的怪名字原样返回，仍会被判缺。
  return migrateNodeType(raw)
}

function typesInGraph(nodes: Record<string, unknown>[]): string[] {
  const out: string[] = []
  const walk = (list: Record<string, unknown>[]) => {
    for (const n of list) {
      const t = typeOfNode(n)
      if (t) out.push(t)
      const sub = (n?.data as { subgraph?: { nodes?: unknown[] } } | undefined)?.subgraph
      if (sub && Array.isArray(sub.nodes)) walk(sub.nodes as Record<string, unknown>[])
    }
  }
  walk(nodes)
  return [...new Set(out)].sort()
}

export function capabilities(): RunCapabilities {
  const { map, provenance } = assembleRunners()
  // `_passthrough` 是引擎兜底口，不是一个「可被机器驱动的类型」—— 别把它算进能力清单
  const runnableTypes = Object.keys(map).filter((t) => t !== '_passthrough').sort()
  const unrunnable = contractTypes().filter((t) => !map[t] && !PASSTHROUGH_TYPES.has(t))

  const workflows: RunCapabilities['workflows'] = []
  let pages: string[] = []
  try {
    pages = fs.readdirSync(WORKFLOWS_ROOT).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort()
  } catch { pages = [] }
  for (const page of pages) {
    const g = readGraph(page)
    if ('error' in g) {
      workflows.push({
        page, nodes: 0, edges: 0, runnable: false,
        missingExecutors: [`(文档不可读) ${displayPathText(g.error)}`],
        ready: false, blockedBy: [`文档不可读：${displayPathText(g.error)}`],
      })
      continue
    }
    const missing = missingTypesInGraph(g.nodes, map)
    const dep = workflowReadiness(g.nodes, { missingExecutors: missing })
    const runnable = missing.length === 0
    workflows.push({
      page, nodes: g.nodes.length, edges: g.edges.length, runnable, missingExecutors: missing,
      ready: runnable && dep.ready, blockedBy: dep.blockedBy.map(displayPathText),
    })
  }

  return {
    workflows,
    runnableTypes,
    provenance,
    unrunnableTypes: unrunnable,
    notes: [
      '只读 + 运行 + 受控调参（2026-10-02 用户裁定）：机器调用面可改节点 widgetValues（POST /api/run/params，须带 baseVersion），但**不许增删节点/连线/布局** —— 那仍走人用画布路径',
      'platform-05 已改判（A1）：后端图执行只作为机器调用面恢复，人用路径仍走前端 executeGraph，POST /api/prompt 保持 410',
    ],
  }
}

/**
 * 某个节点类型出现在哪些图里 —— 单节点运行的归属裁决要用它。
 * 为什么不是一对一：`auto.fs_read` 这类通用类型同时住在好几张图上，按「一个类型属于某张图」
 * 建模就会假造一个归属。查不到任何图 = 这类型不在任何图上（多半是打错字），
 * 调用方据此拒，而不是放行一个没人用的名字（§1.6「打错字的类型不会被悄悄放过」同口径）。
 */
export function pagesUsingType(type: string): string[] {
  const want = String(type || '')
  if (!want) return []
  const out: string[] = []
  let pages: string[] = []
  try {
    pages = fs.readdirSync(WORKFLOWS_ROOT).filter((f) => f.endsWith('.json')).map((f) => f.replace(/\.json$/, '')).sort()
  } catch { return [] }
  for (const page of pages) {
    const g = readGraph(page)
    if ('error' in g) continue
    if (typesInGraph(g.nodes).includes(want)) out.push(page)
  }
  return out
}

function serializeResults(results: Map<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [id, ports] of results) out[id] = ports
  return out
}

/**
 * 「最近一次整图运行」的按页快照（，用户目标 1「让我能看到结果」）。
 * ============================================================================
 * 缺口：画布点「运行」把结果填进渲染层的 executionResults，而机器面/调度跑完之后
 * **渲染层什么也看不到** —— 调度每天 09:31 真跑一遍，人打开应用却是 seed 兜底，
 * 等于"跑了没人知道"。这里把每条运行的结果按页落一份盘，界面进入使用态时读它回填。
 * 边界：只存 ports（节点出口），不存日志/密钥；写失败静默（记账不能把运行本身拖挂）。
 */
function lastRunPath(page: string): string {
  return pathMod.join(RUN_LAST_ROOT, `${page}.json`)
}

function persistLastRun(page: string, payload: { ok: boolean; at: string; results: Record<string, unknown>; durationMs?: number }): void {
  // 测试宿主不落盘：单测里的 runWorkflow 用的是 mock 行情，写进去会把「最近一次真实运行」
  // 覆盖成一份 seed 读数 —— 板子上就成"上次跑的是假行情"而没人知道（2026-10-28 实测踩到）。
  if (process.env.VITEST) return
  try {
    const f = lastRunPath(page)
    fs.mkdirSync(pathMod.dirname(f), { recursive: true })
    // 行情来源一并写进快照：「这一轮是 real 还是 mock」必须在读数里自证，界面才能如实标注
    const src = (payload.results?.st_prices as { KLINE?: { source?: unknown } } | undefined)?.KLINE?.source
    // 原子写（第 50 轮）：先写同目录临时件再 rename —— 读侧永远看不到半截 JSON。
    // 改回裸 `writeFileSync(f, …)` 会让「另一轮正在写」被读成 `null`（= 这页从没跑过），锁会红。
    const tmp = `${f}.tmp-${process.pid}-${Date.now().toString(36)}`
    fs.writeFileSync(tmp, JSON.stringify({ ...payload, source: typeof src === 'string' ? src : '' }))
    fs.renameSync(tmp, f)
  } catch {
    /* 只读盘 / 无权限：不阻塞运行 */
  }
}

export function readLastRun(page: string): ({ ok: boolean; at: string; results: Record<string, unknown>; durationMs?: number } & { recorded: boolean }) | null {
  if (!isSafePageName(page)) return null
  try {
    const raw = fs.readFileSync(lastRunPath(page), 'utf8')
    const j = JSON.parse(raw) as { ok?: boolean; at?: string; results?: Record<string, unknown>; durationMs?: number }
    return {
      ok: j.ok === true,
      at: String(j.at || ''),
      results: (j.results && typeof j.results === 'object' ? j.results : {}) as Record<string, unknown>,
      durationMs: Number(j.durationMs) || 0,
      recorded: true,
    }
  } catch {
    return null
  }
}

/**
 * P0-1（2026-10-02 接管实测）：「节点跑完了但业务失败」必须从机器面看得见。
 * 引擎的 errors[] 只装**执行器抛错/端口校验失败**；像 kb.compile 那样把失败收进
 * STATS.failed 再正常返回的业务失败，此前落在 ok=true、errors=[] 的盲区里 ——
 * 实测表现是「267/267 片段编译失败，机器面读到引擎成功 10/10」。
 * 判据取**最窄的一条**（不猜、不泛化）：节点出口对象带 STATS.failed 且为非空数组
 * ⇒ 折算成一条业务失败记录；ok 同时纳入该判据。其余任何形状的出口一律不解读。
 */
function collectBusinessFailures(results: unknown): Array<{ node: string; count: number; failures: unknown[] }> {
  const out: Array<{ node: string; count: number; failures: unknown[] }> = []
  const entries: Array<[string, unknown]> = results instanceof Map
    ? Array.from((results as Map<string, unknown>).entries())
    : Object.entries((results || {}) as Record<string, unknown>)
  for (const [nodeId, ports] of entries) {
    if (!ports || typeof ports !== 'object') continue
    const stats = (ports as { STATS?: unknown }).STATS
    if (!stats || typeof stats !== 'object') continue
    const failed = (stats as { failed?: unknown }).failed
    if (Array.isArray(failed) && failed.length > 0) out.push({ node: String(nodeId), count: failed.length, failures: failed })
  }
  return out
}

/** 业务失败 → errors[] 里的一条可读记录（原因不吞：把片段级 error 原样带上） */
function businessFailureErrors(b: Array<{ node: string; count: number; failures: unknown[] }>) {
  return b.map((x) => ({
    node: x.node,
    businessFailure: true,
    error: `节点 ${x.node} 执行完毕但业务失败 ${x.count} 项（STATS.failed）：${String(
      (x.failures[0] as { error?: unknown })?.error ?? x.failures[0] ?? '',
    ).slice(0, 200)}`,
  }))
}

/**
 * 「注入的键在图上什么都不是」的判据（一处实现，`runWorkflow` 消费）。
 *
 * 为什么这值得单独成一个函数并被调用方整次拒绝：调用方按 **nodeId 或 type** 覆盖参数时，
 * 键写错 / 那一型已退役 都会让注入被静默丢掉，而图**照跑完**——于是 `workflow_finished`
 * 这类断言通过，调用方读到一次成功的验证，而它其实什么都没指定。这正是本仓反复数的
 * ①（「注入被丢弃时它不报错，改用自己的预设继续挖成功」）在运行面上的形状，
 * 所以修在这一处：一处生效，对所有调用方（验证链的任务书桥、GENES 页、`workflow_run` 工具）都成立。
 */
export function unmatchedInputKeys(
  nodes: Array<Record<string, unknown>> | undefined,
  inputs: Record<string, Record<string, unknown>> | undefined,
): string[] {
  const keys = Object.keys(inputs || {}).filter((k) => k.trim() !== '')
  if (!keys.length) return []
  const known = new Set<string>()
  for (const n of nodes || []) {
    known.add(String(n?.id ?? ''))
    known.add(String(n?.type ?? ''))
  }
  return keys.filter((k) => !known.has(k))
}

/**
 * 跑整链一轮。默认**先体检再执行**：图里只要有一个类型没有后端执行器就拒绝整链运行并列出缺失
 * —— 部分执行不是「降级」而是「错果」，尤其 wq/memory 这类会写 STATE 的节点，跑一半等于把
 * 轮次账本改错。allowPartial=true 才放行（人明确要观察半成品时用）。
 */
/**
 * 「整链跑一半会把 STATE 记错」这条拒绝判定的**唯一出口**（缺执行器 ⇒ 不跑；`allowPartial` ⇒ 放行半成品观察）。
 *
 * 为什么抽出来：这条判据原先 inline 在 `runWorkflow` 里，于是它只能用「盘上恰好有一张缺件图」来测 ——
 * 而「哪张图缺件」是**别人随时会补齐的瞬时状态**（2026-10-04 实测：那条锁钉的 `wf-1790172719591`
 * 已经全型齐备，于是它不再验「拒绝」，而是真的把整张图跑了一遍 ⇒ 5s 超时 + 一次真回合）。
 * 抽成纯函数后，正反两条都在合成样本上跑，页名不再进判据。
 */
export function wholeRunRefusal(
  missing: string[],
  allowPartial?: boolean,
): { error: string; missingExecutors: string[] } | null {
  if (!missing.length || allowPartial) return null
  return {
    error: `该图含 ${missing.length} 个后端无执行器的节点类型，已拒绝整链运行（避免跑一半把 STATE 记错）。补 allowPartial:true 可强行观察半成品。`,
    missingExecutors: missing,
  }
}

export async function runWorkflow(page: string, opts: { allowPartial?: boolean; log?: (m: string) => void; /** ：按 nodeId 覆盖 widgetValues（只影响本轮内存执行，不写盘）——GENES 页面驱动验证链等「同一张图、不同参数」的调用面 */ inputs?: Record<string, Record<string, unknown>>; /** 机器面带进来的一句话（社交平台收进来的消息）：LLM 节点按「应用态发消息」同一入口读它；不给 = 沿用图里自己的值 */ userMessage?: string; /** 2026-11-10：表单投递（与画布同一端口契约）—— 用户输入 只读入端口 INPUT，宿主经此投种值；没有它机器面喂不进表单 */ inputSeeds?: Record<string, Record<string, string>>; /** 「单独输出」：只跑这几颗 ∪ 它们的全部祖先，其余这一轮不执行（与浏览器面 executeGraph 同一个参数、同一份判据） */ targetIds?: string[] } = {}, actor?: { agentId?: string; /** ui-66：替谁跑 = 用谁的模型；不带则图里 LLM 节点退回自己的面板值/占位名（此前机器面就卡在这一步上静默换模型） */ llmModel?: string; llmProvider?: string }) {
  installNodeLocalStorageShim()
  if (!isSafePageName(page)) return { ok: false, error: `非法页名: ${String(page)}（只允许 [A-Za-z0-9._-]，且必须落在 data/workflows/ 内）` }
  const g = readGraph(page)
  if ('error' in g) return { ok: false, error: g.error }
  // ：inputs 覆盖 —— 深拷贝节点再按 nodeId **或 type** 并入 widgetValues（盘上图文档一字不动）。
  // type 键让调用方不必知道图内随机后缀的 nodeId（图重构不破调用）；同名 type 多节点时全吃同一覆盖。
  //
  // 2026-10-03 补上那半条缺失的判据：**一个键都没命中就整次拒绝**，而不是"照跑"。
  // 旧形状的表现是这样的 —— 调用方 `inputs:{'task/pick':{pin_id:''}}`，而图上那一型已经退役，
  // 于是注入被静默丢掉、链照跑完、断言 `workflow_finished` 通过 ⇒ 调用方读到一次**成功的验证**，
  // 而它其实什么都没指定。这与 ① 那条「注入被丢弃时它不报错，改用自己的预设继续挖成功」
  // 是同一件事，只是这次发生在运行面而不是某个执行器里 —— 所以修在这一处（一处生效，所有调用方）。
  const deadKeys = unmatchedInputKeys(g.nodes as Array<Record<string, unknown>>, opts.inputs)
  if (deadKeys.length) {
    const types = (g.nodes as Array<Record<string, unknown>>).map((n) => String(n?.type ?? '')).filter(Boolean)
    return {
      ok: false,
      error: `inputs 里这些键在这张图上什么都不是：${deadKeys.join(' / ')} —— 图上现有的类型是 ${types.join(' / ') || '（空图）'}。我没照跑，因为"注入被丢掉之后跑成功"会让调用方把一次没指定的执行读成一次通过的验证。`,
      deadInputs: deadKeys,
    }
  }
  const nodes = opts.inputs && Object.keys(opts.inputs).length
    ? (g.nodes as Array<Record<string, unknown>>).map((n) => {
        const keys = [String((n as { id?: unknown }).id), String((n as { type?: unknown }).type)]
        const over = keys.map((k) => opts.inputs?.[k]).find((v) => v && typeof v === 'object')
        if (!over) return n
        return {
          ...n,
          data: {
            ...(n as { data?: Record<string, unknown> }).data,
            widgetValues: { ...((n as { data?: { widgetValues?: Record<string, unknown> } }).data?.widgetValues || {}), ...over },
          },
        }
      })
    : g.nodes
  const { map } = assembleRunners()
  // 「忽略」的节点这一轮不执行 ⇒ 它缺不缺后端执行器**不该**把整链拦下来（浏览器面同理：
  // 引擎自己会把它从图里摘掉）。体检必须看同一张生效图，否则用户忽略掉一颗没执行器的节点，
  // 换来的是「该图含 N 个无执行器类型，已拒绝整链运行」—— 一句与用户动作相反的话。
  const effective = applyBypass(nodes as never, g.edges as never)
  // 「单独输出」的机器面：与浏览器面同一个参数名、同一份祖先闭包判据（graph-scope）。
  // 范围之外的节点同样不参与体检 —— 「这一轮不跑它」与「它没有执行器」是两件事，
  // 拿后者去拦前者，调用方会读成「这张图坏了」。
  const scopedIds = (Array.isArray(opts.targetIds) && opts.targetIds.length)
    ? ancestorClosure(effective.edges as never, opts.targetIds)
    : null
  if (scopedIds) for (const id of opts.targetIds!) scopedIds.add(id)
  const scopeNodes = scopedIds
    ? (effective.nodes as Array<Record<string, unknown>>).filter((n) => scopedIds.has(String((n as { id?: unknown }).id)))
    : (effective.nodes as Array<Record<string, unknown>>)
  const missing = missingTypesInGraph(scopeNodes, map)
  const refusal = wholeRunRefusal(missing, opts.allowPartial)
  if (refusal) return { ok: false, ...refusal }
  // : actor.agentId 透传进引擎 ctx —— 按助手取数的执行器（经验库一族）
  // 执行器靠它定靶（ctx.agentId，透传先例）；HTTP 直跑不带 actor = 无身份（私有库扫不到）
  // ui-66: 同一次透传把「替谁跑」的模型/供应商也带上 —— 此前机器面只有 agentId，图里的 LLM 节点
  // 于是退回 call-llm 的 'gpt-4o' 占位，再被后端换成本地首个健康模型：跑的是谁都不知道，
  // 谈不上「让本地模型参与」（要说得出用了谁，得先有人把名字送进来）。
  // 助手活动可视链路（用户 2026-10-05）：机器面跑整链 → 记「正在操作哪张图/哪颗节点」，
  // finally 必清；前端轮询 /api/run/activity 高亮顶端 tab 外框与节点标题。浏览器画布
  // 自己点运行不走这里（前端内存执行），不会把高亮误挂到用户自己的操作上。
  setAssistantActivity({
    phase: 'workflow',
    page,
    actor: actor?.agentId || 'machine',
  })
  let res: Awaited<ReturnType<typeof executeGraph>>
  try {
    res = await executeGraph(nodes as never, g.edges as never, {
      executors: map as never,
      log: opts.log,
      agentId: actor?.agentId,
      // 当前页名：节点内的「任务计划」要把 workflow 指向这一页（2026-11-07）
      page,
      // 逐节点探针：引擎每开始跑一颗就更新活动状态 —— 界面节点标题高亮跟着走
      onNodeStart: (id: string, t: string) => {
        setAssistantActivity({ phase: 'node', page, nodeId: id, nodeType: t, actor: actor?.agentId || 'machine' })
      },
      ...(opts.targetIds && opts.targetIds.length ? { targetIds: opts.targetIds } : {}),
      ...(opts.userMessage ? { userMessage: opts.userMessage } : {}),
      ...(opts.inputSeeds ? { inputSeeds: opts.inputSeeds } : {}),
      ...(actor?.llmModel ? { llmModel: actor.llmModel } : {}),
      ...(actor?.llmProvider ? { llmProvider: actor.llmProvider } : {}),
    })
  } finally {
    clearAssistantActivity()
  }
  // P0-1：业务失败（STATS.failed）与执行错误一起决定 ok，并单列 businessFailures 供调用方差异化处理
  const business = collectBusinessFailures(res.results)
  const okAll = res.errors.length === 0 && business.length === 0
  const resultsMap = serializeResults(res.results)
  // ：按页留一份「最近一次运行」快照 —— 调度/机器面跑完的读数，界面进来也看得见
  persistLastRun(page, { ok: okAll, at: new Date().toISOString(), results: resultsMap, durationMs: Math.round(res.duration || 0) })
  const summary = {
    ok: okAll,
    workflow: { page, nodes: g.nodes.length, edges: g.edges.length, version: g.version },
    order: res.order,
    results: resultsMap,
    errors: [...res.errors, ...businessFailureErrors(business)],
    businessFailures: business,
    // 按「出错继续」放行的那些颗：单列出来，不让它们藏在 ok:true 背后
    //（既有消费方的 ok 语义不动：它仍表示「没有中断整图的错误」）。
    softFailures: res.softFailures || [],
    logs: res.logs,
    durationMs: Math.round(res.duration || 0),
    skippedExecutors: missing,
    // 「这一轮没跑它们」有两种原因，必须分开说：被用户忽略 / 不在这次输出范围里。
    // 只回一个 order 的话，调用方读到的是「少了 5 个节点」而说不出为什么少。
    bypassed: effective.bypassed,
    // 「跑了但交回的是自己的参数」那一类（复刻族透传）：机器面读不到这一格，就会把
    // `成功 29/29` 当成「整页真算了」—— 2026-10-09 那次「跑完什么都没出来」查了几小时，
    // 卡点正是这个读数缺口（判据在 workflow-engine/replica-fragment.ts）。
    fragments: res.fragments || [],
    ...(opts.targetIds && opts.targetIds.length ? { targetIds: opts.targetIds } : {}),
  }
  archiveRunRecord(page, summary)
  return summary
}

/**
 * 工作流产物归档（2026-10-29 用户令）：每张工作流一个同名文件夹
 * `<workflows>/<page>/`（与 `<page>.json` 并排，判据在 runtime-data.workflowArchiveDir），
 * 机器面每跑一轮把运行记录落一份进去（`runs/<时间戳>.json`）。
 * 边界：① 只覆盖**机器面**（REST / MCP）—— 浏览器画布点「运行」是纯内存执行，不经后端，
 * 没有落盘点，无法归档（这条如实写在返回注释里，别假装两条路径都有）；
 * ② 归档失败**不阻塞运行**（打 warn 即可，运行结果是主产物）。
 */
function archiveRunRecord(page: string, summary: Record<string, unknown>): void {
  try {
    const dir = workflowArchiveDir(page)
    if (!dir) return
    fs.mkdirSync(pathMod.join(dir, 'runs'), { recursive: true })
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const file = pathMod.join(dir, 'runs', `${stamp}.json`)
    writeJsonAtomic(file, { page, archivedAt: new Date().toISOString(), ...summary })
  } catch (e) {
    console.warn(`[run-surface] 工作流产物归档失败（不阻塞运行）: ${page}`, String((e as Error)?.message || e))
  }
}

/**
 * 跑单个节点。走**同一台引擎**（造一张单节点图）而不是直接调执行器 ——
 * 这样必填端口校验、可用性拦截、扇入展平、错误形状都和「运行整链」一致；
 * 此前「运行本节点」在别处另抄了一套 collectInputs，导致同一节点两条路口径不同。
 */
export async function runNode(body: { type?: unknown; nodeType?: unknown; inputs?: unknown; widgetValues?: unknown; data?: unknown; source?: unknown }, actor?: { agentId?: string; /** ui-66：与整链同口径 —— 单节点跑也是「替某人跑」，模型该按他的档案走（工具面 workflow_run_node 就靠这条） */ llmModel?: string; llmProvider?: string }) {
  installNodeLocalStorageShim()
  // 两条单节点入口曾各叫一个名：REST `/api/wq/run-node` 收 `nodeType`，本函数（工具面
  // workflow_run_node / `/api/run/node`）只认 `type` —— 同一个概念两个键名，调用方照着
  // 另一条入口的形状写就报「type 不能为空」，而拒因从不点名另一条入口叫什么
  // （2026-10-05 全节点实测第一轮就踩）。这里显式认两个键，`type` 优先（保持原口径不变）。
  const type = String(body?.type || body?.nodeType || '')
  if (!type) return { ok: false, error: '缺少 type（也接受 nodeType —— REST /api/wq/run-node 用的就是这个名字；可用类型见 /api/run/capabilities 的 runnableTypes）' }
  const { map } = assembleRunners()
  if (!map[type]) {
    // P2-7（2026-10-02 接管实测）：kb-reader / kb-doc-list 这类**只在浏览器面注册的纯界面板块**
    // 既没有 executor.ts 也没有 node.json，于是原先那句「详见 capabilities.unrunnableTypes」
    // 把调用方指向一份**根本不含它**的清单（那份清单= 有契约却没执行器的技术债）——
    // 按图索骥找不到，只能读成「清单坏了」。这里按「有没有契约」把两种缺分开说：
    // 无契约 ⇒ 界面板块/类型名打错；有契约 ⇒ 才是真的技术债，指 unrunnableTypes 才成立。
    const panelOnly = !contractSet().has(type)
    return {
      ok: false,
      type,
      reason: panelOnly ? 'no-contract' : 'no-executor',
      error: panelOnly
        ? `${type}：后端没有它的执行器，也没有 node.json 契约 —— 若它是纯界面板块（kb-reader / kb-doc-list 这一类只在浏览器面注册、无数据端口），机器调用面不执行它，请在界面里查看；若是类型名写错，核对 capabilities.runnableTypes`
        : `后端没有 ${type} 的执行器（机器调用面暂够不着）。已可运行 ${Object.keys(map).length} 个类型，详见 capabilities.unrunnableTypes`,
    }
  }
  const inputs = (body?.inputs && typeof body.inputs === 'object' && !Array.isArray(body.inputs)) ? body.inputs as Record<string, unknown> : {}
  const widgetValues = (body?.widgetValues && typeof body.widgetValues === 'object' && !Array.isArray(body.widgetValues)) ? body.widgetValues as Record<string, unknown> : {}
  // ：容器子图直传 —— POST /api/run/node 带 data.subgraph 才能跑「容器」单节点
  // （旧形状合成节点只有 widgetValues，子图根本递不进来）。白名单只认 subgraph 键：
  // data 里别的键一律不收（结构字段从机器面进来必须点名，不许整袋透传）。
  const dataExtra = (body?.data && typeof body.data === 'object' && !Array.isArray(body.data)) ? body.data as Record<string, unknown> : null
  const subgraph = dataExtra && dataExtra.subgraph && typeof dataExtra.subgraph === 'object' && !Array.isArray(dataExtra.subgraph) ? dataExtra.subgraph : null
  // 画布代理（node-executors 的薄代理）标 'canvas-proxy'，机器直跑标 'machine' —— 落账分册不分家
  const pipelineSource = body?.source === 'canvas-proxy' ? 'canvas-proxy' : 'machine'
  const provenance = Object.keys(WQ_EXECUTORS).includes(type) ? 'wq-adapted' : 'loader-wrapped'
  // WQ 族带 STATE 入参注入；冷扫描族没有这个概念
  const seeded = provenance === 'wq-adapted' ? withState(type, inputs) : inputs
  // 单节点图没有上游边 ⇒ 引擎 computeInputs 的无边分支从 node.data.widgetValues 值袋取参。
  // 因此 inputs（工具 schema 承诺「入站端口值（覆盖上游）」）必须并入值袋，否则结构化端口
  // （kb.extract 的 DOCS 等）永远进不了执行器 —— 接管实测
  // 实锤（内联文档喂 inputs 抽 0 段，端口值被整袋丢弃）。显式端口值优先于面板默认；
  // seeded = inputs（冷扫描族）/ inputs+STATE（wq 族），一并接上（原先是死变量）。
  const node = { id: `__run_${type.replace(/[^a-zA-Z0-9]/g, '_')}__`, type, data: { nodeType: type, widgetValues: { ...widgetValues, ...seeded }, ...(subgraph ? { subgraph } : {}), pipelineSource } }
  // : actor.agentId → ctx.agentId（单节点跑与整链同口径，经验库一族按它扫私有库）
  // 助手活动可视链路：单节点调试没有 page 上下文（page 如实 null，前端显示「单节点调试」）
  setAssistantActivity({
    phase: 'node',
    page: null,
    nodeId: node.id,
    nodeType: type,
    actor: actor?.agentId || 'machine',
  })
  let res: Awaited<ReturnType<typeof executeGraph>>
  try {
    res = await executeGraph([node] as never, [] as never, {
      executors: map as never,
      agentId: actor?.agentId,
      ...(actor?.llmModel ? { llmModel: actor.llmModel } : {}),
      ...(actor?.llmProvider ? { llmProvider: actor.llmProvider } : {}),
    })
  } finally {
    clearAssistantActivity()
  }
  const ports = res.results.get(node.id) as Record<string, unknown> | undefined
  const err = res.errors[0] as { error?: string } | undefined
  return {
    ok: res.errors.length === 0,
    type,
    provenance,
    ports: ports ?? null,
    error: err ? String(err.error || err) : null,
    logs: res.logs,
  }
}

/**
 * 读某页的运行期 STATE。目前只有 wq 域有后端 STATE 文档；
 * 其余域**如实返回「无记录」**，不返回空对象冒充「有状态且为空」。
 */
export function getRunState(page: string) {
  if (!isSafePageName(page)) return { ok: false, error: `非法页名: ${String(page)}` }
  if (page !== 'wq') {
    return { ok: true, page, state: null, recorded: false, note: `域 ${page} 目前没有后端 STATE 记录（机器调用面的 STATE 只覆盖 wq 域）` }
  }
  const raw = readUiStateDoc()[WQ_STATE_KEY]
  let state = createEmptyWqState()
  if (raw) {
    try { state = { ...createEmptyWqState(), ...(JSON.parse(raw) as object) } } catch { /* 畸形按空态如实报下面 */ }
  }
  return { ok: true, page, state, recorded: Boolean(raw) }
}

/** 复位某页运行期 STATE（只 wq 有档；其余域如实拒绝，不静默成功） */

// ══ 受控调参面（2026-10-02 用户裁定「接管之后前端里想怎么调就怎么调」）═══
//
// 边界演化（重要，别按旧文档理解）：§2.7 的 B1 是 2026-09-26 用户拍的「只读 + 运行」，
// 那条边界的理由是「机器盲写会毁掉人正在画的画布」。用户 2026-10-02 重新裁定：
// 接管助手需要**能调节点参数**。两条裁定并不冲突 —— 冲突的只是「全都不许写」这个一刀切。
// 所以这里开的是**窄口**：只许改 widgetValues / position / collapsed，不许增删节点/连线/改端口。
// 理由是这三者恰好是「人拖滑块 / 拖节点 / 点折叠」那类可逆操作，误伤成本低；
// 而增删节点会让人的画布结构变形，那才是原本要防的事。
//
// 三道闸（缺一不可）：
//   ① 乐观锁：必须带 baseVersion，对不上就 409 —— 挡「人正在改图时被机器覆盖」。
//      口径与前端 /api/workflow/default 完全一致（同一个 version 计数器）。
//   ② 只许改白名单字段：widgetValues + 两个节点级保留键 position / collapsed（2026-10-05
//      用户裁定「暴露节点位置坐标、收缩状态为助手工具」）。body 里出现 nodes/edges/ports
//      等结构键一律拒绝并说明原因 —— 不是静默忽略（§1.6：不能让调用方以为改了）。
//      ⚠️ position/collapsed 是**节点级可逆参数**（同拖动/折叠按钮），不是增删节点/连线的
//      结构改图 —— 别把这两个键当越权键「修掉」，授权口径就是本段（2026-10-05 用户裁定）。
//   ③ 原子落盘：tmp + rename。不留半个文件（这一条是硬要求，2026-10-01 踩过
//      「appLayout 清理剪坏 JSON」的同族坑）。
// 落盘审计：doc.lastActor / lastActorAt 记最近一次动图的调用方（有界单字段，重启后仍可查
// 「谁最后动的」）；完整轨迹走 WS 广播 + 经验库，不在这里建增长结构。

/** 一张图上某节点的当前参数快照（inspect 用） */
export interface NodeParamView {
  id: string
  type: string
  title?: string
  bypassed?: boolean
  /** 节点位置坐标（2026-10-05 用户裁定：暴露为助手可读可写参数） */
  position?: { x: number; y: number }
  /** 节点折叠状态（2026-10-05 用户裁定：暴露为助手可读可写参数） */
  collapsed?: boolean
  widgetValues: Record<string, unknown>
}

export interface InspectResult {
  ok: boolean
  page?: string
  version?: number
  nodes?: NodeParamView[]
  error?: string
  note?: string
}

/**
 * 读一张图的节点参数现状（机器面「看清前端现在是什么」的唯一口）。
 * 回每节点参数 + position/collapsed（2026-10-05 用户裁定：坐标与折叠状态是助手可读参数）；
 * 不回 edges/完整 data —— 那是上下文大头。`opts.node` 可选单节点过滤（nodeId/type 精确
 * 匹配，命中多条 = 同 type 多实例全回），供助手「只看那一颗」省上下文。
 */
export function inspectGraph(page: string, opts: { node?: unknown } = {}): InspectResult {
  if (!isSafePageName(page)) return { ok: false, error: `非法页名: ${String(page)}` }
  const g = readGraph(page)
  if ('error' in g) return { ok: false, error: g.error }
  const nodeFilter = String(opts.node ?? '').trim()
  const all: NodeParamView[] = (g.nodes as Array<Record<string, unknown>>).map((n) => {
    const d = (n.data || {}) as { nodeType?: unknown; title?: unknown; widgetValues?: unknown; collapsed?: unknown }
    const wv = (d.widgetValues && typeof d.widgetValues === 'object' && !Array.isArray(d.widgetValues))
      ? (d.widgetValues as Record<string, unknown>)
      : {}
    const pos = (n.position && typeof n.position === 'object' ? n.position : {}) as { x?: unknown; y?: unknown }
    const px = Number(pos.x)
    const py = Number(pos.y)
    return {
      id: String(n.id ?? ''),
      type: String(d.nodeType || n.type || ''),
      ...(d.title ? { title: String(d.title) } : {}),
      // : 这里此前读的是 `d.bypassed` —— 那一格**全仓从来没被写过**（权威键是 data.bypass，
      // 判据住 workflow-engine/node-bypass.ts:isNodeBypassed，引擎与画布都读它）。
      // 后果不是报错而是安静：agent 用 inspect_graph 看一张三颗被忽略的图，读到的是
      // 「谁都没被忽略」，于是它按"这些都会跑"去判断下一轮 —— 界面上明明灰着。
      ...(isNodeBypassed(n as { data?: Record<string, unknown> }) ? { bypassed: true } : {}),
      ...(Number.isFinite(px) && Number.isFinite(py) ? { position: { x: px, y: py } } : {}),
      ...(d.collapsed === undefined ? {} : { collapsed: Boolean(d.collapsed) }),
      widgetValues: wv,
    }
  })
  const nodes = nodeFilter
    ? all.filter((v) => v.id === nodeFilter || v.type === nodeFilter)
    : all
  if (nodeFilter && !nodes.length) {
    const existing = all.map((v) => v.type).filter(Boolean)
    return {
      ok: false,
      error: `inspect 的 node 过滤「${nodeFilter}」在图 ${page} 里一个都没命中（按 id 或 type 精确匹配）。图上现有类型：${[...new Set(existing)].join(', ')}`,
    }
  }
  return {
    ok: true,
    page,
    version: Number(g.version ?? 0),
    nodes,
    ...(nodeFilter ? { note: `单节点过滤 node=${nodeFilter}（同 type 多实例全回）。改参数走 POST /api/run/params（须带 baseVersion）。` } : {}),
  }
}

/** 结构键：出现在 body 里就拒绝（这些是「改图」，不属于本通道授权范围） */
const STRUCTURAL_KEYS = ['nodes', 'edges', 'ports', 'appLayout', 'groups', 'uiState', 'stashed']

export interface ParamsResult {
  ok: boolean
  page?: string
  version?: number
  updated?: Array<{ node: string; keys: string[] }>
  /** 非匿名调用时回带（= doc.lastActor），调用方免二次 inspect */
  by?: string
  error?: string
  reason?: string
}

/**
 * 改一张图上若干节点的参数（**不写盘前先过三道闸**，见上方边界注释）。
 *
 * body: { page, baseVersion, params: { <nodeId 或 nodeType>: { <widgetKey>: <value>,
 *        position?: {x,y}, collapsed?: boolean } } }, actor?: { agentId? }
 *  - 节点可用 **nodeId 或 nodeType** 定位（同 runWorkflow 的 inputs 口径）：
 *    调用方不必知道图内随机后缀的 nodeId；同 type 多节点时全吃同一覆盖。
 *  - baseVersion 必填，缺省即拒 —— 与前端保存同一条纪律。
 *  - position / collapsed 是 2026-10-05 用户裁定的**节点级保留键**（坐标/折叠，可逆操作，
 *    非结构改图）：出现在覆盖对象里即生效，并从 widgetValues 合并中剥离，不会漏进 widget。
 *    类型不对整次拒绝（bad_reserved_key），不静默忽略。
 *  - actor 非匿名时落 doc.lastActor/lastActorAt（最近一次动图者审计）。
 */
export function setGraphParams(
  page: string,
  body: { baseVersion?: unknown; params?: unknown },
  actor?: { agentId?: string } | null,
): ParamsResult {
  if (!isSafePageName(page)) return { ok: false, error: `非法页名: ${String(page)}` }
  const g = readGraph(page)
  if ('error' in g) return { ok: false, error: g.error }

  // ── 闸 ②：结构键一律拒（明确报错，不静默忽略）──
  const smuggled = STRUCTURAL_KEYS.filter((k) => k in (body as Record<string, unknown>))
  if (smuggled.length) {
    return {
      ok: false,
      reason: 'forbidden_keys',
      error: `本通道只许改节点参数，收到结构键 ${smuggled.join('、')} —— 增删节点/连线/布局请走人用画布路径`,
    }
  }

  // ── 闸 ①：乐观锁 ──
  const cur = Number(g.version ?? 0)
  if (body?.baseVersion == null) {
    return { ok: false, reason: 'missing_base_version', error: '缺少 baseVersion（乐观锁）。先 GET /api/run/inspect?page= 读当前 version，再带上它重试' }
  }
  if (Number(body.baseVersion) !== cur) {
    return {
      ok: false,      reason: 'version_conflict',
      page, version: cur,
      error: `版本冲突：盘上 version=${cur}，你带的是 ${Number(body.baseVersion)}。图已被其他窗口改动，请重新 inspect 后再改`,
    }
  }

  const params = (body?.params && typeof body.params === 'object' && !Array.isArray(body.params))
    ? (body.params as Record<string, Record<string, unknown>>)
    : null
  if (!params || !Object.keys(params).length) {
    return { ok: false, reason: 'no_params', error: 'params 为空：至少要给一个节点的一个参数' }
  }

  // ── 应用覆盖（nodeId 或 nodeType 定位，口径同 runWorkflow.inputs）──
  // 保留键 position/collapsed 先剥离校验（类型不对整次拒绝），widget 部分照旧浅合并。
  const updated: Array<{ node: string; keys: string[] }> = []
  let reservedBad = ''
  const nodes = (g.nodes as Array<Record<string, unknown>>).map((n) => {
    const keys = [String(n.id ?? ''), String((n.data as { nodeType?: unknown })?.nodeType || n.type || '')]
    const over = keys.map((k) => params[k]).find((v) => v && typeof v === 'object' && !Array.isArray(v))
    if (!over) return n
    const data = (n.data || {}) as Record<string, unknown>
    const { position, collapsed, ...widgetOver } = over as Record<string, unknown>
    let nextPos = n.position
    if (position !== undefined) {
      const px = Number((position as { x?: unknown })?.x)
      const py = Number((position as { y?: unknown })?.y)
      if (!position || typeof position !== 'object' || Array.isArray(position) || !Number.isFinite(px) || !Number.isFinite(py)) {
        reservedBad = `position 必须是 {x:number, y:number}（节点 ${String(n.id ?? '')}，收到: ${JSON.stringify(position)?.slice(0, 80)}）`
        return n
      }
      nextPos = { x: px, y: py }
    }
    let nextData = data
    if (collapsed !== undefined) {
      if (typeof collapsed !== 'boolean') {
        reservedBad = `collapsed 必须是 boolean（节点 ${String(n.id ?? '')}，收到: ${JSON.stringify(collapsed)?.slice(0, 40)}）`
        return n
      }
      nextData = { ...data, collapsed }
    }
    const before = (data.widgetValues && typeof data.widgetValues === 'object' ? data.widgetValues : {}) as Record<string, unknown>
    const widgetValues = { ...before, ...widgetOver }
    const touched = Object.keys(over as Record<string, unknown>)
    updated.push({ node: String(n.id ?? ''), keys: touched })
    return { ...n, ...(position !== undefined ? { position: nextPos } : {}), data: { ...nextData, widgetValues } }
  })

  if (reservedBad) return { ok: false, reason: 'bad_reserved_key', error: reservedBad }

  if (!updated.length) {
    // 没有一个 key 命中 —— 如实说明「图里没有这些节点」，并把图里现存的 id/type 列出来，
    // 否则调用方只能猜（这正是「打错字的类型不会被悄悄放过」同口径，§1.6）。
    const existing = (g.nodes as Array<Record<string, unknown>>).map((n) => String((n.data as { nodeType?: unknown })?.nodeType || n.type || '')).filter(Boolean)
    return {
      ok: false, reason: 'no_such_node', page, version: cur,
      error: `params 里的节点键在图 ${page} 里一个都没命中。图上现有类型：${[...new Set(existing)].join(', ')}`,
    }
  }

  const nextVersion = cur + 1
  const doc = {
    ...(g as unknown as Record<string, unknown>),
    // 2026-10-05 交叉验证修复：写回前剥掉蓝图水合物（bpHydrated/subgraph）—— 读侧水合是为了
    // 跑图，写侧物化进文档 = 蓝图内容出现第二份真相（定义改了文档不跟）。与浏览器写侧同一判据。
    nodes: stripBlueprintHydration(nodes as unknown[]),
    version: nextVersion,
    savedAt: new Date().toISOString(),
    // 最近一次动图者审计（2026-10-05）：有界单字段，匿名调用不覆盖旧值
    ...(actor?.agentId ? { lastActor: String(actor.agentId), lastActorAt: new Date().toISOString() } : {}),
  }

  // ── 闸 ③：原子落盘（走共用出口：tmp → rename）──
  const abs = pathMod.join(WORKFLOWS_ROOT, `${page}.json`)
  try {
    writeJsonAtomic(abs, doc)
  } catch (e) {
    return { ok: false, reason: 'write_failed', error: `落盘失败：${e instanceof Error ? e.message : String(e)}` }
  }

  return { ok: true, page, version: nextVersion, updated, ...(actor?.agentId ? { by: String(actor.agentId) } : {}) }
}

/** 今日人工委托单（）：开盘运行单落的纸，界面读它 —— 出单与"不出单的理由"都要看得见 */
function orderSlipPath(date: string): string {
  return pathMod.join(ORDER_SLIP_ROOT, `${date}.md`)
}

export function readOrderSlip(date?: string): { date: string; content: string } | null {
  const d = String(date || new Date().toISOString().slice(0, 10))
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return null
  try {
    const content = fs.readFileSync(orderSlipPath(d), 'utf8')
    return { date: d, content }
  } catch {
    return null
  }
}
