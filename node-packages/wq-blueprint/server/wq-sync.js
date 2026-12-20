/**
 * wq-sync.ts — WQ 数据跨机同步底座（2026-10-02 用户裁定「解决多人操作导致的数据不同步」）。
 * 诊断：`data/*` 被 gitignore、alphas.db 纯单机无冲突消解；`INSERT OR IGNORE` + PK=alpha_id ⇒ 同一条永不更新；pyramid_matrix.json 全量覆盖互相踩；无 device_id/updated_at。
 * 口径：不做「拷 db 文件」（二进制整文件重传、必撞 PK），同步的是**变更事实** —— `sync/deltas.jsonl` append-only，每条带 updated_at + device_id ⇒ 字段级 LWW，确定性可复现；
 * 本地 alphas.db 降级为物化缓存。三层：deviceId() 落 `data/wq-brain/.device-id` / recordDeltas() 每次 mergeAlphas 写增量 / resolveWinner() 纯函数裁决。
 * 字段级而非行级：A 机补 checks、B 机补 sharpe，行级 LWW 会互相覆盖，字段级合并后两机收敛到同一行。
 */
// ── 路径常量一律引 runtime-data（宪法 §4 落点铁律：不许自拼 data/ 路径）──
import fs from 'node:fs';
import os from 'node:os';
import pathMod from 'node:path';
import { WQ_BRAIN_ROOT } from "./runtime-data.js";
const SYNC_DIR = pathMod.join(WQ_BRAIN_ROOT, 'sync');
const DELTAS_FILE = pathMod.join(SYNC_DIR, 'deltas.jsonl');
const DEVICE_ID_FILE = pathMod.join(WQ_BRAIN_ROOT, '.device-id');
/** 设备标识落点（导出给设置面/诊断面显示，避免第二份路径常量） */
// ── 设备标识 ──────────────────────────────────────────────────────────────
let _deviceId = null;
/**
 * 本机稳定设备标识。首次调用时生成并落盘（此后每次读同一份）——
 * 落盘而不是每次随机，是为了让 delta 行的溯源字段在重启后仍指同一台机器。
 */
export function deviceId() {
    if (_deviceId)
        return _deviceId;
    try {
        if (fs.existsSync(DEVICE_ID_FILE)) {
            const v = fs.readFileSync(DEVICE_ID_FILE, 'utf-8').trim();
            if (v) {
                _deviceId = v;
                return v;
            }
        }
    }
    catch { /* 读不到就当没有 → 下面生成 */ }
    // 设备名取 hostname 的 sanitized 形式 + 短随机后缀：两台同名机器也能分开
    const slug = String(os.hostname() || 'dev').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'dev';
    const rand = Math.random().toString(36).slice(2, 8);
    const id = `${slug}-${rand}`;
    try {
        fs.mkdirSync(SYNC_DIR, { recursive: true });
        fs.writeFileSync(DEVICE_ID_FILE, id + '\n', 'utf-8');
    }
    catch { /* 盘不可写：仍返回内存 id，本次进程内仍可溯源 */ }
    _deviceId = id;
    return id;
}
/** 参与 LWW 裁决的列（与 alphas 表列名一致；`extra` 整体作一个字段） */
const MERGEABLE = new Set([
    'expression', 'region', 'universe', 'delay', 'sharpe', 'fitness', 'turnover', 'returns',
    'long_count', 'short_count', 'neutralization', 'decay', 'tier', 'status', 'date_submitted',
    'discovered_at', 'source', 'two_year_sharpe', 'sub_universe_sharpe', 'self_corr', 'prod_corr',
    'yearly_ok', 'data_years', 'margin_zero_years', 'grade', 'extra',
    // 官方检查裁决（PROD_CORRELATION 超限这类平台硬标准）：同步最该保住的数据，
    // 漏进 MERGEABLE 会让「几台电脑同步在一起」时悄悄丢掉「以官方为准」的裁决。
    'checks_fail', 'checks_warn',
]);
/**
 * 空值口径：`null` / `undefined` / `''` / `'-'` 一律算**没值**。
 * 为什么不把空串当值：ingest 时大量可选字段是空串（`a.region ?? ''`），
 * 若算值，Linux 机（有 region）会被 Windows 机（region 空串）覆盖回去 —— 正是要消灭的分叉。
 */
function hasValue(v) {
    if (v === null || v === undefined)
        return false;
    if (typeof v === 'string' && v.trim() === '')
        return false;
    if (typeof v === 'string' && v.trim() === '-')
        return false;
    return true;
}
/** 格子键（region×category×delay 唯一标识） */
function cellKey(c) {
    // 归一（2026-12-02）：键统一为「大写区|大写类|裸 delay」。平台返回的 category 大小写
    // 不固定（PV / pv），老快照的 delay 还带 D 前缀 —— 不归一就出现「同一格两把钥匙」，
    // 逐格点亮时间会读空。
    return `${String(c?.region ?? '').toUpperCase()}|${String(c?.category ?? '').toUpperCase()}|${String(c?.delay ?? '').replace(/^d/i, '')}`;
}
/**
 * 把新读到的 cells 合并进旧快照（per-cell max，不整份覆盖）。
 *
 * 纯函数（无 I/O），三条性质被测试锁住：
 *   ① 单调不减：合并后任一格 alphaCount ≥ 合并前两边对应值（旧读数不得盖掉新读数）
 *   ② 不丢格：旧有新没有的格保留（平台某次返回不全时不把已知进度清零）
 *   ③ 元数据只在「真的变亮」时刷新（否则 last_updated 退化成「上次拉取时间」，与 fetched_at 职责重叠）
 */
export function mergePyramidCells(oldCells, newCells, meta = {}, at = '', dev = '') {
    const out = new Map();
    const outMeta = { ...meta };
    for (const c of oldCells || []) {
        if (!c || typeof c !== 'object')
            continue;
        out.set(cellKey(c), { region: String(c.region ?? ''), category: String(c.category ?? ''), delay: String(c.delay ?? ''), alphaCount: Number(c.alphaCount) || 0 });
    }
    for (const c of newCells || []) {
        if (!c || typeof c !== 'object')
            continue;
        const k = cellKey(c);
        const prev = out.get(k);
        const n = Number(c.alphaCount) || 0;
        if (!prev) {
            out.set(k, { region: String(c.region ?? ''), category: String(c.category ?? ''), delay: String(c.delay ?? ''), alphaCount: n });
            outMeta[k] = { last_updated: at, device_id: dev };
        }
        else if (n > prev.alphaCount) {
            prev.alphaCount = n;
            outMeta[k] = { last_updated: at, device_id: dev };
        }
    }
    return { cells: [...out.values()], meta: outMeta };
}
// ── 变更日志读写 ──────────────────────────────────────────────────────────
function ensureSyncDir() { fs.mkdirSync(SYNC_DIR, { recursive: true }); }
/**
 * 追加变更事实。**append-only** 是这套设计的地基：
 * git 同步 JSONL 时按行合并，两机各自 append 的行互不覆盖（除非同秒同 alpha_id，
 * 那时按上面的确定性判据收敛）。整文件覆盖式 JSON 做不到这个性质。
 */
export function recordDeltas(alphas) {
    if (!alphas.length)
        return;
    const at = new Date().toISOString();
    const dev = deviceId();
    const lines = [];
    for (const a of alphas) {
        const id = typeof a?.alpha_id === 'string' ? a.alpha_id : '';
        if (!id)
            continue;
        const fields = {};
        for (const [k, v] of Object.entries(a)) {
            if (k === 'alpha_id' || k === 'updated_at' || k === 'device_id')
                continue;
            if (!MERGEABLE.has(k) && k !== 'longCount' && k !== 'shortCount' && k !== 'dateSubmitted')
                continue;
            if (!hasValue(v))
                continue;
            fields[k] = v;
        }
        if (!Object.keys(fields).length)
            continue;
        lines.push(JSON.stringify({ updated_at: at, device_id: dev, alpha_id: id, fields }));
    }
    if (!lines.length)
        return;
    try {
        ensureSyncDir();
        fs.appendFileSync(DELTAS_FILE, lines.join('\n') + '\n', 'utf-8');
    }
    catch (e) {
        // 同步日志写不下去**不能静默**：本地上库已成功，但跨机会分叉 —— 必须让人看见。
        console.warn(`[wq-sync] 变更日志写入失败（本地已入库，跨机将分叉）: ${e instanceof Error ? e.message : String(e)}`);
    }
}
/** 读全量变更日志（跳过坏行而不是整体失败 —— 一行坏 JSON 不该让整台机器报废） */
export function readDeltas() {
    if (!fs.existsSync(DELTAS_FILE))
        return [];
    let raw = '';
    try {
        raw = fs.readFileSync(DELTAS_FILE, 'utf-8');
    }
    catch {
        return [];
    }
    const out = [];
    for (const line of raw.split('\n')) {
        const t = line.trim();
        if (!t)
            continue;
        try {
            const o = JSON.parse(t);
            if (typeof o?.alpha_id === 'string' && o.alpha_id && o.fields && typeof o.fields === 'object') {
                out.push({
                    updated_at: String(o.updated_at || ''),
                    device_id: String(o.device_id || ''),
                    alpha_id: o.alpha_id,
                    fields: o.fields,
                });
            }
        }
        catch { /* 坏行跳过（半行写入 / 人工手改） */ }
    }
    return out;
}
// ── 合并裁决（纯函数，测试锁住）─────────────────────────────────────────
/**
 * 把一条 delta 合并进已有的行快照，返回合并后的行。
 *
 * 语义（字段级 LWW，两机最终收敛到同一结果）：
 *   · delta 无值                → **保留本地**（空值不覆盖，避免"空抹掉好数据"）
 *   · 本地无值、delta 有值      → 取 delta（填空缺永远安全）
 *   · 两边都有值且**时刻可比**   → 谁的 updated_at 大取谁；同刻按 device_id 字典序裁决
 *   · 两边都有值但**时刻不可比** → **保留本地**（见下方「三态」注释，这是最关键的一条）
 *   · `extra` 特殊：它本身是 JSON 字符串，**逐键合并**而非整体覆盖
 *     （否则 A 机补的 checks 会被 B 机的旧 extra 整块抹掉）
 *
 * **为什么「时刻不可比」时保留本地而不是无脑让 delta 赢**（2026-10-02 实测踩到）：
 *   存量老库的存量行没有 `__updated_at`（迁移进来的 14 万行都是）。若此时把
 *   「无法比较」当成「对方更新」，那么一条**陈旧**的对端 delta 会把本地**新**值覆盖掉 ——
 *   方向正好反了（实测：本地 sharpe 2.5 被 09:00 的 delta 打成 1.0）。
 *   所以「不可比」必须落在**保守**一侧：只填空缺，不动已有值。
 *   这不会让两机不收敛 —— 收敛靠的是「都有元数据后」走 LWW；接入期宁可暂时留差异，
 *   也不能静默丢好数据（这正是 upsert 相对 INSERT OR IGNORE 要保住的东西）。
 */
export function mergeRow(local, delta) {
    const changed = [];
    if (!local)
        return { row: { alpha_id: delta.alpha_id, ...delta.fields }, changed: Object.keys(delta.fields) };
    const row = { ...local };
    // 三态：true=本地更新(delta 不得覆盖已有值) / false=delta 更新(可覆盖) / null=不可比(只填空缺)
    const localAt = typeof local.__updated_at === 'string' ? local.__updated_at : '';
    const localDev = typeof local.__device_id === 'string' ? local.__device_id : '';
    const deltaAt = String(delta.updated_at || '');
    let cmp;
    if (!localAt || !deltaAt)
        cmp = null; // 有一边没时刻 ⇒ 不可比
    else if (localAt !== deltaAt)
        cmp = localAt > deltaAt; // 时刻不同 ⇒ 大者赢
    else
        cmp = localDev > delta.device_id; // 同一时刻 ⇒ 设备名确定性裁决
    for (const [k, dv] of Object.entries(delta.fields)) {
        if (k === 'extra')
            continue;
        const lv = local[k];
        if (!hasValue(dv))
            continue; // delta 无值 → 不动本地
        if (!hasValue(lv)) {
            row[k] = dv;
            changed.push(k);
            continue;
        } // 填空缺永远安全
        if (cmp !== false)
            continue; // 本地更新 或 不可比 ⇒ 不覆盖
        row[k] = dv;
        changed.push(k);
    }
    // extra 逐键合并（两侧都可能有对方没有的键）
    const lExtra = parseExtra(local.extra);
    const dExtra = parseExtra(delta.fields.extra);
    if (dExtra) {
        const base = { ...lExtra };
        let dirty = false;
        for (const [k, v] of Object.entries(dExtra)) {
            if (base[k] === v)
                continue;
            if (hasValue(base[k]) && cmp !== false)
                continue; // 与标量列同一口径（三态）
            base[k] = v;
            dirty = true;
        }
        if (dirty) {
            row.extra = JSON.stringify(base);
            changed.push('extra');
        }
    }
    return { row, changed };
}
function parseExtra(v) {
    if (!v)
        return null;
    if (typeof v === 'object')
        return v;
    try {
        const o = JSON.parse(String(v));
        return o && typeof o === 'object' ? o : null;
    }
    catch {
        return null;
    }
}
export function syncStatus() {
    const base = {
        ok: true,
        device_id: deviceId(),
        deltas_file: DELTAS_FILE,
        deltas_exists: fs.existsSync(DELTAS_FILE),
        delta_count: 0,
        distinct_alphas: 0,
        by_device: {},
        latest_delta_at: '',
    };
    try {
        const ds = readDeltas();
        const ids = new Set();
        for (const d of ds) {
            ids.add(d.alpha_id);
            base.by_device[d.device_id] = (base.by_device[d.device_id] || 0) + 1;
            if (d.updated_at > base.latest_delta_at)
                base.latest_delta_at = d.updated_at;
        }
        base.delta_count = ds.length;
        base.distinct_alphas = ids.size;
        return base;
    }
    catch (e) {
        return { ...base, ok: false, error: e instanceof Error ? e.message : String(e) };
    }
}
/** 导出一批 delta（给同步面用：把本机变更吐给对端） */
export function exportDeltas(since) {
    const ds = readDeltas();
    return since ? ds.filter((d) => d.updated_at > since) : ds;
}
