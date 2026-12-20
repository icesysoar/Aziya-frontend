// @ts-nocheck
// 快照桥：execute 侧写、Board 侧读，通道为壳后端 /api/board-snapshots（与 wq-blueprint 同端点）。
// node_id 用节点 type（本包一 type 一节点；壳 safeSegment 把 `/` 归一成 `_`，读写键一致）。
function httpBase() {
    return (globalThis.__ICESY_CONFIG__ && globalThis.__ICESY_CONFIG__.httpBase) || '';
}
function authHeaders() {
    const h = { 'Content-Type': 'application/json' };
    const t = (globalThis.__ICESY_CONFIG__ && globalThis.__ICESY_CONFIG__.token) || '';
    if (t)
        h.Authorization = 'Bearer ' + t;
    return h;
}
export function saveBoardSnapshot(nodeId, blockType, outputs) {
    const base = httpBase();
    if (!base || !nodeId)
        return Promise.resolve(false);
    return fetch(base + '/api/board-snapshots', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ action: 'save', node_id: nodeId, block_type: blockType, saved_at: new Date().toISOString(), outputs: outputs && typeof outputs === 'object' ? outputs : {} }),
    }).then(() => true).catch(() => false);
}
export function loadBoardSnapshot(nodeId) {
    const base = httpBase();
    if (!base || !nodeId)
        return Promise.resolve(null);
    return fetch(base + '/api/board-snapshots', {
        method: 'POST',
        headers: authHeaders(),
        body: JSON.stringify({ action: 'load', node_id: nodeId }),
    }).then((r) => r.json()).catch(() => null);
}
