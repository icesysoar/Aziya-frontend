// 落库唯一口径：候选 → 库记录 + 提交（字段全的一套为准）。两处写入路径共用本模块。
// 差异只在调用方：写完是否再读库（职责差异）；失败是报错停住还是记下来继续（错误策略开关）。
import { authHeaders } from "../lib/adapters/config.js";
import { num } from "../lib/adapters/num.js";
const asList = (x) => Array.isArray(x) ? x : [];
function recordOf(a, tier) {
    const id = String(a.alpha_id ?? a.id ?? '');
    const used = a.settings_used && typeof a.settings_used === 'object' && !Array.isArray(a.settings_used)
        ? a.settings_used : null;
    const ev = (key) => a[key] === undefined || a[key] === null ? null : num(a[key], -1);
    return {
        alpha_id: id,
        expression: String(a.expression ?? a.expr ?? ''),
        region: String(a.region ?? ''),
        universe: String(a.universe ?? ''),
        sharpe: num(a.sharpe, 0),
        fitness: num(a.fitness, 0),
        turnover: num(a.turnover, 0),
        returns: a.returns === undefined ? undefined : num(a.returns, 0),
        longCount: a.longCount === undefined ? undefined : num(a.longCount, 0),
        shortCount: a.shortCount === undefined ? undefined : num(a.shortCount, 0),
        neutralization: used?.neutralization !== undefined
            ? String(used.neutralization)
            : (a.neutralization === undefined ? undefined : String(a.neutralization)),
        decay: used?.decay !== undefined
            ? num(used.decay, 0)
            : (a.decay === undefined ? undefined : num(a.decay, 0)),
        ...(used ? { settings_used: used } : {}),
        ...(Array.isArray(a.dataset_ids) ? { dataset_ids: a.dataset_ids.map(String) } : {}),
        ...(typeof a.is_atom === 'boolean' ? { is_atom: a.is_atom } : {}),
        ...(a.field_datasets && typeof a.field_datasets === 'object' && !Array.isArray(a.field_datasets)
            ? { field_datasets: a.field_datasets } : {}),
        self_corr: ev('self_corr'),
        prod_corr: ev('prod_corr'),
        yearly_ok: ev('yearly_ok'),
        two_year_sharpe: ev('two_year_sharpe'),
        two_year_source: typeof a.two_year_source === 'string' ? a.two_year_source : undefined,
        sub_universe_sharpe: ev('sub_universe_sharpe'),
        margin_zero_years: ev('margin_zero_years'),
        data_years: ev('data_years'),
        checks_fail: Array.isArray(a.check_failed) ? a.check_failed.map(String).filter(Boolean) : undefined,
        checks_warn: Array.isArray(a.check_warning) ? a.check_warning.map(String).filter(Boolean) : undefined,
        tier,
        discovered_at: String(a.discovered_at ?? new Date().toISOString()),
        source: 'wq/ingest',
    };
}
export function buildLandingBatch(groups) {
    const batch = [];
    const skipped = [];
    for (const [tier, raw] of groups) {
        for (const a of asList(raw)) {
            if (!a || typeof a !== 'object')
                continue;
            const id = String(a.alpha_id ?? a.id ?? '');
            if (!id) {
                skipped.push({ alpha_id: '', reason: '无 alpha_id，落库会造出一条查不到的记录' });
                continue;
            }
            if (/^mock-/i.test(id)) {
                skipped.push({ alpha_id: id, reason: '合成占位条目（alpha_id 以 mock- 开头），不入库' });
                continue;
            }
            batch.push(recordOf(a, tier));
        }
    }
    return { batch, skipped };
}
export async function submitAlphaBatch(base, batch, policy) {
    const empty = { ok: false, added: 0, updated: 0, total: 0, skipped: 0, dup: batch.length };
    const deny = (error) => {
        if (policy === 'throw')
            throw new Error(error);
        return { ...empty, error };
    };
    let res;
    try {
        res = await fetch(base + '/api/wq/alphas/ingest', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify({ alphas: batch }),
        });
    }
    catch (e) {
        return deny(`落库请求没发出去（${base} 不可达）：${e.message}`);
    }
    if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        return deny(`落库失败（${res.status}）：${body.error || '后端未就绪'}`);
    }
    const data = (await res.json().catch(() => ({})));
    if (!data.ok)
        return deny(data.error || '落库返回失败');
    const added = num(data.added, 0);
    return {
        ok: true, added, addedRaw: data.added, updated: num(data.updated, 0),
        total: num(data.total, 0), totalRaw: data.total,
        skipped: num(data.skipped, 0), dup: batch.length - added,
    };
}
