// @ts-nocheck
// platform-08-1 V5: execution-engine 由 .js 就地转 .ts（用户口径「统一成 TS」）。
// 迁移期先整体 nocheck（与 node-capability.ts / runtime/multi-agent/*.ts 同法），后续按域增量补类型。
/**
 * execution-engine.ts — 节点图执行引擎
 * ============================================================================
 * 核心职责:
 *   1. 接收 vue-flow 节点列表 + 边列表, 构建依赖图
 *   2. 拓扑排序 (Kahn 算法), 检测环并报错
 *   3. 按序执行每个节点: 收集上游输出 → 调用节点 execute → 存储本节点输出
 *   4. 返回 { results, logs, errors, duration }
 *
 * 节点 execute 函数注册表 (NODE_EXECUTORS) 见同目录 node-executors.ts;
 * 出站网络/流式 LLM 通道见 engine-network.ts。本模块只负责图调度:
 *   每种节点类型注册一个 execute(inputs, widgetValues, ctx) → Record<portName, value>
 *   - inputs: { portName: value } 来自上游连接
 *   - widgetValues: 节点自身 widget 值 (用户在画布上填写的)
 *   - ctx: { nodes, edges, getNodeDef, log, warn }
 *   - 返回: { portName: value } 对应节点 output 端口
 * 未注册的节点类型 → 透传输入 (原样转发第一个输入值), 不阻断流水线
 * ============================================================================
 */

import { getNodeDef, getAvailability } from './node-registry.ts';
// QG2: 执行期从节点包注册表动态取 executor（热更后新逻辑即时生效）
import { nodeRegistry } from './node-package-registry.ts';
// nodes-49 V3: 必填输入端口检查纯函数（真实数据源 = def.input.required 中纯数据端口）
// 「把手 id → 端口名」也一并从那一处来（见下方注释：容器递归执行共读同一份判据）。
import { checkRequiredInputs, parsePortName } from './node-port-types.ts';
// 超行数文件治理: 出站网络/流式通道与内置执行器已拆出, 本模块只保留图执行调度
import { abortOnError, streamLlm } from './core-engine-network.ts';
// A3：节点抛出来的还是**真 Error**（`engine-network` 已把帧上的 kind 贴上来），而本文件
// 下面那句 `const msg = err.message` 是这条链上最后一处拍扁 —— 分类必须在这里取，晚一跳就没了。
import { kindOfError } from '../node-packages/llm/core/llm-error-data.ts';
// 「忽略节点」与「只跑到这一颗」的判据各自住一处（纯函数、零 I/O）：
//   浏览器面与机器面调的都是本文件，所以接在这里 ⇒ 两面自动同形，不必各写一份。
import { applyBypass } from './node-bypass.ts';
import { allReplicaFragments, fragmentSummaryLine } from './core-replica-fragment.ts';
import { ancestorClosure } from './node-graph-scope.ts';
// 「这颗失败了但按 on_error=ignore 放行」的记号与摘要：执行器与运行面共用同一处定义（soft-fail.ts）
import { takeSoftFail, softFailSummaryLine, type SoftFailure } from './core-soft-fail.ts';
import { NODE_EXECUTORS } from './node-executors.ts';
// 容器（子图）节点的递归执行。判据是「这颗节点带不带 data.subgraph」而不是类型名
//   （见 subgraph-run 头注那条 P3 口径），所以引擎只在这里问一句结构，不认识任何型号。
import { isContainerNode, runContainerSubgraph } from './node-subgraph-run.ts';
// T6：决策循环节点（loopProtocol=decision）走通用循环协议执行器
import { isDecisionLoopNode, runDecisionLoopNode } from './node-decision-loop.ts';
import { adaptLegacyExecutor, createEvaluationResult, createNodeRuntimeSnapshot } from './node-runtime-contract.ts';
import { cacheKeyFor, cloneOutputs } from './node-cook-cache.ts';
import { resolveNodeWidgetValues } from './core-expr-eval.ts';
// T4：参数级表达式（def meta.expression）在执行前求值，结果进执行器参数
import { applyParamExpressions, paramExpressionRows } from './node-param-expression.ts';
import { projectNodeInputs } from './node-port-attributes.ts';
// 单节点执行委托（第一条窄路径）：只在解析处做包装式注入，未命中/关闭时原样返回原解析结果
import { wrapExecutorWithDelegate } from './node-delegate.ts';
// 数据载体判别（P1/P2）：输入侧识别 + 结果侧回写，无 __carrier__ 的老输出走原路
import { ATTRIBUTE_LEVELS, cloneCarrier, createTypedCarrier as tdmCreateTypedCarrier, isDataCarrier, writeAttribute, type AttributeLevel, type DataCarrier } from './core-data-carrier.ts';
// T7：离散时间步粒子求解器，仅在 cook 链显式给出 dt 且识别到 aziya.geo.v1 载体时调用
import { step_particles } from './core-particle-solver.ts';
// S7：DOP 离散时间步求解器（复用 step_particles，并写 dop.step / dop.time / dop.version / count 记账）
import { stepDop } from './core-dop-solver.ts';
// S12：壳级通用代码节点池与编码类型闭表（shell.code.<encoding>.<op> 由引擎统一派发）
import { BUILTIN_CODE_NODE_POOL, executeCodeNodeType, isRegisteredCodeNodeType, type CodeNodePool } from './core-code-node-pool.ts';
// TDM 统一数据底座（T1–T4）：Schema 注册表 / qb 格式适配器 / Schema 驱动表格视图。
//   节点执行器经 ctx.tdm 取用，包内不必（也不许，契约 R2/BE-01）import 壳源码。
import { getSchema as tdmGetSchema } from './core-schema-registry.ts';
import { adapt as tdmAdapt } from './core-format-adapter.ts';
import { renderDataTable as tdmRenderDataTable } from './core-data-view-table.ts';
// T09 子项2（TypedCarrier 转正）：默认数据通道 —— 出入参处挂载体视图（非枚举，裸值兼容层保留）。
import { attachTypedChannelToInputs, attachTypedChannelToOutputs } from './core-typed-channel.ts';
import { recordLineage as tdmRecordLineage } from './core-data-lineage.ts';
import { ENGINE_PRIMITIVE_IDS, runEnginePrimitive } from './engine-primitives.ts';
import { h6ExecutionTypeOf } from './h6-legacy-upgrade.ts';
// 只取板发布出口值快照（core-node-status 是叶子状态模块，无回指引擎的依赖）
import { outputsOf as publishedOutputsOf } from './core-node-status.ts';
import { buildH6Graph, validateNodeCodeSpec } from './node-code-spec.ts';
import { h6NodePresetOf } from './h6-preset-appearance.ts';

// ─── 前端直连 Ollama 已下线（platform-08-3，用户拍板「只用设置→模型服务里配置的调用方式」）───
// 历史包袱已删除：directOllamaChat / directOllamaStream / ollamaChatEndpoint / ollamaModelName
// （前端绕过 mock-server 直连 http://127.0.0.1:11434 的旧调用形式）。
// 现在唯一调用形式 = 后端 `/api/agent/llm`(+`/stream`)，由 mock-server 按**设置→模型服务**
// 的 provider 配置（data/providers.json，api=ollama-native 等）统一路由；
// 后端不可达 → 诚实报错（V4 错误卡片口径），不再做任何本地直连回落。

// ─── 辅助: 解析 handle ID 为端口名 ──────────────────────────────────────

/**
 * 「把手 id → 端口名」这一判据住在 `port-types.ts`（与 `handlePortNameOf` 同一个住处 ——
 * 它们是同一件事的两个口径，差别写在那份函数的注释里，不要合并）。
 *
 * 为什么从那里 import 而不是留在这里：容器递归执行（`subgraph-run.ts`）必须问出**同一个**
 * 端口名 —— 它 import 本文件就成了「引擎 ↔ 递归」的循环依赖，而它自己再写一份解析
 * 就是第二份判据（表现是「界面上看着接好了，执行器读到的是另一个键」，
 * 这一族本仓已经付过太多次学费）。原样再导出是为了让既有消费方
 * （`wq-blueprint/boards/WqBoard.vue` 与 `window.AlphaExecutionEngine`）的路径一字不动。
 */
export { parsePortName };

// ─── 拓扑排序 (Kahn 算法) ────────────────────────────────────────────────

/**
 * 对节点进行拓扑排序
 * @param {Array} nodes vue-flow 节点数组
 * @param {Array} edges vue-flow 边数组
 * @returns {{ order: string[], cycle: string[] }}
 *   order: 拓扑序节点 ID 数组; cycle: 参与环的节点 ID (如有环)
 */
export function topologicalSort(nodes, edges) {
  const adj = new Map();      // nodeId → [downstream nodeIds]
  const inDegree = new Map(); // nodeId → 入度

  for (const n of nodes) {
    const id = n.id;
    adj.set(id, []);
    inDegree.set(id, 0);
  }

  for (const e of edges) {
    // targetHandle 可能是 widget: (内部 widget 值, 不算数据流依赖)
    if (e.targetHandle && String(e.targetHandle).startsWith('widget:')) continue;
    if (!adj.has(e.source) || !inDegree.has(e.target)) continue;
    adj.get(e.source).push(e.target);
    inDegree.set(e.target, (inDegree.get(e.target) || 0) + 1);
  }

  // 就绪表。⚠ 刻意**不是 FIFO**：FIFO 会把「同一上游的兄弟节点」按**边数组的先后**跑
  // （谁先入队谁先跑），而用户在画布上看到的顺序是 nodes 数组的顺序 ⇒ 两者一错，
  // 「布局排好就按那个顺序跑」这句承诺就是假的。实测过一次真事故：`pk_close` 的线
  // 排在重试壳之前 ⇒ 关窗抢在重试之前把会话关掉，壳里每一轮都报「会话不存在」（docs §35）。
  // 平票时取 nodes 数组下标最小的那个 —— 与 Kahn 的拓扑约束不冲突，只是把"任意"变成"作者写的那个顺序"。
  const rank = new Map<string, number>();
  nodes.forEach((n: { id?: string }, i: number) => rank.set(String(n?.id ?? ''), i));
  const ready: string[] = [];
  for (const [id, deg] of inDegree) {
    if (deg === 0) ready.push(id);
  }

  const order: string[] = [];
  while (ready.length > 0) {
    let pick = 0;
    for (let i = 1; i < ready.length; i++) {
      if ((rank.get(ready[i]) ?? Number.MAX_SAFE_INTEGER) < (rank.get(ready[pick]) ?? Number.MAX_SAFE_INTEGER)) pick = i;
    }
    const id = ready.splice(pick, 1)[0];
    order.push(id);
    const downstream = adj.get(id) || [];
    for (const next of downstream) {
      const nd = (inDegree.get(next) || 0) - 1;
      inDegree.set(next, nd);
      if (nd === 0) ready.push(next);
    }
  }

  const cycle = [];
  for (const [id, deg] of inDegree) {
    if (deg > 0) cycle.push(id);
  }

  return { order, cycle };
}

// ─── 与中止信号赛跑（B）─────────────────────────────────────────────
/**
 * 「停止」此前只对**看 signal 的东西**有效：`await executor(...)` 不与 signal 竞争，
 * 而一条不吃 signal 的执行器（走 restFetch 的 kb / nv / 记忆那几族，或被接管那条腿）会让
 * 整张图永不 settle ⇒ `ui.isRunning` 恒真、输入框永久禁用 —— 用户 2026-09-30 读到的就是
 * 「点了停止没反应」（与 P0 那起死锁同族，那一次卡在问答腿，这一次卡在节点腿）。
 *
 * 语义是**协作式的反面**：我们不再等它，但**不假装杀掉了它** —— 抛的是 AbortError，
 * 由下面既有的那条分支按「该节点已停止」处理（不记 errors、不冒充成功）。
 * 迟到落盘仍可能发生（Promise 没有取消语义），所以界面那句实话由 App 侧说，这里不撒谎。
 */
function awaitWithAbort(promise, signal, label) {
  if (!signal) return promise;
  if (signal.aborted) {
    const early = new Error(`已停止等待：${label || '节点'}`);
    early.name = 'AbortError';
    return Promise.reject(early);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const e = new Error(`已停止等待：${label || '节点'}`);
      e.name = 'AbortError';
      reject(e);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then(
      (v) => { signal.removeEventListener('abort', onAbort); resolve(v); },
      (err) => { signal.removeEventListener('abort', onAbort); reject(err); },
    );
  });
}

// ─── 收集节点输入 ────────────────────────────────────────────────────────

/** 载体视图挂载键：非枚举挂载，不进老输入键集合/Object.keys/JSON */
export const CARRIER_INPUT_KEY = '__carrier__';

/** 载体输入视图：端口 → 该端口上的载体数组，以及全部载体（按收集顺序） */
export interface CarrierInputView {
  byPort: Record<string, unknown[]>;
  carriers: unknown[];
}

/** 纯函数：从输入端口值识别载体（含多源展平后数组里的载体），无载体返回 null */
export function carrierOfInputs(inputs): CarrierInputView | null {
  if (!inputs || typeof inputs !== 'object') return null;
  const byPort: Record<string, unknown[]> = {};
  const carriers: unknown[] = [];
  for (const [port, v] of Object.entries(inputs)) {
    if (port === CARRIER_INPUT_KEY) continue;
    const found: unknown[] = [];
    if (isDataCarrier(v)) found.push(v);
    else if (Array.isArray(v)) {
      for (const item of v) if (isDataCarrier(item)) found.push(item);
    }
    if (found.length) {
      byPort[port] = found;
      carriers.push(...found);
    }
  }
  return carriers.length ? { byPort, carriers } : null;
}

/** 写指令挂载键：执行器返回端口表里的内部指令，normalized 不保留 */
export const CARRIER_WRITES_KEY = '__carrierWrites__';

/** 载体写指令（level ∈ ATTRIBUTE_LEVELS），只经 writeAttribute 落盘 */
export interface CarrierWrite {
  level: AttributeLevel;
  element: number;
  name: string;
  value: unknown;
}

/** S7：载体已带 DOP 节拍记账时，继续沿用 stepDop 以免中途丢 dop.step / dop.time */
function hasDopBookkeeping(c: DataCarrier): boolean {
  const detail = c?.levels?.detail?.[0];
  if (!detail || typeof detail !== 'object') return false;
  return Object.prototype.hasOwnProperty.call(detail, 'dop.step')
    || Object.prototype.hasOwnProperty.call(detail, 'dop.version');
}

/**
 * T7 单点接入 / S7 接入 stepDop：仅当本轮 cook 提供 dt 且 carrierOfInputs 识别到
 * aziya.geo.v1 载体时，对「本轮尚未步进过」的载体各推进一个 dt。
 * 整轮共享 stepped 集合 ⇒ 一条多节点 cook 链只推进一步；求解器纯函数返回新载体，
 * 上游 results 里的原载体不变。无 dt 时本函数根本不被调用（零开销、零属性增加）；
 * 默认求解器保持 T7 step_particles 逐字节语义，显式 opts.dop / opts.dopOptions
 * 或载体已带 DOP 记账时才走 S7 stepDop（opts.dop === false 强制回落 step_particles）。
 * 支持同步或异步 stepFn：内部逐端口、逐元素顺序 await，保证多源/多端口携带同一载体时
 * 仍按原顺序先完成步进并登记 stepped 再判重，不会并发重复推进同一载体。
 */
async function stepCookCarrierInputs(
  inputs,
  dt: number,
  stepped: Set<unknown>,
  stepFn: (c: DataCarrier, dt: number) => DataCarrier | Promise<DataCarrier> = step_particles,
): Promise<Record<string, unknown>> {
  const view = carrierOfInputs(inputs);
  if (!view) return inputs;
  const advance = async (c) => {
    if (stepped.has(c)) return c;
    const next = await stepFn(c as DataCarrier, dt);
    stepped.add(c);
    stepped.add(next);
    return next;
  };
  let changed = false;
  for (const [port, list] of Object.entries(view.byPort)) {
    const val = inputs[port];
    if (Array.isArray(val)) {
      const next: unknown[] = [];
      for (const item of val) next.push(isDataCarrier(item) ? await advance(item) : item);
      if (next.some((item, i) => item !== val[i])) { inputs[port] = next; changed = true; }
    } else if (isDataCarrier(val)) {
      const next = await advance(val);
      if (next !== val) { inputs[port] = next; changed = true; }
    }
  }
  if (changed) {
    const nextView = carrierOfInputs(inputs);
    if (nextView) {
      Object.defineProperty(inputs, CARRIER_INPUT_KEY, {
        value: nextView, enumerable: false, configurable: true, writable: true,
      });
    }
  }
  return inputs;
}

/** 统一载体回写：唯一经 writeAttribute 的写入口，细盖粗覆盖链只在 readAttribute 解析 */
export function applyCarrierWrites(carrier: DataCarrier, writes: unknown): void {
  if (!Array.isArray(writes)) return;
  for (const w of writes) {
    if (!w || typeof w !== 'object') continue;
    const { level, element, name, value } = w as Partial<CarrierWrite>;
    if (typeof level !== 'string' || !(ATTRIBUTE_LEVELS as readonly string[]).includes(level)) continue;
    writeAttribute(carrier, level as AttributeLevel, Number(element), String(name), value);
  }
}

/**
 * 从已执行的节点输出中收集某节点的所有输入
 * @param {Object} node 目标节点
 * @param {Array} edges 全部边
 * @param {Map} outputs 已执行的节点输出 { nodeId → { portName: value } }
 * @param {Object} seeds 「无边但有值」注入位
 * @returns {Object} { portName: value }；有载体时额外挂非枚举 __carrier__ 视图
 */
/**
 * 纯展示 HDA 容器的「活出口」：板经 publishOutputs 写进输出表的值（如会话列表板发布
 * 的选中会话 id：OUT），在下一轮重算时并回该节点结果，否则重算一覆盖就丢，下游边读不到。
 * 只读快照，不持有引用；表里没有就是空对象（存量图零变化）。
 */
export function boardPublishedOutputs(nodeId: string): Record<string, unknown> {
  const live = publishedOutputsOf(String(nodeId || ''));
  return live && typeof live === 'object' ? { ...live } : {};
}

export function collectInputs(node, edges, outputs, seeds) {
  const inputs = {};
  const portSourceCount = {};  // dstPort → 已收集的源数量 (用于判断是否多源)
  for (const e of edges) {
    if (e.target !== node.id) continue;
    // widget: 连接是 widget slot, 不参与数据传递 (widget 值来自 widgetValues)
    if (e.targetHandle && String(e.targetHandle).startsWith('widget:')) continue;
    const srcOut = outputs.get(e.source);
    if (!srcOut) continue;
    const srcPort = parsePortName(e.sourceHandle);
    const dstPort = parsePortName(e.targetHandle) || 'INPUT';
    const val = srcOut[srcPort];
    if (val === undefined) continue;
    portSourceCount[dstPort] = (portSourceCount[dstPort] || 0) + 1;
    if (portSourceCount[dstPort] === 1) {
      // 第一个源: 单值
      inputs[dstPort] = val;
    } else if (portSourceCount[dstPort] === 2) {
      // 第二个源: 把已有单值升级为数组。concat 会展开一层 ⇒ 上游本身吐数组时不再套娃
      // (修 wq/repair 的 promising 那类「多路边进同一端口、逐元素拿到数组」的事故;
      //  各执行器就地展平的补丁因此成为冗余，收敛到这一处真相源)
      inputs[dstPort] = ([] as unknown[]).concat(inputs[dstPort], val);
    } else {
      // 后续源: 追加到数组
      inputs[dstPort] = (inputs[dstPort] as unknown[]).concat(val);
    }
  }
  // 「无边但有值」的注入位。唯一消费者是容器（子图）的递归执行 —— 外壳那一格被
  //   外部连了线，值要进到内部那节点的同一个端口上，而这一轮**没有**一条真边代表它
  //   （塞一条假边/假源节点会在文档里长出没人接的线，比没有更坏）。
  //   外部供值优先于内部边值：接口说了「这一轮由外壳供」，内部那条线是作者的默认接法
  //   （「画布上那条线还在而这一轮用的是外壳值」这件事由容器执行器负责说出来，它看得见内部的边）。
  //   这里不改 node 上的任何字段：node 是文档里那份的引用，写进去就是污染用户数据。
  if (seeds && typeof seeds === 'object') {
    for (const [port, v] of Object.entries(seeds)) {
      if (v === undefined) continue;
      inputs[port] = v;
    }
  }
  // 载体侧带：非枚举 __carrier__ 视图，老输入键与无载体路径均零改动
  const carrierView = carrierOfInputs(inputs);
  if (carrierView) {
    Object.defineProperty(inputs, CARRIER_INPUT_KEY, {
      value: carrierView, enumerable: false, configurable: true, writable: true,
    });
  }
  return inputs;
}

// ─── 主执行函数 ──────────────────────────────────────────────────────────

/**
 * 执行整个节点图
 * @param {Array} nodes  vue-flow 节点数组 [{ id, type, data: { nodeType, widgetValues, ... } }]
 * @param {Array} edges  vue-flow 边数组
 * @param {Object} opts  { log, onNodeStart, onNodeDone, onToolProgress, globals, signal, executors,
 *                         targetIds: 只跑这几颗（含其全部祖先）为止 —— 空/不给 = 整图,
 *                           inputSeeds: 「无边但有值」注入位 { nodeId: { portName: value } }
 *                             —— 唯一消费者是容器递归（外壳被外部连线的端口把值递进内部那一格），
 *                             别拿它当第二个 widget 通道用 },
 *                         onNestedRunOrder(containerId, order): 容器内部那一轮要跑的格（蓝图壳那圈进度环的分母）,
 *                         __nested: 内部口（递归转发时自动带上），外部别手填,
 *                         stepSolver?: (c: DataCarrier, dt: number) => DataCarrier | Promise<DataCarrier>
 *                           —— 可选注入步进求解器（支持同步/异步返回）；显式传入时优先于下方 T7/S7 默认选择逻辑 }
 * @returns {Promise<{
 *   results: Map<string, Object>,
 *   logs: string[],
 *   errors: Array<{ nodeId, error }>,
 *   order: string[],
 *   duration: number,
 *   bypassed: string[]   // 被「忽略」而没执行的节点 id（接线已跨过，不等于失败）
 *   fragments: string[]  // 交回「参数回显」的节点 id（跑了但没算 —— 与"成功"是两件事）
 * }>}
 */
/** 壳原子内核执行入口：规范化 NodeCodeSpec + 节点数据 → 跑内部原子图并回尾出口（后端 codeSpec 执行器共用同一份） */
export async function executeCodeSpecKernel(spec, node, inputs, widgets, ctx) {
  const graph = buildH6Graph(spec, h6NodePresetOf(node.data), widgets);
  const firstId = graph.nodes[0]?.id;
  const seeds = firstId ? { [firstId]: { IN: inputs?.IN ?? inputs } } : {};
  const inner = await ctx.runGraph(graph.nodes, graph.edges, { inputSeeds: seeds });
  if (inner.errors?.length) {
    const first = inner.errors[0];
    throw new Error(first?.error || first || `内核执行失败（${inner.errors.length} 条）`);
  }
  const tailId = graph.nodes.at(-1)?.id;
  const tail = tailId ? inner.results?.get(tailId) : null;
  return { OUT: tail?.OUT ?? tail };
}

export async function executeGraph(nodes, edges, opts = {}) {
  const t0 = performance.now();
  const logs = [];
  const errors = [];
  const results = new Map(); // nodeId → { portName: value }
  /** 交回「参数回显」而非算值的节点（复刻族透传）—— 见 workflow-engine/replica-fragment.ts */
  const fragmentNodes: string[] = [];
  // 按「出错继续」放行的那些颗：不掐断链，但**也不算成功**（2026-11-02 整图实战撞到的读数）
  const softFailures: SoftFailure[] = [];
  // K2: 全局变量 — 执行全程共享, 经 ctx.globals / ctx.getVar / ctx.setVar 访问
  const globals = opts.globals || {};
  const primitiveStorage = new Map<string, unknown>();
  // AA3.9: 外部中断信号 (用户点「停止」) — 节点间检查 + 透传 executor 中止 in-flight 请求
  const execSignal = opts.signal || null;
  // 允许调用方注入/覆盖节点执行器 (便于测试与扩展)
  const executors = opts.executors || NODE_EXECUTORS;
  const cookCache = opts.cache === false ? null : (opts.cookCache || null);
  const cacheNamespace = String(opts.cacheNamespace || '');
  // T8：轮次透传 —— opts.round 随执行链传到 ctx，并进 cacheKeyFor 输入（不传 = 空串，老调用零变化）
  const round = opts.round;
  // T4：帧号透传 —— opts.frame（由调用方从 SimulationClock.frame 传入）随执行链传到 ctx；不传 = undefined，老调用零变化
  const frame = opts.frame;
  // T7：离散时间步 dt（秒）—— 缺省不步进、不改缓存键；整轮（含子图递归）共享步进去重集
  const cookDt = opts.dt;
  const cookDtActive = typeof cookDt === 'number' && Number.isFinite(cookDt) && cookDt >= 0;
  const steppedCookCarriers: Set<unknown> = opts.__steppedCookCarriers || new Set();
  // S7：cook 链唯一求解器选择点 —— 显式 opts.dop / opts.dopOptions / opts.dopSolver='dop'
  //   或载体自带 DOP 记账时走 stepDop；其余保持 T7 step_particles 逐字节语义。
  const dopRequested = opts.dop === true || opts.dopOptions !== undefined || opts.dopSolver === 'dop';
  const defaultCookStepSolver: (c: DataCarrier, dt: number) => DataCarrier = opts.dop === false
    ? step_particles
    : (c: DataCarrier, stepDt: number) => (dopRequested || hasDopBookkeeping(c))
      ? (opts.dopOptions ? stepDop(c, stepDt, opts.dopOptions) : stepDop(c, stepDt))
      : step_particles(c, stepDt);
  // #28：显式注入 opts.stepSolver（同步或异步）时优先使用；未传函数时完全走上方原 T7/S7 默认逻辑。
  const cookStepSolver: (c: DataCarrier, dt: number) => DataCarrier | Promise<DataCarrier> = typeof opts.stepSolver === 'function'
    ? opts.stepSolver
    : defaultCookStepSolver;
  // S12：通用代码节点池（缺省内置闭表；允许调用方传入 registerCodeNodeType 产出的自定义池）
  const codeNodePool: CodeNodePool = opts.codeNodePool || BUILTIN_CODE_NODE_POOL;
  // QG2: 执行期动态解析 executor —— 每次节点执行都现取（非闭包缓存），热更后新逻辑即时生效。
  //   注入式(opts.executors)测试恒定用注入 map；生产优先节点包注册表，回落内置 NODE_EXECUTORS。
  //   单节点执行委托：解析结果再过 wrapExecutorWithDelegate —— 只在开关开且命中点名节点（合并）时走 IPC，
  //   未命中节点原样返回上面的解析结果（引用相等）；对照开关 opts.nodeDelegate.enabled 就在这里生效。
  const resolveExecutor = (nodeType) => {
    const base = opts.executors
      ? (opts.executors[nodeType] || null)
      : (nodeRegistry.getNodeExecutor(nodeType) || NODE_EXECUTORS[nodeType] || null);
    return wrapExecutorWithDelegate(nodeType, base, opts.nodeDelegate);
  };
  const _log = (msg) => {
    logs.push(msg);
    opts.log?.(msg);
  };

  // 0. 「忽略」先落地：被标 bypass 的节点从图里摘掉，并把它的进线接驳到它的出线上
  //    （ComfyUI 的 Mute/Bypass 语义：下游照旧拿到上游那份值，而不是把它变成缺输入报错）。
  //    必须在拓扑排序之前 —— 排在后面就是「已经按含它的顺序排完了才拆」。
  const bypass = applyBypass(nodes, edges);
  // 静音（别人那张图上带的 `mode:4`，导入时写成 `data.muted`）也当场说清楚，
  // 不然读数里只看得见「忽略」那一类 —— 而这两类在 ComfyUI 里是两件事：一个跨过接线、一个连产物一起没。
  if (bypass.muted.length > 0) {
    _log(`[Engine] 静音 ${bypass.muted.length} 个节点(不执行, 产物不存在): ${bypass.muted.join(', ')}`);
  }
  if (bypass.bypassed.length > 0) {
    _log(`[Engine] 忽略 ${bypass.bypassed.length} 个节点(不执行, 接线已跨过): ${bypass.bypassed.join(', ')}`);
  }
  if (cookCache) {
    for (const id of bypass.muted) cookCache.invalidate(id, edges, cacheNamespace);
  }
  nodes = bypass.nodes;
  edges = bypass.edges;

  // 1. 拓扑排序
  const sorted = topologicalSort(nodes, edges);
  let order = sorted.order;
  let cycle = sorted.cycle;
  // 1.5 「只跑到这几颗」= 单独输出：目标是终点，把它的全部祖先算出来，其余不执行。
  //   刻意**不是**「按选中集切边」那种做法 —— 切边会让边界上的节点缺必填输入，
  //   于是「你没让它跑」被写成「它跑失败了」（§1.6）。祖先闭包保证留下的每个节点
  //   都能拿到真上游，跑出来的结果与整图跑同一颗节点时逐字节一致。
  if (Array.isArray(opts.targetIds) && opts.targetIds.length > 0) {
    const keep = ancestorClosure(edges, opts.targetIds);
    for (const id of opts.targetIds) keep.add(id);
    const present = new Set(nodes.map(n => n.id));
    const missing = opts.targetIds.filter(id => !present.has(id));
    order = sorted.order.filter(id => keep.has(id));
    cycle = sorted.cycle.filter(id => keep.has(id));
    if (missing.length > 0) {
      for (const id of missing) {
        errors.push({ nodeId: id, error: `部分执行的目标 ${id} 不在图里`, reason: 'target-missing' });
      }
    }
    _log(`[Engine] 部分执行: 目标 ${opts.targetIds.join(', ')} → 只跑 ${order.length}/${sorted.order.length} 个节点`);
  }
  if (cycle.length > 0) {
    _log(`[Engine] 检测到 ${cycle.length} 个节点存在循环依赖, 将跳过: ${cycle.join(', ')}`);
  }
  _log(`[Engine] 拓扑序 (${order.length} 节点): ${order.join(' → ')}`);

  // 2. 节点 ID → 节点对象索引
  const nodeMap = new Map(nodes.map(n => [n.id, n]));
  // 表达式解析的同一轮结果表：A 的表达式引用 B，B 的表达式引用 A 会在这一步报循环；
  // 同一轮里重复解析同一个节点不会二次递归
  const resolvedWidgetValues = new Map<string, Record<string, unknown>>();
  // T4：参数级表达式求值（同节点变量 + ch('节点/参数') 跨节点引用，跨节点环报错不死循环）
  const paramExprVisiting = new Set<string>();
  const resolveNodeParams = (id: string, targetNode: any, def: any, base: Record<string, unknown>): Record<string, unknown> => {
    const rows = paramExpressionRows(def);
    if (!rows.length) return base;
    if (paramExprVisiting.has(id)) throw new Error(`表达式循环引用: ${id}`);
    paramExprVisiting.add(id);
    try {
      return applyParamExpressions(rows, base, (channelPath) => {
        const slash = String(channelPath).indexOf('/');
        if (slash <= 0) throw new Error(`非法通道路径「${channelPath}」`);
        const targetId = String(channelPath).slice(0, slash);
        const paramName = String(channelPath).slice(slash + 1);
        const refNode = targetId === id ? targetNode : nodeMap.get(targetId);
        if (!refNode) throw new Error(`通道引用找不到节点「${targetId}」`);
        let refValues: Record<string, unknown>;
        if (targetId === id) {
          refValues = base;
        } else {
          const refType = refNode.data?.nodeType || refNode.type;
          const refBase = resolveNodeWidgetValues(targetId, refNode, nodeMap, resolvedWidgetValues);
          const refDef = typeof getNodeDef === 'function' ? getNodeDef(refType) : null;
          refValues = resolveNodeParams(targetId, refNode, refDef, refBase);
        }
        if (refValues[paramName] === undefined || refValues[paramName] === null) throw new Error(`通道引用找不到参数「${channelPath}」`);
        return Number(refValues[paramName]);
      });
    } finally {
      paramExprVisiting.delete(id);
    }
  };

  // 环上的节点根本没执行，此前只写日志不进 errors ⇒ 调用方 (routes-wq-run / MCP 工具)
  // 拿到 errors.length===0 就报 ok:true，一整轮空跑被当成成功。
  for (const id of cycle) {
    errors.push({
      nodeId: id,
      nodeType: nodeMap.get(id)?.data?.nodeType,
      error: '循环依赖: 该节点及其下游未执行',
      reason: 'cycle',
    });
  }

  // 2.5 预计算扇出映射: 产生 __fanout 的节点 → 其直接下游列表
  // 结构: Map<srcId, Array<{ targetId, srcPort }>>
  const fanoutTargets = new Map();
  for (const e of edges) {
    if (e.targetHandle && String(e.targetHandle).startsWith('widget:')) continue;
    const srcPort = parsePortName(e.sourceHandle);
    const entry = fanoutTargets.get(e.source) || [];
    entry.push({ targetId: e.target, srcPort });
    fanoutTargets.set(e.source, entry);
  }

  // 单次节点执行 (支持输入覆盖, 用于扇出展开)
  async function executeNode(nodeId, overrides = {}) {
    const node = nodeMap.get(nodeId);
    if (!node) return;
    const nodeType = node.data?.nodeType || node.type;
    /* 纯展示 HDA 容器（h6BoardOnly）：面板只读输入口渲染，自身不执行任何 cook ——
     * 既不回退 h6LegacyAlias 旧执行器（会重复读盘并吐出空 base 假错误），
     * 也不递归跑内部原子图；入口值原样透传给下游边。 */
    const boardOnly = node.data?.h6BoardOnly === true;
    const execType = boardOnly ? nodeType : h6ExecutionTypeOf(node);
    opts.onNodeStart?.(nodeId, nodeType);
    const _t0 = performance.now();
    let runtime = null;
    const reportRuntime = () => { if (runtime) opts.onNodeRuntime?.(nodeId, runtime); };

    // Houdini 式冻结（2026-11-18 用户需求）：data.frozen 的节点**不再执行**，直接用
    // 冻结那一刻定在节点上的快照 data.frozenResults（UI 冻结时把 ui.executionResults
    // 里这颗的上一轮结果写进 data —— 存进工作流 JSON ⇒ 文件变大，与 Houdini 同原理）。
    // 上游改了也不影响它：它压根不看 inputs，所以排到拓扑序里也只在命中时零成本出结果。
    if (node.data?.frozen && node.data?.frozenResults && typeof node.data.frozenResults === 'object') {
      const frozen = { ...node.data.frozenResults };
      cookCache?.invalidate(nodeId, edges, cacheNamespace);
      runtime = createNodeRuntimeSnapshot(nodeType, null, node);
      runtime.evaluation = createEvaluationResult(frozen, 'frozen', Math.round(performance.now() - _t0), 0, { frozen: true });
      reportRuntime();
      results.set(nodeId, frozen);
      _log(`[Engine] ❄️ ${nodeType} (${nodeId}) 已冻结 — 不执行，用定在节点上的快照`);
      opts.onNodeDone?.(nodeId, nodeType, frozen, { frozen: true });
      return;
    }

    // inputs 提升到 try 外: catch 需要访问它定位端口 (K2)
    let inputs = {};
    let cacheKey = null;
    try {
      const legacyDef = typeof getNodeDef === 'function' ? getNodeDef(execType) : null;
      runtime = createNodeRuntimeSnapshot(nodeType, legacyDef, node);
      inputs = collectInputs(node, edges, results, (opts.inputSeeds && opts.inputSeeds[nodeId]) || null);
      // 应用扇出覆盖: overrides[srcId] = { port: value }
      for (const [srcId, portVal] of Object.entries(overrides)) {
        const port = portVal.port;
        if (port in inputs) inputs[port] = portVal.value;
      }
      // 端口属性流（票 06）：下游 def.input_attributes 声明只消费哪些字段 ⇒ 投影后再进缓存键与执行器；无声明零改动
      const attr = projectNodeInputs(inputs, node, edges, { nodeMap, getDef: (t) => typeof getNodeDef === 'function' ? getNodeDef(t) : null });
      inputs = attr.inputs;
      for (const w of (attr as { warnings?: string[] }).warnings || []) opts.onNodeLog?.({ nodeId, type: nodeType, level: 'warn', page: opts.page, message: w });
      if (attr.errors.length) { const e = new Error(attr.errors.join('; ')); e.port = attr.errors[0].includes('端口 IN') ? 'IN' : undefined; throw e; }
      // T7/S7：cook 链唯一求解器接入点 —— 仅在 dt 有效且输入识别到 aziya.geo.v1 载体时步进
      if (cookDtActive) await stepCookCarrierInputs(inputs, cookDt, steppedCookCarriers, cookStepSolver);
      // T09 子项2：默认通道输入侧 —— 端口类型命中已登记 Schema 时挂非枚举载体视图；
      // 未命中一个字节不挂（旧图行为逐字节不变），执行器可见的可枚举键集合不变。
      attachTypedChannelToInputs(inputs, legacyDef);
      const wvBase = resolveNodeWidgetValues(nodeId, node, nodeMap, resolvedWidgetValues);
      const wv = resolveNodeParams(nodeId, node, legacyDef, wvBase);
      if (runtime && wv !== wvBase) runtime.parameters = { ...runtime.parameters, ...wv };
      // 带 `data.subgraph` 的节点由引擎递归执行（结构性，不是按型号特例 —— 见 subgraph-run 头注）。
      //   刻意排在「找不到执行器就透传」那条兜底**之前**，因为兜底会把容器当普通节点交回
      //   `{OUTPUT: 第一条输入}` ⇒ 里面的节点一次都不跑，而界面上这颗容器显示「跑完了」：
      //   本仓最反对的那类假成功。
      // 合并后补的一格：这一型**真注册过**执行器时以它为准（炒股的「容器」要落 sqlite 三表，
      //   那份实现比通用递归多一件事），通用递归只做「没人为这一型写过执行器」时的兜底。
      //   顺序反了就是把别人的功能判成不存在；不反则两条路都还堵着透传那条假成功。
      const registered = resolveExecutor(execType)
      const prim = node.data?.prim
      const primExecutor = prim && ENGINE_PRIMITIVE_IDS.includes(prim)
        ? (pInputs, pWidgets, pCtx) => runEnginePrimitive(prim, pInputs, pWidgets, pCtx)
        : null
      const codeSpec = node.data?.codeSpec || (legacyDef && legacyDef.codeSpec)
      const codeSpecExecutor = !node.data?.h6LegacyAlias && codeSpec && validateNodeCodeSpec(codeSpec).ok
        ? (kInputs, kWidgets, kCtx) => executeCodeSpecKernel(codeSpec, node, kInputs, kWidgets, kCtx)
        : null
      // S12：通用代码节点池 —— 仅闭表内已登记 shell.code.* 命中，排在注入/注册执行器之后，
      //   未命中零改动（老图继续走原兜底），不猜业务命名空间。
      const codeNodeType = isRegisteredCodeNodeType(execType, codeNodePool)
        ? execType
        : (isRegisteredCodeNodeType(nodeType, codeNodePool) ? nodeType : null);
      const codeNodeExecutor = codeNodeType
        ? async (cInputs: Record<string, unknown>, cWidgets: Record<string, unknown>) =>
            executeCodeNodeType(codeNodeType, cInputs, cWidgets, codeNodePool)
        : null;
      const decisionLoop = isDecisionLoopNode(node, legacyDef)
      const executor = boardOnly
        ? (bInputs: Record<string, unknown>) => ({ ...boardPublishedOutputs(nodeId), ...bInputs })
        : decisionLoop ? runDecisionLoopNode : (primExecutor || registered || codeSpecExecutor || codeNodeExecutor || (isContainerNode(node) ? runContainerSubgraph : executors._passthrough));
      const ctx = {
        nodes, edges, getNodeDef,
        runtime,
        // 递归口。容器执行器需要「再跑一张图」，而它不该 import 本文件（循环依赖），
        //   也不该自己攒一套调度（那就是第二份引擎 —— 必填校验、扇入展平、错误形状会分叉）。
        //   转发本层 opts ⇒ 内部节点用**同一张**执行器表、同一个中止信号、同一份身份与模型；
        //   `targetIds` 刻意清掉：那是这一层的范围，带进内部就变成「内部谁都别跑」。
        runGraph: (innerNodes, innerEdges, extra) => executeGraph(innerNodes, innerEdges, {
          ...opts,
          ...(extra || {}),
          targetIds: undefined,
          cacheNamespace: `${cacheNamespace}/${nodeId}`,
          __steppedCookCarriers: steppedCookCarriers,
          // 内层这一轮绑在触发它的那颗容器上报（onNestedRunOrder）—— 环只按「此刻在跑的
          // 那一颗」亮，壳要的是自己内部那一份清单，不存在被外层覆盖的问题。
          __nested: true,
          onNestedRunOrder: (ids: string[]) => opts.onNestedRunOrder?.(nodeId, ids),
        }),
        // 长任务（一次整图提交 = ComfyUI 那边真的在采样）自己上报逐节点进度。
        // 为什么做成注入而不是让执行器直接 import execution-status：那一份是 vue 的 ref，
        // 而执行器住在**后端也可达**的那张图上（`media-io/executor.ts` 同时被两侧读），
        // 把界面状态拖进 Node 侧就是给两侧各造一份真相。缺省不传 ⇒ 执行器只是不上报，不报错。
        reportProgress: opts.onNodeProgress,
        // 全局选中的 LLM 模型 (编辑态经 executeGraph opts.llmModel 注入) — LLM调用 节点优先采用
        llmModel: opts.llmModel,
        // 全局选中的 LLM 供应商 (编辑态经 opts.llmProvider 注入)
        llmProvider: opts.llmProvider,
        // 2026-09-13: 应用态/编辑态发消息 → 发送文本按意图直达 LLM (不依赖用户输入节点→LLM 的边是否接 user_prompt)
        userMessage: opts.userMessage,
        // 输入栏准入上下文（sender/strength/reason/ruleHits/名单原串）→ call-llm 拼治理段
        governance: opts.governance,
        // ui-61: 输入栏随消息带上的图片（data URL 数组）→ LLM 节点拼多模态 content
        userImages: opts.userImages,
        // ui-61: 会话目标 → system_prompt（与 skillPrompt 同一注入位，一处一义）
        // K2: 全局变量 API (执行全程共享)
        globals,
        getVar: (k) => globals[k],
        setVar: (k, v) => { globals[k] = v; return v; },
        storage: opts.storage || ((key, ...args) => {
          const k = String(key);
          if (args.length) { primitiveStorage.set(k, args[0]); return args[0]; }
          return primitiveStorage.get(k);
        }),
        // TDM 统一数据底座（T1–T4）：只读函数集合，节点执行器（含外置包节点）经 ctx.tdm 取用；
        //   包代码不能 import 壳源码（R2/BE-01），这一格是它们接触数据底座的唯一正式入口。
        tdm: {
          getSchema: tdmGetSchema,
          createTypedCarrier: tdmCreateTypedCarrier,
          adapt: tdmAdapt,
          renderDataTable: tdmRenderDataTable,
          recordLineage: tdmRecordLineage,
        },
        publishOutputs: opts.publishOutputs || (() => {}),
        // H1: 日志携带 nodeId/type, 供节点级过滤与跳转；2026-12-04 统一标准再带 page（工作流），日志面板按图筛
        log: (m) => { _log(`  ${m}`); opts.onNodeLog?.({ nodeId, type: nodeType, level: 'info', page: opts.page, message: m }); },
        warn: (m) => { _log(`  [WARN] ${m}`); opts.onNodeLog?.({ nodeId, type: nodeType, level: 'warn', page: opts.page, message: m }); },
        // platform-08-2: 后端基址透传 —— 此前 ctx 从未携带 backendUrl，节点内
        // `(ctx&&ctx.backendUrl)||getHttpBase()` 恒回落 8787；非默认后端（Electron 独立后端 /
        // MOCK_PORT 临时探针实例）被静默忽略，排查时会把请求打到错误的后端。
        // 未传 opts.backendUrl 时 = undefined → 消费端仍回落 getHttpBase()，零行为变化。
        backendUrl: opts.backendUrl,
        round,
        frame,
        // 2026-11-07: 当前画布页名 —— 「任务计划」节点要把 workflow 指向**这一页**。
        // 机器面（run-surface 的 runWorkflow）由调用处传入；浏览器画布未传时由节点自己用当前页兜底。
        page: opts.page,
        // AA3.9: 外部中断信号 (用户点「停止」) — executor 内传给 fetch 中止 in-flight
        signal: execSignal,
        // platform-08-1 V6: 工具调用进度冒泡 (LLM调用 节点每执行完一个工具上报一次)
        //   → App.runNodeSubgraph 把进度写进会话消息, 对话栏**增量**渲染 ToolCallCard。
        //   ⚠️ 2026-09-14 复修: 该字段曾被并行会话的整写覆盖丢失, 重新补上并立即提交。
        onToolProgress: opts.onToolProgress,
        // platform-08-1 V7（对齐 dsh 增量契约）: 正文增量冒泡 —— LLM调用 节点每收到一个
        // 上游 delta 即回调一次，App.runNodeSubgraph 把增量追加进会话消息 → 聊天窗**逐字**上屏。
        // 在此之前正文只在整轮结束后一次性落库（用户体感「一段一段地出」）。
        onDelta: opts.onDelta,
        // 用户「推送」的那句话已灌进下一轮 ⇒ 宿主把队列 chip 换成真正的用户消息。
        // 与 onDelta 同一条透传：少这一跳，界面只能等整轮结束才敢把话发出去。
        onSteeringDelivered: opts.onSteeringDelivered,
        // 一轮说完就通知宿主封口：气泡里那一段话要归档成「这一轮」，否则下一轮的正文
        // 继续往同一段里长 —— 屏上就是「一大段字 + 一摞工具」，跟参照物的分段叙述相反。
        // 此前宿主（App）已经写好了这个回调，但**这一跳没传**，于是引擎每轮的调用都是空操作。
        onRoundSeal: opts.onRoundSeal,
        // 思考增量冒泡（对齐 dsh 的 reasoning item updated 事件）。
        // call-llm 一直在往 ctx.onReasoningDelta 送（node-packages/llm-call/call-llm.ts:428），
        // 而这个口子从来没人挂 ⇒ 每一帧 thinking 都在这里被可选链吃掉：模型想了半天、
        // 界面上「思考」要等整轮跑完才整块出现。补的是**链路**，不是新造显示。
        onReasoningDelta: opts.onReasoningDelta,
        // platform-08-1 V8: ask_user_question 的 UI 侧 handler（阻塞等待用户在问答卡作答）
        onAskUser: opts.onAskUser,
        // ui-48: 会话权限档位(访问模式) → 危险工具的审批闸据此放行/拒绝。
        //   此前从未从 opts 透传进 ctx → LLM调用 节点只能吃默认值(全放行), 访问模式形同虚设。
        perms: opts.perms,
        // 会话工作目录 / 会话 id (注入) → 工具沙箱根与会话级状态键
        cwd: opts.cwd,
        sessionId: opts.sessionId,
        // 会话绑定助手 id → update_self_profile 定靶（透传进工具 ctx）
        agentId: opts.agentId,
        // 技能模板附加上下文（输入栏选中技能后经 opts.skillPrompt 注入）——
        // 进 system_prompt（模型可见、不出现在用户消息气泡），对齐 TRAE 技能调用
        skillPrompt: opts.skillPrompt,
        // nodes-50: 会话绑定助手 → 人格段（agent-persona.ts 拼装）+ 禁用工具清单。
        // 人格段进 system_prompt 替换默认「编码助手」身份；禁用清单过滤 LLM 节点工具集。
        agentPrompt: opts.agentPrompt,
        agentToolsDisabled: opts.agentToolsDisabled,
        // b: 档案级可批准白名单（tools.allow）随禁用清单同源透传，供 call-llm / agent-loop 判双维闸
        agentToolsAllow: opts.agentToolsAllow,
        // V2: 助手档案 style.temperature → LLM 采样温度（会话绑定助手时覆盖节点 widget）
        agentTemperature: opts.agentTemperature,
        // (B1): 基因段开关（档案 gene.enabled 归一）+ 近期对话 signals（提高命中率）
        agentGeneEnabled: opts.agentGeneEnabled,
        geneSignals: opts.geneSignals,
        // platform-29 (B3): 长期记忆段开关（档案 memory.enabled 显式 true 才开）+ 预装配段直通
        agentMemoryEnabled: opts.agentMemoryEnabled,
        agentMemorySection: opts.agentMemorySection,
        // (S4): 派单说明书对等助手清单（{name, publicDescription}）→ LLM 系统提示词「协作助手」段
        dispatchPeers: opts.dispatchPeers,
        // 「压缩上下文」产物（会话内 system 摘要消息）→ LLM system prompt 的「上下文检查点」段
        compactionSummary: opts.compactionSummary,
        // -20: 群聊频道三工具（channel_reply/channel_pass/channel_read_context）与
        // 跨轮会话复用（该成员在本频道的近几轮发言）—— 单聊两者都不传，零行为变化。
        extraTools: opts.extraTools,
        chatHistory: opts.chatHistory,
        // 群聊工具档位（read/none/full）—— 群成员是来说话的，默认不给写类/装卸工具
        groupToolPolicy: opts.groupToolPolicy,
        __currentNode: node,
        // 把**此刻已有的**逐颗出口值交给执行器看。为什么只在这一件事上开这一格：
        // 「储存图片」那颗在复刻页上是整图提交触发件，而一次提交 = 一次真采样、不可逆。
        // ③⑤ 换成本地引擎之后，链上可能已经全部真算过了 —— 那时再提交就是把算好的东西
        // 丢给上游重烧一遍。判据要能成立，末端必须看得见祖先的回值（只读，不改结果表）。
        nodeResults: results,
      };
      _log(`[Engine] 执行 ${nodeType} (${nodeId}), 输入端口: ${Object.keys(inputs).join(', ') || '(无)'}`);
      // K2/nodes-49 V3: 必填输入端口校验 — 双数据源:
      // ① 节点定义 def.input.required（真实定义源）仅对纯数据端口（widget_type==='none',
      //   值只能来自连线）强制, 带 widget 的必填项有默认值可执行不误伤;
      // ② def 缺失时回落实例级 node.data.input_order.required 全量必填（K2 契约保留）。
      const def0 = legacyDef;
      let missingPorts = [];
      if (def0) {
        missingPorts = checkRequiredInputs(def0, inputs);
      } else if (node.data?.input_order?.required) {
        missingPorts = node.data.input_order.required.filter(
          (p) => p && !String(p).startsWith('_') && (inputs[p] === undefined || inputs[p] === null),
        );
      }
      if (missingPorts.length) {
        // 接线标准（2026-11-21 重放）：报错要说人话 + 带结构化 reason（required-input-unwired），
        // 运行日志/排队页据此能认出「这一类失败 = 缺线」，而不是当成普通执行异常。
        // Houdini opmininputs 语义：必连输入没接线，节点就是不执行。
        const e = new Error(`缺少必填输入端口: ${missingPorts.join(', ')}（必连输入必须接线后节点才执行 — Houdini opmininputs 标准）`);
        e.port = missingPorts[0];
        e.reason = 'required-input-unwired';
        throw e;
      }
      // nodes-10 V5: 执行期拦截不可用节点 — declared 且不可用则结构化报错(带 reason),
      // 由下方 errors.push 携带 { nodeId, nodeType, error, reason, port } 透出, 不静默透传。
      const av = await getAvailability(nodeType);
      if (av.declared && !av.available) {
        const err = new Error(av.reason || `节点不可用: ${nodeType}`);
        err.reason = av.reason || undefined;
        throw err;
      }
      // T7：一旦本轮有载体步进，后续节点不走 cook 缓存 —— 缓存 cloneOutputs 会丢对象身份，
      // 让下游重复步进同一帧；无 dt（或本轮无载体步进）时缓存判断与改前逐字节一致。
      const cacheStepGuard = cookDtActive && steppedCookCarriers.size > 0;
      if (cookCache && !cacheStepGuard && runtime?.definition.cacheable && (!runtime.definition.timeDependent || frame !== undefined) && !isContainerNode(node)) {
        const subgraph = node.data?.subgraph ?? (node.data?.blueprintId
          ? { blueprintId: node.data.blueprintId, bpVersion: node.data.bpVersion }
          : undefined)
        cacheKey = cacheKeyFor({
          namespace: cacheNamespace,
          nodeId,
          nodeType,
          context: runtime.context,
          definition: runtime.definition,
          parameters: runtime.parameters,
          inputs,
          subgraph,
          scope: `${opts.sessionId || ''}|${opts.page || ''}`,
          round,
          // D3：timeDependent 节点显式带帧号时按帧分键（同帧命中、换帧重算）；非时间依赖不进键
          frame: runtime.definition.timeDependent ? frame : undefined,
        })
        const cached = cacheKey ? cookCache.get(cacheKey) : null
        const cachedOutputs = cached ? cloneOutputs(cached.outputs) : null
        if (cached && cachedOutputs) {
          // T09 子项2：缓存命中同样按端口类型声明挂默认通道视图（非枚举，键集合不变）。
          attachTypedChannelToOutputs(cachedOutputs, legacyDef);
          // 板活出口并回（缓存命中路径同判据）：板刚发布的值不能因命中缓存而丢失
          const publishedCached = boardPublishedOutputs(nodeId);
          for (const [k, v] of Object.entries(publishedCached)) {
            if (!(k in cachedOutputs)) cachedOutputs[k] = v;
          }
          results.set(nodeId, cachedOutputs)
          runtime.evaluation = createEvaluationResult(cachedOutputs, 'cached', 0, cached.cookCount)
          runtime.evaluation.revision = cached.revision
          runtime.dirty = { parameterDirty: false, inputDirty: false, definitionDirty: false }
          _log(`[Engine] 缓存命中 ${nodeType} (${nodeId}) — 不重算`)
          reportRuntime();
          opts.onNodeDone?.(nodeId, nodeType, cachedOutputs)
          return
        }
      }
      // B：与 signal 赛跑 —— 否则一条不吃 signal 的执行器就把「停止」变成一条死按钮
      const invoke = adaptLegacyExecutor(executor);
      const out = await awaitWithAbort(invoke(inputs, wv, { ...ctx, nodeId }), execSignal, `${nodeType} (${nodeId})`);
      const normalized = {};
      let carrierWrites: unknown = null;
      let outCarrier: DataCarrier | null = null;
      if (out && typeof out === 'object') {
        for (const [k, v] of Object.entries(out)) {
          if (k === CARRIER_WRITES_KEY) { carrierWrites = v; continue; }
          if (k === CARRIER_INPUT_KEY && isDataCarrier(v)) { outCarrier = v; continue; }
          normalized[k] = v;
        }
      }
      // 板活出口并回（2027-01-01 发送回路）：此前只有 h6BoardOnly 容器并回板经 publishOutputs
      // 写出的值；普通节点的执行器结果一落表就把「板刚发布的事件」（如 canonical composer 的
      // OUT 用户消息）抹掉，下游边永远读不到 —— 发送回路断在引擎这一格。这里对所有节点补并回：
      // 执行器自己同名端口的结果优先（板上发布只是数据通道，不是执行器替代品）。
      const publishedLive = boardPublishedOutputs(nodeId);
      for (const [k, v] of Object.entries(publishedLive)) {
        if (!(k in normalized)) normalized[k] = v;
      }
      // 载体回写（P2）：新产出载体优先，否则以输入载体深拷贝为基准，写指令只经 writeAttribute
      const inCarrier = carrierOfInputs(inputs)?.carriers[0] ?? null;
      const carrier = outCarrier ?? (inCarrier ? cloneCarrier(inCarrier) : null);
      if (carrier) {
        if (carrierWrites) applyCarrierWrites(carrier, carrierWrites);
        Object.defineProperty(normalized, CARRIER_INPUT_KEY, {
          value: carrier, enumerable: false, configurable: true, writable: true,
        });
      }
      // T09 子项2：默认通道输出侧 —— 端口类型命中已登记 Schema 时挂非枚举载体视图；
      // 裸值照旧（旧消费方键集合/值形状不变），缓存提交前挂好，缓存命中路径同判据。
      attachTypedChannelToOutputs(normalized, legacyDef);
      const sf = takeSoftFail(normalized, nodeId, nodeType);
      if (sf) softFailures.push(sf);
      const isFragment = allReplicaFragments(Object.values(normalized));
      if (isFragment) fragmentNodes.push(nodeId);
      const durationMs = Math.round(performance.now() - _t0);
      if (runtime) {
        runtime.evaluation = createEvaluationResult(normalized, 'done', durationMs, 1);
        runtime.dirty = { parameterDirty: false, inputDirty: false, definitionDirty: false };
      }
      if (cookCache && cacheKey && !cacheStepGuard && !sf && !isFragment) {
        const entry = cookCache.commit(cacheKey, cacheNamespace, nodeId, normalized, durationMs, Object.keys(overrides).length > 0);
        if (entry && runtime) {
          runtime.evaluation.revision = entry.revision;
          runtime.evaluation.cookCount = entry.cookCount;
        }
      }
      reportRuntime();
      results.set(nodeId, normalized);
      opts.onNodeDone?.(nodeId, nodeType, normalized);
    } catch (err) {
      // AA3.9: 用户停止 — AbortError 不记入 errors, 仅标记该节点为"已停止"
      if (err && err.name === 'AbortError') {
        _log(`[Engine] ${nodeType} (${nodeId}) 已被用户停止`);
        cookCache?.invalidate(nodeId, edges, cacheNamespace);
        if (runtime) runtime.evaluation = createEvaluationResult({}, 'aborted', Math.round(performance.now() - _t0), 0, err);
        reportRuntime();
        opts.onNodeDone?.(nodeId, nodeType, {}, { aborted: true });
        results.set(nodeId, {});
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      cookCache?.invalidate(nodeId, edges, cacheNamespace);
      if (runtime) runtime.evaluation = createEvaluationResult({}, 'error', Math.round(performance.now() - _t0), 0, err);
      reportRuntime();
      // A3：`error: msg` 是既有契约（消费方按字符串读，不改它），但**分类跟着一起出去** ——
      // 调用方拿到的是 `{ error, errorKind, errorCode }`，于是界面能分色、经验库能分档，
      // 而不是让最外层面对一句人话再猜一遍。
      const emeta = kindOfError(err);
      // K2: 错误定位到具体输入端口
      const port = err && err.port ? err.port : (Object.keys(inputs)[0] || 'unknown');
      _log(`[Engine] ❌ ${nodeType} (${nodeId}) 执行失败 @${port}: ${msg}`);
      opts.onNodeLog?.({ nodeId, type: nodeType, level: 'error', page: opts.page, message: `执行失败: ${msg}` });
      // nodes-10 V5: 不可用拦截的错误携带 reason (结构化 { error, reason, nodeId })
      // E02：子图失败时把内部定位字段（innerNodeId/innerNodeType）原样带出，不折成一句字符串。
      const innerNodeId = err && typeof err.innerNodeId === 'string' ? err.innerNodeId : undefined;
      const innerNodeType = err && typeof err.innerNodeType === 'string' ? err.innerNodeType : undefined;
      errors.push({
        nodeId, nodeType, error: msg, port,
        reason: err && err.reason ? err.reason : undefined,
        errorKind: emeta.errorKind,
        ...(emeta.errorCode ? { errorCode: emeta.errorCode } : {}),
        ...(innerNodeId ? { innerNodeId } : {}),
        ...(innerNodeType ? { innerNodeType } : {}),
      });
      results.set(nodeId, {});
      opts.onNodeDone?.(nodeId, nodeType, {}, err);
      haltedOn = nodeId;
    } finally {
      // H1: 记录节点耗时
      const ms = Math.round(performance.now() - _t0);
      opts.onNodeTiming?.(nodeId, ms);
    }
  }

  // 3. 按序执行 (扇出仅对直接下游生效一层)
  // 报错即中止（2026-10-29 用户实拍：「报错了它还在运行」）。参照物那一档是同一条口径：
  // ComfyUI 的执行器一抛异常这条 prompt 就结束（EXECUTION_ERROR），剩下那些颗**不执行** ——
  // 而不是把整张图挨个走完再一次性报"有 N 个错"。继续跑的后果是实测到的两种假象叠在一起：
  // 报错那颗后面的一路涂绿（它们吃的其实是空值），而画布上「跑到哪亮到哪」停在中途。
  let haltedOn: string | null = null;
  for (const nodeId of order) {
    const node = nodeMap.get(nodeId);
    if (!node) continue;
    if (haltedOn) {
      _log(`[Engine] ⛔ 上一颗 ${haltedOn} 执行失败 ⇒ 这一轮到此中止，剩余 ${order.length - order.indexOf(nodeId)} 颗未执行（ComfyUI 同一件事的做法：报错即停这条 prompt）`);
      break;
    }
    // AA3.9: 用户停止 — 中断剩余节点执行 (结果以已执行部分为准)
    if (execSignal && execSignal.aborted) {
      _log(`[Engine] 已被用户停止, 跳过剩余 ${order.length - order.indexOf(nodeId)} 个节点`);
      break;
    }

    // 该节点自身是否是某个扇出源的下游? 若是, 按扇出值逐元素展开多次执行
    const fanoutOverrides = {}; // { port: value } 来自上游扇出
    let fanoutValues = null;
    for (const [srcId, targets] of fanoutTargets) {
      const t = targets.find(x => x.targetId === nodeId);
      if (!t) continue;
      const srcOut = results.get(srcId);
      if (!srcOut || !Array.isArray(srcOut.__fanout)) continue;
      fanoutValues = srcOut.__fanout;
      // 该上游端口在其输出中的端口名 = srcPort; 但下游收集时用的 dstPort 才是输入键
      // collectInputs 已把上游端口映射到下游端口, 覆盖时需用下游端口名: 重新解析 targetHandle
      const e = edges.find(x => x.source === srcId && x.target === nodeId && !(x.targetHandle && String(x.targetHandle).startsWith('widget:')));
      const dstPort = parsePortName(e?.targetHandle) || 'INPUT';
      fanoutOverrides[srcId] = { port: dstPort, values: fanoutValues };
    }

    if (fanoutValues && fanoutValues.length > 0) {
      // 逐元素展开执行 (多次), 最后一次结果写入 results
      for (let i = 0; i < fanoutValues.length; i++) {
        // 单步/断点闸门: 每节点执行前若命中 pauseAt 则暂停, 等待 UI resolve
        if (opts.pauseAt?.includes(nodeId)) {
          await opts.onPause?.(nodeId);
        }
        const ov = {};
        for (const [srcId, pv] of Object.entries(fanoutOverrides)) {
          ov[srcId] = { port: pv.port, value: pv.values[i] };
        }
        await executeNode(nodeId, ov);
      }
    } else {
      // 单步/断点闸门
      if (opts.pauseAt?.includes(nodeId)) {
        await opts.onPause?.(nodeId);
      }
      await executeNode(nodeId);
    }
  }

  const duration = performance.now() - t0;
  // 「成功 N/M」这一句要把两类没做成的颗**都从分子里摘出去**：被 ignore 放行的那些颗，
  // 以及压根没跑到的那些颗（报错即停之后剩下的、被分支旁路的）。
  // 2026-11-02 第二次实测才撞出来：一张 17 颗的图在第 6 颗上失败停下，结尾仍印「成功 13/17」——
  // 那 7 颗从未执行，引擎连它们的执行器都没调过，把它们算进"成功"与上一格是同一个洞。
  const attempted = results.size;
  const idleCount = Math.max(0, order.length - attempted);
  const hardOk = Math.max(0, attempted - errors.length - softFailures.length);
  const softTail = softFailures.length ? `（另 ${softFailures.length} 颗按「出错继续」跳过，不算成功）` : '';
  const idleParts = [errors.length ? `${errors.length} 颗失败` : '', idleCount ? `${idleCount} 颗没跑到` : ''].filter(Boolean).join('、');
  _log(`[Engine] 完成, 耗时 ${duration.toFixed(1)}ms, 成功 ${hardOk}/${order.length}${softTail}${idleParts ? `（${idleParts}）` : ''}`);
  // 「成功」这一句只说「没有异常抛出」。整页都是片段透传时它必须是**下一句**陪着看，
  // 否则就成了「把没做说成做了」—— 2026-10-09 那张复刻页报 29/29 而一张图都没出，就是这个形状。
  const summaryLine = fragmentSummaryLine(fragmentNodes.length);
  if (summaryLine) _log(`[Engine] ${summaryLine}`);
  // 「成功 N/M」那句只说「没有异常抛出」；被 ignore 放行的那些颗必须在同一屏看得见，
  // 否则结尾那句就和出口里那些 error: 串互相打脸（实测：成功 17/17 而两颗写着 error:）。
  const softLine = softFailSummaryLine(softFailures);
  if (softLine) _log(softLine);

  // 错误中断：throwOnError 为真且存在错误节点时抛出异常（默认不阻断）
  abortOnError(errors, opts.throwOnError);

  return { results, logs, errors, order, duration, bypassed: bypass.bypassed, fragments: fragmentNodes, softFailures };
}

// ─── 暴露调试 API ────────────────────────────────────────────────────────

if (typeof window !== 'undefined') {
  window.AlphaExecutionEngine = {
    executeGraph,
    topologicalSort,
    parsePortName,
    streamLlm,
    NODE_EXECUTORS,
  };
}
