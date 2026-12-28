/**
 * adapters/config.ts —— 宿主 `src/config.ts` 的包内替身。
 *
 * 契约-2 R2：包不得引用壳源码（`../../src/config.ts` 越出包根即判红），
 * 所以宿主那一份必须有一份**包内等价实现**。
 *
 * 与宿主的三点差异（其余逐字同口径）：
 *   ① 基址解析多一档「v2 执行上下文注入」：壳在 `execute(inputs, widgets, context)` 里给
 *      `context.backendUrl` ⇒ 包内入口在每次执行前调 `setHttpBase(context.backendUrl)`。
 *      优先级：上下文注入 > preload 注入（`__ICESY_CONFIG__.httpBase`） > 默认本机后端。
 *   ② 开发期 URL 覆盖口（`?api=`）去掉：那是宿主 dev server 的事，外置包用不上。
 *   ③ token 读取多认两个全局名（`__AZIYA_TOKEN__` / `__aziyaToken`），
 *      免得只认 preload 注入那一个而在某些壳版本里拿不到认证头。
 *
 * 语义红线：认证头「有 token 才带」——没有 token 时不带 Authorization，
 * 免得给本地后端塞一个空 Bearer（那会让某些按 header 判定的中间件直接拒）。
 */
export const DEFAULT_HTTP_BASE = 'http://127.0.0.1:8787';
/** WQ sidecar 默认基址（server.mjs 随壳在 127.0.0.1:8210 拉起原版 /api/wq/* 面） */
export const DEFAULT_WQ_BASE = 'http://127.0.0.1:8210';
/** v2 执行上下文注入的基址（壳后端：/api/ui-state、/api/board-snapshots 等壳自有路由） */
let contextBase = '';
/** WQ 面基址（/api/wq/*、/api/run/wq/* → 包自带 sidecar）。 */
let wqBase = DEFAULT_WQ_BASE;
/** T05：wqBase 是否由执行方显式注入过（setHttpBase / setWqHttpBase）。未显式注入时
 *  getHttpBase() 走 resolveWqSidecarBase() —— 可替换执行后端配置的唯一收口。 */
let wqBaseExplicit = false;
/**
 * T05：sidecar 基址解析 —— 可替换执行后端配置。
 * 优先级：globalThis.__WQ_SIDECAR_BASE__（壳 / 调试 / 测试注入点，只认 http(s) 绝对地址）
 * > 包内缺省 8210。入口（index.mjs）与两块 Board 不再各自硬编码地址，一律经此或
 * setWqHttpBase 落定；缺省值仍是本文件 DEFAULT_WQ_BASE 一处（唯一合法源）。
 */
export function resolveWqSidecarBase() {
    const injected = typeof globalThis !== 'undefined' ? globalThis.__WQ_SIDECAR_BASE__ : undefined;
    if (typeof injected === 'string') {
        const v = injected.trim().replace(/\/+$/, '');
        if (/^https?:\/\/[^\s]+$/i.test(v))
            return v;
    }
    return DEFAULT_WQ_BASE;
}
/** 由 v2 入口在每次执行前调用：把壳给的 backendUrl 记下来（壳面基址）。 */
export function setHttpBase(base) {
    contextBase = String(base || '');
    if (contextBase) {
        wqBase = contextBase;
        wqBaseExplicit = true;
    }
}
/** 单独改 WQ 面基址（入口在 setHttpBase 之后调用，把 /api/wq/* 指到 sidecar）。 */
export function setWqHttpBase(base) {
    const v = String(base || '').trim();
    if (v) {
        wqBase = v;
        wqBaseExplicit = true;
    }
}
/** 读取 launcher 注入（无注入 / 注入为空时返回 null）。用 globalThis 兼容 Node 校验环境。 */
function readInjected() {
    const cfg = globalThis.__ICESY_CONFIG__;
    return cfg && (cfg.httpBase || cfg.token) ? cfg : null;
}
function readToken() {
    const g = globalThis;
    const injected = readInjected()?.token;
    const token = injected ||
        (typeof g.__AZIYA_TOKEN__ === 'string' ? g.__AZIYA_TOKEN__ : '') ||
        (typeof g.__aziyaToken === 'string' ? g.__aziyaToken : '');
    return String(token || '');
}
/**
 * REST 基址（原版 executors 的 /api/wq/* 调用走这里）：
 * 显式注入（setWqHttpBase）> 执行上下文注入 > WQ sidecar 默认。
 */
export function getHttpBase() {
    // 显式注入过（壳 backendUrl / 入口 setWqHttpBase）→ 用注入值；否则按可替换配置解析。
    return wqBaseExplicit ? wqBase : resolveWqSidecarBase();
}
/** 壳后端基址（ui-state / board-snapshots 等壳自有路由走这里）。 */
export function shellHttpBase() {
    if (contextBase)
        return contextBase;
    return readInjected()?.httpBase || DEFAULT_HTTP_BASE;
}
/** 统一认证头：有 token 才带 Authorization。 */
export function authHeaders() {
    const token = readToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
}
/** 供需要 JSON 头的调用点使用（与宿主 restFetch 的默认头一致）。 */
export function jsonHeaders() {
    return { 'Content-Type': 'application/json', ...authHeaders() };
}
