// 发射队列持久化（§7 迁移自 executors.ts；digging/launcher/ingest 共用同一份留队真相源）
export const LAUNCH_QUEUE_KEY = 'wq.launcher.pending.v1';
export function readLaunchQueue() {
    try {
        const raw = localStorage.getItem(LAUNCH_QUEUE_KEY);
        if (!raw)
            return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed) ? parsed : [];
    }
    catch {
        return [];
    }
}
export function writeLaunchQueue(list) {
    try {
        localStorage.setItem(LAUNCH_QUEUE_KEY, JSON.stringify(list));
        return true;
    }
    catch {
        return false;
    }
}
/** 5. wq/digging — 挖掘引擎（S4；只跟后端 /api/wq/digging 说话，真实 BRAIN 与否由后端决定） */
