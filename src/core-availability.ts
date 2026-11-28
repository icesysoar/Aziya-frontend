// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/**
 * availability.ts — 节点包可用性门（nodes-10，对标 hermes check_fn）。
 * - manifest 只声明具名探测 key（不内联函数），实现经 registerProbe 登记；内置 always/never/
 *   llm:provider/engine:comfyui/local:node，包可 registerProbe('my:dep', …) 扩展。
 * - 三态 available/grace/unavailable：TTL 缓存 + 抖动容错 —— 最近成功过、本次失败在宽限窗内
 *   视为抖动仍可用（grace），不静默剥节点。
 */
import { ref } from 'vue';

// ─── 探测注册表 ────────────────────────────────────────────────────────────
const _probes = new Map();

/**
 * 环境快照版本号 (角标失同步的根治口)。
 * 节点库只在挂载 / 节点定义变化时求值可用性；而 `llm:provider` 探针读的是
 * runtimeStatus.llmProviders —— 该值由 App.vue **异步**拉 /api/providers/summary 注入，
 * 于是「首屏抢在注入之前探了一次 → 失败结果被 TTL 缓存住 → 再没人重探」= LLM调用
 * 长期挂「⚠ 不可用」而实际能跑（用户 2026-09-24 报）。
 * 任何写入环境快照的动作都 bump 本 ref，消费方 (节点库) watch 它即时重探。
 */
export const availabilityEpoch = ref(0);

/** 写入「已配置 LLM 供应商数」并让 llm:provider 缓存立即作废 (值未变则不动, 免得白重探) */
export function setRuntimeLlmProviders(n: number) {
  const v = Number(n) || 0;
  if (runtimeStatus.llmProviders === v) return;
  runtimeStatus.llmProviders = v;
  invalidateAvailability('llm:provider');
  availabilityEpoch.value++;
}

/** 登记一个具名探测 (key -> () => boolean | Promise<boolean>); 返回注销器 (effect 语义) */
function registerProbe(key, fn) {
  if (typeof fn !== 'function') throw new Error(`registerProbe(${key}) fn 须为函数`);
  _probes.set(key, fn);
  return () => _probes.delete(key);
}

/** 取具名探测 (无则 undefined) */
function getProbe(key) {
  return _probes.get(key);
}

// ─── 运行时状态 (探测读取的外部环境快照, 由应用启动时填充) ──────────────────
// 探针读这个对象而非硬编码, 便于测试注入与多环境切换.
export const runtimeStatus = {
  llmProviders: 0,   // 已配置且可用的 LLM 供应商数
  engines: {},       // { comfyui: true, ... } 可用执行引擎
  localNode: true,   // 本地执行端是否就绪
};

// ─── 内置探测 ──────────────────────────────────────────────────────────────
registerProbe('always', () => true);
registerProbe('never', () => false);
registerProbe('llm:provider', () => runtimeStatus.llmProviders > 0);
registerProbe('engine:comfyui', () => !!runtimeStatus.engines.comfyui);
registerProbe('local:node', () => runtimeStatus.localNode);

// ─── 默认参数 (hermes 口径) ────────────────────────────────────────────────
export const DEFAULT_TTL_MS = 30_000;   // _CHECK_FN_TTL_SECONDS = 30
const DEFAULT_GRACE_MS = 60_000; // _CHECK_FN_FAILURE_GRACE_SECONDS = 60

// ─── 求值缓存 (key -> { available, state, reason, checkedAt, lastOkAt }) ────
const _cache = new Map();

/**
 * 求值单个 availability 声明 (带 TTL 缓存 + 抖动容错).
 * @param {{check:string, reason?:string, ttlMs?:number, graceMs?:number, deps?:string[]}} decl
 * @param {{now?:number, ttlMs?:number, graceMs?:number}} [opts] opts.now 仅供测试注入时间
 * @returns {Promise<{available:boolean, state:'available'|'grace'|'unavailable', reason:string|null, checkedAt:number, lastOkAt:number|null}>}
 */
export async function evaluateAvailability(decl, opts = {}) {
  const now = opts.now ?? Date.now();
  const ttl = decl.ttlMs ?? opts.ttlMs ?? DEFAULT_TTL_MS;
  const grace = decl.graceMs ?? opts.graceMs ?? DEFAULT_GRACE_MS;
  const key = decl.check;

  const probe = getProbe(key);
  if (!probe) {
    return { available: false, state: 'unavailable', reason: `未注册探测: ${key}`, checkedAt: now, lastOkAt: null };
  }

  // TTL 内直接返回缓存 (不重探)
  const cached = _cache.get(key);
  if (cached && now - cached.checkedAt < ttl) {
    return cached;
  }

  let ok;
  try {
    ok = await probe();
  } catch {
    ok = false; // hermes: 异常吞为 False
  }

  if (ok) {
    const entry = { available: true, state: 'available', reason: null, checkedAt: now, lastOkAt: now };
    _cache.set(key, entry);
    return entry;
  }

  // 失败: 抖动容错 — 最近成功过且仍在宽限窗 → 继续可用 (grace), 不更新 lastOkAt
  if (cached && cached.lastOkAt != null && now - cached.lastOkAt < grace) {
    const entry = {
      available: true,
      state: 'grace',
      reason: decl.reason || cached.reason || '探测失败(宽限期内, 视为抖动)',
      checkedAt: now,
      lastOkAt: cached.lastOkAt,
    };
    _cache.set(key, entry);
    return entry;
  }

  const entry = {
    available: false,
    state: 'unavailable',
    reason: decl.reason || '依赖不可用',
    checkedAt: now,
    lastOkAt: cached?.lastOkAt ?? null,
  };
  _cache.set(key, entry);
  return entry;
}

/** 手动失效可用性缓存 (V2: 手动失效后重探). 不传 key 则清空全部 */
export function invalidateAvailability(key) {
  if (key == null) _cache.clear();
  else _cache.delete(key);
}

/** 测试辅助: 重置内置运行时状态 (避免用例间污染) */
export function __resetRuntimeStatus() {
  runtimeStatus.llmProviders = 0;
  runtimeStatus.engines = {};
  runtimeStatus.localNode = true;
  _cache.clear();
}
