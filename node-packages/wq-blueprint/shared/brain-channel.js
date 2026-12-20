// 本地 Alpha 库读数与慢通道 fetch（§7 迁移自 executors.ts；scope/hypothesis/pyramid/data-source 共用）
import { getHttpBase, authHeaders } from "../lib/adapters/config.js";
export async function fetchLocalAlphas(minSharpe) {
    try {
        const res = await fetch(`${getHttpBase()}/api/wq/alphas?min_sharpe=${minSharpe}`, {
            headers: { ...authHeaders() },
        });
        if (!res.ok)
            return null;
        const data = (await res.json());
        if (!data || data.ok !== true || !Array.isArray(data.alphas))
            return null;
        return data.alphas;
    }
    catch {
        return null;
    }
}
/** 0. wq/vault — S0.0 库内优选（读库 + 筛选合并成一节点；上游 pool 有货则优先用它） */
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
/**
 * 1.6 wq/pyramid — S0 点亮矩阵（每次 S0 前必跑）。
 * 数据源（2026-09-29 七发只读探针钉死）：平台每条已提交 alpha 自带
 * `pyramids=[{name:"REGION/D<delay>/<CATEGORY>", multiplier}]`，展开计数即矩阵；
 * 统计口径 = status=ACTIVE（DECOMMISSIONED 季度结算退役后不再点亮）。
 * 拉取经 /api/wq/digging 的 pyramid 模式（不新开端点，T-10 冻表只许减），
 * 宿主侧起 brain_client.py 子进程、成功落缓存、平台不可达回缓存并标 stale。
 * 「运行 = 刷新」：每次跑这个节点就是现拉一次平台。
 */
export const SLOW_CHANNEL_TIMEOUT_MS = 720_000;
