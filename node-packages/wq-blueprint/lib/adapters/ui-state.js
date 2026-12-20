/**
 * adapters/lib/ui-state.ts —— 宿主 `src/lib/ui-state.ts` 的包内替身（只留 WQ 用到的那一格）。
 *
 * 宿主那一整份（20+ 白名单键、水合、删除迁移）属壳的地盘，包不能带。
 * WQ 只用到 `pushUiStateKey`：写完 localStorage 后把这一键防抖镜像到盘上
 * `data/ui-state.json`（经 `PUT /api/ui-state`）—— 盘上是真相源，LS 只是离线兜底。
 *
 * 白名单逐字抄宿主那份：`openaziya_wq_state_v1` 在其中（STATE 四不变量跨刷新续跑靠它）。
 * 白名单之外的键一律不上盘 —— 这一格是"白名单覆盖域"，不是"全量镜像"。
 */
import { shellHttpBase, jsonHeaders } from "./config.js";
export const UI_STATE_STATIC_KEYS = [
    'openaziya_wq_state_v1',
];
export const UI_STATE_KEY_PREFIXES = [
    'openaziya.draft.',
    'openaziya.graph.settings.v1.',
];
export function isUiStateKey(key) {
    return UI_STATE_STATIC_KEYS.includes(key)
        || UI_STATE_KEY_PREFIXES.some((p) => key.startsWith(p));
}
const pendingTimers = new Map();
/** 写口收点调用：LS 更新后 600ms 防抖上推单键（草稿=每击键，全靠这里合并） */
export function pushUiStateKey(key) {
    if (!isUiStateKey(key))
        return;
    if (typeof localStorage === 'undefined')
        return;
    const existing = pendingTimers.get(key);
    if (existing)
        clearTimeout(existing);
    pendingTimers.set(key, setTimeout(() => {
        pendingTimers.delete(key);
        void doPush(key);
    }, 600));
}
async function doPush(key) {
    if (typeof localStorage === 'undefined')
        return;
    const v = localStorage.getItem(key); // null = 键被移除 → 服务端 merge 同步删键
    try {
        const res = await fetch(shellHttpBase() + '/api/ui-state', {
            method: 'PUT',
            headers: jsonHeaders(),
            body: JSON.stringify({ [key]: v }),
        });
        if (!res.ok)
            throw new Error('HTTP ' + res.status);
    }
    catch (e) {
        console.warn('[ui-state] 键上盘失败（离线兜底）' + key + ':', String(e));
    }
}
