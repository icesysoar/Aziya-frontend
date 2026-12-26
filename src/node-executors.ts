// @ts-nocheck
/**
 * node-executors.ts — 内置节点执行器注册表 (NODE_EXECUTORS)
 * ============================================================================
 * 从 execution-engine.ts 拆出（超行数文件治理，纯代码搬移不改行为）。
 * 每种节点类型注册 execute(inputs, widgetValues, ctx) → Record<portName, value>;
 * 2026-09-24 旧文档兼容退役 (用户拍板「不再兼容旧文档」): 14 个无定义通道的执行器已删
 *   (参数/Python/数据源/子图/提交回测 + AppShell/Sidebar/NavItem/ChatWindow/MessageStream/
 *   Composer/InputBox/SendButton/AttachmentButton)。留下的 10 个逻辑节点**不是**兜底 ——
 *   它们是节点市场唯一目录条目 core-nodes 的执行后端 (installer.installBuiltin('core-nodes')
 *   注释写明「executor 由 QG2 回落 NODE_EXECUTORS」), 删它们等于废掉那个内置包。
 * 运行时注入/注销走 setNodeExecutor(); 子图节点递归调 executeGraph 用动态 import
 * 打破与 execution-engine 的静态循环。
 * ============================================================================
 */

import { getHttpBase } from './core-connection-config.ts';
import { evalNumericExpr } from './core-expr-eval.ts';
import { injectPromotedValuesIntoSubgraph } from './node-promote.ts';
import { logger } from './core-logger.ts';
import { fetchWithTimeout } from './core-engine-network.ts';
import { MERGE_MAX_INPUTS } from './core-nodes.ts';
import { isGeometry, mergeGeometries } from './geometry-kernel.ts';
import { ATTRIBUTE_LEVELS, ATTRIBUTE_TYPES, applyPrimitive, isDataCarrier, readAttribute } from './core-data-carrier.ts';

/** 解析载体节点参数：对象直取，字符串走 JSON，失败回落默认 */
function parseCarrierParam(raw, fallback) {
  if (raw === undefined || raw === null || raw === '') return fallback;
  if (typeof raw === 'object') return raw;
  try { return JSON.parse(String(raw)); } catch (_) { return fallback; }
}

/** 从输入端口值（含非枚举载体视图与数组展平）找第一个 aziya.geo.v1 载体 */
function carrierFromInputs(inputs) {
  const view = inputs && inputs.__carrier__;
  if (view && Array.isArray(view.carriers)) {
    const hit = view.carriers.find(isDataCarrier);
    if (hit) return hit;
  }
  for (const v of Object.values(inputs || {})) {
    if (isDataCarrier(v)) return v;
    if (Array.isArray(v)) {
      const hit = v.find(isDataCarrier);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * 旧值合并路径（兼容分支）：数组展开一层、对象取属性并集补 0、其余合成单一流。
 * 从「合并」执行器抽出，几何输入不再走这里（由 geometry-kernel 处理）。
 */
function mergeLegacyValues(vals) {
  if (vals.length === 0) return undefined;
  if (vals.length === 1) return vals[0];
  // H3: 全是对象 → 属性并集，每个对象补齐缺失属性为 0
  if (vals.every((v) => v && typeof v === 'object' && !Array.isArray(v))) {
    const keys = [];
    for (const v of vals) for (const k of Object.keys(v)) if (!keys.includes(k)) keys.push(k);
    return vals.map((v) => {
      const o = {};
      for (const k of keys) o[k] = Object.prototype.hasOwnProperty.call(v, k) ? v[k] : 0;
      return o;
    });
  }
  // H1/H5: 其余情况合成单一保序流
  const stream = [];
  for (const v of vals) {
    if (Array.isArray(v)) stream.push(...v);
    else stream.push(v);
  }
  return stream;
}

/**
 * 运行时注入节点执行器（供插件 / 测试覆盖默认实现）。
 * 同名覆盖；fn 为 undefined 时删除键（注销）；type 非法/空串时忽略。
 * @param {string} type 节点类型
 * @param {(inputs:any, wv:any, ctx:any) => any} [fn] 执行器; 传 undefined 表示注销
 */
/** 运行期动态注入的执行器类型（外置包 def.execute 等）：受控进程工作器没有这份表，
 *  整图委托路由必须据它回落浏览器路径，不能拿渲染进程的 NODE_EXECUTORS 冒称工作器能力。 */
export const DYNAMIC_EXECUTOR_TYPES = new Set<string>();

export function setNodeExecutor(type, fn) {
  if (typeof type !== 'string' || type === '') return;
  if (typeof fn === 'function') {
    NODE_EXECUTORS[type] = fn;
    DYNAMIC_EXECUTOR_TYPES.add(type);
  } else if (fn === undefined) {
    delete NODE_EXECUTORS[type];
    DYNAMIC_EXECUTOR_TYPES.delete(type);
  }
}

// ─── 节点执行函数注册表 ──────────────────────────────────────────────────

export const NODE_EXECUTORS = {
  /**
   * Switch 节点 — 按 select 档位把输入透传到对应 CASE_n 输出端口
   */
  Switch: (inputs, wv) => {
    const sel = Number((wv && wv.select) || 0);
    const inputVal = (inputs && (inputs.IN !== undefined ? inputs.IN : Object.values(inputs)[0]));
    const out = { CASE_0: undefined, CASE_1: undefined, CASE_2: undefined };
    const key = `CASE_${sel}`;
    if (key in out) out[key] = inputVal;
    else out.CASE_0 = inputVal;
    return out;
  },

  /**
   * ForEach 节点 — 遍历输入数组, 逐元素驱动下游 (扇出语义)
   * 返回 __fanout: 数组, executeGraph 会对直接下游按元素逐个展开执行
   */
  ForEach: (inputs, wv, ctx) => {
    const arr = inputs && Object.values(inputs)[0];
    const list = Array.isArray(arr) ? arr : [arr].filter(x => x !== undefined);
    ctx?.log?.(`[ForEach] 遍历 ${list.length} 个元素 (扇出 ${list.length} 个下游批次)`);
    return { ITEM: list, COUNT: list.length, __fanout: list };
  },

  /**
   * ArraySrc 节点 — 内建数组源（PA2）
   * 把 widget 的 value 解析为数组：优先 JSON 数组字面量，否则按逗号/换行拆分并 trim。
   * 输出 ARRAY（主端口，可直接连 ForEach 扇出）与 OUTPUT（同义别名）。
   */
  ArraySrc: (inputs, wv, ctx) => {
    const raw = (wv && wv.value !== undefined) ? String(wv.value) : '';
    let arr = [];
    const trimmed = raw.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      try {
        const parsed = JSON.parse(trimmed);
        arr = Array.isArray(parsed) ? parsed : [parsed];
      } catch (_) {
        // JSON 解析失败则退回逗号/换行拆分
        arr = trimmed.split(/[,\n]/).map((s) => s.trim()).filter((s) => s.length > 0);
      }
    } else {
      arr = trimmed.length > 0
        ? trimmed.split(/[,\n]/).map((s) => s.trim()).filter((s) => s.length > 0)
        : [];
    }
    ctx?.log?.(`[ArraySrc] 生成 ${arr.length} 个元素`);
    return { ARRAY: arr, OUTPUT: arr, COUNT: arr.length };
  },

  /**
   * HTTP 请求节点 — 请求任意 URL（GET/POST，可配 headers/body，复用 fetchWithTimeout 8s 超时）
   * 失败不阻断流水线，返回错误文本 + STATUS 0
   */
  HTTP: async (inputs, wv, ctx) => {
    const method = (wv && wv.method) || 'GET';
    const url = (wv && wv.url) || (inputs && (inputs.url ?? Object.values(inputs)[0])) || '';
    ctx?.log?.(`[HTTP] ${method} ${url}`);
    if (!url) return { RESPONSE: '[HTTP] 缺少 URL', STATUS: 0 };
    try {
      let headers = {};
      try { headers = JSON.parse((wv && wv.headers) || '{}'); } catch (_) { logger.warn('execution-engine', 'invalid headers JSON, using {}', _) }
      const body = (wv && wv.body) || '';
      const resp = await fetchWithTimeout(url, {
        method, headers,
        body: method === 'GET' ? undefined : body,
      });
      const text = await resp.text();
      return { RESPONSE: text, STATUS: resp.status };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      ctx?.warn?.(`[HTTP] 失败: ${msg}`);
      return { RESPONSE: `[HTTP请求失败] ${msg}`, STATUS: 0 };
    }
  },

  /**
   * JSON 解析 — inputs.data (STRING 或对象) → JSON.parse，输出 { RESULT }
   * 解析失败返回 [JSON解析失败] 前缀但不抛错（与 LLM 兜底风格一致）
   */
  JSON解析: (inputs, wv, ctx) => {
    let raw = (inputs && (inputs.data ?? Object.values(inputs)[0]))
    if (raw !== null && typeof raw === 'object') return { RESULT: raw }
    raw = String(raw ?? '')
    ctx?.log?.(`[JSON解析] 解析 (${raw.length} 字符)`)
    try {
      return { RESULT: JSON.parse(raw) }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      ctx?.warn?.(`[JSON解析] 失败: ${msg}`)
      return { RESULT: `[JSON解析失败] ${msg}` }
    }
  },

  /**
   * 文本模板 — wv.template 含 {{name}} 占位符，用 inputs 同名值替换
   */
  文本模板: (inputs, wv, ctx) => {
    const template = (wv && wv.template) || ''
    ctx?.log?.(`[文本模板] 渲染模板 (${template.length} 字符)`)
    const text = template.replace(/\{\{(\w+)\}\}/g, (_, k) => {
      const v = inputs && inputs[k]
      return v === undefined || v === null ? '' : String(v)
    })
    return { TEXT: text }
  },

  /**
   * 数值运算 — wv.expr 形如 a + b * 2。求值走 expr-eval 的词法+递归下降，
   * **不字符串编译成代码**（旧 new Function 写法可被白名单字符穿透成服务端 RCE，
   * 详见 expr-eval.ts 头注）。失败返回 [数值运算失败] 前缀且不抛错。
   */
  数值运算: (inputs, wv, ctx) => {
    const expr = (wv && wv.expr) || ''
    ctx?.log?.(`[数值运算] 计算: ${expr}`)
    try {
      return {
        RESULT: evalNumericExpr(String(expr), (name) => Number((inputs && (inputs[name] ?? 0)) ?? 0)),
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      ctx?.warn?.(`[数值运算] 失败: ${msg}`)
      return { RESULT: `[数值运算失败] ${msg}` }
    }
  },

  /**
   * 条件 — 对输入值按比较运算符求值，把原值路由到 TRUE/FALSE 两个输出端口
   */
  条件: (inputs, wv, ctx) => {
    const v = inputs && (inputs.value ?? Object.values(inputs)[0])
    const op = (wv && wv.operator) || '=='
    const target = (wv && wv.compare) ?? ''
    let hit = false
    try {
      const a = v, b = target
      switch (op) {
        case '==': hit = a == b; break
        case '!=': hit = a != b; break
        case '>':  hit = Number(a) > Number(b); break
        case '>=': hit = Number(a) >= Number(b); break
        case '<':  hit = Number(a) < Number(b); break
        case '<=': hit = Number(a) <= Number(b); break
        case 'empty': hit = a === undefined || a === null || a === ''; break
        default: hit = a == b
      }
    } catch (_) { hit = false }
    ctx?.log?.(`[条件] ${String(v)} ${op} ${target} → ${hit ? 'TRUE' : 'FALSE'}`)
    return hit ? { TRUE: v, FALSE: undefined } : { TRUE: undefined, FALSE: v }
  },

  /**
   * Merge 节点 — 合并多个输入为一个对象/数组
   */
  Merge: (inputs) => {
    const merged = {};
    let arr = [];
    let hasObj = false, hasArr = false;
    for (const [k, v] of Object.entries(inputs || {})) {
      merged[k] = v;
      if (Array.isArray(v)) { hasArr = true; arr = arr.concat(v); }
      else { hasObj = true; }
    }
    const out = { MERGED: hasObj ? merged : (hasArr ? arr : Object.values(merged)) };
    return out;
  },

  /**
   * Display 节点 — 透传输入到 OUTPUT (页面渲染时展示)
   */
  Display: (inputs) => {
    const val = inputs && Object.values(inputs)[0];
    return { OUTPUT: val };
  },
  /**
   * 合并 (Merge) — 1:1 Houdini Sop/merge。
   * 官方语义（sidefx.com/docs/houdini/nodes/sop/merge.html）：
   *   H1 多个输入合并成单一流，输入顺序即流顺序；
   *   H2 最多 9999 输入；
   *   H3 所有输入的属性并集应用到每个输入，缺失值设 0；
   *   H5 各部分靠顺序区分（本壳无 Group 节点，保序即等价）；
   *   H6 单输入 = 无操作（原样透传）。
   * 注：H4（bypass 只导第一个）属引擎接线层，见 node-bypass.ts 的 merge-bypass 分支。
   */
  合并: (inputs) => {
    const raw = inputs && inputs.IN;
    const values = Array.isArray(raw) ? raw : (raw === undefined || raw === null ? [] : [raw]);
    const vals = values.filter((v) => v !== undefined && v !== null);
    if (vals.length === 0) return { MERGED: undefined };
    if (vals.length === 1) return { MERGED: vals[0] }; // H6: no-op
    if (vals.length > MERGE_MAX_INPUTS) {
      throw new Error(`[合并] 输入数 ${vals.length} 超过 Houdini 上限 ${MERGE_MAX_INPUTS}`);
    }

    // 票03：几何输入走内核（真几何合并），旧 JS 值沿用兼容路径。
    const geos = vals.filter(isGeometry);
    if (geos.length === vals.length) {
      return { MERGED: mergeGeometries(geos) };
    }
    if (geos.length > 0) {
      const geoMerged = mergeGeometries(geos);
      const legacyMerged = mergeLegacyValues(vals.filter((v) => !isGeometry(v)));
      // 单一流：每组只放一次，位置由各组首次出现的输入顺序决定（H1/H5 保序）。
      const stream = [];
      let geoPushed = false;
      let legacyPushed = false;
      for (const v of vals) {
        if (isGeometry(v)) {
          if (!geoPushed) { stream.push(geoMerged); geoPushed = true; }
        } else if (!legacyPushed) {
          if (Array.isArray(legacyMerged)) stream.push(...legacyMerged);
          else stream.push(legacyMerged);
          legacyPushed = true;
        }
      }
      return { MERGED: stream };
    }
    return { MERGED: mergeLegacyValues(vals) };
  },

  /**
   * 分裂 (Split) — 一个输入拆成多个输出（合并的反操作）。
   * IN 口是数组则按元素拆到 OUT1/OUT2/OUT3；非数组则三个口都拿到原值（广播）。
   */
  分裂: (inputs) => {
    const raw = inputs && inputs.IN;
    if (Array.isArray(raw)) {
      return { OUT1: raw[0], OUT2: raw[1], OUT3: raw[2] };
    }
    return { OUT1: raw, OUT2: raw, OUT3: raw };
  },

  /**
   * 循环 (Loop) — 子图容器 + count，把循环体重复执行并聚合输出（Houdini Sop/loop 对应物）。
   * 两种模式：
   *   - 批处理（IN 是数组）：逐项跑循环体，每轮 IN = 当前项、i/INDEX = 迭代下标（0 起）；
   *   - 计数（IN 非数组/缺席）：按 count 跑固定轮数，每轮同样带 i/INDEX。
   * 复用 runContainerSubgraph 跑每一轮；OUT = 每轮子图出口 OUT 值收成的数组（子图未声明 OUT 时收整份结果）。
   */
  async 循环(inputs, wv, ctx) {
    const { runContainerSubgraph } = await import('./node-subgraph-run.ts');
    const rawIn = inputs ? (inputs as Record<string, unknown>).IN : undefined;
    const batch = Array.isArray(rawIn);
    const items = batch ? (rawIn as unknown[]) : null;
    const count = batch ? items!.length : Math.max(1, Math.floor(Number(wv && wv.count) || 3));
    const rounds: unknown[] = [];
    for (let i = 0; i < count; i++) {
      const roundInputs: Record<string, unknown> = batch
        ? { ...(inputs as Record<string, unknown>), IN: items![i], i, INDEX: i }
        : { ...((inputs || {}) as Record<string, unknown>), i, INDEX: i };
      const res = await runContainerSubgraph(roundInputs, wv, ctx);
      const hasOut = !!res && typeof res === 'object' && Object.prototype.hasOwnProperty.call(res, 'OUT');
      rounds.push(hasOut ? (res as Record<string, unknown>).OUT : res);
    }
    ctx?.log?.(batch ? `[循环] 批处理 ${count} 项` : `[循环] 跑完 ${count} 轮`);
    return { OUT: rounds };
  },
  _passthrough: (inputs) => {
    const vals = Object.values(inputs || {});
    return { OUTPUT: vals[0], ALL: vals };
  },
};

/** 几何源 — 按 points/faces 参数产出四层齐备的 aziya.geo.v1 载体，回 __carrier__ 由 P2 提升 */
const geometrySourceExecutor = (inputs, wv, ctx) => {
  const p = wv || {};
  const parsedPoints = parseCarrierParam(p.points, [[0, 0, 0], [1, 0, 0], [0, 1, 0]]);
  const parsedFaces = parseCarrierParam(p.faces, [[0, 1, 2]]);
  const detailExtra = parseCarrierParam(p.detail, {});
  const primExtra = parseCarrierParam(p.primitive, {});
  const pointExtra = parseCarrierParam(p.point, {});
  const vertexExtra = parseCarrierParam(p.vertex, {});
  const asObj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const pts = (Array.isArray(parsedPoints) ? parsedPoints : [])
    .filter((q) => Array.isArray(q) && q.length >= 3 && q.slice(0, 3).every((n) => typeof n === 'number'))
    .map((q) => [Number(q[0]), Number(q[1]), Number(q[2])]);
  const points = pts.length ? pts : [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
  const faces = (Array.isArray(parsedFaces) ? parsedFaces : [])
    .filter((f) => Array.isArray(f) && f.length > 0 && f.every((i) => Number.isInteger(i) && i >= 0 && i < points.length))
    .map((f) => f.slice());
  const prims = faces.length ? faces : [[0, 1, 2].filter((i) => i < points.length)];
  const levels = { detail: {}, primitive: {}, point: {}, vertex: {} };
  const topology = { vertexPoint: {}, vertexPrim: {} };
  levels.detail[0] = { instance: 'aziya-geo-v1', ...asObj(detailExtra) };
  for (let i = 0; i < points.length; i++) {
    const t = points.length > 1 ? i / (points.length - 1) : 0;
    levels.point[i] = {
      P: points[i], N: [0, 0, 1], v: [0, 0, 0], id: i, Cd: [t, 0.2, 0.8],
      ...asObj(pointExtra),
    };
  }
  const corners = [[0, 0], [1, 0], [1, 1], [0, 1]];
  let vIdx = 0;
  for (let f = 0; f < prims.length; f++) {
    levels.primitive[f] = { name: `prim_${f}`, ...asObj(primExtra) };
    for (let k = 0; k < prims[f].length; k++) {
      topology.vertexPoint[vIdx] = prims[f][k];
      topology.vertexPrim[vIdx] = f;
      levels.vertex[vIdx] = { uv: corners[k % corners.length], ...asObj(vertexExtra) };
      vIdx++;
    }
  }
  const carrier = { __carrier__: 'aziya.geo.v1', levels, topology };
  ctx?.log?.(`[几何源] 生成四层载体 ${points.length} 点 / ${prims.length} 面 / ${vIdx} 顶点`);
  return { GEO: carrier, MERGED: carrier, OUT: carrier, __carrier__: carrier };
};

/** 属性读 — 从输入载体按名称/粒度/元素号读值，可按参数经 P2 单点写回 */
const attributeReadExecutor = (inputs, wv, ctx) => {
  const p = wv || {};
  const carrier = carrierFromInputs(inputs);
  const level = ATTRIBUTE_LEVELS.includes(p.level) ? p.level : 'point';
  const element = Number.isFinite(Number(p.element)) ? Math.max(0, Math.floor(Number(p.element))) : 0;
  const name = String(p.name ?? 'P');
  if (!carrier) {
    ctx?.log?.('[属性读] 输入无 aziya.geo.v1 载体，返回未找到');
    return { VALUE: undefined, FOUND: null };
  }
  const { value, foundAt } = readAttribute(carrier, level, element, name);
  const out = { VALUE: value, FOUND: foundAt };
  if (p.writeName !== undefined && p.writeName !== null && p.writeName !== '') {
    const wLevel = ATTRIBUTE_LEVELS.includes(p.writeLevel) ? p.writeLevel : level;
    const wElement = Number.isFinite(Number(p.writeElement)) ? Math.max(0, Math.floor(Number(p.writeElement))) : element;
    out.__carrierWrites__ = [{ level: wLevel, element: wElement, name: String(p.writeName), value: p.writeValue }];
  }
  ctx?.log?.(`[属性读] ${name}@${level}[${element}] → ${foundAt ?? '未找到'}`);
  return out;
};

setNodeExecutor('几何源', geometrySourceExecutor);
setNodeExecutor('属性读', attributeReadExecutor);

// ─── 单节点多原语链 · 纯数据规格（契约 §16.1；不改端口拓扑，供 C2 链执行器对接）────
export const PRIMITIVE_CHAIN_SPEC_VERSION = 1;
export const PIPELINE_MAX_STEPS = 64;
export const PIPELINE_PRIMITIVES = Object.freeze(['create', 'set', 'rename', 'delete', 'cast']);
export const PIPELINE_EXECUTION_SEMANTICS = Object.freeze({
  signature: '(carrier, params) → carrier',
  handoff: '上一条返回的 carrier 即下一条入参',
  onFailure: '任一条失败即停，并报出失败原语序号（从 1 起）',
  portTopology: 'unchanged',
});
const PIPELINE_LEVEL_KEYS = ['level', 'writeLevel', 'targetLevel', 'sourceLevel'];
const PIPELINE_TYPE_KEYS = ['type', 'valueType', 'castType', 'targetType'];
const isPlainSpecObject = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** 把 widgets.pipeline（字符串/数组）或有序参数列表归一化为 { op, params }[] */
export function parsePipelineSpec(raw) {
  let src = raw;
  if (typeof src === 'string') {
    const t = src.trim();
    if (!t) return [];
    if (t.startsWith('[') || t.startsWith('{')) {
      try { src = JSON.parse(t); } catch (_) { return []; }
    } else {
      return t.split(/[,\n]/).map((s) => s.trim()).filter(Boolean).map((op) => ({ op, params: {} }));
    }
  }
  if (isPlainSpecObject(src) && Object.prototype.hasOwnProperty.call(src, 'pipeline')) src = src.pipeline;
  if (src === undefined || src === null || src === '') return [];
  if (typeof src === 'string') return parsePipelineSpec(src);
  if (!Array.isArray(src)) return [];
  return src.map((item) => {
    if (typeof item === 'string') return { op: item.trim(), params: {} };
    if (!isPlainSpecObject(item)) return { op: '', params: {} };
    const op = typeof item.op === 'string' ? item.op.trim()
      : typeof item.primitive === 'string' ? item.primitive.trim() : '';
    return { op, params: item.params === undefined ? {} : item.params };
  });
}

/** 校验原语链；错误信息含 1 起原语序号，不触碰端口拓扑 */
export function validatePipelineSpec(spec) {
  const errors = [];
  if (!Array.isArray(spec)) return { ok: false, errors: ['pipeline 必须是原语步骤数组'] };
  if (spec.length > PIPELINE_MAX_STEPS) {
    errors.push(`#${PIPELINE_MAX_STEPS + 1} 原语序号超出链长上限 ${PIPELINE_MAX_STEPS}`);
  }
  for (let i = 0; i < spec.length; i++) {
    const n = i + 1;
    const step = spec[i];
    if (!isPlainSpecObject(step)) { errors.push(`#${n} 原语步骤必须是对象`); continue; }
    const op = typeof step.op === 'string' ? step.op.trim() : '';
    if (!op) errors.push(`#${n} 原语名为空`);
    else if (!(PIPELINE_PRIMITIVES as readonly string[]).includes(op)) errors.push(`#${n} 未知原语名 "${op}"`);
    if (!isPlainSpecObject(step.params)) { errors.push(`#${n} params 必须是对象`); continue; }
    for (const k of PIPELINE_LEVEL_KEYS) {
      const v = step.params[k];
      if (v !== undefined && v !== null && v !== '' && !(ATTRIBUTE_LEVELS as readonly string[]).includes(String(v))) {
        errors.push(`#${n} 非法 level 字段 ${k}="${v}"，允许 ${ATTRIBUTE_LEVELS.join('/')}`);
      }
    }
    for (const k of PIPELINE_TYPE_KEYS) {
      const v = step.params[k];
      if (v !== undefined && v !== null && v !== '' && !(ATTRIBUTE_TYPES as readonly string[]).includes(String(v))) {
        errors.push(`#${n} 非法 type 字段 ${k}="${v}"，允许 ${ATTRIBUTE_TYPES.join('/')}`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

/** 按数组顺序返回归一化步骤（拷贝，不改输入）；上一条返回的 carrier 即下一条入参 */
export function pipelineSteps(raw) {
  return parsePipelineSpec(raw).map((s) => ({
    op: s.op,
    params: isPlainSpecObject(s.params) ? { ...s.params } : s.params,
  }));
}

/** 按数组顺序返回原语名列表；与 pipelineSteps 下标一一对应 */
export function pipelineOrder(raw) {
  return pipelineSteps(raw).map((s) => s.op);
}

/** 单节点多原语链执行：逐条 applyPrimitive 传递 carrier，失败即停并报 1 起原语序号与原语名 */
export function runPrimitiveChain(carrier, rawSpec) {
  const steps = pipelineSteps(rawSpec);
  const check = validatePipelineSpec(steps);
  if (!check.ok) {
    const detail = check.errors.map((msg) => {
      const m = /^#(\d+)\b/.exec(msg);
      if (!m) return msg;
      const n = Number(m[1]);
      const name = steps[n - 1]?.op || '未知';
      return `第 ${n} 条原语（${name}）失败: ${msg}`;
    });
    throw new Error(`原语链规格校验失败: ${detail.join('; ')}`);
  }
  let cur = carrier;
  for (let i = 0; i < steps.length; i++) {
    const { op, params } = steps[i];
    try {
      cur = applyPrimitive(cur, op, params);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      throw new Error(`第 ${i + 1} 条原语（${op}）失败: ${msg}`, { cause: e });
    }
  }
  return cur;
}

/** 属性原语链 — 取输入载体与 wv.pipeline，调链执行器并把结果经 __carrier__ 交回 P2 */
const primitiveChainExecutor = (inputs, wv, ctx) => {
  const steps = pipelineSteps(wv && wv.pipeline);
  const cur = runPrimitiveChain(carrierFromInputs(inputs), steps);
  ctx?.log?.(`[属性原语链] 顺序执行 ${steps.length} 条原语 (${pipelineOrder(steps).join('→') || '空链'})`);
  const out = { COUNT: steps.length, OUT: isDataCarrier(cur) ? cur : undefined };
  if (isDataCarrier(cur)) out.__carrier__ = cur;
  return out;
};

setNodeExecutor('属性原语链', primitiveChainExecutor);
