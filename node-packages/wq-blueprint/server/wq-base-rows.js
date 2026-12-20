/**
 * wq-base-rows.ts — Base 视图 WQ 两档的行来源（阿尔法库 + 点亮证据）（2026-11-17 用户裁定：复用 base 视图看 WQ 数据）
 * ============================================================================
 * 形状照 mock/takeover-rows.ts（agents 档）那一格：行的构造与边界住这一处，路由只是叫它。
 * 两档都是**只读**：阿尔法库的写有自己的通道（ingest / pull / backfill，routes-wq-db.ts 一处），
 * 点亮证据由平台快照通道写 —— base 板上改一格等于给同一件事开第二条口。
 *
 * 三条边界，都是这一格里最容易做错的事：
 *  ① **行要限** —— 阿尔法库是 15 万级（alphas.db 65MB），tasks/agents 档都是百行级全量吐；
 *     base 求值器吃的也是整份行集，全量吐进去会卡死单线程服务端。口径与 /api/wq/alphas
 *     的缺省读法对齐：sharpe 降序 + 排除差种（quality != 'archived'）。整库翻页是 WQ 面板
 *     （WqBoard，真分页）的活；base 这边的定位是「看板 / 卡片 / rollup 的自定义视图」。
 *  ② **读不制造文件**：库 / 快照不存在是这个域还没落数据，如实交 problem 回界面，
 *     不给一张「这个视图没定义任何东西」的假空表（§2.9④ 读失败 ≠ 没有数据）。
 *  ③ **不冒充有值**：缺读数（self_corr / prod_corr 等）留空串 —— 拿 0 顶替会被读成
 *     「相关性为零」这个虚构事实（routes-wq-db.ts runBackfill 同一条口径）。
 *
 * 判据（行键形状）在两个纯函数上（wqAlphaRows / wqPyramidRows），单测直接喂行对象；
 * I/O 薄壳（wqAlphaBaseRows / wqPyramidBaseRows）不单独测。
 */
import fs from 'node:fs';
import { WQ_BRAIN_ALPHAS_SQLITE_FILE, WQ_BRAIN_PYRAMID_FILE } from "./runtime-data.js";
import { sqliteModule } from "./sqlite-runtime.js";
/** alpha 档限行（见头注 ①）。与 /api/wq/alphas 的缺省 limit=500 同档 —— 两边口径不漂。 */
export const WQ_ALPHA_BASE_ROW_LIMIT = 500;
const s = (v) => (v === undefined || v === null ? '' : String(v));
/** 数值缺读数留空串不顶 0（头注 ③） */
const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : '');
/** 一行 alpha（纯函数，单测直接喂 sqlite 行对象）。列名用界面语言（.base 模板点名的就是这些键）。 */
export function wqAlphaRows(dbRows) {
    return dbRows.filter((r) => s(r.alpha_id)).map((r) => {
        const id = s(r.alpha_id);
        const st = s(r.status).toUpperCase();
        const submitted = st === 'SUBMITTED' || st === 'ACTIVE' || st === 'DECOMMISSIONED' || !!s(r.date_submitted);
        return {
            // 行标识：`alpha:` 前缀与"某篇文档"一眼分开（照 agents 档 `agent:${id}` 的惯例，Base 行键不能撞）
            filename: `alpha:${id}`,
            title: id,
            alphaId: id,
            expression: s(r.expression),
            region: s(r.region),
            universe: s(r.universe),
            delay: n(r.delay),
            sharpe: n(r.sharpe),
            fitness: n(r.fitness),
            turnover: n(r.turnover),
            returns: n(r.returns),
            tier: s(r.tier),
            status: s(r.status),
            quality: s(r.quality),
            grade: s(r.grade),
            twoYearSharpe: n(r.two_year_sharpe),
            selfCorr: n(r.self_corr),
            prodCorr: n(r.prod_corr),
            // yearly_ok：1 = 年度数据期完整 / 0 = 缺失 / 空 = 没问过 —— 三态原样交，不替人圆成两态
            yearlyOk: r.yearly_ok === 1 ? '完整' : r.yearly_ok === 0 ? '缺失' : '',
            // 平台提交态核验时刻（Round 17 教训）：status 是快照，光看它分不清「平台说没交」与「压根没问过」
            statusVerified: s(r.status_checked_at) ? '已核验' : '未核验',
            submitted: submitted ? '已提交' : '未提交',
            dateSubmitted: s(r.date_submitted),
            discoveredAt: s(r.discovered_at),
            source: s(r.source),
            // 阿尔法库是共享工作数据：整档 global（与 agents / tasks 档同一口径）
            owner: 'global',
            tags: [],
        };
    });
}
/** 阿尔法库档：限行读库（头注 ①②）。problem 非空 = 数据面缺失的如实交代，rows 恒为空。
 *  `dbFile` 是测试注入口（缺省 = 生产落点；路由的 ctx 同名格转发）—— 离盘测试不碰生产库。 */
export function wqAlphaBaseRows(opts) {
    const dbFile = opts?.dbFile || WQ_BRAIN_ALPHAS_SQLITE_FILE;
    if (!fs.existsSync(dbFile)) {
        return { rows: [], problem: `阿尔法库还没落库（${dbFile} 不存在）—— 先在 WQ 面板跑一次挖掘或账号同步` };
    }
    let db = null;
    try {
        const { DatabaseSync } = sqliteModule();
        // 只读连接：base 读侧不建表不迁移（那是 ingest/pull 通道与建库脚本的事）
        db = new DatabaseSync(dbFile, { readOnly: true });
        const dbRows = db.prepare(`
      SELECT alpha_id, expression, region, universe, delay, sharpe, fitness, turnover, returns,
             tier, status, date_submitted, discovered_at, source, quality, grade,
             two_year_sharpe, self_corr, prod_corr, yearly_ok, status_checked_at
      FROM alphas
      WHERE quality IS NULL OR quality != 'archived'
      ORDER BY sharpe DESC
      LIMIT ?`).all(WQ_ALPHA_BASE_ROW_LIMIT);
        return { rows: wqAlphaRows(dbRows), problem: '' };
    }
    catch (e) {
        // 库在而读不出（被占用 / 不是库文件）：如实报，不给假空表（头注 ②）
        return { rows: [], problem: `阿尔法库读不出：${e instanceof Error ? e.message : String(e)}` };
    }
    finally {
        try {
            db?.close();
        }
        catch { /* 已关 */ }
    }
}
/** 一行一格（纯函数）。57 格量级全量吐没有压力，不需要限行。 */
export function wqPyramidRows(cells) {
    return cells.map((c) => ({
        filename: `pyramid:${s(c.region)}-${s(c.category)}-${s(c.delay)}`,
        title: `${s(c.region)} · ${s(c.category)} · d${s(c.delay)}`,
        region: s(c.region),
        category: s(c.category),
        delay: s(c.delay),
        alphaCount: Number(c.alphaCount) || 0,
        // 点亮 = 格内有提交（与 /api/run/brief 的 lit 计数同一条判据：alphaCount > 0）
        lit: Number(c.alphaCount) > 0 ? '已点亮' : '空格',
        owner: 'global',
        tags: [],
    }));
}
/** 点亮证据档：读平台快照。快照不存在 / 坏了 = 如实报 problem（头注 ②）。
 *  `file` 是测试注入口（缺省 = 生产落点；路由的 ctx 同名格转发）。 */
export function wqPyramidBaseRows(opts) {
    const file = opts?.file || WQ_BRAIN_PYRAMID_FILE;
    let raw;
    try {
        raw = fs.readFileSync(file, 'utf-8');
    }
    catch {
        return { rows: [], problem: `点亮快照还没有（${file} 读不出）—— 先在 WQ 面板拉一次点亮矩阵` };
    }
    try {
        const doc = JSON.parse(raw);
        const cells = Array.isArray(doc?.cells) ? doc.cells : [];
        return { rows: wqPyramidRows(cells), problem: '' };
    }
    catch (e) {
        return { rows: [], problem: `点亮快照坏了（JSON 读不通：${e instanceof Error ? e.message : String(e)}）—— 不拿空表冒充` };
    }
}
