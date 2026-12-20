// @ts-nocheck
// 一阶表达式工厂 —— 复刻归档版 machine_lib_expression.first_order_factory
// 归档源：Alpha-Node X VUE 「digging_1step → first_order_factory」。
// 等价口径（逐条对齐，见归档 machine_lib_expression.py 头注 + 1step records 核验）：
//   字段全包装 winsorize(ts_backfill(field,120),std=4)，backfill 版本 ts_backfill(field,120)
//   裸 full + 裸 backfill 各 1 条
//   winsorize 算子跳过（已含在字段包装里）
//   BACKFILL_ONLY_OPS 只配 backfill；其余 ts_* 五窗口 full+backfill 双版本；非 ts_ 双版本单参数
/** 归档 config.py：basic_ops(14) + ts_ops(16) = 30，不含 group_ops。 */
export const BASIC_OPS = [
    'log', 'sqrt', 'reverse', 'rank', 'zscore', 'normalize',
    'abs', 'sign', 'inverse', 'winsorize', 'quantile', 'scale',
    'densify', 'days_from_last_change',
];
export const TS_OPS = [
    'ts_rank', 'ts_zscore', 'ts_delta', 'ts_sum', 'ts_mean',
    'ts_arg_min', 'ts_arg_max', 'ts_quantile', 'ts_av_diff', 'ts_std_dev',
    'ts_delay', 'ts_scale', 'ts_decay_linear', 'ts_product',
    'ts_backfill', 'ts_count_nans',
];
export const OPS_SET = [...BASIC_OPS, ...TS_OPS];
export const WINDOWS = [5, 22, 66, 120, 240];
export const BACKFILL_WINDOW = 120;
// 归档 machine_lib_expression.py 的 BACKFILL_ONLY_OPS：只出 backfill 版本。
// 归档头注明确 ts_decay_linear 属此类（records 中 0 个 full 版本）；
// 其余按归档原表逐字保留。
export const BACKFILL_ONLY_OPS = new Set([
    'abs', 'sign', 'inverse', 'log', 'sqrt', 'reverse',
    'ts_decay_linear', 'ts_backfill', 'ts_delay', 'ts_scale',
]);
/** full 字段包装：winsorize(ts_backfill(raw,120),std=4) */
export function wrapFull(field) {
    return `winsorize(ts_backfill(${field}, ${BACKFILL_WINDOW}), std=4)`;
}
/** backfill 字段包装：ts_backfill(raw,120) */
export function wrapBackfill(field) {
    return `ts_backfill(${field}, ${BACKFILL_WINDOW})`;
}
/** 从 full 字段还原 backfill 字段（归档用字符串切分，同口径） */
export function toBackfill(field) {
    if (field.startsWith('winsorize(') && field.endsWith(', std=4)')) {
        return field.slice('winsorize('.length, -', std=4)'.length);
    }
    return field;
}
/** 复刻 first_order_factory(fields, ops_set=OPS_SET)。入参 fields 是 raw 字段名列表。 */
export function firstOrderFactory(rawFields, opsSet = OPS_SET) {
    const out = [];
    for (const raw of rawFields) {
        const field = wrapFull(raw);
        const bf = wrapBackfill(raw);
        // 1+2 裸字段
        out.push(field);
        out.push(bf);
        for (const op of opsSet) {
            if (op === 'winsorize')
                continue;
            const bfOnly = BACKFILL_ONLY_OPS.has(op);
            if (op.startsWith('ts_')) {
                for (const d of WINDOWS) {
                    if (!bfOnly)
                        out.push(`${op}(${field}, ${d})`);
                    out.push(`${op}(${bf}, ${d})`);
                }
            }
            else {
                if (!bfOnly)
                    out.push(`${op}(${field})`);
                out.push(`${op}(${bf})`);
            }
        }
    }
    return out;
}
/** 归档 shuffle_and_limit：随机打乱 + 截断（max_run=0 不限）。seed 可选便于复现。 */
export function shuffleAndLimit(alphas, maxRun = 0, rnd = Math.random) {
    const arr = alphas.slice();
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    const n = Number(maxRun) || 0;
    return n > 0 ? arr.slice(0, n) : arr;
}
/** 归档 exclude_backtested 的 key：dataset|region|step|universe|neutralization 五维。 */
export function dedupKey(datasetId, region, step, universe, neutralization) {
    return [datasetId, region, step, universe, neutralization].join('|');
}
/** 达标判据：归档 digging_loop.py 三处一致：
 *  sharpe>=sharpe_th && fitness>=fitness_th && longCount<=longCount_th && shortCount<=shortCount_th
 */
export function isPassing(row, th) {
    const num = (v, d = NaN) => {
        const n = Number(v);
        return Number.isFinite(n) ? n : d;
    };
    const sharpe = num(row.sharpe, NaN);
    const fitness = num(row.fitness, NaN);
    const longCount = num(row.longCount, NaN);
    const shortCount = num(row.shortCount, NaN);
    return (Number.isFinite(sharpe) && sharpe >= num(th.sharpe_th, 1) &&
        Number.isFinite(fitness) && fitness >= num(th.fitness_th, 0.5) &&
        Number.isFinite(longCount) && longCount <= num(th.longCount_th, 100) &&
        Number.isFinite(shortCount) && shortCount <= num(th.shortCount_th, 100));
}
