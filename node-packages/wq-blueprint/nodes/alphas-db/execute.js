// wq/alphas-db 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { getHttpBase, authHeaders } from "../../lib/adapters/config.js";
import { gateFor, submittableCheck, sharpeOk } from "../../shared/thresholds.js";
import { ok, pick } from "../../shared/exec-helpers.js";
import { buildLandingBatch, submitAlphaBatch } from "../../shared/alpha-landing.js";
export async function alphasDbExec(inputs, wv, ctx) {
    const base = getHttpBase();
    const get = async (p) => {
        const r = await fetch(base + p, { headers: authHeaders() });
        if (!r.ok)
            throw new Error(`${p} → HTTP ${r.status}`);
        return await r.json();
    };
    // ── 写入侧（2026-10-06 从 wq/ingest 并入）──
    // 有submittable / promising 入口时**先落库再读**，这样「跑完一轮就看到新条目」不需要
    // 画布上再串一个 ingest 节点（原先这两个节点读写同一个库，拆着放等于把一件事分两处）。
    // 没有这两个入口时（纯查看用法）跳过 —— 不能因为没接线就报错。
    const asList = (x) => Array.isArray(x) ? x : [];
    const submittable = asList(inputs.submittable);
    const promising = asList(inputs.promising);
    const keepPromising = String(pick(inputs, wv, 'also_store_promising', 'true')) === 'true';
    const notes = [];
    let ingested = 0, skippedN = 0;
    if (submittable.length || promising.length) {
        const rowsToWrite = [['SUBMITTABLE', submittable]];
        if (keepPromising)
            rowsToWrite.push(['PROMISING', promising]);
        const { batch, skipped } = buildLandingBatch(rowsToWrite);
        if (batch.length) {
            const r = await submitAlphaBatch(base, batch, 'collect');
            if (!r.ok) {
                notes.push(`写入失败：${r.error}`);
            }
            else {
                ingested = r.added;
                skippedN = r.skipped;
                notes.push(`写入 ${r.added} 条（更新 ${r.updated}）${skipped.length ? `，跳过 ${skipped.length} 条` : ''}`);
                for (const s of skipped.slice(0, 3))
                    notes.push(`  跳过 ${s.alpha_id || '(无 id)'}：${s.reason}`);
            }
        }
    }
    const [ar, qr, hr] = await Promise.all([
        get('/api/wq/alphas'), get('/api/wq/quota'), get('/api/wq/backtest-history'),
    ]);
    const rows = (ar.alphas || []);
    // ── 视图读数（2026-10-06）──
    // 为什么要自己算「真可提交」而不是只报总数：`quality='selected'` 的判据**只看 sharpe**，
    // 实测 selected 7080 条里按官方 6 项红线全过的**0 条**（PC/2Y/yearly 大面积缺或不过）。
    // 于是「精选」这个名字给用户的承诺（这批能用）与事实不符。
    // 这里如实报两个数并说明差别，让顶部读数不替判据背书。
    const has = (v) => typeof v === 'number' && Number.isFinite(v);
    // 门槛**现取于表**（旧写法把 1.58/1.0/0.4/0.7 写死在这里与下面两处 —— d0 要 2.69/1.5/2.69、
    // CHN 的 2Y 要 2.07，于是本地判「可提交」的候选在平台吃 403；2026-10-30 挖掘会话对账量到的
    // 与五个 mine_*.py 各写 pc=0.78 是同一型缺陷）。basis 一并报出去：把「本地判过」与
    // 「平台会收」分开背书，读的人必须看得见用的是哪一档。
    const trulySubmittable = rows.filter((r) => submittableCheck(r).pass);
    const sharpeOnly = rows.filter((r) => sharpeOk(r));
    const gateBasis = [...new Set(rows.map((r) => gateFor(r.region, r.delay).basis))].sort().join(' / ') || '本页无行';
    return ok({
        // 读数节点：主责是把库读数带出来（写入量走 ingested/skipped 如实报）
        status: 'pass',
        rows,
        total: ar.total || 0,
        quota: qr,
        history: hr.history || [],
        ingested,
        skipped: skippedN,
        view_counts: {
            total: ar.total || 0,
            // 「本页内」的口径要说清 —— 读数是这一页（limit 500）算出来的，不是全库 14 万条。
            // 报全库口径就得另发一次统计请求；这里不谎称是全库。
            page_rows: rows.length,
            sharpe_ok: sharpeOnly.length,
            truly_submittable: trulySubmittable.length,
            // 用的是哪一档门槛 —— d0/CHN/GLB 与 d1 不是同一把尺子，读数必须自报出处
            gate_basis: gateBasis,
            note: `本页 ${rows.length} 条里：sharpe 达标 ${sharpeOnly.length}、官方 6 项全过 ${trulySubmittable.length}`
                + `（selected 视图只按 sharpe 挑，所以两个数通常差很远）；门槛取自 ${gateBasis}`,
        },
    }, [...notes, `加载 ${ar.total || 0} 条 Alpha；本页 sharpe 达标 ${sharpeOnly.length}、6 项全过 ${trulySubmittable.length}（门槛：${gateBasis}）`]);
}
/** 【已合并，2026-12-02 起不再注册】原 wq/alpha-source：读取阿尔法数据库的候选源。
 *  读库逻辑已内联进 vaultExec（pool 为空时自读），本函数仅留作旧图/旧测试的参考实现。 */
