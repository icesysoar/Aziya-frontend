// wq/pyramid 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { execStatusOf } from "../../shared/exec-state.js";
import { getHttpBase, authHeaders } from "../../lib/adapters/config.js";
import { num } from "../../lib/adapters/num.js";
import { ok, pick, str } from "../../shared/exec-helpers.js";
import { cellKey, normCellRegion } from "../../shared/cell-identity.js";
import { slowChannelFetch } from "../../shared/brain-channel.js";
export async function pyramidExec(inputs, wv, ctx) {
    const region = str(pick(inputs, wv, 'region'), 'KR');
    const cellCap = num(pick(inputs, wv, 'cell_cap'), 3);
    // T-212：STATE 里的禁投格记忆**先算**，算在平台拉取之前。
    // 位置很关键 —— 平台数据源不可用时本函数会提前 return（不伪造快照），
    // 而「平台挂了」恰恰是这份本地记忆最该起作用的时刻：只剩它能挡住重复投同一张格。
    // 算在后面的话，兜底分支永远拿到空 blocked，记忆就白记了。
    const blockedFromState = (Array.isArray(inputs?.state_forbidden_cells) ? inputs.state_forbidden_cells : [])
        .map((c) => {
        const rec = c;
        return { ...rec, source: 'state', reason: `STATE 记忆：${str(rec.reason)}（上轮提交舱判死）` };
    });
    // matrix 入参优先（上游显式喂了就跳过拉取 —— 与 pick 的显式优先口径一致；
    // 显式喂的快照没有 fetched_at，meta 如实留空，不冒充实时刻）
    let cellsRaw = Array.isArray(inputs?.matrix) ? inputs.matrix : null;
    const sanitizeQuarter = (raw) => {
        if (!raw || typeof raw !== 'object')
            return undefined;
        const q = raw;
        if (typeof q.label !== 'string' || !q.label || typeof q.start !== 'string' || !q.start)
            return undefined;
        const n = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
        return { label: q.label, start: q.start, scanned: n(q.scanned), in_scope: n(q.in_scope), dropped: n(q.dropped) };
    };
    let meta = {
        matrix_ok: cellsRaw != null, stale: false, fetched_at: '', source_count: 0, cell_cap: cellCap,
        categories: [], market_grid: [], cell_meta: {},
    };
    if (!cellsRaw) {
        // 2026-12-02 修复「点别的节点运行，结果只有证据在跑」：
        // 旧行为是无条件 `pyramid_matrix: true` —— 真上平台拉分布（几十秒到几分钟）。而
        // pyramid 是 strategy / data-source 的**上游**（e2/e24），canvas 跑任何下游节点都会
        // 先跑它 ⇒ 用户看到的就是「点了数据源，界面卡在点亮证据」。
        // 现在默认读盘上快照（服务端 pyramidCacheRead，毫秒级），只有显式
        // `refresh_platform=true`（面板「联网刷新矩阵」按钮）才真打平台。
        const wantRefresh = str(pick(inputs, wv, 'refresh_platform'), 'false') === 'true';
        try {
            const res = await slowChannelFetch(getHttpBase() + '/api/wq/digging', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...authHeaders() },
                body: JSON.stringify(wantRefresh ? { pyramid_matrix: true } : { pyramid_cache: true }),
            });
            const data = (await res.json());
            const d = data?.data;
            if (data?.ok && d?.mode === 'pyramid' && d.matrix_ok && Array.isArray(d.cells)) {
                cellsRaw = d.cells;
                const quarter = sanitizeQuarter(d.quarter);
                meta = {
                    matrix_ok: true,
                    stale: d.stale === true,
                    fetched_at: str(d.fetched_at, ''),
                    source_count: num(d.source_count, 0),
                    cell_cap: cellCap,
                    // categories（17 分类全名）与 market_grid（市场骨架）必须一起透传：
                    // 此前漏了 categories ⇒ 前端只能从「有数据的格」反推行 ⇒ 矩阵只剩 5 行、
                    // D0 列消失 —— 显示缺陷被读成「API 拿不到」，§1.6 的另一种形状。
                    categories: Array.isArray(d.categories) ? d.categories : [],
                    market_grid: Array.isArray(d.market_grid) ? d.market_grid : [],
                    // 逐格「最后一次真的变亮」的时刻（服务端 merge 时只在 alphaCount 增加才刷），
                    // 给矩阵格子标注「今天/近期/更早点亮」用 —— 跨天后仍能区分。
                    cell_meta: (d.cell_meta && typeof d.cell_meta === 'object' && !Array.isArray(d.cell_meta))
                        ? d.cell_meta
                        : {},
                    // 服务端对「缓存直读 / 平台不可达回落 / 实时刷新」给了人话 note，原样透传到面板：
                    // 用户要能分清「这是刚才拉的」和「这是上次的」—— 静默复用旧快照就是造假。
                    ...(str(d.note, '') ? { note: str(d.note, '') } : {}),
                    ...(quarter ? { quarter } : {}),
                };
                if (wantRefresh && !meta.stale) {
                    ctx?.log?.(`[WQ] 点亮矩阵${quarter ? `（本季 ${quarter.label}，本季提交 ${quarter.in_scope} 条）` : ''}：平台快照已刷新（扫描 ${meta.source_count} 条，${cellsRaw.length} 格）`);
                }
                else {
                    ctx?.log?.(`[WQ] 点亮矩阵：用盘上缓存快照（${meta.fetched_at || '时刻未知'}）—— 秒回、非实时；要最新分布点面板「联网刷新矩阵」`);
                }
            }
            else {
                const why = str(d?.note, '') || str(data?.error, '') || '未知原因';
                ctx?.log?.(`[WQ] S0 点亮矩阵：数据源拿不到（${why}），返回空 + 原因（不伪造快照）`);
                return ok({ target_cells: [], blocked: blockedFromState, matrix: [], matrix_meta: { matrix_ok: false, stale: false, fetched_at: '', source_count: 0, cell_cap: cellCap, categories: [], market_grid: [] }, note: `点亮矩阵数据源不可用：${why}（禁投格来自 STATE 记忆，平台快照拿不到时它是唯一防线）` }, [`点亮矩阵：无数据（${why}）`]);
            }
        }
        catch (e) {
            const why = e instanceof Error ? e.message : String(e);
            ctx?.log?.(`[WQ] S0 点亮矩阵：拉取失败（${why}）`);
            return ok({ target_cells: [], blocked: blockedFromState, matrix: [], matrix_meta: { matrix_ok: false, stale: false, fetched_at: '', source_count: 0, cell_cap: cellCap, categories: [], market_grid: [] }, note: `点亮矩阵拉取失败：${why}（禁投格来自 STATE 记忆，平台拉不到时它是唯一防线）` }, [`点亮矩阵：拉取失败（${why}）`]);
        }
    }
    // cap 判定：target/blocked 按 region widget 过滤（下游 strategy/submit 的消费语义不变）；
    // region 归一必须走 normRegion —— widget 写 'KR' 而平台 pyramids.name 是 'KOR'，
    // 这道坑旧代码从没暴露只因为 matrix 一直是空的。
    // matrix 输出全量（UI 画矩阵用），每格带 cap 供着色与禁投标记。
    const metaMap = meta.cell_meta || {};
    const allCells = cellsRaw.map((c) => {
        const region = str(c.region), category = str(c.category), delay = str(c.delay);
        const mk = metaMap[`${region.toUpperCase()}|${category.toUpperCase()}|${String(delay).replace(/^d/i, '')}`];
        return {
            region, category, delay,
            alphaCount: num(c.alphaCount, 0), cap: cellCap,
            // 该格最后一次变亮的时刻（空 = 快照里没有这一格的变更记录，按「未知」显示，不猜）
            last_updated: str(mk?.last_updated, ''),
        };
    });
    // ★ 铺开 vs 钉住一个区（2026-10-07 操作员裁定）：「每个地区都可以去挖掘，不一定守在这几个地区。
    //   因为点塔成功后你肯定要换地区，换地区还要换数据集。」**而单格上限就是 cell_cap** ——
    //   一个格投满 3 条即禁投 ⇒ 钉死一个区早早就无格可点。所以 target_cells 默认给**全区**可投格。
    //   仍保留 `all_regions=false` 给"只想看本区"的场合（那时它退化成旧行为）。
    const allRegions = str(pick(inputs, wv, 'all_regions'), 'true') !== 'false';
    const wantRegion = allRegions ? '' : normCellRegion(region);
    const scoped = wantRegion ? allCells.filter((c) => normCellRegion(c.region) === wantRegion) : allCells;
    // ── 格配额（cell_quotas）：自动循环的**驱动输入** ──
    // 为什么不平均分：单格上限 `cell_cap`（默认 3）⇒ 一个格投进去几十条也是只认前几条。
    //   「快速覆盖」的正解是**一轮扫完所有可投格**，而不是在少数格上堆样本。
    // 排序：**alphaCount 降序**（最接近满的先投）—— 这是 skill 已有的惯例
    //   （`SKILL.md:634`「cnt=2 优先」）；同分时按 region/category/delay 排，纯为了输出稳定可对照。
    const perCell = Math.max(1, num(pick(inputs, wv, 'per_cell_exprs'), 5));
    const cellQuotas = allCells
        .filter((c) => c.alphaCount < cellCap)
        .map((c) => ({
        ...c,
        status: c.alphaCount === 0 ? 'UNLIT' : 'PARTIAL',
        suggest: perCell,
        // 依据写进数据里（操作员要能问「为什么先点这个格」）
        reason: c.alphaCount === 0
            ? `UNLIT(0/${cellCap})· 全新格`
            : `PARTIAL(${c.alphaCount}/${cellCap}) · 再点 ${cellCap - c.alphaCount} 条即满`,
    }))
        .sort((a, b) => (b.alphaCount - a.alphaCount)
        || a.region.localeCompare(b.region)
        || a.category.localeCompare(b.category)
        || a.delay.localeCompare(b.delay));
    const blockedFromPlatform = scoped.filter((c) => c.alphaCount >= cellCap).map((c) => ({ ...c, reason: `alphaCount=${c.alphaCount}≥${cellCap} 禁投` }));
    // T-212：平台口径优先（它带 alphaCount 与新鲜度），STATE 记忆只补平台没提到的那些格。
    // blockedFromState 在函数开头算好（那里它还兼作平台不可用时的兜底防线）。
    const blockedKeys = new Set(blockedFromPlatform.map(cellKey));
    const blocked = [...blockedFromPlatform, ...blockedFromState.filter((c) => !blockedKeys.has(cellKey(c)))];
    const targetCells = allRegions
        ? cellQuotas.map(({ suggest: _s, reason: _r, ...rest }) => rest)
        : scoped.filter((c) => c.alphaCount < cellCap).map((c) => ({ ...c, status: c.alphaCount === 0 ? 'UNLIT' : 'PARTIAL' }));
    // ── 产能读数（2026-10-07，操作员目标「每天把回测额度用满」）──
    //   平台吞吐上限是 8 并发 × 4 装填 = 32 条/轮（并发上限 8 不变；装填按 2026-11-14
    //   实测收紧：父批 >4 条**静默截到 4 且配额照扣**，旧「10 装填」的口径已失效 ——
    //   照旧口径算出来的「轮」全是虚的，每轮 6 成配额在白烧）⇒ 用「轮」当单位最直观：
    //   要用满 4000 条/天需要 125 轮；这里给出**当前盘面撑得起几轮**（可投格 × 每格名额）。
    // ⚠️ 一「轮」= 8 批 × 4 条 = **32 条**，不是 4 条也不是旧口径的 80 条。第一版这里写
    //   `floor(exprs/10)` —— 那是**批**不是轮，于是「够不够撑满一天」被高报了 8 倍。
    //   写锁时被抓出来（测试期望值算不对 ⇒ 回查代码）。
    const BATCH_MAX = 4;
    const CONC_MAX = 8;
    const ROUND_EXPRS = BATCH_MAX * CONC_MAX;
    const batchesAvailable = Math.floor((cellQuotas.length * perCell) / BATCH_MAX);
    const roundsAvailable = Math.floor(batchesAvailable / CONC_MAX);
    const budgetReadout = {
        per_cell_exprs: perCell,
        cells_targetable: cellQuotas.length,
        cells_blocked: blocked.length,
        batch_max: BATCH_MAX, conc_max: CONC_MAX, round_exprs: ROUND_EXPRS,
        batches_available: batchesAvailable,
        rounds_available: roundsAvailable,
        /** 跑满盘面能发出去多少条（轮 × 80）—— 注意这比「格数×每格」少，因为要凑满批+并发 */
        exprs_emittable: roundsAvailable * ROUND_EXPRS,
        exprs_if_filled: cellQuotas.length * perCell,
        quota_daily_limit: 5000,
        // 一句话结论：盘面够不够撑满一天。**不足要说出来**，别让人以为跑满轮就等于用满额度。
        note: cellQuotas.length === 0
            ? '当前没有可投格（全部 alphaCount≥cap 或平台数据源不可用）⇒ 一条也发不出去'
            : `盘面可投 ${cellQuotas.length} 格 × 每格 ${perCell} 条 = ${cellQuotas.length * perCell} 条 ≈ ${roundsAvailable} 轮；`
                + `${roundsAvailable >= 50 ? '够撑满 4000 条/天' : `只够 ${roundsAvailable * ROUND_EXPRS} 条，**离 4000 差 ${Math.max(0, 4000 - roundsAvailable * ROUND_EXPRS)} 条**`}`
                + `（一轮 = ${CONC_MAX} 批 × ${BATCH_MAX} 条 = ${ROUND_EXPRS} 条；要用满 4000 需 50 轮。`
                + '想让额度用满：加可投格（换区/换数据集类别）或加每格名额）',
    };
    ctx?.log?.(`[WQ] S0 点亮矩阵（${allRegions ? '全区' : (wantRegion || '全区')}）：${scoped.length} 格，${blocked.length} 禁投 / ${targetCells.length} 可投；格配额：${cellQuotas.length} 格 × ${perCell} 条 ≈ ${roundsAvailable} 轮`);
    return ok({ status: execStatusOf([targetCells]), target_cells: targetCells, cell_quotas: cellQuotas, budget: budgetReadout, blocked, matrix: allCells, matrix_meta: meta }, [
        meta.stale
            ? `点亮矩阵（缓存快照 ${meta.fetched_at || '时刻未知'}，非实时）：${targetCells.length} 可投格 / ${blocked.length} 禁投格（≥${cellCap}）`
            : `点亮矩阵：${targetCells.length} 可投格（UNLIT/PARTIAL）/ ${blocked.length} 禁投格（≥${cellCap}）`,
    ]);
}
/**
 * 1.7 wq/data-source — P0 离线数据源目录（零配额）。
 * 数据面 = .aziya/wq-brain/catalog/catalog_index.json（wq_catalog.py `load` 的摊平产物，
 * 平台目录的本地快照），走既有 /api/wq/digging 的 catalog_query 模式（不新开端点）。
 * 三重剪枝的**阈值层在这里**：底本没有 alphaCount/coverage 的条目「让路不判死」并如实计数
 * —— 拿缺元数据当「不达标」是新一种造假。两个上游都不是装饰：
 *  · wq/pyramid.target_cells（可投格）→ 同分类的数据集优先（禁投格不在 target_cells 里，天然不优先）；
 *  · wq/memory.state_in.excluded_datasets（失败族记账）→ 有则剔除，无则让路。
 * 出口 datasets 喂 wq/scope，让 PATH_B 不再吃写死的 dataset_id。
 */
