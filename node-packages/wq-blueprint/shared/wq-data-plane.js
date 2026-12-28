// T05：统一数据面抽象 —— 三条读入通道（data-source 目录 / vault 库内 / pyramid 矩阵）与
// prior_art（fetchLocalAlphas）全部从这里出口。端点集冻结（宪法条款：只许减不许增）：
//   POST /api/wq/digging   （catalog_query | pyramid_cache | pyramid_matrix）
//   GET  /api/wq/alphas    （limit | min_sharpe）
// 基址 / 认证头 / 慢通道超时由本模块一处管，执行器不再各自拼 URL —— 此前三份 fetch 各写各的，
// 基址换了要改三处、超时口径还会漂（vault 与 data-source 一个裸 fetch 一个慢通道，即是病史）。
import { getHttpBase, authHeaders } from "../lib/adapters/config.js";

/**
 * 慢通道 fetch：挖掘/发现/矩阵三条通道都要等后端起 python 子进程打平台
 * （服务端上限：子进程 660s + HTTP requestTimeout 720s），而 Node undici 的 fetch
 * 默认 300s 就断 —— 学徒实测（T-137b，2026-10-01）：8 条预设批 304.6s「fetch failed」，
 * 子进程还在平台上跑，结果无人接收（09-28 只修了服务端，客户端这层没跟着抬）。
 * 客户端超时对齐服务端 requestTimeout=720s；到点抛人话而不是裸 TimeoutError ——
 * 「批次过大」与「后端死了」是调用方必须分得开的两种下一步，后者指路到日志落盘位。
 */
export const SLOW_CHANNEL_TIMEOUT_MS = 720_000;
export async function slowChannelFetch(url, init) {
    try {
        return await fetch(url, { ...init, signal: AbortSignal.timeout(SLOW_CHANNEL_TIMEOUT_MS) });
    }
    catch (e) {
        if (e instanceof Error && (e.name === 'TimeoutError' || e.name === 'AbortError')) {
            throw new Error(`等待后端超过 ${SLOW_CHANNEL_TIMEOUT_MS / 1000}s（回测子进程上限 660s，HTTP 上限 720s）—— 批次过大或后端已死；后端侧死因看 data/logs/backend-*.log`, { cause: e });
        }
        throw e;
    }
}

/** 目录读（data-source）：POST /api/wq/digging {catalog_query}；慢通道（平台目录展开）。 */
export async function fetchCatalogQuery(query) {
    return slowChannelFetch(getHttpBase() + '/api/wq/digging', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify({ catalog_query: query }),
    });
}

/** 矩阵读（pyramid）：POST /api/wq/digging {pyramid_cache|pyramid_matrix}；慢通道（平台快照）。 */
export async function fetchPyramidSnapshot(opts) {
    const refresh = !!(opts && opts.refresh);
    return slowChannelFetch(getHttpBase() + '/api/wq/digging', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(refresh ? { pyramid_matrix: true } : { pyramid_cache: true }),
    });
}

/** 库读（vault / prior_art）：GET /api/wq/alphas?limit=&min_sharpe=；快读，不走慢通道。 */
export async function fetchAlphaRows(params) {
    const q = new URLSearchParams();
    if (params && params.limit !== undefined && params.limit !== null)
        q.set('limit', String(params.limit));
    if (params && params.min_sharpe !== undefined && params.min_sharpe !== null)
        q.set('min_sharpe', String(params.min_sharpe));
    const qs = q.toString();
    return fetch(getHttpBase() + '/api/wq/alphas' + (qs ? '?' + qs : ''), { headers: { ...authHeaders() } });
}

/** prior_art 骨架读（scope/hypothesis 共用）：失败一律 null，不抛（调用方按「无骨架」处理）。 */
export async function fetchLocalAlphas(minSharpe) {
    try {
        const res = await fetchAlphaRows({ min_sharpe: minSharpe });
        if (!res.ok)
            return null;
        const data = await res.json();
        if (!data || data.ok !== true || !Array.isArray(data.alphas))
            return null;
        return data.alphas;
    }
    catch {
        return null;
    }
}