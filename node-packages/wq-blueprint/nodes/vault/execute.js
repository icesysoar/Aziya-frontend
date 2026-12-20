// wq/vault 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { execStatusOf } from "../../shared/exec-state.js";
import { getHttpBase, authHeaders } from "../../lib/adapters/config.js";
import { num } from "../../lib/adapters/num.js";
import { ok, fail, pick, str, toPoolRecords } from "../../shared/exec-helpers.js";
import { gateLine } from "../../shared/gate-source.js";
export async function vaultExec(inputs, wv, ctx) {
    const poolLimit = num(pick(inputs, wv, 'pool_limit'), 10);
    // 2026-12-02 合并：原「读取阿尔法数据库」节点并入本节点（用户：「两个功能有点重叠」）。
    // 上游给了 pool 就用上游的；没给就自己读本地库 —— 面板上「点运行」不再是一句
    // 「未接上游」的废话，而是真的把库拉出来过一遍漏斗。
    const upstream = toPoolRecords(inputs?.pool);
    const scanCap = Math.max(1, num(pick(inputs, wv, 'scan_limit'), 500));
    let pool = upstream;
    let readMeta = null;
    if (pool.length === 0) {
        // 直接带 limit 取，并把服务端的 total（库内总条数）一并读回来 —— 否则面板只能报
        // 「取到 500 条」，用户无从判断是「库里就 500 条」还是「只取了前 500 条」。
        let rowsRaw = [];
        let libTotal = 0;
        try {
            const res = await fetch(`${getHttpBase()}/api/wq/alphas?limit=${scanCap}`, { headers: { ...authHeaders() } });
            if (!res.ok)
                throw new Error('HTTP ' + res.status);
            const d = (await res.json());
            if (!d || d.ok !== true || !Array.isArray(d.alphas))
                throw new Error('返回形状不对（缺 alphas）');
            rowsRaw = d.alphas;
            libTotal = num(d.total, rowsRaw.length);
        }
        catch (e) {
            return fail(`读不到本地 Alpha 库（/api/wq/alphas 不可达：${e.message}）—— 先确认包侧 sidecar 在线；本轮不可判定`);
        }
        pool = toPoolRecords(rowsRaw);
        readMeta = { source: 'alphas.db', scanned: pool.length, total: libTotal, cap: scanCap };
        ctx?.log?.(`[WQ] S0.0 库内优选：自读本地库 ${pool.length}/${libTotal} 条（scan_limit=${scanCap}）`);
    }
    else {
        readMeta = { source: 'upstream', scanned: pool.length, total: pool.length, cap: 0 };
    }
    // 门槛基础值来自 region-gates.json；vault 面板没有这两个旋钮，只用表值
    const sharpeMin = gateLine().sh;
    const turnoverMax = gateLine().to;
    // 2026-10-31：旧口径 `pc * sc <= corr_max(0.70)` 会放过 SC 0.85 × PC 0.50 = 0.425，
    // 而平台对 SC 是**单独一关**（0.70）。乘积门等于让「PC 低」替「SC 高」买单，
    // 也正是同族饱和的复制品被库内优选推荐回来的通道。改成两轴独立判。
    // 缺读数（KB 来源的 pool 本就没有 SC 证据）不在这里判死：那种条由 yearly_ok=0 兜底（红线 8）。
    const scMax = num(pick(inputs, wv, 'sc_max'), 0.40);
    const pcMax = num(pick(inputs, wv, 'pc_max'), 0.70);
    const corrMax = num(pick(inputs, wv, 'corr_max'), 0.70);
    // corr_max 仍留在签名里：旧图/旧文档用到这一格时不该报「未知参数」，
    // 但它**不再参与判定** —— 起作用的只有上面两条独立上限。
    void corrMax;
    const yearlyRequired = str(pick(inputs, wv, 'yearly_required'), 'true') !== 'false';
    if (pool.length === 0) {
        // 走到这里说明「自读本地库成功但一条候选都没有」—— 库是空的，处置是去挖，不是去接线。
        ctx?.log?.('[WQ] S0.0 库内优选：本地库为空，回 S0 从零挖掘');
        return ok({ hits: [], read: readMeta, skip: { reason: '本地 Alpha 库为空（或 scan_limit 太小）：先跑「挖掘引擎」并经「Alpha 数据库」入库；本轮按 S0 从零挖掘', from: 'S0.0', to: 'S0', pool_in: 0 } }, ['库内优选：库空 → 从零挖掘']);
    }
    // vault_pick 规则：未提交 / sharpe≥1.58 / turnover 0.01-0.40 / prodC·selfC≤0.70 / 无硬项失败 / grade 非 X·F
    // 逐道计数（不是只报最后几个）：skip 的文案要能说清"卡在哪一道"，否则 0 命中时
    // 无法区分"库里没货"和"有货但换手率门全拦"——后者是研究结论，前者是数据源问题。
    const funnel = { pool_in: pool.length, status_ok: 0, sharpe_ok: 0, turnover_ok: 0, corr_ok: 0, grade_ok: 0 };
    const byStatus = pool.filter((a) => str(a.status, 'UNSUBMITTED') === 'UNSUBMITTED');
    funnel.status_ok = byStatus.length;
    const bySharpe = byStatus.filter((a) => num(a.sharpe, -99) >= sharpeMin);
    funnel.sharpe_ok = bySharpe.length;
    const byTurnover = bySharpe.filter((a) => {
        const t = num(a.turnover, -1);
        return t >= 0.01 && t <= turnoverMax;
    });
    funnel.turnover_ok = byTurnover.length;
    const byCorr = byTurnover.filter((a) => {
        const sc = a.self_corr === undefined || a.self_corr === null ? null : num(a.self_corr, 99);
        const pc = a.prod_corr === undefined || a.prod_corr === null ? null : num(a.prod_corr, 99);
        if (sc !== null && sc > scMax)
            return false;
        if (pc !== null && pc > pcMax)
            return false;
        return true;
    });
    funnel.corr_ok = byCorr.length;
    const eligible = byCorr
        .filter((a) => !['X', 'F'].includes(str(a.grade, '').toUpperCase()))
        .slice(0, poolLimit)
        .map((a) => ({
        ...a,
        // yearly_ok：仅有显式 margin_zero_years=0 证据才判 1（红线 8：须持有可核验证据）；
        // 未提供 → 0 待 vault_yearly.py 补校验（拿不到标未验证，禁止默认通过）
        yearly_ok: yearlyRequired
            ? (a.margin_zero_years === undefined ? 0 : (num(a.margin_zero_years, 1) === 0 ? 1 : 0))
            : 1,
        vault_picked_at: new Date().toISOString(),
    }));
    const hits = eligible.filter((a) => num(a.yearly_ok, 0) === 1);
    const needYearly = eligible.filter((a) => num(a.yearly_ok, 0) === 0);
    ctx?.log?.(`[WQ] S0.0 库内优选：${funnel.pool_in} 入池 → ${eligible.length} 候选（${hits.length} 年度合格直通 / ${needYearly.length} 待补年度校验）`);
    return ok({
        status: execStatusOf([hits]),
        hits,
        // 2026-12-02：本地库的条**普遍没有年度证据**（yearly_ok=0），若只回 hits 就等于
        // 「筛出 10 条但一条都不给你看」—— 用户看到的还是空白。这里另外回一份
        // candidates（过了四道机械门、只差年度校验），面板据此列表并标注状态。
        candidates: eligible,
        read: { ...(readMeta || {}), funnel, need_yearly: needYearly.length, eligible: eligible.length },
        skip: hits.length === 0 ? { reason: vaultSkipReason(funnel, needYearly.length, yearlyRequired), from: 'S0.0', to: 'S0', ...funnel, need_yearly: needYearly.length } : null,
    }, [`库内优选：${hits.length} 条 yearly_ok=1 直通复用通道${needYearly.length ? `，${needYearly.length} 条待 vault_yearly 校验` : ''}`]);
}
/** 0 命中时把"卡在哪一道"讲清楚（数据源空 / 提交态 / 指标门 / 年度未验证 是四件不同的事） */
export function vaultSkipReason(funnel, needYearly, yearlyRequired) {
    if (funnel.status_ok === 0)
        return `库内 ${funnel.pool_in} 条均非「未提交」态（提交态字段缺失或已是 SUBMITTED 系）`;
    if (funnel.sharpe_ok === 0)
        return `过提交态的 ${funnel.status_ok} 条里无一条过 sharpe 门`;
    if (funnel.turnover_ok === 0)
        return `过 sharpe 的 ${funnel.sharpe_ok} 条全部被换手率门拦下（区间 0.01–0.40）`;
    if (funnel.corr_ok === 0)
        return `过换手率的 ${funnel.turnover_ok} 条被相关性门拦下`;
    if (needYearly > 0)
        return `候选 ${funnel.corr_ok} 条在库，但均缺年度数据期证据（yearly_ok=0 待校验，红线 8 不放行）`;
    return yearlyRequired ? '库内无年度合格候选' : '库内无可复用候选';
}
/**
 * 慢通道 fetch：挖掘/发现/矩阵三条通道都要等后端起 python 子进程打平台
 * （服务端上限：子进程 660s + HTTP requestTimeout 720s），而 Node undici 的 fetch
 * 默认 300s 就断 —— 学徒实测（T-137b，2026-10-01）：8 条预设批 304.6s「fetch failed」，
 * 子进程还在平台上跑，结果无人接收（09-28 只修了服务端，客户端这层没跟着抬）。
 * 客户端超时对齐服务端 requestTimeout=720s；到点抛人话而不是裸 TimeoutError ——
 * 「批次过大」与「后端死了」是调用方必须分得开的两种下一步，后者指路到日志落盘位。
 */
