// @ts-nocheck
export const BRAIN_OPERATORS = [
    { name: "add", category: "Arithmetic", min: 2, max: 3, sig: "add(x, y, filter = false)" },
    { name: "multiply", category: "Arithmetic", min: 2, max: -1, sig: "multiply(x ,y, ... , filter=false)" },
    { name: "sign", category: "Arithmetic", min: 1, max: 1, sig: "sign(x)" },
    { name: "subtract", category: "Arithmetic", min: 2, max: 3, sig: "subtract(x, y, filter=false)" },
    { name: "pasteurize", category: "Arithmetic", min: 1, max: 1, sig: "pasteurize(x)" },
    { name: "log", category: "Arithmetic", min: 1, max: 1, sig: "log(x)" },
    { name: "max", category: "Arithmetic", min: 2, max: -1, sig: "max(x, y, ..)" },
    { name: "abs", category: "Arithmetic", min: 1, max: 1, sig: "abs(x)" },
    { name: "divide", category: "Arithmetic", min: 2, max: 2, sig: "divide(x, y)" },
    { name: "min", category: "Arithmetic", min: 1, max: -1, sig: "min(x, y ..)" },
    { name: "signed_power", category: "Arithmetic", min: 2, max: 2, sig: "signed_power(x, y)" },
    { name: "inverse", category: "Arithmetic", min: 1, max: 1, sig: "inverse(x)" },
    { name: "sqrt", category: "Arithmetic", min: 1, max: 1, sig: "sqrt(x)" },
    { name: "reverse", category: "Arithmetic", min: 1, max: 1, sig: "reverse(x)" },
    { name: "power", category: "Arithmetic", min: 2, max: 2, sig: "power(x, y)" },
    { name: "densify", category: "Arithmetic", min: 1, max: 1, sig: "densify(x)" },
    { name: "or", category: "Logical", min: 2, max: 2, sig: "or(input1, input2)" },
    { name: "and", category: "Logical", min: 2, max: 2, sig: "and(input1, input2)" },
    { name: "not", category: "Logical", min: 1, max: 1, sig: "not(x)" },
    { name: "is_nan", category: "Logical", min: 1, max: 1, sig: "is_nan(input)" },
    { name: "less", category: "Logical", min: 2, max: 2, sig: "less(x, y)" },
    { name: "equal", category: "Logical", min: 2, max: 2, sig: "equal(x, y)" },
    { name: "greater", category: "Logical", min: 2, max: 2, sig: "greater(x, y)" },
    { name: "if_else", category: "Logical", min: 3, max: 3, sig: "if_else(input1, input2, input 3)" },
    { name: "not_equal", category: "Logical", min: 2, max: 2, sig: "not_equal(x, y)" },
    { name: "less_equal", category: "Logical", min: 2, max: 2, sig: "less_equal(x, y)" },
    { name: "greater_equal", category: "Logical", min: 2, max: 2, sig: "greater_equal(x, y)" },
    { name: "ts_corr", category: "Time Series", min: 3, max: 3, sig: "ts_corr(x, y, d)" },
    { name: "ts_zscore", category: "Time Series", min: 2, max: 2, sig: "ts_zscore(x, d)" },
    { name: "ts_returns", category: "Time Series", min: 2, max: 3, sig: "ts_returns(x, d, mode = 1)" },
    { name: "ts_product", category: "Time Series", min: 2, max: 2, sig: "ts_product(x, d)" },
    { name: "ts_std_dev", category: "Time Series", min: 2, max: 2, sig: "ts_std_dev(x, d)" },
    { name: "ts_backfill", category: "Time Series", min: 1, max: 3, sig: "ts_backfill(x,lookback = d, k=1)" },
    { name: "days_from_last_change", category: "Time Series", min: 1, max: 1, sig: "days_from_last_change(x)" },
    { name: "last_diff_value", category: "Time Series", min: 2, max: 2, sig: "last_diff_value(x, d)" },
    { name: "ts_scale", category: "Time Series", min: 2, max: 3, sig: "ts_scale(x, d, constant = 0)" },
    { name: "ts_step", category: "Time Series", min: 1, max: 1, sig: "ts_step(1)" },
    { name: "ts_sum", category: "Time Series", min: 2, max: 2, sig: "ts_sum(x, d)" },
    { name: "ts_av_diff", category: "Time Series", min: 2, max: 2, sig: "ts_av_diff(x, d)" },
    { name: "ts_kurtosis", category: "Time Series", min: 2, max: 2, sig: "ts_kurtosis(x, d)" },
    { name: "ts_mean", category: "Time Series", min: 2, max: 2, sig: "ts_mean(x, d)" },
    { name: "ts_arg_max", category: "Time Series", min: 2, max: 2, sig: "ts_arg_max(x, d)" },
    { name: "ts_rank", category: "Time Series", min: 2, max: 3, sig: "ts_rank(x, d, constant = 0)" },
    { name: "ts_ir", category: "Time Series", min: 2, max: 2, sig: "ts_ir(x, d)" },
    { name: "ts_delay", category: "Time Series", min: 2, max: 2, sig: "ts_delay(x, d)" },
    { name: "ts_quantile", category: "Time Series", min: 2, max: 3, sig: "ts_quantile(x,d, driver=\"gaussian\" )" },
    { name: "ts_count_nans", category: "Time Series", min: 2, max: 2, sig: "ts_count_nans(x ,d)" },
    { name: "ts_covariance", category: "Time Series", min: 3, max: 3, sig: "ts_covariance(y, x, d)" },
    { name: "ts_decay_linear", category: "Time Series", min: 2, max: 3, sig: "ts_decay_linear(x, d, dense = false)" },
    { name: "ts_arg_min", category: "Time Series", min: 2, max: 2, sig: "ts_arg_min(x, d)" },
    { name: "ts_regression", category: "Time Series", min: 3, max: 5, sig: "ts_regression(y, x, d, lag = 0, rettype = 0)" },
    { name: "ts_max_diff", category: "Time Series", min: 2, max: 2, sig: "ts_max_diff(x, d)" },
    { name: "kth_element", category: "Time Series", min: 3, max: 4, sig: "kth_element(x, d, k, ignore=“NaN”)" },
    { name: "hump", category: "Time Series", min: 1, max: 2, sig: "hump(x, hump = 0.01)" },
    { name: "ts_delta", category: "Time Series", min: 2, max: 2, sig: "ts_delta(x, d)" },
    { name: "ts_target_tvr_decay", category: "Time Series", min: 1, max: 4, sig: "ts_target_tvr_decay(x, lambda_min=0, lambda_max=1, target_tvr=0.1)" },
    { name: "ts_target_tvr_hump", category: "Time Series", min: 1, max: 4, sig: "ts_target_tvr_hump(x, lambda_min=0, lambda_max=1, target_tvr=0.1)" },
    { name: "winsorize", category: "Cross Sectional", min: 1, max: 2, sig: "winsorize(x, std=4)" },
    { name: "rank", category: "Cross Sectional", min: 1, max: 2, sig: "rank(x, rate=2)" },
    { name: "vector_neut", category: "Cross Sectional", min: 2, max: 2, sig: "vector_neut(x, y)" },
    { name: "zscore", category: "Cross Sectional", min: 1, max: 1, sig: "zscore(x)" },
    { name: "scale", category: "Cross Sectional", min: 1, max: 4, sig: "scale(x, scale=1, longscale=1, shortscale=1)" },
    { name: "normalize", category: "Cross Sectional", min: 1, max: 3, sig: "normalize(x, useStd = false, limit = 0.0)" },
    { name: "quantile", category: "Cross Sectional", min: 1, max: 3, sig: "quantile(x, driver = gaussian, sigma = 1.0)" },
    { name: "vec_min", category: "Vector", min: 1, max: 1, sig: "vec_min(x)" },
    { name: "vec_count", category: "Vector", min: 1, max: 1, sig: "vec_count(x)" },
    { name: "vec_sum", category: "Vector", min: 1, max: 1, sig: "vec_sum(x)" },
    { name: "vec_max", category: "Vector", min: 1, max: 1, sig: "vec_max(x)" },
    { name: "vec_avg", category: "Vector", min: 1, max: 1, sig: "vec_avg(x)" },
    { name: "vec_stddev", category: "Vector", min: 1, max: 1, sig: "vec_stddev(x)" },
    { name: "vec_range", category: "Vector", min: 1, max: 1, sig: "vec_range(x)" },
    { name: "bucket", category: "Transformational", min: 3, max: 6, sig: "bucket(rank(x), range=“0, 1, 0.1”, skipBoth=False, NaNGroup=False)" },
    { name: "tail", category: "Transformational", min: 1, max: 4, sig: "tail(x, lower = 0, upper = 0, newval = 0)" },
    { name: "trade_when", category: "Transformational", min: 3, max: 3, sig: "trade_when(x, y, z)" },
    { name: "group_mean", category: "Group", min: 3, max: 3, sig: "group_mean(x, weight, group)" },
    { name: "group_rank", category: "Group", min: 2, max: 2, sig: "group_rank(x, group)" },
    { name: "group_backfill", category: "Group", min: 3, max: 4, sig: "group_backfill(x, group, d, std = 4.0)" },
    { name: "group_scale", category: "Group", min: 2, max: 2, sig: "group_scale(x, group)" },
    { name: "group_count", category: "Group", min: 2, max: 2, sig: "group_count(x, group)" },
    { name: "group_zscore", category: "Group", min: 2, max: 2, sig: "group_zscore(x, group)" },
    { name: "group_std_dev", category: "Group", min: 2, max: 2, sig: "group_std_dev(x, group)" },
    { name: "group_sum", category: "Group", min: 2, max: 2, sig: "group_sum(x, group)" },
    { name: "group_neutralize", category: "Group", min: 2, max: 2, sig: "group_neutralize(x, group)" },
    { name: "group_cartesian_product", category: "Group", min: 2, max: 2, sig: "group_cartesian_product(g1, g2)" },
];
export const BRAIN_OPERATOR_NAMES = new Set(BRAIN_OPERATORS.map((o) => o.name));
export const BRAIN_OPERATORS_BY_NAME = Object.fromEntries(BRAIN_OPERATORS.map((o) => [o.name, o]));
/**
 * 扩展层：老项目 AST 校验器（validator.py supported_functions，带 min/max/param_names）
 * 与 expr_validator.py 白名单并集中，核心 84 件之外的算子。sig 里 `= 字面量` 的槽
 * 只抄老语料注明了默认值的那几件（keyword_only：位置传平台会拒）；没给字面量的写平槽。
 * 分组/回归/分布类老语料与平台文档都认得，但本账号 validOp.json dump 没收、其中
 * ts_min/ts_max/ts_skewness 等分布类有实测失败记录 —— 所以只放行到「目录外警告」，
 * 永不进核心层（核心层是预检与 repair 的烧配额前真值）。
 */
export const BRAIN_OPERATORS_EXTENDED = [
    // ── Group（老 AST 目录缺的那批分组算子）──
    { name: "group_min", category: "Group", min: 2, max: 2, sig: "group_min(x, group)" },
    { name: "group_median", category: "Group", min: 2, max: 2, sig: "group_median(x, group)" },
    { name: "group_max", category: "Group", min: 2, max: 2, sig: "group_max(x, group)" },
    { name: "group_vector_proj", category: "Group", min: 3, max: 3, sig: "group_vector_proj(x, y, group)" },
    { name: "group_normalize", category: "Group", min: 2, max: 5, sig: "group_normalize(x, group, ...)" },
    { name: "group_extra", category: "Group", min: 3, max: 3, sig: "group_extra(x, weight, group)" },
    { name: "group_multi_regression", category: "Group", min: 4, max: 9, sig: "group_multi_regression(y, x1, x2, x3, ...)" },
    { name: "group_coalesce", category: "Group", min: 4, max: 4, sig: "group_coalesce(original_group, group2, group3, group4)" },
    { name: "group_percentage", category: "Group", min: 2, max: 3, sig: "group_percentage(x, group, percentage)" },
    { name: "group_vector_neut", category: "Group", min: 3, max: 3, sig: "group_vector_neut(x, y, group)" },
    { name: "combo_a", category: "Group", min: 1, max: 3, sig: "combo_a(x, ...)" },
    // ── Transformational ──
    { name: "right_tail", category: "Transformational", min: 1, max: 2, sig: "right_tail(x, t)" },
    { name: "left_tail", category: "Transformational", min: 1, max: 2, sig: "left_tail(x, t)" },
    { name: "generate_stats", category: "Transformational", min: 1, max: 1, sig: "generate_stats(x)" },
    { name: "clamp", category: "Transformational", min: 1, max: 3, sig: "clamp(x, lower, upper)" },
    { name: "keep", category: "Transformational", min: 2, max: 3, sig: "keep(x, condition, period)" },
    { name: "replace", category: "Transformational", min: 3, max: 3, sig: "replace(x, target, dest)" },
    { name: "filter", category: "Transformational", min: 3, max: 3, sig: "filter(x, h, t)" },
    { name: "one_side", category: "Transformational", min: 2, max: 2, sig: "one_side(x, side)" },
    { name: "scale_down", category: "Transformational", min: 2, max: 2, sig: "scale_down(x, constant)" },
    { name: "convert", category: "Transformational", min: 1, max: 2, sig: "convert(x, mode)" },
    // ── Cross Sectional ──
    { name: "regression_proj", category: "Cross Sectional", min: 2, max: 2, sig: "regression_proj(y, x)" },
    { name: "regression_neut", category: "Cross Sectional", min: 2, max: 2, sig: "regression_neut(y, x)" },
    { name: "multi_regression", category: "Cross Sectional", min: 2, max: 100, sig: "multi_regression(y, x1, x2, ...)" },
    { name: "rank_by_side", category: "Cross Sectional", min: 1, max: 3, sig: "rank_by_side(x, rate, scale)" },
    { name: "truncate", category: "Cross Sectional", min: 1, max: 2, sig: "truncate(x, maxPercent)" },
    { name: "vector_proj", category: "Cross Sectional", min: 2, max: 2, sig: "vector_proj(x, y)" },
    { name: "generalized_rank", category: "Cross Sectional", min: 1, max: 2, sig: "generalized_rank(x, m)" },
    { name: "rank_gmean_amean_diff", category: "Cross Sectional", min: 4, max: 4, sig: "rank_gmean_amean_diff(x1, x2, x3, x4)" },
    // ── Time Series ──
    { name: "ts_entropy", category: "Time Series", min: 2, max: 2, sig: "ts_entropy(x, d)" },
    { name: "ts_co_kurtosis", category: "Time Series", min: 3, max: 3, sig: "ts_co_kurtosis(x, y, d)" },
    { name: "ts_co_skewness", category: "Time Series", min: 3, max: 3, sig: "ts_co_skewness(x, y, d)" },
    { name: "inst_tvr", category: "Time Series", min: 2, max: 2, sig: "inst_tvr(x, d)" },
    { name: "ts_decay_exp_window", category: "Time Series", min: 2, max: 3, sig: "ts_decay_exp_window(x, d, factor)" },
    { name: "ts_min_max_diff", category: "Time Series", min: 2, max: 3, sig: "ts_min_max_diff(x, d, f = 0.5)" },
    { name: "ts_min_max_cps", category: "Time Series", min: 2, max: 3, sig: "ts_min_max_cps(x, d, f = 2)" },
    { name: "ts_max", category: "Time Series", min: 2, max: 2, sig: "ts_max(x, d)" },
    { name: "ts_min", category: "Time Series", min: 2, max: 2, sig: "ts_min(x, d)" },
    { name: "ts_median", category: "Time Series", min: 2, max: 2, sig: "ts_median(x, d)" },
    { name: "ts_min_diff", category: "Time Series", min: 2, max: 2, sig: "ts_min_diff(x, d)" },
    { name: "ts_skewness", category: "Time Series", min: 2, max: 2, sig: "ts_skewness(x, d)" },
    { name: "ts_theilsen", category: "Time Series", min: 3, max: 3, sig: "ts_theilsen(x, y, d)" },
    { name: "hump_decay", category: "Time Series", min: 1, max: 2, sig: "hump_decay(x, p = 0)" },
    { name: "ts_weighted_decay", category: "Time Series", min: 1, max: 2, sig: "ts_weighted_decay(x, k = 0.5)" },
    { name: "jump_decay", category: "Time Series", min: 2, max: 4, sig: "jump_decay(x, d, sensitivity = 0.5, force = 0.1)" },
    { name: "ts_moment", category: "Time Series", min: 2, max: 3, sig: "ts_moment(x, d, k = 0)" },
    { name: "ts_poly_regression", category: "Time Series", min: 3, max: 4, sig: "ts_poly_regression(y, x, d, k = 1)" },
    { name: "ts_target_tvr_delta_limit", category: "Time Series", min: 2, max: 5, sig: "ts_target_tvr_delta_limit(x, y, lambda_min = 0, lambda_max = 1, target_tvr = 0.1)" },
    { name: "ts_delta_limit", category: "Time Series", min: 2, max: 3, sig: "ts_delta_limit(x, y, limit_volume = 0.1)" },
    { name: "ts_percentage", category: "Time Series", min: 2, max: 3, sig: "ts_percentage(x, d, percentage)" },
    { name: "ts_partial_corr", category: "Time Series", min: 4, max: 4, sig: "ts_partial_corr(x, y, z, d)" },
    { name: "ts_triple_corr", category: "Time Series", min: 4, max: 4, sig: "ts_triple_corr(x, y, z, d)" },
    { name: "ts_rank_gmean_amean_diff", category: "Time Series", min: 5, max: 5, sig: "ts_rank_gmean_amean_diff(x1, x2, x3, x4, d)" },
    { name: "ts_vector_neut", category: "Time Series", min: 3, max: 3, sig: "ts_vector_neut(x, y, d)" },
    { name: "ts_vector_proj", category: "Time Series", min: 3, max: 3, sig: "ts_vector_proj(x, y, d)" },
    // ── Special ──
    { name: "inst_pnl", category: "Special", min: 1, max: 1, sig: "inst_pnl(x)" },
    { name: "self_corr", category: "Special", min: 1, max: 1, sig: "self_corr(x)" },
    { name: "in", category: "Special", min: 2, max: 2, sig: "in(x, y)" },
    { name: "universe_size", category: "Special", min: 0, max: 0, sig: "universe_size()" },
    // ── Logical ──
    { name: "is_not_nan", category: "Logical", min: 1, max: 1, sig: "is_not_nan(x)" },
    { name: "is_finite", category: "Logical", min: 1, max: 1, sig: "is_finite(x)" },
    // ── Vector ──
    { name: "vec_kurtosis", category: "Vector", min: 1, max: 1, sig: "vec_kurtosis(x)" },
    { name: "vec_skewness", category: "Vector", min: 1, max: 1, sig: "vec_skewness(x)" },
    { name: "vec_choose", category: "Vector", min: 2, max: 2, sig: "vec_choose(x, nth)" },
    { name: "vec_powersum", category: "Vector", min: 1, max: 2, sig: "vec_powersum(x, constant)" },
    { name: "vec_percentage", category: "Vector", min: 1, max: 2, sig: "vec_percentage(x, percentage)" },
    { name: "vec_ir", category: "Vector", min: 1, max: 1, sig: "vec_ir(x)" },
    { name: "vec_norm", category: "Vector", min: 1, max: 1, sig: "vec_norm(x)" },
    { name: "vec_filter", category: "Vector", min: 1, max: 2, sig: "vec_filter(vec, value)" },
    // ── Arithmetic ──
    { name: "purify", category: "Arithmetic", min: 1, max: 1, sig: "purify(x)" },
    { name: "arc_tan", category: "Arithmetic", min: 1, max: 1, sig: "arc_tan(x)" },
    { name: "arc_cos", category: "Arithmetic", min: 1, max: 1, sig: "arc_cos(x)" },
    { name: "arc_sin", category: "Arithmetic", min: 1, max: 1, sig: "arc_sin(x)" },
    { name: "sigmoid", category: "Arithmetic", min: 1, max: 1, sig: "sigmoid(x)" },
    { name: "tanh", category: "Arithmetic", min: 1, max: 1, sig: "tanh(x)" },
    { name: "exp", category: "Arithmetic", min: 1, max: 1, sig: "exp(x)" },
    { name: "round", category: "Arithmetic", min: 1, max: 1, sig: "round(x)" },
    { name: "round_down", category: "Arithmetic", min: 1, max: 2, sig: "round_down(x, f)" },
    { name: "floor", category: "Arithmetic", min: 1, max: 1, sig: "floor(x)" },
    { name: "ceiling", category: "Arithmetic", min: 1, max: 1, sig: "ceiling(x)" },
    { name: "fraction", category: "Arithmetic", min: 1, max: 1, sig: "fraction(x)" },
    { name: "s_log_1p", category: "Arithmetic", min: 1, max: 1, sig: "s_log_1p(x)" },
    { name: "log_diff", category: "Arithmetic", min: 1, max: 1, sig: "log_diff(x)" },
    { name: "nan_mask", category: "Arithmetic", min: 2, max: 2, sig: "nan_mask(x, y)" },
    { name: "to_nan", category: "Arithmetic", min: 1, max: 3, sig: "to_nan(x, value = 0, reverse = false)" },
    { name: "nan_out", category: "Arithmetic", min: 1, max: 3, sig: "nan_out(x, lower = 0, upper = 0)" },
    { name: "is_not_finite", category: "Arithmetic", min: 1, max: 1, sig: "is_not_finite(x)" },
    { name: "negate", category: "Arithmetic", min: 1, max: 1, sig: "negate(x)" },
    // ── Reduce ──
    { name: "reduce_avg", category: "Reduce", min: 1, max: 2, sig: "reduce_avg(input, threshold)" },
    { name: "reduce_choose", category: "Reduce", min: 2, max: 3, sig: "reduce_choose(input, nth, ignoreNan)" },
    { name: "reduce_count", category: "Reduce", min: 2, max: 2, sig: "reduce_count(input, threshold)" },
    { name: "reduce_ir", category: "Reduce", min: 1, max: 1, sig: "reduce_ir(input)" },
    { name: "reduce_kurtosis", category: "Reduce", min: 1, max: 1, sig: "reduce_kurtosis(input)" },
    { name: "reduce_max", category: "Reduce", min: 1, max: 1, sig: "reduce_max(input)" },
    { name: "reduce_min", category: "Reduce", min: 1, max: 1, sig: "reduce_min(input)" },
    { name: "reduce_norm", category: "Reduce", min: 1, max: 1, sig: "reduce_norm(input)" },
    { name: "reduce_percentage", category: "Reduce", min: 1, max: 2, sig: "reduce_percentage(input, percentage)" },
    { name: "reduce_powersum", category: "Reduce", min: 1, max: 3, sig: "reduce_powersum(input, constant, precise)" },
    { name: "reduce_range", category: "Reduce", min: 1, max: 1, sig: "reduce_range(input)" },
    { name: "reduce_skewness", category: "Reduce", min: 1, max: 1, sig: "reduce_skewness(input)" },
    { name: "reduce_stddev", category: "Reduce", min: 1, max: 2, sig: "reduce_stddev(input, threshold)" },
    { name: "reduce_sum", category: "Reduce", min: 1, max: 1, sig: "reduce_sum(input)" },
];
/** 扩展层算子名集合（verify 判「目录外」用；与核心层零交集是测试锁的判据） */
export const BRAIN_EXTENDED_NAMES = new Set(BRAIN_OPERATORS_EXTENDED.map((o) => o.name));
export const BRAIN_OPERATORS_EXTENDED_BY_NAME = Object.fromEntries(BRAIN_OPERATORS_EXTENDED.map((o) => [o.name, o]));
/**
 * ★ 本账号**实测不可用**的算子（2026-10-07 从「扩展层目录」里挖出来的）
 *
 *   为什么要单独一张表：**「在目录里」≠「本账号跑得通」**。
 *   `ts_min` / `ts_max` 登记在扩展层（老项目 AST 目录 + 官方语料都认得它们），
 *   但本文件头注已记：**2026-10-01 真机实测二者编译失败 ⇒ 父批 ERROR、兄弟子批全 CANCELLED**
 *   （SKILL §IND 实战也记了同一批分布类算子在 IND 全灭）。
 *
 *   而平台的连坐是**按批**的、额度**照扣**（`SKILL.md:82`）⇒ 一条用了它们的表达式
 *   进了 10 条一批，会把同批另外 9 条一起送掉。
 *   ⇒ 扩展层「降级为警告放行」在**烧配额**这件事上不成立：准入门必须硬拒。
 *
 *   两处必须读这张表（单一真相源，不各写一份）：
 *     · `verifyExec`（语法门）—— 在「未知算子」分支**之前**查
 *     · `screenForQueue`（储存器入队准入）
 */
export const BRAIN_ACCOUNT_BLOCKED = {
    ts_min: '本账号 2026-10-01 实测编译失败（父批 ERROR + 兄弟子批全 CANCELLED）',
    ts_max: '本账号 2026-10-01 实测编译失败（父批 ERROR + 兄弟子批全 CANCELLED）',
};
/** 两层并集（核心优先）：字段/算子区分（exprFieldNames）等「只认名字」的场合用这份 */
export const BRAIN_OPERATORS_ALL_BY_NAME = {
    ...BRAIN_OPERATORS_EXTENDED_BY_NAME,
    ...BRAIN_OPERATORS_BY_NAME,
};
const isQuote = (ch) => ch === '"' || ch === '“' || ch === '”' || ch === "'";
function slotOf(text) {
    const t = text.trim();
    const eq = t.indexOf('=');
    if (eq > 0)
        return { name: t.slice(0, eq).trim(), named: true };
    return { name: t, named: false };
}
export function sigSlots(sig) {
    const open = sig.indexOf('(');
    const close = sig.lastIndexOf(')');
    if (open < 0 || close <= open)
        return [];
    const body = sig.slice(open + 1, close);
    const out = [];
    let depth = 0;
    let cur = '';
    let inQuote = false;
    for (const ch of body) {
        if (inQuote) {
            cur += ch;
            if (isQuote(ch))
                inQuote = false;
            continue;
        }
        if (isQuote(ch)) {
            inQuote = true;
            cur += ch;
            continue;
        }
        if (ch === '(') {
            depth++;
            cur += ch;
            continue;
        }
        if (ch === ')') {
            depth--;
            cur += ch;
            continue;
        }
        if (ch === ',' && depth === 0) {
            out.push(slotOf(cur));
            cur = '';
            continue;
        }
        cur += ch;
    }
    if (cur.trim())
        out.push(slotOf(cur));
    return out;
}
/**
 * 平台对「超出必填 input 数」的实参要求**具名写法**（`winsorize(x, std=4)`），
 * 按位置传会被判 `Invalid number of inputs : 2, should be exactly 1 input(s)`
 * —— 2026-09-28 两条对照仿真实测：具名 ⇒ COMPLETE，位置 ⇒ ERROR。
 * 这条函数把 sig 里那些 `name = 默认值` 的槽位认出来，供语法门逐条比对实参原文。
 * 可变参算子（`max === -1`，如 `multiply(a, b, c)`）不适用：它的多实参本来就是位置的。
 *
 * **只限默认值是字面量的那些槽。** 第二十五轮照抄语料配方时暴露了另一半：
 * `ts_backfill(x, lookback = d, k=1)` 里的 `d` 不是字面量而是**参数占位名**（文档用它表示
 * 「这里传一个窗口」），语料与平台实际都收位置写法。一律要求具名就会把合法的语料配方判死 ——
 * 那是 T-82 ①「门把自家预设全判死」同一种病换了方向，而且这次闸门是我自己刚加的。
 */
export function unnamedExtraArgs(op, argTexts) {
    if (op.max === -1)
        return [];
    const slots = sigSlots(op.sig);
    const bad = [];
    for (let s = Math.max(1, op.min); s < argTexts.length; s++) {
        const slot = slots[s];
        if (!slot || !slot.named)
            continue;
        if (!isLiteralDefault(op.sig, slot.name))
            continue; // 默认值是参数占位名 ⇒ 位置写法合法
        if (!/^[A-Za-z_]\w*\s*=/u.test(argTexts[s]))
            bad.push({ index: s, expected: `${slot.name}=` });
    }
    return bad;
}
/**
 * 这个具名槽的默认值是**字面量**（`4` / `0.01` / `false` / `"gaussian"`）还是**参数占位名**
 * （`d`、`group`）。前者位置传会被平台拒（winsorize 实测），后者位置传是正常写法
 * （ts_backfill 语料实测）。判据用形状：数字、`true/false`、引号串算字面量，其余算占位名。
 */
function isLiteralDefault(sig, name) {
    const open = sig.indexOf('(');
    const close = sig.lastIndexOf(')');
    if (open < 0 || close <= open)
        return false;
    const parts = [];
    let depth = 0;
    let inQuote = false;
    let cur = '';
    for (const ch of sig.slice(open + 1, close)) {
        if (inQuote) {
            cur += ch;
            if (ch === '"' || ch === '“' || ch === '”')
                inQuote = false;
            continue;
        }
        if (ch === '"' || ch === '“' || ch === '”') {
            inQuote = true;
            cur += ch;
            continue;
        }
        if (ch === '(')
            depth++;
        else if (ch === ')')
            depth--;
        if (ch === ',' && depth === 0) {
            parts.push(cur);
            cur = '';
            continue;
        }
        cur += ch;
    }
    if (cur.trim())
        parts.push(cur);
    for (const p of parts) {
        const eq = p.indexOf('=');
        if (eq <= 0 || p.slice(0, eq).trim() !== name)
            continue;
        const def = p.slice(eq + 1).trim();
        return /^-?\d/u.test(def) || /^(true|false)$/i.test(def) || /^["“']/u.test(def);
    }
    return false;
}
