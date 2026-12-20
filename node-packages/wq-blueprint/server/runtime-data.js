/**
 * adapters/server/runtime-data.ts —— 原版 mock/runtime-data.ts 的**安装版落点替身**。
 *
 * 原版那片 741 行，常量全部长在原仓目录形状上（PROJECT_ROOT 上溯）。安装版壳里包住在
 * node-packages/wq-blueprint/，目录形状不同，且真机数据不在壳的 data/ 下而在
 * `~/.aziya/wq-brain/`（实测 alphas.db 69MB、catalog/、vault/、state/ 全在此）。
 *
 * 本替身只实现 routes-wq / routes-wq-db / wq-platform / wq-base-rows / brain-node /
 * wq-sync 六个消费者实际 import 的那批名字，语义逐条对照原版：
 *   · 路径形状一致（子目录结构一字不差）
 *   · env 覆盖口一致（AZIYA_PRIVATE_ROOT / AZIYA_DATA_ROOT）
 *   · 默认根从「原仓 PROJECT_ROOT」改为「~/.aziya」（真机数据落点）
 */
import fs from 'node:fs';
import pathMod from 'node:path';
import osMod from 'node:os';
function envOf(name) {
    const v = process.env[name];
    return v && String(v).trim() ? String(v).trim() : '';
}
/** 隐私根：真机 WQ 数据落点（`~/.aziya/`）。AZIYA_PRIVATE_ROOT 可覆盖。 */
export const PRIVATE_ROOT = envOf('AZIYA_PRIVATE_ROOT')
    ? pathMod.resolve(envOf('AZIYA_PRIVATE_ROOT'))
    : pathMod.join(osMod.homedir(), '.aziya');
/** 共享数据根（brain-node 的缓存落点）。 */
export const DATA_ROOT = envOf('AZIYA_DATA_ROOT')
    ? pathMod.resolve(envOf('AZIYA_DATA_ROOT'))
    : pathMod.join(PRIVATE_ROOT, 'data');
/** 工作流落点：与壳同源 —— 壳 `WORKFLOWS_ROOT = <PRIVATE_ROOT>/workflows`（2026-12-10 M0 修正）。
 *  此前错指 `<安装目录>/data/workflows`（那是封存种子 v83），画布真改的是 `~/.aziya/workflows/wq.json`。 */
export const WORKFLOWS_ROOT = envOf('AZIYA_WORKFLOWS_ROOT')
    ? pathMod.resolve(envOf('AZIYA_WORKFLOWS_ROOT'))
    : pathMod.join(PRIVATE_ROOT, 'workflows');
// ── 记忆态（sidecar 登记账）──
export const MEMORY_STATE_ROOT = pathMod.join(PRIVATE_ROOT, 'memory-state');
export const SIDECARS_FILE = pathMod.join(MEMORY_STATE_ROOT, 'sidecars.json');
// ── WQ BRAIN 外部运行域（与原版逐条同形状）──
export const WQ_BRAIN_ROOT = pathMod.join(PRIVATE_ROOT, 'wq-brain');
export const WQ_BRAIN_CREDENTIALS_FILE = pathMod.join(WQ_BRAIN_ROOT, 'credentials.json');
export const WQ_BRAIN_ALPHAS_SQLITE_FILE = pathMod.join(WQ_BRAIN_ROOT, 'alphas.db');
export const WQ_BRAIN_BACKTEST_LOG_FILE = pathMod.join(WQ_BRAIN_ROOT, 'state', 'backtest_log.json');
export const WQ_BRAIN_QUOTA_FILE = pathMod.join(WQ_BRAIN_ROOT, 'state', 'quota.json');
export const WQ_LAUNCH_QUEUE_FILE = pathMod.join(WQ_BRAIN_ROOT, 'state', 'launch-queue.json');
export const WQ_BRAIN_VAULT_QUEUE_FILE = pathMod.join(WQ_BRAIN_ROOT, 'vault', 'vault_queue.json');
export const WQ_BRAIN_VAULT_AUTOPILOT_FILE = pathMod.join(WQ_BRAIN_ROOT, 'vault', 'autopilot.json');
export const WQ_BRAIN_VAULT_LEDGER_FILE = pathMod.join(WQ_BRAIN_ROOT, 'vault_ledger.json');
export const WQ_BRAIN_PYRAMID_FILE = pathMod.join(WQ_BRAIN_ROOT, 'state', 'pyramid_matrix.json');
const WQ_BRAIN_CATALOG_DIR = pathMod.join(WQ_BRAIN_ROOT, 'catalog');
export const WQ_BRAIN_CATALOG_INDEX_FILE = pathMod.join(WQ_BRAIN_CATALOG_DIR, 'catalog_index.json');
export const WQ_BRAIN_DS_STATS_FILE = pathMod.join(WQ_BRAIN_CATALOG_DIR, 'ds_stats.json');
export const WQ_BRAIN_PULL_HISTORY_FILE = pathMod.join(WQ_BRAIN_ROOT, 'state', 'pull_history.json');
export const WQ_BRAIN_TMP_DIR = pathMod.join(WQ_BRAIN_ROOT, 'tmp');
/** 共享技能根（wq_submit.py 等 CLI 工具的落点，与原版同名常量同语义）。 */
export const GLOBAL_SKILL_ROOT = pathMod.join(PRIVATE_ROOT, 'skills');
export function safeSegment(raw) {
    const s = String(raw == null ? '' : raw).normalize('NFC').trim();
    const cleaned = s
        .replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_')
        .replace(/\.\./g, '__')
        .replace(/^\./, '_')
        .slice(0, 80);
    return cleaned || 'default';
}
export function ensureDir(dir) {
    try {
        fs.mkdirSync(dir, { recursive: true });
    }
    catch (e) {
        console.error('[runtime-data] mkdir 失败:', dir, String(e));
    }
    return dir;
}
