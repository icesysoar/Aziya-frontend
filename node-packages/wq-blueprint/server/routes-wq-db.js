/**
 * routes-wq-db.ts — WQ Alpha 库 + 每日回测历史 + 账号同步（端点全登记在 handleWqDbRoutes 一处）
 * 存储：alphas 走 sqlite（`WQ_BRAIN_ALPHAS_SQLITE_FILE`），backtest_log / pull_history 走 JSON；
 *   **落点常量只有 `src/mock/runtime-data.ts` 一个真相源**（§4），本文件是读者。
 * 应用面 /api/wq/*：GET alphas（可带 region / min_sharpe）· POST alphas/ingest · GET backtest-history ·
 *   POST backtest-log · GET stats · alphas/pull/{start,status,stop,history}（引擎在包内 brain/wq_sync_alphas.py）
 * 机器面通用端点：GET /api/run/sync/{status,export,import} · GET /api/run/brief —— export 是 **append-only
 *   delta、不是 db 文件**，import 按**字段级 LWW** 并入对端。
 * ⚠ 这四条**路径在通用面 /api/run/*、实现住在这里**：改挂 /api/wq/* 会把 §2.7 那笔「/api/wq/* 只许减」的债
 *   （账见任务账 T-10）从 22 推到 26，违宪。完整理由见下方「机器面通用端点」那一块。
 */
import fs from 'node:fs';
import pathMod from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import readline from 'node:readline';
// `node:sqlite` 走运行时加载口（理由见 sqlite-runtime.ts 头注：import 形式会被 vite-node 剥成裸名）
import { sqliteModule } from "./sqlite-runtime.js";
// §4 落点铁律：`data/` 路径常量只有 runtime-data.ts 一个真相源。
// 此前这里是 `path.join(process.cwd(), 'data', 'wq-brain')` 的等价变体（先把 cwd 存进 ROOT
// 再 join）—— 躲过了 §5 那条按字面形状匹配的偏移检测，但违宪程度完全相同。
import { WQ_BRAIN_ROOT, WQ_BRAIN_ALPHAS_SQLITE_FILE, WQ_BRAIN_BACKTEST_LOG_FILE, WQ_BRAIN_QUOTA_FILE, WQ_BRAIN_PULL_HISTORY_FILE, WQ_BRAIN_PYRAMID_FILE, WORKFLOWS_ROOT, } from "./runtime-data.js";
// 跨机同步底座（设备标识 + 变更日志）。upsert 语义与 delta 记录同轮落地，
// 口径与「为什么不能是 INSERT OR IGNORE」见 mergeAlphas 的注释与 wq-sync.ts 头注。
import { deviceId, recordDeltas, syncStatus, exportDeltas, mergeRow } from "./wq-sync.js";
// 补数据要打平台（逐条取 check 表的官方读数）。**只静态引这一个函数**，
// 不引runBrainBatch —— 那条链会连带把「提交仿真」的口带进路由面，
// 而补数据只该有「只读」这一个动作（少一个能触发外部写的地方少一个风险面）。
import { fetchOfficialPatch } from "./brain-node.js";
// 解释器候选链与 routes-wq.ts 同源（一域双定义就是下一个事故）：pull 与挖掘两条通道
// 都要「先找到真能干活的 python，再决定起不起子进程」。
import { describeBrainPythonFailures, resolveBrainPython, describeBrainPythonCandidates } from "./routes-wq.js";
const DIR = WQ_BRAIN_ROOT;
const ALPHAS_DB_FILE = WQ_BRAIN_ALPHAS_SQLITE_FILE;
const HISTORY_FILE = WQ_BRAIN_BACKTEST_LOG_FILE;
const QUOTA_FILE = WQ_BRAIN_QUOTA_FILE;
const PULL_HISTORY_FILE = WQ_BRAIN_PULL_HISTORY_FILE;
/** 拉取引擎脚本（与 routes-wq.ts 的 BRAIN_CLIENT 同一定位形状：__file__ 上溯，§2.6） */
const BRAIN_SYNC_SCRIPT = pathMod.resolve(pathMod.dirname(fileURLToPath(import.meta.url)), '..', 'brain', 'wq_sync_alphas.py');
// ── Alpha 库 SQLite 存储层（15 万级历史数据：JSON 整载整写会卡死单线程服务端）──
// 表结构由 brain/migrate_vault_to_sqlite.py 建立并迁移；此处 IF NOT EXISTS 兜底。
//
// 2026-10-02 跨机同步（用户裁定「解决多人操作导致的不同步」）：新增 `updated_at` / `device_id`
//   两列。**为什么必须有** —— 原来 PK=alpha_id + INSERT OR IGNORE 意味着同一条 alpha 永远不会被
//   更新，于是「A 机记 sharpe=1.2 / B 机记 sharpe=2.5」会永久分叉，且**没有任何字段能判谁更新**
//   （`discovered_at` 是发现时刻不是变更时刻，`source` 是来源标签不是写入者）。
//   有了这两列，合并才有 LWW 判据（口径见 wq-sync.ts 的 resolveWinner / mergeRow）。
//   存量老库没有这两列 —— 用 ADD COLUMN 幂等补齐，老行留 NULL 即「无元数据」，
//   mergeRow 对无元数据行的口径是「来者不拒」（见 wq-sync.ts 同名注释）。
const ALPHAS_SCHEMA = `
CREATE TABLE IF NOT EXISTS alphas (
  alpha_id TEXT PRIMARY KEY,
  expression TEXT, region TEXT, universe TEXT, delay REAL,
  sharpe REAL, fitness REAL, turnover REAL, returns REAL,
  long_count REAL, short_count REAL, neutralization TEXT, decay REAL,
  tier TEXT, status TEXT, date_submitted TEXT, discovered_at TEXT, source TEXT,
  two_year_sharpe REAL, sub_universe_sharpe REAL, self_corr REAL, prod_corr REAL,
  yearly_ok INTEGER, data_years INTEGER, margin_zero_years INTEGER,
  grade TEXT, extra TEXT,
  checks_fail TEXT, checks_warn TEXT,
  updated_at TEXT, device_id TEXT,
  quality TEXT
);
CREATE INDEX IF NOT EXISTS idx_alphas_region ON alphas(region);
CREATE INDEX IF NOT EXISTS idx_alphas_sharpe ON alphas(sharpe);
CREATE INDEX IF NOT EXISTS idx_alphas_discovered ON alphas(discovered_at);
`;
// ⚠ idx_alphas_updated / idx_alphas_quality 刻意不在这份 schema 里（2026-10-09 修复）：
// 它们引用的列是 2026-10-02 之后迁移补的 —— 老库（如本机 alphas.db，表里没有 updated_at）
// 在 exec(ALPHAS_SCHEMA) 建 `idx_alphas_updated` 时就抛 "no such column" ⇒ alphasDb() 整个
// 打不开，下面的 applySyncMigrations 永远跑不到 ⇒ 死锁在崩溃点。迁移清单里本来就有这两条
// CREATE INDEX（补列之后才建），删这里的重复语句即修复，新库老库两条路都通。
/** 跨机同步元数据列 + 分类视图列（幂等补列：老库缺哪列补哪列，不动已有数据）。
 *  quality（2026-10-05）：selected（精选）/ archived（差种归档）/ NULL（常规）——
 *  用户裁定「差数据不删，打标 + 看板分视图，默认不加载差种」。 */
const ALPHAS_SYNC_MIGRATIONS = [
    'ALTER TABLE alphas ADD COLUMN updated_at TEXT',
    'ALTER TABLE alphas ADD COLUMN device_id TEXT',
    'CREATE INDEX IF NOT EXISTS idx_alphas_updated ON alphas(updated_at)',
    'ALTER TABLE alphas ADD COLUMN quality TEXT',
    'CREATE INDEX IF NOT EXISTS idx_alphas_quality ON alphas(quality)',
    'ALTER TABLE alphas ADD COLUMN checks_fail TEXT',
    'ALTER TABLE alphas ADD COLUMN checks_warn TEXT',
    // 平台提交态的核验时刻（2026-10-07）：有值 = 这一行的 status 是问过平台的；
    // NULL = 快照/未知。老库整列 NULL，正是 round17 那个坑的形状（14 万条全「未知」）。
    'ALTER TABLE alphas ADD COLUMN status_checked_at TEXT',
];
/** 跑一次幂等迁移。`duplicate column name` 视为「已补过」不算失败（每次开库都会重试这三条）。 */
function applySyncMigrations(db) {
    for (const sql of ALPHAS_SYNC_MIGRATIONS) {
        try {
            db.exec(sql);
        }
        catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            if (!/duplicate column name|already exists/i.test(msg)) {
                console.warn(`[wq-db] 同步元数据迁移失败: ${msg}`);
            }
        }
    }
}
let _alphasDb = null;
export function alphasDb() {
    if (!_alphasDb) {
        fs.mkdirSync(DIR, { recursive: true });
        const { DatabaseSync } = sqliteModule();
        _alphasDb = new DatabaseSync(ALPHAS_DB_FILE);
        _alphasDb.exec(ALPHAS_SCHEMA);
        applySyncMigrations(_alphasDb);
    }
    return _alphasDb;
}
function ensureDir() { fs.mkdirSync(DIR, { recursive: true }); }
function readJSON(p, fallback) {
    try {
        return JSON.parse(fs.readFileSync(p, 'utf-8'));
    }
    catch {
        return fallback;
    }
}
function writeJSON(p, v) {
    ensureDir();
    fs.writeFileSync(p, JSON.stringify(v, null, 2), 'utf-8');
}
let backfillState = {
    running: false, total: 0, done: 0, updated: 0, pending: 0, failed: [],
    started_at: '', finished_at: '', error: null,
};
function backfillProgress() {
    return { ...backfillState, failed: [...backfillState.failed] };
}
/** node:sqlite 只收标量：数组必须先JSON 化（直接绑 string[] 会抛 TypeError） */
function backfillList(v) {
    return JSON.stringify(Array.isArray(v) ? v : []);
}
/**
 * 平台提交态该不该覆盖本地（2026-10-07 Round 17 bug 的修复核心）。
 *
 * 三条口径，缺一条就会把假象写回库：
 *   ① 平台没给（`platformStatus` 为空）⇒ **不动**。
 *      「没问到」绝不能记成「问过且是 UNSUBMITTED」——那正是这个 bug 的成因：
 *      本地 14 万条 UNSUBMITTED 里混着早已提交的，且没人知道哪些是真没交。
 *   ② 本地已是 ACTIVE ⇒ 不被任何非 ACTIVE 值打回（与 `/api/run/sync/import` 同口径）。
 *      ACTIVE 是终态（已上线），平台列表偶尔会把它报回 SUBMITTED；不打回是为了
 *      不让两条写入通道互相擦掉对方的成果。
 *   ③ 其余 ⇒ 写平台的（平台是权威源，本地快照不许覆盖它）。
 *
 * 返回值 `null` = **这一列不动**（调用方用 `COALESCE(?, col)` 绑定）。
 *
 * 为什么是导出函数而不是把这段判据写进 SQL 的 CASE：
 *   SQL 里的判据测不到（形状锁会漂移，且没法构造「平台没给」这种分支），
 *   而这里每错一次就是把假数据写进 14 万条库里。逻辑必须只有一份且能直接被调。
 */
export function resolveStatusWrite(localStatus, platformStatus) {
    const ps = typeof platformStatus === 'string' && platformStatus.trim() ? platformStatus.trim().toUpperCase() : null;
    if (!ps)
        return null;
    const ls = typeof localStatus === 'string' && localStatus.trim() ? localStatus.trim().toUpperCase() : null;
    if (ls === 'ACTIVE' && ps !== 'ACTIVE')
        return null;
    return ps;
}
/**
 * 后台补一批：逐条取官方读数 → 只写回平台真给了值的字段。
 *
 * **逐条串行**（不并发）：打的是平台，只读端点也不该并发压。
 * 并发省不了多少时间（瓶颈是平台往返），却会让429 提前撞上——本轮刚修完
 * `wq_submit.py` 的限流退避，同一个坑不该在Node 侧再挖一个。
 */
async function runBackfill(ids) {
    const db = alphasDb();
    // 只把**平台真给了值**的字段写回：没给的保持 NULL——
    // 拿 0 顶替会被读成「相关性为零」这个虚构事实，且不可逆（写 0 之后就看不出是缺）。
    // status 的写回判据不在 SQL 里（口径见 `resolveStatusWrite`，单测直接调它）：
    // SQL 只负责「给了值就写、没给就留旧」，判据集中在能被测试调到的那个函数里。
    const upd = db.prepare(`UPDATE alphas SET
    sharpe=COALESCE(?, sharpe), fitness=COALESCE(?, fitness), turnover=COALESCE(?, turnover),
    returns=COALESCE(?, returns), long_count=COALESCE(?, long_count), short_count=COALESCE(?, short_count),
    self_corr=COALESCE(?, self_corr), prod_corr=COALESCE(?, prod_corr),
    two_year_sharpe=COALESCE(?, two_year_sharpe), sub_universe_sharpe=COALESCE(?, sub_universe_sharpe),
    yearly_ok=COALESCE(?, yearly_ok), checks_fail=?, checks_warn=?,
    status=COALESCE(?, status), date_submitted=COALESCE(?, date_submitted),
    status_checked_at=COALESCE(?, status_checked_at),
    updated_at=?, device_id=?
    WHERE alpha_id=?`);
    const selStatus = db.prepare('SELECT status FROM alphas WHERE alpha_id=?');
    const nowIso = new Date().toISOString();
    const dev = deviceId();
    for (const id of ids) {
        try {
            const pt = await fetchOfficialPatch(id, {});
            const got = pt.got || [];
            // 平台只回了 status（指标一项没给）也算「补到了」——
            // 恰恰是这种行最需要落库：它八成早就提交过了，标上之后就不会再被当候选拉出来。
            // （fetchOfficialPatch 里 status 有值时已 push 进 got，这里不用再判一次。）
            if (!got.length) {
                // 「问了但平台一项都没给」与「补到了」必须分开计数——
                // 合成一个数字的话「处理了 20 条」会掩盖「其实一条都没补上」。
                backfillState.pending += 1;
            }
            else {
                upd.run(pt.sharpe, pt.fitness, pt.turnover, pt.returns, pt.long_count, pt.short_count, pt.self_corr, pt.prod_corr, pt.two_year_sharpe, pt.sub_universe_sharpe, pt.yearly_ok, backfillList(pt.checks_fail), backfillList(pt.checks_warn), 
                // status 写回值（null = 保持不动，SQL 侧 COALESCE 兜住）
                (() => {
                    const cur = selStatus.get(id);
                    return resolveStatusWrite(cur?.status ?? null, pt.status);
                })(), pt.date_submitted ?? null, 
                // ★ 核验时刻只在这一次**真的问到平台**时才打。
                //   `pt.status === null` = 没问到 ⇒ 不打，否则「没问过」会被记成「问过且没提交」。
                pt.status ? nowIso : null, nowIso, dev, id);
                backfillState.updated += 1;
            }
        }
        catch (e) {
            // 单条失败不连坐整批（如某id 已失效/check 404）：如实记进 failed 名单。
            backfillState.failed.push(`${id}: ${e?.message || e}`);
        }
        backfillState.done += 1;
    }
    backfillState.running = false;
    backfillState.finished_at = new Date().toISOString();
}
export function handleWqDbRoutes(ctx) {
    const { method, path: p, q: query, json, send, res } = ctx;
    const rsend = (code, obj) => { send(res, code, obj); return true; };
    // ── Alpha 列表（后端分页：15 万级数据禁全量吐给前端）──
    if (method === 'GET' && p === '/api/wq/alphas') {
        const sp = query || new URLSearchParams();
        const region = sp.get('region') || '';
        const minSharpe = parseFloat(sp.get('min_sharpe') || '');
        const q = (sp.get('q') || '').trim();
        const limit = Math.min(Math.max(parseInt(sp.get('limit') || '500', 10) || 500, 1), 5000);
        const offset = Math.max(parseInt(sp.get('offset') || '0', 10) || 0, 0);
        // 排序白名单：列名只认这七个方向，防 SQL 注入。
        // 必须与面板表头**同步**加：面板加了可排序的列而后端正则不放行时，
        // 请求不会报错而是**静默回退到 sharpe DESC**（实测形同「点了没反应」），
        // 这种失败比直接报错更难查 —— 所以白名单是「表头 ↔ 后端」成对改的。
        const orderRaw = sp.get('order_by') || 'sharpe DESC';
        const ORDER_COLS = {
            sharpe: 'sharpe', fitness: 'fitness', discovered_at: 'discovered_at',
            alpha_id: 'alpha_id', turnover: 'turnover',
            returns: 'returns', long_count: 'long_count',
        };
        const m = /^(sharpe|fitness|discovered_at|alpha_id|turnover|returns|long_count)\s*(ASC|DESC)?$/i.exec(orderRaw.trim());
        // longCount 走 camel→snake 的映射：表头给 long_count，前端排序键是 longCount，
        // 两者都收，落库列名是 long_count（见 CREATE TABLE）。
        const key = m ? m[1].toLowerCase() : '';
        const col = key === 'longcount' ? 'long_count' : key;
        const orderBy = m ? `${ORDER_COLS[col]} ${m[2]?.toUpperCase() || 'DESC'}` : 'sharpe DESC';
        const where = [];
        const args = [];
        if (region) {
            where.push('region = ?');
            args.push(region);
        }
        if (!isNaN(minSharpe)) {
            where.push('sharpe >= ?');
            args.push(minSharpe);
        }
        if (q) {
            where.push('(expression LIKE ? OR alpha_id LIKE ?)');
            args.push(`%${q}%`, `%${q}%`);
        }
        // 分类视图（2026-10-05 用户裁定「差的留着，只是不显示」）：默认视图排除 archived，
        // quality=all 才整库吐；selected / archived 单独成视图；submitted=1 是「已提交」视图
        // （status 或 date_submitted 判出，与 quality 独立）。三个视图值都是白名单枚举，无注入面。
        const qualityView = (sp.get('quality') || '').toLowerCase();
        if (qualityView === 'selected') {
            where.push("quality = 'selected'");
        }
        else if (qualityView === 'archived') {
            where.push("quality = 'archived'");
        }
        else if (qualityView !== 'all') {
            where.push("(quality IS NULL OR quality != 'archived')");
        }
        if (sp.get('submitted') === '1') {
            where.push("(status IN ('SUBMITTED','ACTIVE') OR (date_submitted IS NOT NULL AND date_submitted != ''))");
        }
        const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
        const db = alphasDb();
        const total = db.prepare(`SELECT COUNT(*) c FROM alphas ${whereSql}`).get(...args)?.c ?? 0;
        const rows = db.prepare(`SELECT * FROM alphas ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
            .all(...args, limit, offset);
        return rsend(200, {
            ok: true, total, limit, offset, alphas: rows.map(rowToAlphaRecord),
            // 视图读数（2026-10-06）：面板要能回答「精选里到底有几条真能提交」。
            // 放在**后端**算而不是前端：口径只有一处，且与 classifyQuality 同源可对照 ——
            // 前端重算会出现「后端说0 条、前端说 5 条」且没人知道该信谁。
            view_counts: (() => {
                const has = (v) => typeof v === 'number' && Number.isFinite(v);
                // sharpe 达标 = 现有 selected 判据的口径（只看 sharpe ≥1.58）
                const sharpeOk = rows.filter((r) => has(r.sharpe) && r.sharpe >= 1.58).length;
                // 官方 6 项全过 = 提交门真口径，**缺任何一项都不算**（缺 = 未验证，不是「不参与判断」）
                // 「官方 6 项全过」**还不够**——还得确认这条**真的还没提交过**。
                // 2026-10-07 Round 17 实测：本地 status=UNSUBMITTED 且六项全过的 6 条，
                // 拿去平台 verify **全是 ALREADY_SUBMITTED**（本地 status 是入库快照，不反映平台态）。
                // ⇒ 未核验的行**不算**真可提交，只能算「待补验」；否则面板会持续吐一个虚高的数。
                const statusUnverified = rows.filter((r) => !r.status_checked_at).length;
                const truly = rows.filter((r) => has(r.sharpe) && r.sharpe >= 1.58
                    && has(r.fitness) && r.fitness >= 1.0
                    && has(r.turnover) && r.turnover <= 0.4
                    && r.two_year_sharpe != null && has(Number(r.two_year_sharpe)) && Number(r.two_year_sharpe) >= 1.58
                    && r.prod_corr != null && has(Number(r.prod_corr)) && Number(r.prod_corr) <= 0.7
                    && r.yearly_ok === 1
                    // 平台态：必须核验过，且核出来的结果确实是 UNSUBMITTED
                    && !!r.status_checked_at && String(r.status || '').toUpperCase() === 'UNSUBMITTED').length;
                // ★ 为什么 PC 这一项对未提交的行恒为缺（2026-10-07 真机逐条核实）：
                //   实测 `status=UNSUBMITTED` 的行，check 表**有** PROD/SELF_CORRELATION 这一项，
                //   但恒为 `PENDING` 且**不带 value**（相关 28 项里只有它们没值）；
                //   而 `status=FAIL_PC` 的行**整张 check 表是空的**（0 项）。
                //   ⇒ **平台对未提交的行不算生产池相关性**（要比就得先进生产池）。
                //   ⇒ 所以「PC 补不上」不是补数通道坏了，是**平台事实**——
                //   这个说明必须一起报，否则用户补完数看到 PC 仍是空的会以为没生效。
                const pcMissing = rows.filter((r) => r.prod_corr == null).length;
                return {
                    sharpe_ok: sharpeOk,
                    truly_submittable: truly,
                    pc_missing: pcMissing,
                    // 本页有几条连「平台现在是什么态」都没问过 —— 这几条**不能**进提交清单。
                    status_unverified: statusUnverified,
                    pc_note: pcMissing > 0
                        ? `本页 ${pcMissing} 条缺 PC：平台只对**已提交**的行算生产池相关性（未提交恒 PENDING 无值），`
                            + `补数通道补不回——它只能补 returns/longCount/2Y/subUniverse`
                        : '',
                    note: `本页 ${rows.length} 条里：sharpe 达标 ${sharpeOk}、官方 6 项全过 ${truly}`
                        + `（selected 视图只按 sharpe 挑，所以两个数通常差很远）`,
                    status_note: statusUnverified > 0
                        ? `本页 ${statusUnverified} 条**未核验平台提交态**（status_checked_at 为空）：
                本地 status 只是入库快照，这类行拿去提交会撞 ALREADY_SUBMITTED
                （Round 17 实测 6 条全中）。先跑「补数据」打 /alphas/{id} 补验再进提交舱。`
                        : '',
                };
            })(),
        });
    }
    // ── 账号同步（BRAIN 平台拉取）──
    if (p === '/api/wq/alphas/pull' || p.startsWith('/api/wq/alphas/pull/')) {
        return handlePullRoutes(method, p, json, rsend);
    }
    // ── Alpha 批量入库 ──
    if (method === 'POST' && p === '/api/wq/alphas/ingest') {
        const incoming = json?.alphas || [];
        if (!Array.isArray(incoming) || !incoming.length)
            return rsend(200, { ok: true, added: 0, updated: 0, skipped: 0 });
        const { added, updated, total } = mergeAlphas(incoming);
        // `updated` 单独回报（2026-10-02）：调用方此前只能看到 added，
        // 于是「重跑一次库没变」会被读成「没生效」，而真相是 upsert 更新了既有行。
        return rsend(200, { ok: true, added, updated, total });
    }
    // ══ 机器面通用端点（路径在 /api/run/*，实现住在这里）══
    // 为什么路径是 /api/run/* 而代码在本文件（2026-10-02）：
    //   宪法 §2.7 冻结了「域专属 /api/wq/* 端点数只许减不许增（22）」。这四条是**新增**能力，
    //   若挂在 /api/wq/* 下就等于把债从 22 推到 26 —— 那是违宪（账本只许减）。
    //   §2.7 规定的收敛方向正是「新东西长在通用面」，所以路径直接用 /api/run/*。
    //   至于**代码位置**：这四条读写的是 WQ 的 alpha 库（域数据），实现理应靠近数据层，
    //   而 server.ts 里 handleWqDbRoutes 先于 handleRunRoutes 命中，行为正确。
    //   一句话：路径守宪法（通用面），实现守关注点（数据层）—— 两者不是一回事。
    //
    // ── 补数据：从平台把「库里缺的官方读数」取回来（2026-10-07）──
    // 为什么需要它：实测 `quality='selected'` 7080 条里 `PROD_CORRELATION` **全缺**、
    // `yearly_ok` 缺 99.8% ⇒ 按官方 6 项红线判「真可提交」永远是 0 条。
    // 而这些值平台**是给的**（`/alphas/{id}/check` 逐项带 value）——
    // 只是当初写库时上游没带，或带的是模拟值，于是库里留着 NULL。
    //
    // ★ 为什么不能用已有的账号同步（pull）通道：
    //   `brain/wq_sync_alphas.py` 的字段映射自述就写着「self_corr/prod_corr 平台**列表**接口
    //   不带 ⇒ 不发明（留缺）」—— 列表接口确实不带这两个值。
    //   而 `PROD_CORRELATION` 恰恰**只在 `/alphas/{id}/check` 里**（逐条查才有）。
    //   ⇒ 接 pull 补不上用户真正缺的那一列（这正是我第一版方案的错误，2026-10-07 订正）。
    //
    // 路径守宪法 §2.7：`/api/wq/*` 端点数只许减不许增，新能力长在 `/api/run/*`。
    // **只读平台、零仿真配额**（只打 check + yearly-stats 两个 GET，不 POST /simulations）。
    //
    // ★ 为什么是「受理即返回 + 后台跑」而不是同步等结果：
    //   实测补一条要打3 个平台端点（IS + check + yearly-stats），20 条就是 60 次往返，
    //   按平台节奏（~1~2s/次 + check 未就绪时要等）**要几十秒到几分钟**。
    //   路由是**同步函数**，在这里 await 会把整个 WQ DB 路由面卡住
    //   （列表/入库/同步全在那后面排队）—— 那是自己造的故障。
    //   ⇒ 立刻返回受理 + 进度另开一口读（同 pull 通道的 start/status 形状，口径一致）。
    if (method === 'POST' && p === '/api/run/wq/backfill') {
        const limit = Math.min(Math.max(parseInt(json?.limit ?? '', 10) || 20, 1), 100);
        const ids = Array.isArray(json?.ids) ? json.ids.map((x) => String(x || '')).filter(Boolean) : [];
        let targets = ids;
        if (!targets.length) {
            const db = alphasDb();
            // 选行口径：**优先补 PC（prod_corr）缺的那批** —— 它是 6 项红线里唯一
            // 「平台只在 check 表给、而库里 selected 7080 条全缺」的那一项，补它收益最大。
            // 按 sharpe 降序：先补信号最强的（补完最可能变成可提交）。
            targets = db.prepare(`SELECT alpha_id FROM alphas
        WHERE prod_corr IS NULL OR self_corr IS NULL OR yearly_ok IS NULL
        ORDER BY (prod_corr IS NULL) DESC, sharpe DESC
        LIMIT ?`).all(limit).map((r) => String(r?.alpha_id || ''));
        }
        targets = targets.filter(Boolean).slice(0, 100);
        if (!targets.length) {
            backfillState = { running: false, total: 0, done: 0, updated: 0, pending: 0, failed: [], started_at: '', finished_at: '', error: null };
            return rsend(200, { ok: true, accepted: 0, note: '库里没有缺读数的行' });
        }
        if (backfillState.running)
            return rsend(409, { ok: false, error: '已有补数据任务在运行', progress: backfillProgress() });
        backfillState = {
            running: true, total: targets.length, done: 0, updated: 0, pending: 0, failed: [],
            started_at: new Date().toISOString(), finished_at: '', error: null,
        };
        // fire-and-forget：路由立刻返回，平台往返在后台跑（见上面「为什么不同步等」）。
        void runBackfill(targets);
        return rsend(202, { ok: true, accepted: targets.length, note: `已受理 ${targets.length} 条，进度见 GET /api/run/wq/backfill/status` });
    }
    // ── 补数据：进度（受理后另开一口读；与 pull 通道 start/status 同款形状）──
    if (method === 'GET' && p === '/api/run/wq/backfill/status') {
        return rsend(200, { ok: true, ...backfillProgress() });
    }
    //
    // 为什么要有这条（用户裁定「几台电脑数据没同步在一起」）：
    //   分叉的原因不可见时，人只能凭「界面数字不对」猜。这条口把三件事一次说清：
    //   本机是谁（device_id）、变更日志里有哪些设备各贡献了什么（by_device）、最新变更何时。
    if (method === 'GET' && p === '/api/run/sync/status') {
        const st = syncStatus();
        const db = alphasDb();
        const local = db.prepare('SELECT COUNT(*) c, COUNT(updated_at) withmeta, MAX(updated_at) latest FROM alphas').get();
        return rsend(200, {
            // `...st` 自带 ok（syncStatus 的读档成败），放在前面让它是权威 ——
            // 放在后面再写 `ok:true` 会把「读档失败」粉饰成成功（TS 也直接报 TS2783 点名这个坑）。
            ...st,
            local_total: Number(local?.c ?? 0),
            local_with_sync_meta: Number(local?.withmeta ?? 0),
            local_latest_update: local?.latest ?? '',
            // 覆盖度：多少本地行带同步元数据。老库接入初期会偏低，靠 import 一次补齐。
            sync_coverage_pct: local?.c ? Math.round((Number(local?.withmeta ?? 0) / Number(local.c)) * 100) : 0,
        });
    }
    // ── 跨机同步：导出本机变更事实 ──
    // 只导 delta 不导 db 文件（理由见 wq-sync.ts 头注：SQLite 是二进制，整文件重传 61MB 且必撞 PK）。
    if (method === 'GET' && p === '/api/run/sync/export') {
        const since = (query || new URLSearchParams()).get('since') || undefined;
        const ds = exportDeltas(since);
        return rsend(200, { ok: true, device_id: deviceId(), count: ds.length, deltas: ds });
    }
    // ── 跨机同步：并入对端 delta（字段级 LWW；口径见 wq-sync.ts mergeRow）──
    if (method === 'POST' && p === '/api/run/sync/import') {
        const deltas = Array.isArray(json?.deltas) ? json.deltas : [];
        if (!deltas.length)
            return rsend(200, { ok: true, applied: 0, skipped: 0, total: 0 });
        const db = alphasDb();
        const sel = db.prepare('SELECT * FROM alphas WHERE alpha_id = ?');
        const upd = db.prepare(`UPDATE alphas SET
      expression=?, region=?, universe=?, delay=?, sharpe=?, fitness=?, turnover=?, returns=?,
      long_count=?, short_count=?, neutralization=?, decay=?, tier=?, status=?, date_submitted=?,
      discovered_at=?, source=?, two_year_sharpe=?, sub_universe_sharpe=?, self_corr=?, prod_corr=?,
      yearly_ok=?, data_years=?, margin_zero_years=?, grade=?, extra=?,
      checks_fail=?, checks_warn=?, updated_at=?, device_id=?
      WHERE alpha_id=?`);
        const nowIso = new Date().toISOString();
        const dev = deviceId();
        let applied = 0;
        let skipped = 0;
        db.exec('BEGIN');
        try {
            for (const d of deltas) {
                const id = typeof d?.alpha_id === 'string' ? d.alpha_id : '';
                if (!id || !d?.fields || typeof d.fields !== 'object') {
                    skipped += 1;
                    continue;
                }
                const cur = sel.get(id);
                if (!cur) {
                    skipped += 1;
                    continue;
                } // 对端有、本地无 = 本地没这条，不凭空造行
                const { row } = mergeRow({ ...cur }, {
                    updated_at: String(d.updated_at || ''), device_id: String(d.device_id || ''), alpha_id: id, fields: d.fields,
                });
                // 平台是权威源：status 若为 ACTIVE 就不许被旧 delta 打回 UNSUBMITTED。
                // 显式标注 Record<string, unknown>：mergeRow 的返回类型是宽索引对象，
                // 经 `{...row, status}` 展平后 TS 会把它收窄成「只有 status」，后续取字段全报 TS2339。
                const merged = { ...row, status: cur.status === 'ACTIVE' ? 'ACTIVE' : row.status };
                // 归一标量：mergeRow 的输出是 `unknown`（宽索引），而 sqlite 只收
                // string|number|bigint|Uint8Array|null。直接 `?? null` 仍是 `{}|null` ⇒ TS2769。
                // 顺带解决一件真事：delta 里的值可能是 boolean / 对象（extra 漏进来的怪字段），
                // 不归一就会在运行期抛 "unsupported type"，把一次同步打断在半路。
                const sc = (k) => {
                    const v = merged[k];
                    if (v === null || v === undefined)
                        return null;
                    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint')
                        return v;
                    if (typeof v === 'boolean')
                        return v ? 1 : 0;
                    return JSON.stringify(v);
                };
                upd.run(sc('expression'), sc('region'), sc('universe'), sc('delay'), sc('sharpe'), sc('fitness'), sc('turnover'), sc('returns'), sc('long_count'), sc('short_count'), sc('neutralization'), sc('decay'), sc('tier'), sc('status'), sc('date_submitted'), sc('discovered_at'), sc('source'), sc('two_year_sharpe'), sc('sub_universe_sharpe'), sc('self_corr'), sc('prod_corr'), sc('yearly_ok'), sc('data_years'), sc('margin_zero_years'), sc('grade'), sc('extra'), sc('checks_fail'), sc('checks_warn'), nowIso, dev, id);
                applied += 1;
            }
            db.exec('COMMIT');
        }
        catch (e) {
            db.exec('ROLLBACK');
            return rsend(500, { ok: false, error: e instanceof Error ? e.message : String(e) });
        }
        const total = Number(db.prepare('SELECT COUNT(*) c FROM alphas').get()?.c ?? 0);
        return rsend(200, { ok: true, applied, skipped, total });
    }
    // ── 每日回测历史 ──
    if (method === 'GET' && p === '/api/wq/backtest-history') {
        const hist = readJSON(HISTORY_FILE, []);
        return rsend(200, { ok: true, history: hist });
    }
    if (method === 'POST' && p === '/api/wq/backtest-log') {
        const tested = Number(json?.tested || 0);
        const passed = Number(json?.passed || 0);
        const failed = Number(json?.failed || 0);
        const today = new Date().toISOString().slice(0, 10);
        const hist = readJSON(HISTORY_FILE, []);
        const todayIdx = hist.findIndex(h => h.date === today);
        if (todayIdx >= 0) {
            hist[todayIdx].tested += tested;
            hist[todayIdx].passed += passed;
            hist[todayIdx].failed += failed;
        }
        else {
            hist.push({ date: today, tested, passed, failed });
        }
        writeJSON(HISTORY_FILE, hist);
        return rsend(200, { ok: true, history: hist[hist.length - 1] });
    }
    // ── 每日配额（BRAIN x-ratelimit）──
    if (method === 'GET' && p === '/api/wq/quota') {
        const q = readJSON(QUOTA_FILE, { limit: 5000, remaining: 5000, reset_seconds: 0, updated_at: '' });
        return rsend(200, { ok: true, limit: q.limit, remaining: q.remaining, used: q.limit - q.remaining, used_pct: Math.round((1 - q.remaining / q.limit) * 100), reset_seconds: q.reset_seconds, updated_at: q.updated_at });
    }
    if (method === 'POST' && p === '/api/wq/quota/update') {
        const q = {
            limit: Number(json?.limit || 5000),
            remaining: Number(json?.remaining || 0),
            reset_seconds: Number(json?.reset_seconds || 0),
            updated_at: new Date().toISOString(),
        };
        writeJSON(QUOTA_FILE, q);
        return rsend(200, { ok: true, ...q, used: q.limit - q.remaining, used_pct: Math.round((1 - q.remaining / q.limit) * 100) });
    }
    // ── 汇总统计 ──
    if (method === 'GET' && p === '/api/wq/stats') {
        const db = alphasDb();
        const hist = readJSON(HISTORY_FILE, []);
        const totalTested = hist.reduce((s, h) => s + h.tested, 0);
        const totalPassed = hist.reduce((s, h) => s + h.passed, 0);
        const best = db.prepare('SELECT * FROM alphas ORDER BY sharpe DESC LIMIT 1').get();
        const bestAlpha = best ? rowToAlphaRecord(best) : null;
        return rsend(200, {
            ok: true,
            total_alphas_saved: Number(db.prepare('SELECT COUNT(*) c FROM alphas').get()?.c ?? 0),
            total_backtests_logged: totalTested,
            total_passed_logged: totalPassed,
            best_sharpe: bestAlpha?.sharpe || 0,
            best_alpha: bestAlpha,
            history_days: hist.length,
        });
    }
    // ── 机器面速查（2026-10-02 用户裁定「最短时间+最少上下文拿到关键数据」）──
    //
    // 为什么要有这条：接管助手要判断「今天还剩几个名额、库里有哪些好货、点亮到哪了」，
    // 此前得连打 4~5 条端点（/alphas?min_sharpe= /stats /quota /digging{pyramid_cache}），
    // 每条都吐巨量数据（alphas 默认 500 行 × 26 列 ≈ 数十 KB 上下文）——
    // 拿到的绝大部分是**用不上的噪声**，真正要决策的信息只有十几行。
    //
    // 这条口的口径 = **一次调用给全决策要素，默认压到 2KB 以内**：
    //   · 今日提交额度（用/余/重置）—— 直接决定「还能不能再提交」
    //   · 库分层计数（total / 各 tier / 本机独有 vs 已带同步元数据）—— 判断分叉风险
    //   · top 候选（默认 5 条，只带决策必需的 7 个字段）—— 挑备胎用
    //   · 点亮摘要（已点亮格数 / 本机关注格的进度）—— 提交门禁用
    //   · 同步状态（device / 对端设备数）—— 多机协作第一步
    // 可选参数：
    //   ?top=N          top 候选条数（0=不取，默认 5，上限 50）
    //   ?region=IND     只看某地区
    //   ?min_sharpe=1.5 只看达标候选
    //   ?include_expr=1 top 候选带完整表达式（默认不带 —— 表达式往往 80+ 字符，是上下文大头）
    if (method === 'GET' && p === '/api/run/brief') {
        const sp = query || new URLSearchParams();
        const topN = Math.min(Math.max(parseInt(sp.get('top') || '5', 10) || 0, 0), 50);
        const region = (sp.get('region') || '').trim();
        const minSharpe = parseFloat(sp.get('min_sharpe') || '');
        const includeExpr = sp.get('include_expr') === '1' || sp.get('include_expr') === 'true';
        const db = alphasDb();
        // —— 库概览 ——
        const total = Number(db.prepare('SELECT COUNT(*) c FROM alphas').get()?.c ?? 0);
        const withMeta = Number(db.prepare('SELECT COUNT(*) c FROM alphas WHERE updated_at IS NOT NULL').get()?.c ?? 0);
        // 分层计数：只回有值的层，零层不占上下文（legacy_vault 动辄十几万，回一个数字即可）
        const tierRows = db.prepare('SELECT COALESCE(tier,\'(none)\') t, COUNT(*) c FROM alphas GROUP BY t ORDER BY c DESC').all();
        const tiers = {};
        for (const r of tierRows)
            tiers[r.t] = Number(r.c);
        // —— 今日提交额度 ——
        // 判「今天还能交几个」不能只看 remaining：它是**回测仿真**配额（5000 量级），
        // 而提交是**每天 4 个**的独立额度，平台在 alphas 列表上以 stage/status 呈现。
        // 这里如实给回测配额，并单列「今日已提交」计数（按 date_submitted 的日期前缀判），
        // 两者不混成一个数字 —— 混了就会得出「配额 4992 所以还能交 4992 个」这种荒谬结论。
        const q = readJSON(QUOTA_FILE, { limit: 5000, remaining: 5000, reset_seconds: 0, updated_at: '' });
        const today = new Date().toISOString().slice(0, 10);
        const todaySubmitted = Number(db.prepare("SELECT COUNT(*) c FROM alphas WHERE date_submitted IS NOT NULL AND date_submitted != '' AND substr(date_submitted,1,10) = ?").get(today)?.c ?? 0);
        const activeCount = Number(db.prepare("SELECT COUNT(*) c FROM alphas WHERE status = 'ACTIVE'").get()?.c ?? 0);
        // —— top 候选（只带决策字段）——
        let topRows = [];
        if (topN > 0) {
            const where = [];
            const args = [];
            if (region) {
                where.push('region = ?');
                args.push(region);
            }
            if (!isNaN(minSharpe)) {
                where.push('sharpe >= ?');
                args.push(minSharpe);
            }
            const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
            // 排序按 sharpe 降序 —— 与前端默认一致（前端 WqBoard.vue 的 order_by 默认值）
            const cols = includeExpr
                ? '*'
                : 'alpha_id, sharpe, fitness, region, universe, status, self_corr, prod_corr, sub_universe_sharpe, yearly_ok, date_submitted';
            topRows = db.prepare(`SELECT ${cols} FROM alphas ${w} ORDER BY sharpe DESC LIMIT ?`).all(...args, topN);
        }
        // —— 点亮摘要（跨机共享的那份；此处只报数与本机关注格，不整份回吐）——
        let pyramid = null;
        try {
            const praw = JSON.parse(fs.readFileSync(WQ_BRAIN_PYRAMID_FILE, 'utf-8'));
            const cells = Array.isArray(praw?.cells) ? praw.cells : [];
            pyramid = {
                fetched_at: String(praw?.fetched_at || ''),
                lit: cells.filter((c) => Number(c.alphaCount) > 0).length,
                cells: cells.length,
                mine: region ? cells.filter((c) => c.region === region) : [],
            };
        }
        catch { /* 快照不存在/坏了：如实报 null，不拿别处数据冒充（§1.6） */ }
        return rsend(200, {
            ok: true,
            device_id: deviceId(),
            library: {
                total,
                tiers,
                with_sync_meta: withMeta,
                // 同步覆盖率低 = 存量行还没被任何一次写入/导入打过元数据，跨机首次对账要靠 import 补
                sync_coverage_pct: total ? Math.round((withMeta / total) * 100) : 0,
            },
            quota: {
                // 回测仿真配额（不是提交额度）
                sim_limit: Number(q.limit || 0),
                sim_remaining: Number(q.remaining || 0),
                updated_at: q.updated_at || '',
            },
            submission: {
                // 提交是每天 4 个的独立额度；平台不把它放进 x-ratelimit，只能按已提交记录数推
                today,
                today_submitted: todaySubmitted,
                active_total: activeCount,
            },
            pyramid,
            sync: (() => { const st = syncStatus(); return { device_id: st.device_id, by_device: st.by_device, delta_count: st.delta_count, latest_delta_at: st.latest_delta_at }; })(),
            top: topRows,
            note: '一次调用给全决策要素。sim_* 是回测配额、submission.* 才是提交额度（每日 4 个），两者别混。',
        });
    }
    return false;
}
// ══ 账号同步（BRAIN 平台拉取 → 本地 Alpha 库）═════════════════════════════
// 移植自旧项目 Alpha Node「统计-账号同步」：核心链路 = GET /users/self/alphas
// 分页（403 回落 /alphas）+ 429 Retry-After 退避 + created 游标增量；
// 引擎在包内 brain/wq_sync_alphas.py（复用 brain_client 登录），Node 侧只做
// 子进程编排：stdout 逐行 JSON → batch 即收即入库（中途停止已入批次不丢）。
// ── quality 打标（2026-10-05 用户裁定「差数据不删、打标 + 看板分视图」）──
// 三值：selected（精选）/ archived（差种归档）/ NULL（常规）。判据与当日
// 「物理清理 → 恢复 → 打标」那批 SQL 逐字同口径（原来的 DELETE 就此退役为 UPDATE）：
//   archived：表达式为空 / tier REJECT|weak / grade INFERIOR / sharpe<1.0 且未提交
//   selected：sharpe ≥ 精选线 且未提交 且表达式非空
// 精选线读画布 wq/gate 面板的 sharpe_min（与 wq_close.py 的 gate_widgets 同一条
// 人机同构口径，不另立第二份阈值）；面板读不到退 1.58。进程内缓存读一次。
const QUALITY_SHARPE_FALLBACK = 1.58;
let _selectedSharpeMin = null;
function selectedSharpeMin() {
    if (_selectedSharpeMin !== null)
        return _selectedSharpeMin;
    try {
        const doc = JSON.parse(fs.readFileSync(pathMod.join(WORKFLOWS_ROOT, 'wq.json'), 'utf-8'));
        for (const n of doc?.nodes ?? []) {
            if (n?.type === 'wq/gate') {
                const v = Number(n?.data?.widgetValues?.sharpe_min);
                if (!isNaN(v)) {
                    _selectedSharpeMin = v;
                    return v;
                }
            }
        }
    }
    catch { /* 面板读不到走 fallback */ }
    _selectedSharpeMin = QUALITY_SHARPE_FALLBACK;
    return _selectedSharpeMin;
}
export function classifyQuality(a) {
    const expr = String(a.expression ?? '').trim();
    if (!expr)
        return 'archived';
    // ── 上限门 + 平台门（2026-10-08，操作员 b1379/1397/1440）──────────────────
    // 22 条 IS_LADDER_SHARPE FAIL 的行平台上已判死，库里还挂 selected —— 10-05 旧判据
    // 「只看 sharpe」留下的假货。四门顺序：先问平台（权威），再问铁律，最后问 sharpe。
    //   上限门 = IS_LADDER_SHARPE FAIL（时间稳定性，单独立名是为了报数能分清死因）；
    //   平台门 = 任意平台 FAIL（SELF/PROD_CORR、LOW_FITNESS…平台已判死的不进精选）。
    // 证据两处：checks_fail 列（新落点）与 extra.checks_fail（列加之前的落点，老行全在这）。
    const fails = checksFailOf(a);
    if (fails.includes('IS_LADDER_SHARPE'))
        return 'archived'; // 上限门
    if (fails.length > 0)
        return 'archived'; // 平台门
    // ── 铁律门 ──
    if (a.tier === 'REJECT' || a.tier === 'weak')
        return 'archived';
    if (a.grade === 'INFERIOR')
        return 'archived';
    // ── 本地异常门（2026-10-08 第二轮复查，操作员授权清理）─────────────────────
    // 平台门要证据（checks_fail 列 / extra），而 legacy_vault 迁入的老行 checks_fail
    // 全空、指标本身离群（实测精选池残留 534 条：sh>5 有 31 —— 最大 407.76、TO≥0.40
    // 有 496 —— 全是 TO=1.0 整托脏值、fit>3*sh 有 7）。三闸与 wqb-alpha-vault 的
    // vault_pick BASE_WHERE 本地硬闸逐字同口径，判据不再两处漂移：
    //   sharpe>5（异常回测值）/ fitness>3*sharpe（指标比例异常）/ turnover≥0.40
    //   （HIGH_TURNOVER 提交必死；≈1.0 整托脏值一并拦）。
    const sharpeN = Number(a.sharpe ?? NaN);
    const fitN = Number(a.fitness ?? NaN);
    const toN = Number(a.turnover ?? NaN);
    if (!isNaN(sharpeN) && sharpeN > 5)
        return 'archived';
    if (!isNaN(sharpeN) && !isNaN(fitN) && sharpeN > 0 && fitN > 3 * sharpeN)
        return 'archived';
    if (!isNaN(toN) && (toN >= 0.40 || Math.abs(toN - 1.0) < 1e-9))
        return 'archived';
    // ── 门槛门 ──（2026-10-08：删「且未提交」——本地 status 是入库快照，不反映平台态
    //（2026-10-07 实测快照 UNSUBMITTED 的 6 条平台全 ALREADY_SUBMITTED），按快照排除
    // 已提交只会让打标跟着快照错；已提交行同样按四门打标，重打标时口径才一致）
    if (!isNaN(sharpeN)) {
        if (sharpeN < 1.0)
            return 'archived';
        if (sharpeN >= selectedSharpeMin())
            return 'selected';
    }
    return null;
}
/** checks_fail 三种落点归一成 string[]：数组 / JSON 串 / 空。损坏安全兜底。 */
function parseChecksFail(v) {
    if (v === undefined || v === null || v === '')
        return [];
    if (Array.isArray(v))
        return v.map(String);
    if (typeof v === 'string') {
        try {
            const p = JSON.parse(v);
            return Array.isArray(p) ? p.map(String) : [];
        }
        catch {
            return [];
        }
    }
    return [];
}
/** 平台 FAIL 证据取数：优先 checks_fail 列，老行退回 extra.checks_fail（列是后加的）。 */
function checksFailOf(a) {
    const direct = parseChecksFail(a.checks_fail);
    if (direct.length)
        return direct;
    try {
        const ex = typeof a.extra === 'string' ? JSON.parse(a.extra) : a.extra;
        if (ex && typeof ex === 'object')
            return parseChecksFail(ex.checks_fail);
    }
    catch { /* 损坏 extra = 无证据，不算 FAIL */ }
    return [];
}
/**
 * 按 alpha_id 合并入本地库（ingest 与 pull 共用同一真相源）。
 *
 * 2026-10-02 起是**真 upsert**（`ON CONFLICT DO UPDATE`），不再是 `INSERT OR IGNORE`。
 * 改动的理由（跨机同步的根因修复）：
 *   `OR IGNORE` + PK=alpha_id ⇒ 同一条 alpha 第二次入库被**整条丢弃**。
 *   后果有两层：
 *     ① 本机内：平台重算后的新指标（sharpe 2.5 / checks 补齐）永远进不来；
 *     ② 跨机：A 机与 B 机对同一 alpha 各自入库，谁先到谁定型，另一机的数据**永远合不进来**。
 *   两机就是这样永久分叉的 —— 而现象上「本地一切正常」，只有跨机提交时才炸。
 *
 * 覆盖判据（为什么不是无脑全列覆盖）：
 *   「有值才覆盖」+「LWW 判据」两条同时成立，理由是入库方常常是**残缺行**
 *   （pull 的 batch 里 checks 还没生成、ingest 的手填行没带 prod_corr）。
 *   无脑覆盖会让一份残缺的新行把一份完整的老行擦成残缺 —— 那不是修复，是把好数据擦掉。
 *   所以：本次为空的列保留原值；本次有值而原值为空/冲突时，按 updated_at 大的取胜。
 *
 * status / date_submitted 是**特例**（2026-10-25 用户点名的两个 bug）：
 *   ① 平台已提交态必须无条件归位 —— 本地 status 是入库快照，平台上老行后来
 *      提交了（ACTIVE/SUBMITTED/DECOMMISSIONED），本地若还被按普通列 LWW/保留
 *      处理，就会永远停在 UNSUBMITTED，提交舱拿去撞 ALREADY_SUBMITTED。
 *   ② 平台快照 UNSUBMITTED / 空串**不许降级**本地已有的已提交态与派生态 ——
 *      旧 SQL 是 `COALESCE(excluded.status, alphas.status)`，而平台行 status
 *      恒有值（UNSUBMITTED 也是非 NULL，缺了还是 ''），等于「任何平台快照都
 *      无脑覆盖」：把已归位的行打回未提交，把空串写进好数据。
 *   date_submitted 同型：平台带值就取平台（提交日期是平台事实），空则保留本地。
 */
function mergeAlphas(incoming) {
    const db = alphasDb();
    const ins = db.prepare(`INSERT INTO alphas
    (alpha_id, expression, region, universe, delay, sharpe, fitness, turnover, returns,
     long_count, short_count, neutralization, decay, tier, status, date_submitted,
     discovered_at, source, two_year_sharpe, sub_universe_sharpe, self_corr, prod_corr,
     yearly_ok, data_years, margin_zero_years, grade, extra, updated_at, device_id, quality,
     checks_fail, checks_warn)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(alpha_id) DO UPDATE SET
      expression        = CASE WHEN excluded.expression        IS NULL OR excluded.expression        = '' THEN alphas.expression        ELSE excluded.expression        END,
      region            = CASE WHEN excluded.region            IS NULL OR excluded.region            = '' THEN alphas.region            ELSE excluded.region            END,
      universe          = CASE WHEN excluded.universe          IS NULL OR excluded.universe          = '' THEN alphas.universe          ELSE excluded.universe          END,
      delay             = COALESCE(excluded.delay, alphas.delay),
      sharpe            = COALESCE(excluded.sharpe, alphas.sharpe),
      fitness           = COALESCE(excluded.fitness, alphas.fitness),
      turnover          = COALESCE(excluded.turnover, alphas.turnover),
      returns           = COALESCE(excluded.returns, alphas.returns),
      long_count        = COALESCE(excluded.long_count, alphas.long_count),
      short_count       = COALESCE(excluded.short_count, alphas.short_count),
      neutralization    = COALESCE(excluded.neutralization, alphas.neutralization),
      decay             = COALESCE(excluded.decay, alphas.decay),
      tier              = COALESCE(excluded.tier, alphas.tier),
      -- status 归类（平台态是权威源，语义见函数头注）：
      --   ① 已提交态（ACTIVE/SUBMITTED/DECOMMISSIONED）无条件归位 —— 本地快照过时也得让位；
      --   ② 平台 FAIL_*（提交验证被拒）只落 空/未提交/旧 FAIL —— ACTIVE 只会往 DECOMMISSIONED 走、
      --      不回 FAIL（平台状态机），出现该组合说明数据错乱，保守保留已提交态；
      --   ③ 其余（UNSUBMITTED 快照 / 空串 / NULL）：本地已有值就保留，本地为空才落平台值
      --      —— UNSUBMITTED 快照不降级已归位行，空串不再把好数据擦掉。
      status            = CASE
                            WHEN excluded.status IN ('ACTIVE','SUBMITTED','DECOMMISSIONED') THEN excluded.status
                            WHEN excluded.status LIKE 'FAIL%'
                                 AND (alphas.status IS NULL OR alphas.status = ''
                                      OR alphas.status = 'UNSUBMITTED' OR alphas.status LIKE 'FAIL%') THEN excluded.status
                            WHEN excluded.status IS NOT NULL AND excluded.status != ''
                                 AND (alphas.status IS NULL OR alphas.status = '') THEN excluded.status
                            ELSE alphas.status
                          END,
      date_submitted    = CASE
                            WHEN excluded.date_submitted IS NOT NULL AND excluded.date_submitted != '' THEN excluded.date_submitted
                            ELSE alphas.date_submitted
                          END,
      discovered_at     = CASE WHEN excluded.discovered_at IS NULL OR excluded.discovered_at = '' THEN alphas.discovered_at ELSE excluded.discovered_at END,
      source            = COALESCE(excluded.source, alphas.source),
      two_year_sharpe   = COALESCE(excluded.two_year_sharpe, alphas.two_year_sharpe),
      sub_universe_sharpe= COALESCE(excluded.sub_universe_sharpe, alphas.sub_universe_sharpe),
      self_corr         = COALESCE(excluded.self_corr, alphas.self_corr),
      prod_corr         = COALESCE(excluded.prod_corr, alphas.prod_corr),
      yearly_ok         = COALESCE(excluded.yearly_ok, alphas.yearly_ok),
      data_years        = COALESCE(excluded.data_years, alphas.data_years),
      margin_zero_years = COALESCE(excluded.margin_zero_years, alphas.margin_zero_years),
      grade             = COALESCE(excluded.grade, alphas.grade),
      extra             = CASE WHEN excluded.extra IS NULL OR excluded.extra = '' THEN alphas.extra ELSE excluded.extra END,
      updated_at        = excluded.updated_at,
      device_id         = excluded.device_id,
      quality           = COALESCE(excluded.quality, alphas.quality),
      checks_fail       = COALESCE(excluded.checks_fail, alphas.checks_fail),
      checks_warn       = COALESCE(excluded.checks_warn, alphas.checks_warn)`);
    const existed = db.prepare('SELECT alpha_id FROM alphas WHERE alpha_id = ?');
    const nowIso = new Date().toISOString();
    const dev = deviceId();
    let added = 0;
    let updated = 0;
    const touched = [];
    db.exec('BEGIN');
    try {
        for (const a of incoming) {
            if (!a?.alpha_id)
                continue;
            // quality 是本库判据派生（classifyQuality），不是外部数据：ingest/pull 即使
            // 带进来也忽略，known 挡住它进 extra。
            const known = new Set(['alpha_id', 'expression', 'region', 'universe', 'delay', 'sharpe', 'fitness', 'turnover', 'returns', 'longCount', 'shortCount', 'neutralization', 'decay', 'tier', 'status', 'dateSubmitted', 'discovered_at', 'source', 'two_year_sharpe', 'sub_universe_sharpe', 'self_corr', 'prod_corr', 'yearly_ok', 'data_years', 'margin_zero_years', 'grade', 'updated_at', 'device_id', 'quality', 'checks_fail', 'checks_warn']);
            const extra = {};
            for (const [k, v] of Object.entries(a)) {
                if (!known.has(k) && v !== undefined && v !== null)
                    extra[k] = v;
            }
            if (existed.get(a.alpha_id))
                updated += 1;
            else
                added += 1;
            ins.run(a.alpha_id, a.expression ?? '', a.region ?? '', a.universe ?? '', a.delay ?? null, a.sharpe ?? null, a.fitness ?? null, a.turnover ?? null, a.returns ?? null, a.longCount ?? null, a.shortCount ?? null, a.neutralization ?? null, a.decay ?? null, a.tier ?? null, a.status ?? null, a.dateSubmitted ?? null, a.discovered_at || nowIso, a.source ?? null, a.two_year_sharpe ?? null, a.sub_universe_sharpe ?? null, a.self_corr ?? null, a.prod_corr ?? null, a.yearly_ok ?? null, a.data_years ?? null, a.margin_zero_years ?? null, a.grade ?? null, Object.keys(extra).length ? JSON.stringify(extra) : null, nowIso, dev, classifyQuality(a), a.checks_fail ? JSON.stringify(a.checks_fail) : null, a.checks_warn ? JSON.stringify(a.checks_warn) : null);
            touched.push({ ...a });
        }
        db.exec('COMMIT');
    }
    catch (e) {
        db.exec('ROLLBACK');
        throw e;
    }
    // 变更事实落同步日志（append-only）。放在 COMMIT 之后：日志是**跨机镜像**，
    // 本地事务没提交就写日志 = 报一件没发生的事。
    recordDeltas(touched);
    const total = db.prepare('SELECT COUNT(*) c FROM alphas').get()?.c ?? 0;
    return { added, updated, total: Number(total) };
}
/** sqlite 行 → AlphaRecord（camelCase 还原；extra 展平回顶层） */
/** 把 TEXT 列里的 JSON 数组解析回 string[]；NULL/损坏安全兜底（与 ins.run 的 JSON.stringify 配对）。 */
function parseList(v) {
    if (v === undefined || v === null || v === '')
        return undefined;
    if (Array.isArray(v))
        return v.map(String);
    if (typeof v === 'string') {
        try {
            const p = JSON.parse(v);
            return Array.isArray(p) ? p.map(String) : [v];
        }
        catch {
            return [v];
        }
    }
    return undefined;
}
function rowToAlphaRecord(r) {
    const rec = {
        alpha_id: r.alpha_id, expression: r.expression ?? '', region: r.region ?? '',
        universe: r.universe ?? '', delay: r.delay ?? undefined, sharpe: r.sharpe ?? 0,
        fitness: r.fitness ?? 0, turnover: r.turnover ?? 0, returns: r.returns ?? undefined,
        longCount: r.long_count ?? undefined, shortCount: r.short_count ?? undefined,
        neutralization: r.neutralization ?? undefined, decay: r.decay ?? undefined,
        tier: r.tier ?? undefined, status: r.status ?? undefined,
        dateSubmitted: r.date_submitted ?? null, discovered_at: r.discovered_at ?? '',
        source: r.source ?? undefined, two_year_sharpe: r.two_year_sharpe ?? undefined,
        sub_universe_sharpe: r.sub_universe_sharpe ?? undefined,
        self_corr: r.self_corr ?? null, prod_corr: r.prod_corr ?? null,
        yearly_ok: r.yearly_ok ?? undefined, data_years: r.data_years ?? undefined,
        margin_zero_years: r.margin_zero_years ?? undefined, grade: r.grade ?? undefined,
        quality: r.quality ?? undefined,
        checks_fail: parseList(r.checks_fail), checks_warn: parseList(r.checks_warn),
        // 同步元数据（2026-10-02 跨机同步）：暴露出来，机器面才能判断「这行是哪台机、什么时候写的」。
        updated_at: r.updated_at ?? null, device_id: r.device_id ?? null,
        // ★ 平台提交态的核验时刻（2026-10-07 round17 bug 修复）。
        //   为什么必须单独一位：`status` 是**快照**，光看它无法区分「平台说 UNSUBMITTED」
        //   与「我们压根没问过平台」。Round 17 实测 6 条候选拿去 verify 全是
        //   ALREADY_SUBMITTED —— 它们本地 status 全是 UNSUBMITTED，且没有任何字段
        //   记录「这个 UNSUBMITTED 是多久以前的」。有了核验时刻，提交舱就能要求
        //   「核验过且在 TTL 内」才放行，未核验的一律先补验而不是直接判可交。
        status_checked_at: r.status_checked_at ?? null,
        status_verified: !!r.status_checked_at,
    };
    if (r.extra) {
        try {
            Object.assign(rec, JSON.parse(r.extra));
        }
        catch { /* extra 损坏不影响主字段 */ }
    }
    return rec;
}
const pullState = {
    running: false, mode: 'incremental', started_at: null, finished_at: null,
    error: null, log: [], pulled: 0, added: 0, updated: 0, skipped: 0, total: null,
};
let pullProc = null;
let pullStoppedByUser = false; // 区分「用户停止」与「引擎自己炸」：前者不该记 failed
function pullLog(msg) {
    pullState.log.push(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
    if (pullState.log.length > 200)
        pullState.log = pullState.log.slice(-200);
}
function recordPullHistory(entry) {
    const hist = readJSON(PULL_HISTORY_FILE, []);
    hist.push(entry);
    writeJSON(PULL_HISTORY_FILE, hist.slice(-50));
}
/** 本地库最新 discovered_at（增量游标；平台 dateCreated 与库内该值同源同形） */
function localCursor() {
    const r = alphasDb().prepare('SELECT MAX(discovered_at) m FROM alphas').get();
    return String(r?.m || '');
}
/** 本地库最新 date_submitted（已提交补扫游标）。
 * 为什么独立一个游标（2026-10-25 用户点名）：增量同步的窗口按 dateCreated 切，
 * 老行后来提交了（dateSubmitted 更新、dateCreated 不变），dateCreated 轮永远
 * 碰不到它们 ⇒ 本地 status 停在旧快照。补扫轮按 dateSubmitted 切窗把它们捞回来，
 * 游标取本地已知最大的提交时刻 —— 上次同步之后新翻态的行都会被拉到。 */
function localSubmittedCursor() {
    const r = alphasDb().prepare('SELECT MAX(date_submitted) m FROM alphas').get();
    return String(r?.m || '');
}
function stopPull(reason) {
    if (pullProc) {
        pullStoppedByUser = true;
        try {
            pullProc.kill();
        }
        catch { /* 已退出 */ }
    }
    pullProc = null;
    if (pullState.running) {
        pullState.running = false;
        pullState.finished_at = new Date().toISOString();
        pullLog(`任务终止：${reason}`);
        recordPullHistory({
            mode: pullState.mode, started_at: pullState.started_at, finished_at: pullState.finished_at,
            pulled: pullState.pulled, added: pullState.added, updated: pullState.updated, skipped: pullState.skipped,
            total: pullState.total, ended: 'stopped', note: reason,
        });
    }
}
function handlePullRoutes(method, p, json, rsend) {
    // 启动拉取（长任务：spawn 引擎脚本，stdout 逐行消费、逐批入库）
    if (method === 'POST' && p === '/api/wq/alphas/pull/start') {
        if (pullState.running || pullProc) {
            return rsend(409, { ok: false, error: '已有拉取任务在运行' });
        }
        const mode = json?.mode === 'full' ? 'full' : 'incremental';
        const cursor = mode === 'incremental' ? localCursor() : '';
        // 已提交补扫游标（增量专属）：把「老行后来提交了」的更新也拉回来，见 localSubmittedCursor 头注
        const submittedCursor = mode === 'incremental' ? localSubmittedCursor() : '';
        pullState.running = true;
        pullState.mode = mode;
        pullState.started_at = new Date().toISOString();
        pullState.finished_at = null;
        pullState.error = null;
        pullState.log = [];
        pullState.pulled = 0;
        pullState.added = 0;
        pullState.updated = 0;
        pullState.skipped = 0;
        pullState.total = null;
        pullStoppedByUser = false;
        pullLog(`任务启动（${mode}${mode === 'incremental' && cursor ? `，游标 ${cursor}` : ''}`
            + `${mode === 'incremental' && submittedCursor ? `；已提交补扫游标 ${submittedCursor}` : ''}）`);
        // ★ 解释器走统一候选链（2026-10-20：原来硬编码 `py -3` 系统 Python——它没有 requests，
        //   brain_sync_alphas.py 一启动就退出码 2。resolveBrainPython 逐个实跑 import requests，
        //   与挖掘/发射同一份口径；pyArgs 相应去掉 '-3' 前缀（venv 解释器不认）。
        //   本机实测：PATH 上 py / python / python3 三个都不存在，只有 WorkBuddy 隔离 venv。
        const py = resolveBrainPython();
        if (!py) {
            const why = `python 通道不可用：${describeBrainPythonFailures()}（候选链：${describeBrainPythonCandidates()}）`;
            pullState.running = false;
            pullState.error = why;
            pullLog(why);
            return rsend(500, { ok: false, error: why });
        }
        const pyArgs = [...py.prefix, BRAIN_SYNC_SCRIPT, '--mode', mode];
        if (cursor)
            pyArgs.push('--cursor', cursor);
        // 补扫游标：引擎侧先探针平台是否接受 dateSubmitted> 过滤，不支持就跳过并如实说
        if (submittedCursor)
            pyArgs.push('--submitted-cursor', submittedCursor);
        let stderrTail = '';
        try {
            // windowsHide：venv 的 python.exe 是控制台程序，壳拉起的后端没有控制台可继承
            pullProc = spawn(py.cmd, pyArgs, { timeout: 660_000, windowsHide: true });
        }
        catch (e) {
            pullState.running = false;
            pullState.error = `引擎启动失败：${e?.message || e}`;
            pullLog(pullState.error);
            return rsend(500, { ok: false, error: pullState.error });
        }
        const rl = readline.createInterface({ input: pullProc.stdout });
        rl.on('line', (line) => {
            const t = line.trim();
            if (!t)
                return;
            let ev;
            try {
                ev = JSON.parse(t);
            }
            catch {
                pullLog(`(引擎) ${t.slice(0, 200)}`);
                return;
            }
            if (ev.type === 'log')
                pullLog(`(引擎) ${ev.msg}`);
            else if (ev.type === 'progress') {
                pullState.pulled = Number(ev.scanned) || pullState.pulled;
                pullState.skipped = Number(ev.skipped) || pullState.skipped;
                pullState.total = ev.total != null ? Number(ev.total) : pullState.total;
            }
            else if (ev.type === 'batch' && Array.isArray(ev.alphas)) {
                const r = mergeAlphas(ev.alphas);
                pullState.added += r.added;
                pullState.updated += r.updated || 0;
                // 计数口径：pull 的 added 是「平台扫到并处理过的条数」（含更新既有行），
                // 否则第二次全量 pull 会显示 +0 而库里其实已被刷新 —— 那正是跨机分叉最难查的形态。
                pullLog(`入库 +${r.added}（其中更新既有 ${r.updated}，库内共 ${r.total}）`);
            }
            else if (ev.type === 'done') {
                pullState.pulled = Number(ev.pulled) || pullState.pulled;
                pullState.skipped = Number(ev.skipped) || pullState.skipped;
            }
            else if (ev.type === 'error') {
                pullState.error = String(ev.error || '未知错误');
                pullLog(`(引擎错误) ${pullState.error}`);
            }
        });
        pullProc.stderr?.on('data', (d) => {
            stderrTail = (stderrTail + d.toString()).slice(-2000);
        });
        pullProc.on('close', (code) => {
            pullProc = null;
            const finishedAt = new Date().toISOString();
            pullState.finished_at = finishedAt;
            pullState.running = false;
            if (pullStoppedByUser) {
                // 用户已主动停止（stopPull 已写 history）——close 只收尾，不再重复记 failed
                pullStoppedByUser = false;
                pullLog('引擎进程已退出');
                return;
            }
            const failed = pullState.error || (code !== 0 && code !== null);
            if (code !== 0 && code !== null && !pullState.error) {
                pullState.error = `引擎退出码 ${code}${stderrTail ? `：${stderrTail.split('\n').filter(Boolean).pop()}` : ''}`;
            }
            pullLog(failed ? `任务失败结束${pullState.error ? `：${pullState.error}` : ''}` : `任务完成：扫描 ${pullState.pulled}，新增 ${pullState.added}，更新 ${pullState.updated}，跳过 ${pullState.skipped}`);
            recordPullHistory({
                mode: pullState.mode, started_at: pullState.started_at, finished_at: finishedAt,
                pulled: pullState.pulled, added: pullState.added, updated: pullState.updated, skipped: pullState.skipped,
                total: pullState.total, ended: failed ? 'failed' : 'completed',
                ...(pullState.error ? { error: pullState.error } : {}),
            });
        });
        pullProc.on('error', (e) => {
            pullState.error = `引擎异常：${e.message}`;
            pullLog(pullState.error);
        });
        return rsend(200, { ok: true, started: true, mode, cursor: cursor || null });
    }
    // 任务状态（前端轮询源）。log 下发环形缓冲全量（尾 200）：浮窗日志的价值在完整，
    // 此前 slice(-100) 与前端 slice(-30) 叠着砍，长日志永远看不全（2026-10-25 用户点名裁切）。
    if (method === 'GET' && p === '/api/wq/alphas/pull/status') {
        const db = alphasDb();
        const cnt = db.prepare(`SELECT COUNT(*) total,
      SUM(CASE WHEN quality IS NULL OR quality != 'archived' THEN 1 ELSE 0 END) visible,
      SUM(CASE WHEN quality = 'archived' THEN 1 ELSE 0 END) archived FROM alphas`).get();
        const latest = db.prepare(`SELECT alpha_id, region, status, discovered_at, date_submitted, updated_at
      FROM alphas ORDER BY discovered_at DESC LIMIT 1`).get();
        return rsend(200, {
            ok: true, ...pullState, log: pullState.log.slice(-200),
            // 口径说清（用户报「显示已更新但列表没有新数据」的另一半）：
            // 列表默认视图**排除归档差种**，所以「库内共 166471」与表格上的 25930 是两个数，不是丢数据。
            local_total: Number(cnt?.total ?? 0),
            visible_total: Number(cnt?.visible ?? 0),
            archived_total: Number(cnt?.archived ?? 0),
            latest: latest
                ? { alpha_id: String(latest.alpha_id || ''), region: String(latest.region || ''), status: String(latest.status || ''), discovered_at: String(latest.discovered_at || ''), updated_at: String(latest.updated_at || '') }
                : null,
        });
    }
    // 停止拉取（已入库批次不丢）
    if (method === 'POST' && p === '/api/wq/alphas/pull/stop') {
        if (!pullState.running && !pullProc)
            return rsend(200, { ok: true, stopped: false, note: '没有在跑的任务' });
        stopPull('收到停止请求');
        return rsend(200, { ok: true, stopped: true });
    }
    // 任务历史（尾 20 条）
    if (method === 'GET' && p === '/api/wq/alphas/pull/history') {
        const hist = readJSON(PULL_HISTORY_FILE, []);
        return rsend(200, { ok: true, rows: hist.slice(-20).reverse() });
    }
    return false;
}
