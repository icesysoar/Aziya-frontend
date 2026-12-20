// 统一日志桥核心（wq-blueprint board.mjs 与 stage1 log-bridge 共用；contract-5 收口）
// 正门 __alphaAddExecutionLog（壳暴露后顶部事件日志实时可见）；未暴露时兜底 logCenter.append。
export function wqLog(entry) {
    const item = {
        ts: entry.ts || new Date().toISOString(),
        nodeId: entry.nodeId ?? null,
        type: entry.type ?? null,
        level: entry.level || 'info',
        message: String(entry.message ?? ''),
    };
    const gate = globalThis.__alphaAddExecutionLog;
    if (typeof gate === 'function') {
        try {
            gate(item);
            return;
        }
        catch { /* 正门异常走兜底 */ }
    }
    try {
        globalThis.electron?.logCenter?.append?.(item);
    }
    catch { /* 无 electron 宿主（冒烟环境）跳过 */ }
    if (sinkFn) {
        try {
            sinkFn(item);
        }
        catch { /* sink 异常不影响主链路 */ }
    }
}
// 落盘 sink 由宿主（board.mjs）注册——wq-log.ts 保持零依赖可被 stage1 共用
let sinkFn = null;
export function setWqLogSink(fn) { sinkFn = typeof fn === 'function' ? fn : null; }
export function wqLogLevelOf(text) {
    const s = String(text ?? '');
    // 设计内行为/正常汇报先白名单降级（误判实例：「剔除失败族 1 个」→error、「幂等跳过」→warn）
    if (/剔除失败族|幂等跳过|未判死|如实沿用|直通|秒回|延续上轮|缓存快照/.test(s))
        return 'info';
    if (/失败|错误|error|Error|HTTP \d{3}|异常|超时|不可达/.test(s))
        return 'error';
    if (/警告|warn|跳过|无法|未取到|重试/.test(s))
        return 'warn';
    return 'info';
}
