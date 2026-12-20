/**
 * launch-actions.ts — wq 域动作账/指纹的**薄再导出**（T-942 上移后的域内门面）
 * ============================================================================
 * 实现已上移 src/lib/policy-fingerprint.ts 与 src/lib/action-ledger.ts（2026-11-01 T-942：
 * 聊天域要消费同一份指纹与账 —— 包外消费者不为零 ⇒ 按本仓 R8 实现必须住 lib，本文件只留
 * 域内键位与别名）。**这里不得再出现第二份 fnv/账实现**（上移同源锁 grep 牙口钉着）。
 *
 * 兼容面（T-940 的锁与 executors 零改动照绿）：
 *   · `wqPolicyVersion` = lib `policyVersion` 的域内别名；
 *   · `localStorageActionsStore()` 无参调用 = 键位钉在 LAUNCH_ACTIONS_KEY 的那份账；
 *   · `clearLaunchActionsForTest` 清的就是 LAUNCH_ACTIONS_KEY。
 */
export { launchActionKey, memoryActionsStore, createActionLedger as createLaunchActions, } from "../lib/adapters/action-ledger.js";
export { policyVersion as wqPolicyVersion, canonicalJson as wqCanonicalJson, canonicalJson, } from "../lib/adapters/policy-fingerprint.js";
/** wq 域动作账的 localStorage 键（键位真相源留本文件 —— lib 不收藏任何键位字面量） */
export const LAUNCH_ACTIONS_KEY = 'wq.launcher.actions.v1';
import { localStorageActionsStore as libLocalStorageActionsStore } from "../lib/adapters/action-ledger.js";
/** 缺省宿主：浏览器 = localStorage；Node = 垫片（mock/node-local-storage.ts 落 data/ui-state.json） */
export function localStorageActionsStore() {
    return libLocalStorageActionsStore(LAUNCH_ACTIONS_KEY);
}
/** 测试/体检用的账面清理（与留队队列 LAUNCH_QUEUE_KEY='wq.launcher.pending.v1' 的清场同款纪律：
 *  key 从生产代码 import，不抄字面量 —— 测试里清两本账：队列一本、动作账一本） */
export function clearLaunchActionsForTest() {
    try {
        localStorage.removeItem(LAUNCH_ACTIONS_KEY);
    }
    catch { /* 无 localStorage 环境：本来就没残留 */ }
}
