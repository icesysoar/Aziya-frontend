/* opt-error-branch.test.ts — 项目优化波 2 / T8 异常分支与边界值真实断言集。
 * 覆盖三类真实公开 API（零 vi.mock、零私有入口、零同义反复）：
 *   1) 执行引擎：core-execution-engine.ts（topologicalSort / collectInputs / executeGraph / applyCarrierWrites）
 *   2) 事件适配：core-workflow-adapters.ts + core-particle-schema.ts（adapt_workflow_event / map_workflow_event /
 *      normalize_event_to_point / events_to_carrier）
 *   3) 参数面板：houdini-parm-interface.ts + node-param-plan.ts + node-param-expression.ts
 *      （normalizeParmInterface / setParmOverride / moveParmInInterface / mergeParmInterfacesByScope /
 *      applyParmInterface / planParamRows / applyParamExpressions 等）
 * 异常输入维度：空、超界、畸形类型、断链、重复边/重复键。
 * `assertErrorBranches()` 汇总全部判据供外部导入复跑；每条 it 单独驱动一组真实 API 并核对具体返回值。
 * 纪律：只读、不改生产代码、不触碰 8201 装机实例与安装目录、不扫禁扫区。 */
// @vitest-environment node
import assert from 'node:assert/strict'
import { describe, expect, it } from 'vitest'
import {
  applyCarrierWrites,
  collectInputs,
  executeGraph,
  topologicalSort,
} from './core-execution-engine.ts'
import {
  WORKFLOW_EVENT_ADAPTERS,
  adapt_workflow_event,
  map_workflow_event,
} from './core-workflow-adapters.ts'
import { events_to_carrier, normalize_event_to_point } from './core-particle-schema.ts'
import {
  applyParmInterface,
  applyParmInterfaceLayers,
  clearParmOverride,
  instanceParmInterfaceViolations,
  mergeParmInterfacesByScope,
  moveParmInInterface,
  normalizeParmInterface,
  normalizeParmInterfaceDoc,
  setParmOverride,
} from './houdini-parm-interface.ts'
import type { HoudiniParm } from './houdini-parameter-layout.ts'
import {
  isParamDisabled,
  isParamVisible,
  planParamRows,
} from './node-param-plan.ts'
import { applyParamExpressions } from './node-param-expression.ts'

// ─── 判据主体：每条只读调用真实公开 API，再与独立写死的期望值比对 ──────────────

const nodeOf = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  type: 'test_node',
  data: { nodeType: 'test_node', ...extra },
})
const edgeOf = (source: string, target: string, sourceHandle = 'OUT', targetHandle = 'IN') => ({
  source, target, sourceHandle, targetHandle,
})
const EXECUTORS = {
  test_node: (inputs: Record<string, unknown>, widgets: Record<string, unknown>) => ({
    OUT: inputs.IN === undefined ? (widgets.add ?? 1) : inputs.IN,
  }),
}
const parms: readonly HoudiniParm[] = [
  { key: 'a', label: 'A' },
  { key: 'b', label: 'B' },
  { key: 'c', label: 'C' },
]

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}

// ─── 一、执行引擎 ──────────────────────────────────────────────────────────

/** 空图 + 断链边 + widget: 内部把手边均不产生依赖/环 */
function checkTopologicalSortEmptyAndDangling(): void {
  assert.deepStrictEqual(topologicalSort([], []), { order: [], cycle: [] })
  const nodes = [nodeOf('a'), nodeOf('b')]
  assert.deepStrictEqual(
    topologicalSort(nodes, [edgeOf('ghost', 'b'), edgeOf('a', 'ghost'), edgeOf('a', 'b', 'OUT', 'widget:w1')]),
    { order: ['a', 'b'], cycle: [] },
  )
  // 真实依赖仍在，顺序按 nodes 下标而不是边数组先后
  assert.deepStrictEqual(
    topologicalSort(nodes, [edgeOf('a', 'b')]).order,
    ['a', 'b'],
  )
}

/** 自环只孤立该节点；双节点环连带下游全部进 cycle */
function checkTopologicalSortSelfAndMultiCycle(): void {
  const a = nodeOf('a'), b = nodeOf('b'), c = nodeOf('c')
  assert.deepStrictEqual(topologicalSort([a, b], [edgeOf('a', 'a')]), { order: ['b'], cycle: ['a'] })
  assert.deepStrictEqual(
    topologicalSort([a, b, c], [edgeOf('a', 'b'), edgeOf('b', 'a'), edgeOf('b', 'c')]),
    { order: [], cycle: ['a', 'b', 'c'] },
  )
}

/** 环在 executeGraph 里转成结构化 cycle 错误且不产生结果；throwOnError 抛真实异常 */
async function checkExecuteGraphCycleErrors(): Promise<void> {
  const r = await executeGraph([nodeOf('a'), nodeOf('b')], [edgeOf('a', 'b'), edgeOf('b', 'a')], {
    executors: EXECUTORS, cache: false,
  })
  assert.deepStrictEqual(r.order, [])
  assert.equal(r.results.size, 0)
  assert.deepStrictEqual(r.errors.map((e: { nodeId: string; reason: string; error: string }) => [e.nodeId, e.reason, e.error]), [
    ['a', 'cycle', '循环依赖: 该节点及其下游未执行'],
    ['b', 'cycle', '循环依赖: 该节点及其下游未执行'],
  ])
  await assert.rejects(
    () => executeGraph([nodeOf('a'), nodeOf('b')], [edgeOf('a', 'b'), edgeOf('b', 'a')], {
      executors: EXECUTORS, cache: false, throwOnError: true,
    }),
    /工作流执行失败 \(2 个节点\)/,
  )
}

/** 重复边（同一源端口连到同一目标端口）按扇入展平为数组，不误判成环 */
async function checkExecuteGraphDuplicateEdgeFanIn(): Promise<void> {
  const r = await executeGraph(
    [nodeOf('a'), nodeOf('b'), nodeOf('c')],
    [edgeOf('a', 'b'), edgeOf('a', 'b'), edgeOf('b', 'c'), edgeOf('b', 'c'), edgeOf('b', 'c')],
    { executors: EXECUTORS, cache: false },
  )
  assert.deepStrictEqual(r.order, ['a', 'b', 'c'])
  assert.deepStrictEqual(r.errors, [])
  assert.deepStrictEqual(r.results.get('b'), { OUT: [1, 1] })
  // b 的 OUT 本身是两元素的数组，c 的三条重复边各展平一次 ⇒ 3 × 2 = 6 项
  assert.deepStrictEqual(r.results.get('c'), { OUT: [1, 1, 1, 1, 1, 1] })
  assert.deepStrictEqual(
    collectInputs(nodeOf('b'), [edgeOf('a', 'b'), edgeOf('a', 'b'), edgeOf('a', 'b', 'OUT', 'widget:w')],
      new Map([['a', { OUT: 5 }]]), null),
    { IN: [5, 5] },
  )
}

/** 断链边被忽略 + 必填输入未接线 → required-input-unwired 结构化错误，widget 注入生效 */
async function checkExecuteGraphUnwiredRequiredInput(): Promise<void> {
  const r = await executeGraph(
    [nodeOf('a', { input_order: { required: ['IN'] } })],
    [edgeOf('ghost', 'a')],
    { executors: EXECUTORS, cache: false },
  )
  const err = r.errors[0] as Record<string, unknown>
  assert.equal(r.errors.length, 1)
  assert.equal(err.nodeId, 'a')
  assert.equal(err.reason, 'required-input-unwired')
  assert.equal(err.port, 'IN')
  assert.match(String(err.error), /缺少必填输入端口: IN/)
  assert.ok(err.errorKind)
  assert.equal(r.logs.some((l: string) => l.includes('输入端口: (无)')), true)

  const seeded = await executeGraph(
    [nodeOf('a', { input_order: { required: ['IN'] } })],
    [],
    { executors: EXECUTORS, cache: false, inputSeeds: { a: { IN: 0, SKIP: undefined } } },
  )
  assert.deepStrictEqual(seeded.errors, [])
  // 种子值 0 是真实输入而非缺省，不被 ?? 1 覆盖
  assert.deepStrictEqual(seeded.results.get('a'), { OUT: 0 })
}

/** 执行器抛出带 reason/port 的 Error → 错误透出 + 报错即停；throwOnError 抛真异常 */
async function checkExecuteGraphExecutorExceptionHalts(): Promise<void> {
  const seen: string[] = []
  const executors = {
    test_node: (inputs: Record<string, unknown>) => {
      seen.push(String(inputs.IN))
      if (inputs.IN === 7) {
        const err = new Error('boom') as Error & { reason: string; port: string }
        err.reason = 'synthetic'
        err.port = 'IN'
        throw err
      }
      return { OUT: 1 }
    },
  }
  const r = await executeGraph(
    [nodeOf('a'), nodeOf('b'), nodeOf('c')],
    [edgeOf('a', 'b'), edgeOf('b', 'c')],
    { executors, cache: false, inputSeeds: { a: { IN: 7 } } },
  )
  assert.deepStrictEqual(seen, ['7'])
  assert.deepStrictEqual((r.errors as unknown as Record<string, unknown>[]).map((e) =>
    [e.nodeId, e.port, e.reason, e.error]), [['a', 'IN', 'synthetic', 'boom']])
  assert.equal(r.results.has('b'), false)
  assert.equal(r.results.has('c'), false)
  assert.match(r.logs.at(-1) ?? '', /成功 0\/3/)

  await assert.rejects(
    () => executeGraph([nodeOf('a')], [], { executors, cache: false, inputSeeds: { a: { IN: 7 } }, throwOnError: true }),
    /工作流执行失败 \(1 个节点\): a: boom/,
  )
}

/** AbortError 与预中止 signal 不记入 errors，节点标记为空结果 */
async function checkExecuteGraphAbortErrorAndPreAbort(): Promise<void> {
  const abortExecutors = {
    test_node: () => {
      const err = new Error('stopped') as Error & { name: string }
      err.name = 'AbortError'
      throw err
    },
  }
  const r = await executeGraph([nodeOf('a')], [], { executors: abortExecutors, cache: false })
  assert.deepStrictEqual(r.errors, [])
  assert.deepStrictEqual(r.results.get('a'), {})
  assert.equal(r.logs.some((l: string) => l.includes('已被用户停止')), true)

  const signal = new AbortController()
  signal.abort()
  const pre = await executeGraph([nodeOf('a'), nodeOf('b')], [edgeOf('a', 'b')], {
    executors: EXECUTORS, cache: false, signal: signal.signal,
  })
  assert.deepStrictEqual(pre.errors, [])
  assert.deepStrictEqual(pre.order, ['a', 'b'])
  assert.equal(pre.results.size, 0)
  assert.equal(pre.logs.some((l: string) => l.includes('已被用户停止')), true)
}

/** targetIds 断链目标报 target-missing；dt 超界/NaN 不触发步进且不报错 */
async function checkExecuteGraphTargetMissingAndInvalidDt(): Promise<void> {
  const r = await executeGraph([nodeOf('a')], [], {
    executors: EXECUTORS, cache: false, targetIds: ['ghost'],
  })
  assert.deepStrictEqual(r.order, [])
  assert.deepStrictEqual(r.errors.map((e: { nodeId: string; reason: string }) => [e.nodeId, e.reason]), [
    ['ghost', 'target-missing'],
  ])
  for (const dt of [NaN, -1, Infinity]) {
    const out = await executeGraph([nodeOf('a')], [], { executors: EXECUTORS, cache: false, dt })
    assert.deepStrictEqual(out.errors, [])
    assert.deepStrictEqual(out.results.get('a'), { OUT: 1 })
  }
}

/** 载体写指令畸形项（非数组/null/非法 level/非数值 element）静默忽略，合法项落盘 */
function checkApplyCarrierWritesMalformed(): void {
  const carrier = { __carrier__: 'aziya.geo.v1', levels: {} }
  applyCarrierWrites(carrier as never, null)
  applyCarrierWrites(carrier as never, [null, 42, {}, { level: 'bogus', element: 0, name: 'x', value: 1 },
    { level: 'point', element: NaN, name: 'age', value: 9 },
    { level: 'detail', element: 0, name: 'ok', value: 7 }])
  assert.deepStrictEqual(carrier, {
    __carrier__: 'aziya.geo.v1',
    levels: { detail: { 0: { ok: 7 } } },
  })
}

// ─── 二、事件适配 ──────────────────────────────────────────────────────────

/** 空/畸形 event 根类型统一显式报错 */
function checkAdaptMalformedEvent(): void {
  for (const bad of [null, undefined, [], 'message', 42, true, () => ({})]) {
    assert.throws(() => adapt_workflow_event('dsh', bad as never), /map_workflow_event: event 必须是普通对象/)
  }
  assert.equal(Object.keys(WORKFLOW_EVENT_ADAPTERS).length, 6)
}

/** 未知工作流含原型键显式报错，大小写/空白归一成功 */
function checkAdaptUnknownWorkflowAndNormalization(): void {
  for (const wf of ['unknown', '', 'toString', '__proto__', null, 7]) {
    assert.throws(() => adapt_workflow_event(wf as never, { type: 'message' }), /未知工作流/)
  }
  assert.deepStrictEqual(adapt_workflow_event('  WORKBUDDY  ', { eventType: 'tool' }), {
    workflow: 'workbuddy', kind: 'tool',
  })
}

/** 缺类型 / 未知类型 / 空白类型三种异常分别报明确错误 */
function checkAdaptMissingAndUnknownKind(): void {
  assert.throws(() => adapt_workflow_event('dsh', { name: 'x' }), /工作流「dsh」事件缺少可识别类型/)
  assert.throws(() => adapt_workflow_event('chat', { kind: 'bogus' }), /未知事件类型「bogus」/)
  assert.throws(() => adapt_workflow_event('chat', { kind: '  ' }), /未知事件类型「  」/)
  assert.equal(adapt_workflow_event('dsh', { kind: '  会话  ' }).kind, 'session')
}

/** kindKeys 按工作流优先级取首个有效值，null / '' 自动跳到下一键 */
function checkAdaptKindKeyPriorityAndNullFallback(): void {
  assert.equal(adapt_workflow_event('dsh', { type: null, kind: '', event: 'message' }).kind, 'message')
  assert.equal(adapt_workflow_event('workbuddy', { eventType: 'tool', type: 'file' }).kind, 'tool')
  assert.equal(adapt_workflow_event('evox', { event: 'tool', type: 'file' }).kind, 'tool')
}

/** workbuddy tool_calls 派生边界：空数组 / [null] / 空名不派生 name，合法名派生 */
function checkAdaptWorkbuddyDeriveBoundaries(): void {
  for (const calls of [[], [null], [{ name: '' }], 'bad']) {
    const g = adapt_workflow_event('workbuddy', { eventType: 'tool', tool_calls: calls })
    assert.equal(g.name, undefined)
    assert.deepStrictEqual(g.payload, calls)
  }
  assert.deepStrictEqual(adapt_workflow_event('workbuddy', { eventType: 'tool', tool_calls: [{ name: 'read' }] }), {
    workflow: 'workbuddy', kind: 'tool', name: 'read', payload: [{ name: 'read' }],
  })
}

/** 分派键对 options.workflow 有权威，入参与 options 冻结下仍零修改 */
function checkMapWorkflowEventAuthorityAndPurity(): void {
  const event = deepFreeze({ type: 'MESSAGE', name: 'a', ts: 1000, weight: 2 })
  const options = deepFreeze({ workflow: 'orca', now: 6000 } as { workflow: string; now: number })
  const p = map_workflow_event('dsh', event, options).attributes
  assert.equal(p.workflow, 'dsh')
  assert.equal(p.age, 5)
  assert.equal(p.weight, 2)
  assert.equal(p.name, 'a')
  assert.deepStrictEqual(event, { type: 'MESSAGE', name: 'a', ts: 1000, weight: 2 })
  assert.deepStrictEqual(options, { workflow: 'orca', now: 6000 })
}

/** 超界值归一：负 age→0、非正 weight→1、越界 Cd 回落、NaN ts→0、payload 截断到 256 字符 */
function checkMapWorkflowEventOutOfRangeClamping(): void {
  const p = map_workflow_event('chat', {
    kind: 'message', payload: 'x'.repeat(300), weight: -3, age: -5, Cd: [2, 2, 2], ts: NaN,
  }).attributes
  assert.equal(p.age, 0)
  assert.equal(p.weight, 1)
  assert.deepStrictEqual(p.Cd, [0.35, 0.85, 0.55])
  assert.equal(p.ts, 0)
  assert.equal(typeof p.payload, 'string')
  assert.equal((p.payload as string).length, 256)
  assert.equal((p.payload as string).startsWith('"xx'), true)
}

/** 原生归一化入口的畸形参数与 events_to_carrier 空/非数组边界 */
function checkNormalizeInvalidWorkflowAndEventsToCarrier(): void {
  assert.throws(() => normalize_event_to_point({ kind: 'message' }, { workflow: 'nope' }), /未知工作流「nope」/)
  assert.throws(() => normalize_event_to_point([] as never), /event 必须是普通对象/)
  assert.throws(() => normalize_event_to_point({ kind: 'unknown-kind' }), /未知事件类型「unknown-kind」/)
  assert.throws(() => events_to_carrier(null as never), /events 必须是数组/)
  const empty = events_to_carrier([]) as unknown as { levels: { detail: { 0: Record<string, unknown> } }; topology: { vertexPoint: Record<string, unknown> } }
  assert.deepStrictEqual(empty.levels.detail[0], { schema: 'particle.v1', count: 0, workflow: 'mixed' })
  assert.deepStrictEqual(empty.topology.vertexPoint, {})
}

/** step/index 负数不做隐式截断；缺 name 时回落 `kind:id` 且重复事件同 id 稳定 */
function checkMapWorkflowEventNegativeStepAndIndex(): void {
  const p = map_workflow_event('chat', { kind: 'message', step: -3 }, { step: -5, index: -2 }).attributes
  assert.equal(p.step, -5)
  assert.equal(map_workflow_event('chat', { kind: 'message' }, { index: -2 }).index, -2)
  assert.match(p.name, /^message:\d+$/)
  assert.equal(
    map_workflow_event('chat', { kind: 'message' }).attributes.id,
    map_workflow_event('chat', { kind: 'message' }).attributes.id,
  )
}

// ─── 三、参数面板 ──────────────────────────────────────────────────────────

/** 归一化入口对空/畸形根值返回空覆盖层 */
function checkNormalizeParmInterfaceMalformedRoots(): void {
  for (const bad of [null, undefined, [], 'label', 42, true, () => ({})]) {
    assert.deepStrictEqual(normalizeParmInterface(bad), {})
  }
  assert.deepStrictEqual(normalizeParmInterface({ order: 'a', entries: [] }), {})
}

/** 类型级 order 去重去空白、entries 逐字段收紧，非法 folderType / 非布尔 / hidden:'yes' 丢弃 */
function checkNormalizeParmInterfaceTypeCoercion(): void {
  assert.deepStrictEqual(normalizeParmInterface({
    order: ['a', ' ', 'a', null, 7, 'b'],
    entries: {
      '': { label: 'x' },
      a: { folderType: 'bogus', label: ' L ', hidden: 'yes', joinnext: 1 },
      b: { hidden: true },
    },
  }), { order: ['a', 'b'], entries: { a: { label: 'L' }, b: { hidden: true } } })
  assert.deepStrictEqual(normalizeParmInterface({ entries: { a: { hidden: false } } }), {})
}

/** 实例作用域仅允许 hidden:true；越权字段被 violations 逐路径列出 */
function checkNormalizeParmInterfaceInstanceScope(): void {
  const raw = {
    order: ['a'],
    entries: { a: { label: 'L', folder: 'F', folderType: 'tabs', joinnext: true, hidden: true } },
  }
  assert.deepStrictEqual(normalizeParmInterface(raw, 'instance'), { entries: { a: { hidden: true } } })
  assert.deepStrictEqual(instanceParmInterfaceViolations(raw), [
    'order', 'entries.a.label', 'entries.a.folder', 'entries.a.folderType', 'entries.a.joinnext',
  ])
  assert.deepStrictEqual(instanceParmInterfaceViolations({ entries: { b: 42, c: null } }), [])
}

/** setParmOverride：实例级越权写入拒绝、清空语义、非法 folderType / 空 key 不改覆盖层 */
function checkSetParmOverrideBoundaries(): void {
  assert.deepStrictEqual(
    setParmOverride({ entries: { a: { hidden: true } } }, 'a', { label: 'L' }, 'instance'),
    { entries: { a: { hidden: true } } },
  )
  assert.deepStrictEqual(
    setParmOverride({ entries: { a: { label: 'L', hidden: true } } }, 'a', { label: null, hidden: undefined }, 'instance'),
    {},
  )
  assert.deepStrictEqual(
    setParmOverride({ order: ['a'] }, 'a', { folderType: 'bogus', label: '  ' }),
    { order: ['a'] },
  )
  assert.deepStrictEqual(
    setParmOverride({ order: ['a'] }, '  ', { label: 'L' }),
    { order: ['a'] },
  )
  assert.deepStrictEqual(
    setParmOverride({ order: ['a'] }, 'a', { label: ' L ', folderType: 'tabs', joinnext: true, hidden: false }),
    { order: ['a'], entries: { a: { label: 'L', folderType: 'tabs', joinnext: true } } },
  )
}

/** clearParmOverride：缺 key 保持原样，清掉最后一项时移除 entries 且保留 order */
function checkClearParmOverrideBoundaries(): void {
  assert.deepStrictEqual(clearParmOverride({ order: ['a'] }, 'ghost'), { order: ['a'] })
  assert.deepStrictEqual(clearParmOverride({ order: ['a'], entries: { a: { hidden: true } } }, 'a'), { order: ['a'] })
  assert.deepStrictEqual(clearParmOverride(null, 'a'), {})
}

/** moveParmInInterface：两端越界/不存在 key 原样返回；重复与空 allKeys 去重后交换；实例级无操作 */
function checkMoveParmInInterfaceBoundsAndDuplicates(): void {
  const base = { order: ['a', 'b'] }
  assert.deepStrictEqual(moveParmInInterface(base, ['a', 'b', 'c'], 'a', -1), base)
  assert.deepStrictEqual(moveParmInInterface(base, ['a', 'b', 'c'], 'c', 1), base)
  assert.deepStrictEqual(moveParmInInterface(base, ['a', 'b'], 'ghost', 1), base)
  assert.deepStrictEqual(moveParmInInterface(base, ['a', 'b'], 'a', 1, 'instance'), {})
  assert.deepStrictEqual(moveParmInInterface({}, ['', 'a', 'a', 'b', 'b', 'c'], 'a', 1), { order: ['b', 'a', 'c'] })
}

/** 三层按作用域合并：order 后层取胜、entries 逐字段叠加、实例层仅 hidden 生效 */
function checkMergeParmInterfacesByScope(): void {
  assert.deepStrictEqual(mergeParmInterfacesByScope(
    { order: ['a', 'b'], entries: { a: { label: 'pkg' } } },
    { order: ['b', 'a'], entries: { a: { folder: 'F' } } },
    { order: ['c'], entries: { a: { label: 'hack', hidden: true }, b: { hidden: true } } },
  ), {
    order: ['b', 'a'],
    entries: { a: { label: 'pkg', folder: 'F', hidden: true }, b: { hidden: true } },
  })
}

/** applyParmInterface 隐藏剔除、重复 order 不重复、未知键不造空行；不污染入参 */
function checkApplyParmInterfaceAndLayers(): void {
  const before = JSON.stringify(parms)
  const out = applyParmInterface(parms, {
    order: ['b', 'a', 'ghost', 'b'],
    entries: { a: { hidden: true }, b: { label: 'B2', folderType: 'bogus' }, c: { joinnext: true } },
  })
  assert.deepStrictEqual(out, [
    { key: 'b', label: 'B2' },
    { key: 'c', label: 'C', joinnext: true },
  ])
  assert.notEqual(out, parms)
  assert.equal(JSON.stringify(parms), before)

  assert.deepStrictEqual(applyParmInterfaceLayers(parms, [
    { order: ['c', 'b', 'a'], entries: { a: { label: 'pkg' } } },
    { entries: { a: { label: 'type' } } },
    { entries: { a: { hidden: true } } },
  ]).map((p) => p.key), ['c', 'b'])
}

/** 整张类型表归一：非法/空类型键与空条目丢弃，重复 order 去重 */
function checkNormalizeParmInterfaceDoc(): void {
  assert.deepStrictEqual(normalizeParmInterfaceDoc(null), {})
  assert.deepStrictEqual(normalizeParmInterfaceDoc([]), {})
  assert.deepStrictEqual(normalizeParmInterfaceDoc({
    '': { order: ['a'] },
    '  ': { order: ['a'] },
    T1: { order: ['a', 'a'] },
    T2: 'garbage',
    T3: {},
  }), { T1: { order: ['a'] } })
}

/** planParamRows：畸形 def 返回空数组，畸形 order 项/内部键/null widget 跳过 */
function checkPlanParamRowsMalformedDefs(): void {
  for (const bad of [null, undefined, 42, 'def', {}, { input_order: [] }]) {
    assert.deepStrictEqual(planParamRows(bad), [])
  }
  const rows = planParamRows({
    input_order: { required: ['ok', '_priv', 7, '', null], optional: ['opt', 'missing'] },
    input: {
      required: { ok: ['INT', { default: 3 }], _priv: ['INT', {}] },
      optional: { opt: ['STR', { label: ' Opt ', showWhen: { key: 'ok', equals: 3 } }], missing: null },
    },
  }, { ok: 3 })
  assert.deepStrictEqual(rows.map((r) => [r.key, r.visible, r.required]), [
    ['ok', true, true], ['opt', true, false],
  ])
  assert.equal(rows[0].controlKind, 'number')
  assert.equal(rows[1].label, ' Opt ')
}

/** showWhen / disablewhen 严格 Object.is（'0' 不命中 0），多条件 AND，畸形规则不抛 */
function checkShowWhenDisableWhenStrictEquality(): void {
  assert.equal(isParamVisible({ key: 'x', equals: 0 }, { x: '0' }), false)
  assert.equal(isParamVisible({ key: 'x', equals: 0 }, { x: 0 }), true)
  assert.equal(isParamDisabled([{ key: 'x', equals: 1 }, { key: 'y', equals: 2 }], { x: 1, y: 2 }), true)
  assert.equal(isParamDisabled([{ key: 'x', equals: 1 }, { key: 'y', equals: 2 }], { x: 1, y: 3 }), false)
  assert.equal(isParamVisible([null, { key: 7, equals: 1 }] as never, {}), false)
  assert.equal(isParamDisabled([null, { key: 7, equals: 1 }] as never, {}), false)
  assert.equal(isParamVisible(undefined, undefined as never), true)
  assert.equal(isParamDisabled(undefined, undefined as never), false)

  const def = {
    input_order: { required: ['mode'], optional: ['val'] },
    input: {
      required: { mode: ['INT', { default: 1 }] },
      optional: { val: ['INT', { disablewhen: { key: 'mode', equals: 2 }, showWhen: { key: 'mode', equals: 1 } }] },
    },
  }
  assert.deepStrictEqual(planParamRows(def, { mode: 1 }, { wiredKeys: ['val'] })
    .map((r) => [r.key, r.visible, r.props.disabled]), [['mode', true, false], ['val', true, true]])
  assert.deepStrictEqual(planParamRows(def, { mode: 2 })
    .map((r) => [r.key, r.visible, r.props.disabled]), [['mode', true, false], ['val', false, true]])
}

/** 参数表达式：自环/互环/语法畸形/缺 resolveChannel 显式报错，合法 ch() 求值正确 */
function checkApplyParamExpressionsErrors(): void {
  assert.throws(
    () => applyParamExpressions([{ key: 'a', expression: 'a + 1' }], { a: 0 }),
    /参数 a 表达式失败: 表达式循环引用: a/,
  )
  assert.throws(
    () => applyParamExpressions([{ key: 'a', expression: 'b + 1' }, { key: 'b', expression: 'a + 1' }], { a: 0, b: 0 }),
    /参数 a 表达式失败: 表达式循环引用: a/,
  )
  assert.throws(
    () => applyParamExpressions([{ key: 'a', expression: '1 + * 2' }], { a: 0 }),
    /参数 a 表达式失败: 无法解析「\*」/,
  )
  assert.throws(
    () => applyParamExpressions([{ key: 'a', expression: 'ch("src/scale")' }], { a: 0 }),
    /参数 a 表达式失败: 不支持通道表达式/,
  )
  assert.deepStrictEqual(
    applyParamExpressions([{ key: 'a', expression: 'ch("src/scale") * 2' }], { a: 0 },
      (path) => path === 'src/scale' ? 3 : 0),
    { a: 6 },
  )
}

const ENGINE_CHECKS = [
  checkTopologicalSortEmptyAndDangling,
  checkTopologicalSortSelfAndMultiCycle,
  checkExecuteGraphCycleErrors,
  checkExecuteGraphDuplicateEdgeFanIn,
  checkExecuteGraphUnwiredRequiredInput,
  checkExecuteGraphExecutorExceptionHalts,
  checkExecuteGraphAbortErrorAndPreAbort,
  checkExecuteGraphTargetMissingAndInvalidDt,
  checkApplyCarrierWritesMalformed,
] as const
const EVENT_CHECKS = [
  checkAdaptMalformedEvent,
  checkAdaptUnknownWorkflowAndNormalization,
  checkAdaptMissingAndUnknownKind,
  checkAdaptKindKeyPriorityAndNullFallback,
  checkAdaptWorkbuddyDeriveBoundaries,
  checkMapWorkflowEventAuthorityAndPurity,
  checkMapWorkflowEventOutOfRangeClamping,
  checkNormalizeInvalidWorkflowAndEventsToCarrier,
  checkMapWorkflowEventNegativeStepAndIndex,
] as const
const PARAM_CHECKS = [
  checkNormalizeParmInterfaceMalformedRoots,
  checkNormalizeParmInterfaceTypeCoercion,
  checkNormalizeParmInterfaceInstanceScope,
  checkSetParmOverrideBoundaries,
  checkClearParmOverrideBoundaries,
  checkMoveParmInInterfaceBoundsAndDuplicates,
  checkMergeParmInterfacesByScope,
  checkApplyParmInterfaceAndLayers,
  checkNormalizeParmInterfaceDoc,
  checkPlanParamRowsMalformedDefs,
  checkShowWhenDisableWhenStrictEquality,
  checkApplyParamExpressionsErrors,
] as const

/** 外部可导入复跑的异常分支判据集合；逐项跑完返回分组计数，任一项失败即抛真实断言错误 */
export async function assertErrorBranches(): Promise<{
  groups: { executionEngine: number; eventAdapter: number; paramPanel: number }
  checks: number
}> {
  for (const check of ENGINE_CHECKS) await check()
  for (const check of EVENT_CHECKS) check()
  for (const check of PARAM_CHECKS) check()
  return {
    groups: {
      executionEngine: ENGINE_CHECKS.length,
      eventAdapter: EVENT_CHECKS.length,
      paramPanel: PARAM_CHECKS.length,
    },
    checks: ENGINE_CHECKS.length + EVENT_CHECKS.length + PARAM_CHECKS.length,
  }
}

describe('波 2 / T8 异常分支与边界值：执行引擎', () => {
  it('topologicalSort 空图、断链边与 widget: 把手边不产生依赖或环', checkTopologicalSortEmptyAndDangling)
  it('topologicalSort 自环孤立单节点，双节点环连带下游全进 cycle', checkTopologicalSortSelfAndMultiCycle)
  it('executeGraph 循环依赖产出 cycle 结构化错误且不执行，throwOnError 抛真异常', checkExecuteGraphCycleErrors)
  it('executeGraph 重复边按扇入展平为数组，不误判成环', checkExecuteGraphDuplicateEdgeFanIn)
  it('executeGraph 断链边被忽略且缺必填输入报 required-input-unwired，seed 0 有效', checkExecuteGraphUnwiredRequiredInput)
  it('executeGraph 执行器异常携带 reason/port 并报错即停，throwOnError 抛真异常', checkExecuteGraphExecutorExceptionHalts)
  it('executeGraph AbortError 与预中止 signal 不记入 errors', checkExecuteGraphAbortErrorAndPreAbort)
  it('executeGraph 断链 targetIds 报 target-missing，NaN/负/无穷 dt 不报错', checkExecuteGraphTargetMissingAndInvalidDt)
  it('applyCarrierWrites 忽略畸形写指令，合法写指令落盘', checkApplyCarrierWritesMalformed)
})

describe('波 2 / T8 异常分支与边界值：事件适配', () => {
  it('adapt_workflow_event 拒绝空/畸形 event 根类型', checkAdaptMalformedEvent)
  it('adapt_workflow_event 拒绝未知工作流与原型键，大小写/空白归一', checkAdaptUnknownWorkflowAndNormalization)
  it('adapt_workflow_event 区分缺类型、未知类型与空白类型', checkAdaptMissingAndUnknownKind)
  it('adapt_workflow_event 按工作流 kindKeys 优先级取值并跳过 null/空串', checkAdaptKindKeyPriorityAndNullFallback)
  it('adapt_workflow_event workbuddy tool_calls 派生空/畸形/合法边界', checkAdaptWorkbuddyDeriveBoundaries)
  it('map_workflow_event 分派键权威覆盖 options.workflow 且不改冻结入参', checkMapWorkflowEventAuthorityAndPurity)
  it('map_workflow_event 负 age/weight、越界 Cd、NaN ts 与超长 payload 归一', checkMapWorkflowEventOutOfRangeClamping)
  it('normalize_event_to_point 与 events_to_carrier 的非法/空输入', checkNormalizeInvalidWorkflowAndEventsToCarrier)
  it('map_workflow_event 负 step/index 保留，缺 name 与重复事件 id 稳定', checkMapWorkflowEventNegativeStepAndIndex)
})

describe('波 2 / T8 异常分支与边界值：参数面板', () => {
  it('normalizeParmInterface 对空/畸形根值返回空覆盖层', checkNormalizeParmInterfaceMalformedRoots)
  it('normalizeParmInterface 类型级 order 去重与 entries 逐字段收紧', checkNormalizeParmInterfaceTypeCoercion)
  it('normalizeParmInterface 实例作用域仅留 hidden，violations 列出越权路径', checkNormalizeParmInterfaceInstanceScope)
  it('setParmOverride 实例越权拒绝、清空语义与非法 folderType/空 key', checkSetParmOverrideBoundaries)
  it('clearParmOverride 缺 key 保持原样、清末项移除 entries 保留 order', checkClearParmOverrideBoundaries)
  it('moveParmInInterface 两端越界原样返回，重复空键去重后交换', checkMoveParmInInterfaceBoundsAndDuplicates)
  it('mergeParmInterfacesByScope 三层按作用域合并 order 与 entries', checkMergeParmInterfacesByScope)
  it('applyParmInterface / applyParmInterfaceLayers 隐藏剔除且入参零污染', checkApplyParmInterfaceAndLayers)
  it('normalizeParmInterfaceDoc 丢弃非法/空类型键与空条目', checkNormalizeParmInterfaceDoc)
  it('planParamRows 畸形 def 与畸形 order/widget 行过滤', checkPlanParamRowsMalformedDefs)
  it('showWhen / disablewhen 严格 Object.is 与 wiredKeys 叠加禁用', checkShowWhenDisableWhenStrictEquality)
  it('applyParamExpressions 环/语法/缺通道报错与合法 ch() 求值', checkApplyParamExpressionsErrors)
})

describe('波 2 / T8 导出判据集合', () => {
  it('assertErrorBranches 汇总三类共 30 条真实判据且全部通过', async () => {
    const report = await assertErrorBranches()
    expect(report.groups).toEqual({ executionEngine: 9, eventAdapter: 9, paramPanel: 12 })
    expect(report.checks).toBe(30)
  })
})
