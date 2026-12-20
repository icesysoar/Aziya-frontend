// @ts-nocheck
export { wqLog };
// 统一日志桥（与 wq-blueprint board.mjs 同机制）：
// 正门 __alphaAddExecutionLog（壳暴露后顶部事件日志实时可见）；未暴露时兜底 logCenter.append。
// stage1/dig 的逐条回测日志经此上报 —— 节点面板不再自渲染日志区（2026-12-09 用户裁定：日志只进顶部事件日志）。
import { wqLog } from "../wq-log.js";
/**
 * 跑一阶回测并把逐条日志上报壳事件日志。
 * 机制：POST /api/stage1/run（不 await）+ 轮询 /api/stage1/progress 按 seq 游标增量上报
 * （progress.logs 只留尾 500 条，靠 seq 保证截断后游标仍对齐）；响应到后用全量 logs 校正补齐。
 */
export async function runStage1WithLog(base, config, { nodeId, type = 'stage1/dig', onLine } = {}) {
    // sink 优先级：调用方的 onLine（引擎 ctx.log → 壳 onNodeLog → 顶部事件日志，主包同款主路径）
    // > wqLog 桥（正门/logCenter，无引擎上下文时的兜底）
    const emit = (line) => {
        const msg = String(line ?? '').trim();
        if (!msg)
            return;
        if (onLine) {
            try {
                onLine(msg);
            }
            catch { /* 回调异常不影响主流程 */ }
            return;
        }
        wqLog({ nodeId: nodeId ?? null, type, message: msg });
    };
    let res;
    let pollTimer = null;
    let seenSeq = 0;
    let firstErr = null;
    try {
        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                const ac = new AbortController();
                // 超时兜底：服务端 runStage1 分钟级返回，但绝不让 fetch 永久挂起（挂起会占死壳 automation 队列）
                const timer = setTimeout(() => ac.abort(), 600000);
                try {
                    res = await fetch(base + '/api/stage1/run', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify(config || {}),
                        signal: ac.signal,
                    });
                }
                finally {
                    clearTimeout(timer);
                }
                break;
            }
            catch (e) {
                if (attempt === 3)
                    throw new Error(`sidecar 连接失败（重试 3 次）：${e?.message || e}`);
                emit(`sidecar 连接重试 ${attempt}/3：${e?.message || e}`);
                await new Promise((r) => setTimeout(r, 2000 * attempt));
            }
        }
        // 轮询上报（fetch 未决期间 progress 持续追加；seq 游标对齐，日志截断也不丢行号）
        pollTimer = setInterval(async () => {
            try {
                const r = await fetch(base + '/api/stage1/progress', { cache: 'no-store' });
                const j = await r.json();
                const p = j && j.ok && j.progress ? j.progress : null;
                if (!p)
                    return;
                const seq = Number(p.seq || 0);
                const logs = Array.isArray(p.logs) ? p.logs : [];
                if (seq > seenSeq && logs.length) {
                    const take = Math.min(seq - seenSeq, logs.length);
                    for (const line of logs.slice(-take))
                        emit(line);
                    seenSeq = seq;
                }
            }
            catch (e) {
                firstErr = firstErr || e;
            }
        }, 800);
        if (!res.ok)
            throw new Error(`sidecar HTTP ${res.status}`);
        const data = await res.json();
        if (!data.ok)
            throw new Error(data.error || '一阶回测失败');
        // 全量校正：轮询可能漏尾（最后一批行在停表前没进 progress）—— 响应 logs 是全量
        const all = Array.isArray(data.logs) ? data.logs : [];
        if (all.length > seenSeq)
            for (const line of all.slice(seenSeq))
                emit(line);
        return data;
    }
    finally {
        if (pollTimer)
            clearInterval(pollTimer);
        void firstErr;
    }
}
