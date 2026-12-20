// wq/data-source 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { execStatusOf } from "../../shared/exec-state.js";
import { getHttpBase, authHeaders } from "../../lib/adapters/config.js";
import { num } from "../../lib/adapters/num.js";
import { ok, pick, str, arr } from "../../shared/exec-helpers.js";
import { slowChannelFetch } from "../../shared/brain-channel.js";
export async function dataSourceExec(inputs, wv, ctx) {
    // 2026-12-02 收口（硬规则 2「一域一份判据」）：本轮「去哪儿挖」以**开局指挥的裁定**为准。
    // 此前区/延迟/宇宙各存一份：用户在「开局指挥」把区从 EUR 改成 USA，本节点仍按自己的
    // 旧 panel 值挑数据集 —— 不报错、只是挑错，属最难自查的静默漂移。
    // 本节点 panel 值只在两处生效：① follow_directives=false；② 本轮没有裁定（单独跑本节点）。
    const directives = inputs?.directives && typeof inputs.directives === 'object' && !Array.isArray(inputs.directives)
        ? inputs.directives
        : null;
    const follow = str(pick(inputs, wv, 'follow_directives'), 'true') !== 'false';
    const directed = follow && directives && str(directives.region) ? directives : null;
    // 默认值必须与 wq.json 实跑链路一致（EUR/D1/TOP2500），留 KR/TOP300 老默认值就会出现
    // 「图里跑 EUR、节点暗自查 KR」的静默漂移。
    const region = str(directed ? directed.region : pick(inputs, wv, 'region'), 'EUR').toUpperCase();
    const delay = num(directed ? directed.delay : pick(inputs, wv, 'delay'), 1);
    const universe = str(directed ? directed.universe : pick(inputs, wv, 'universe'), 'TOP2500').toUpperCase();
    const topN = Math.max(1, num(pick(inputs, wv, 'top_n'), 12));
    const minCoverage = num(pick(inputs, wv, 'min_coverage'), 0);
    const alphaBand = str(pick(inputs, wv, 'alpha_band'), ''); // 'min,max'；空 = 不过滤
    const cells = arr(inputs?.target_cells);
    const wantCats = new Set(cells.map((c) => str(c?.category).toUpperCase()).filter(Boolean));
    const state = inputs?.state_in && typeof inputs.state_in === 'object' && !Array.isArray(inputs.state_in)
        ? inputs.state_in
        : null;
    // 失败族剔除表。契约形状是 (dataset, region) 元组（state.ts「失败 (dataset,region) 记账，跨轮生效禁重选」），
    // 语义 = 该数据集**在这个区**连败 ⇒ 只禁这一区；区缺省或纯字符串（历史手工写入）⇒ 全区禁用。
    // 旧实现 String(d) 把元组拍成 "ds,region" ⇒ 与 dataset 永远匹配不上 ⇒ 剔除从未生效过（2026-12-04 实锤修复）。
    const excluded = new Set((Array.isArray(state?.excluded_datasets) ? state.excluded_datasets : [])
        .map((d) => {
        if (Array.isArray(d)) {
            const ds0 = String(d[0] || '').trim().toLowerCase();
            const rg0 = String(d[1] || '').trim().toLowerCase();
            return ds0 ? (rg0 ? `${ds0}|${rg0}` : ds0) : '';
        }
        return String(d || '').trim().toLowerCase();
    })
        .filter(Boolean));
    let band = null;
    const bm = alphaBand.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
    if (bm)
        band = [Number(bm[1]), Number(bm[2])];
    try {
        const res = await slowChannelFetch(getHttpBase() + '/api/wq/digging', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify({ catalog_query: { region, delay, universe, in_account_only: true } }),
        });
        const data = (await res.json());
        const d = data?.data;
        if (!data?.ok || !d || d.mode !== 'catalog' || !Array.isArray(d.rows)) {
            const why = str(d?.note, '') || str(data?.error, '') || '未知原因';
            // 日志统一走 ok() 第二参（adapt 层逐行透传）；此前的显式 ctx.log 与之双发（拼行+拆行两份）
            return ok({ datasets: [], note: `离线目录不可用：${why}` }, [`数据源目录：无数据（${why}）`]);
        }
        const rows = d.rows;
        let metaMissing = 0;
        const kept = rows.filter((r) => {
            const ds = str(r.dataset).toLowerCase();
            // 双形状匹配：纯字符串=全区禁；元组=「ds|区」区级禁（行已按本区预筛，仍以行上 region 为准防串区）
            if (!ds || excluded.has(ds) || excluded.has(`${ds}|${str(r.region, region).toLowerCase()}`))
                return false;
            // 「有则过滤、无则让路」：这一位缺失（null/undefined）不判死，只计数 ——
            // 底本（datasets_catalog.json）本身就没带 alphaCount/coverage。
            if (minCoverage > 0) {
                if (r.coverage === null || r.coverage === undefined)
                    metaMissing++;
                else if (Number(r.coverage) < minCoverage)
                    return false;
            }
            if (band) {
                if (r.alphaCount === null || r.alphaCount === undefined)
                    metaMissing++;
                else if (Number(r.alphaCount) < band[0] || Number(r.alphaCount) > band[1])
                    return false;
            }
            return true;
        });
        const ranked = [...kept].sort((a, b) => {
            const ca = wantCats.has(str(a.category).toUpperCase()) ? 0 : 1;
            const cb = wantCats.has(str(b.category).toUpperCase()) ? 0 : 1;
            return ca - cb;
        });
        const picked = ranked.slice(0, topN).map((r) => ({
            dataset: str(r.dataset),
            name: str(r.name),
            category: str(r.category),
            // 三态透传：true/false/null（null=本区没有账号口径）。写成 === true 会把
            // 「账号可见性未知」压成 false，下游据此记账就成了假否定。
            in_account: typeof r.in_account === 'boolean' ? r.in_account : null,
            alphaCount: r.alphaCount ?? null,
            coverage: r.coverage ?? null,
            fieldCount: r.fieldCount ?? null,
            neutralizations: Array.isArray(r.neutralizations) ? r.neutralizations : [],
        }));
        const acctUnknown = picked.filter((r) => r.in_account === null).length;
        const notes = [
            `数据源目录：${picked.length} 个候选数据集（${region}/D${delay}/${universe}，索引 ${str(d.index_at, '时刻未知')}，本区命中 ${rows.length} 行）`,
        ];
        if (wantCats.size > 0)
            notes.push(`数据源目录：按本轮可投格分类优先（${[...wantCats].join('/')}）`);
        if (excluded.size > 0)
            notes.push(`数据源目录：剔除失败族 ${excluded.size} 个（excluded_datasets）`);
        if (acctUnknown > 0)
            notes.push(`数据源目录：${acctUnknown}/${picked.length} 条账号可见性未知（本区无账号口径）⇒ 未判死，如实沿用`);
        if (metaMissing > 0)
            notes.push(`数据源目录：${metaMissing} 条缺 alphaCount/coverage ⇒ 阈值层让路（不判死，如实计数）`);
        if (picked.length === 0)
            notes.push('数据源目录：本区无候选（要么目录没摊平，要么筛选全落空）⇒ scope 会回落面板 dataset_id');
        // 日志只走 ok() 第二参：此前 ctx?.log?.(notes.join('｜')) 把 4-5 条拼成一条超长行再逐行透传一遍
        // ⇒ 统一日志里同一内容出现「拼行版+拆行版」两份（2026-12-05 用户报告的格式混乱主源）
        return ok({ status: execStatusOf([picked], { passWhenAllEmpty: true }), datasets: picked, note: notes[0], index_at: str(d.index_at, '') }, notes);
    }
    catch (e) {
        const why = e instanceof Error ? e.message : String(e);
        return ok({ datasets: [], note: `离线目录拉取失败：${why}` }, [`数据源目录：拉取失败（${why}）`]);
    }
}
/** 2. wq/scope — 范围探索（S1；PATH_A 种子反推有三个真源依次退，PATH_B 从离线目录取数据集） */
