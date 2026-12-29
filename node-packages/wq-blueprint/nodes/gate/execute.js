// wq/gate 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { num } from "../../lib/adapters/num.js";
import { ok, pick, str } from "../../shared/exec-helpers.js";
import { RA_CHECK_NAMES } from "../../shared/ra-checks.js";
import { evidenceMissing } from "../../shared/evidence-absent.js";
import { gateLine } from "../../shared/gate-source.js";
// T7：batch 入站读取兼容载体。语义与壳 src/core-data-carrier.ts 的 asCarrier 一致——
// 载体原样返回（同引用，不复制）、裸数组包成载体、非法值（null/undefined/标量/半截对象）null。
// 契约 R2 禁止包内 import 壳源码，故在此就地实现，不依赖壳。
const isCarrier = (v) => {
    if (!v || typeof v !== 'object' || Array.isArray(v))
        return false;
    if (v.__carrier__ !== 'aziya.geo.v1')
        return false;
    const levels = v.levels;
    if (!levels || typeof levels !== 'object' || Array.isArray(levels))
        return false;
    const proto = Object.getPrototypeOf(levels);
    return proto === Object.prototype || proto === null;
};
const asCarrier = (v) => {
    if (isCarrier(v))
        return v;
    if (!Array.isArray(v))
        return null;
    const point = {};
    for (let i = 0; i < v.length; i++)
        point[i] = { value: v[i] };
    return { __carrier__: 'aziya.geo.v1', levels: { detail: {}, point } };
};
// batch 读取：载体 → 取 detail 层 index 0 的行列表（digging 输出口径）；
// 裸数组原样返回；其它非法值按空批次处理（与 arr() 空数组同权，行为不变）。
const batchRows = (input) => {
    const c = asCarrier(input);
    if (!c)
        return [];
    // 载体：digging 输出口径把行列表放 detail 层 index 0；
    // 裸数组经 asCarrier 包成 point 层（每项 { value: 原值 }），回读 point 的 value。
    const rows = c.levels?.detail?.[0];
    if (Array.isArray(rows))
        return rows;
    const point = c.levels?.point;
    if (point && typeof point === 'object') {
        const out = [];
        for (const key of Object.keys(point)) {
            const cell = point[key];
            if (cell && typeof cell === 'object' && 'value' in cell)
                out.push(cell.value);
        }
        return out;
    }
    return [];
};
export function gateExec(inputs, wv, ctx) {
    const batch = batchRows(inputs?.batch);
    // 漏跑提示（2026-12-04）：画布运行会自动带全部上游；单独点本节点只跑自己，batch 恒空 ⇒ 静默零过线
    if (!batch.length)
        ctx?.log?.('[WQ] gate 入站 batch 为空 —— 若想跑整条链请点本节点（画布会自动带上全部上游）；单独运行上游节点不会推进到这里');
    // 门槛基础值来自 region-gates.json（d0/CHN 覆写只维护一处）；旋钮只加严、不放宽到平台红线外。
    const knobs = { sharpeMin: pick(inputs, wv, 'sharpe_min'), fitnessMin: pick(inputs, wv, 'fitness_min') };
    const selfCorrMax = num(pick(inputs, wv, 'self_corr_max'), 0.4);
    const prodCorrMax = num(pick(inputs, wv, 'prod_corr_max'), 0.7);
    const turnoverMin = num(pick(inputs, wv, 'turnover_min'), 0.01);
    const turnoverMax = num(pick(inputs, wv, 'turnover_max'), 0.70);
    const yearlyRequired = str(pick(inputs, wv, 'yearly_required'), 'true') !== 'false';
    // 这两条旋钮一直在面板上，也一直在图里的 widgetValues 里写着（wq_gate 现在是
    // 1.6 / 10），但执行器从不读 ⇒ 标了不生效（§1.6）。缺省 0 = 不由本地判，
    // 因为「多少算过线」是平台口径，只有调用方显式设了才拦 —— 这样单测里没设的
    // 形状照旧，而图里已设的值从此真的在挡人。
    const twoYearMin = num(pick(inputs, wv, 'two_year_sharpe_min'), 0);
    const marginMinBp = num(pick(inputs, wv, 'margin_min_bp'), 0);
    // ★ 软提醒旋钮（2026-10-08 群内方法 ③-2）：只挂 warnings 不拦人——
    //   tvr 出 12%±3 带（群内：「AI 常被虚假的高 s/f 骗了」）、margin <10%（OS 表现差、影响 VF）。
    //   默认开启；两个 tvr 旋钮设 0 = 关闭提醒。margin_warn_pct 设 0 = 关闭。
    const tvrWarnLow = num(pick(inputs, wv, 'tvr_warn_low'), 0.09);
    const tvrWarnHigh = num(pick(inputs, wv, 'tvr_warn_high'), 0.15);
    const marginWarnPct = num(pick(inputs, wv, 'margin_warn_pct'), 10);
    const submittable = [];
    const promising = [];
    const reject = [];
    const failures = [];
    for (const a of batch) {
        const gate = gateLine(a.region, a.delay, knobs);
        const sharpeMin = gate.sh;
        const fitnessMin = gate.fit;
        const sharpe = num(a.sharpe, -99);
        const fitness = num(a.fitness, -99);
        // null 与 undefined 同权处理：`Number(null)===0`，而「相关性 0」「年度 margin 全非零」是
        // 最好的可能值 —— 让 JSON 里的 null 走进 num() 会把「平台没给证据」读成「证据完美」并放行。
        const ev = (v) => (v === undefined || v === null ? -1 : num(v, -1));
        const selfCorr = ev(a.self_corr);
        const prodCorr = ev(a.prod_corr);
        const turnover = ev(a.turnover);
        const longCount = ev(a.longCount);
        const shortCount = ev(a.shortCount);
        const yearlyOk = ev(a.yearly_ok);
        const twoYear = ev(a.two_year_sharpe);
        const marginBp = ev(a.margin_bp);
        const id = str(a.alpha_id || a.id, 'alpha-?');
        if (sharpe === -99 || fitness === -99) {
            reject.push({ ...a, failure_category: 'MISSING_METRICS' });
            failures.push(`${id}: 缺指标`);
            continue;
        }
        // 平台裁决优先于本地阈值：本地门里没有 LOW_2Y_SHARPE / POWER_POOL_* 这些项，
        // 只看本地数值会把平台根本不接受的候选报成可提交（实测 levPMQOe 即此形状：
        // 本地 sharpe/fitness/turnover/多空四道全过，平台 LOW_2Y_SHARPE FAIL 1.58 vs 0.88）。
        const platformFailed = Array.isArray(a.check_failed) ? a.check_failed.map(String).filter(Boolean) : [];
        if (platformFailed.length) {
            reject.push({ ...a, failure_category: 'PLATFORM_CHECK_FAIL', platform_failed: platformFailed });
            failures.push(`${id}: 平台检查未过 ${platformFailed.join(', ')}（本地阈值全过也不判可提交）`);
            continue;
        }
        // 检查表「有没有」本身就是证据（外部 wqb-quality-gate 的判据：platform_submit_ok =
        // bool(checks) and not failed_checks —— 空表不等于全过）。实测 levY8gVO/rKOw50o9 刚
        // 仿真完时 /check 回 200 但无数组，只判 FAIL 名单就会把「平台还没出检查」读成「平台全过」。
        // 只认声明去取过的行（带 checks_count 位 = brain 引擎）；mock 行没有这个位，仍由本地阈值判。
        const pendingChecks = a.checks_pending === true
            || (a.checks_count !== undefined && a.checks_count !== null && num(a.checks_count, 0) === 0);
        // 平台 WARNING 分两种（外部口径：只有名单内的硬项警告判死，名单外属诊断）：
        // LOW_2Y / IS_LADDER / SUB_UNIVERSE / CONCENTRATED_WEIGHT 这些是平台自己的硬门，
        // 警告就是「这一项没过」，不能因为字面不是 FAIL 就放行。
        // 平台 WARNING 里属于「提交门会数」的那些名字必须一起拦。名单不是我猜的，是从语料
        // `wqb-quality-gate`（`RA_CHECK_NAMES`，源头是 WebDataScope 的 `getAlphaCheckStates`）
        // 原样搬来的 17 项 —— 它的计数规则是「name 在清单内 且 result ∉ {PASS, PENDING} 计 1」，
        // 也就是说 **清单内的 WARNING 在提交时就是失败**，不是软通过。
        // 此前这里只按 ['2Y','IS_LADDER','SUB_UNIVERSE','CONCENTRATED_WEIGHT'] 四个子串判，
        // 于是 LOW_GLB_AMER_SHARPE / LOW_INVESTABILITY_CONSTRAINED_SHARPE 这类同名 WARNING
        // 会被本门放行成 SUBMITTABLE，而官网当场拒 —— 面板说可以、平台说不行，就是 §1.6 那条。
        const hardWarn = (Array.isArray(a.check_warning) ? a.check_warning.map(String) : [])
            .filter((n) => RA_CHECK_NAMES.includes(n.toUpperCase()));
        if (hardWarn.length) {
            reject.push({ ...a, failure_category: 'PLATFORM_CHECK_FAIL', platform_failed: hardWarn, platform_warning: true });
            failures.push(`${id}: 平台硬项警告 ${hardWarn.join(', ')}（按未过处理，不是诊断）`);
            continue;
        }
        // 年度数据期硬闸（红线 8：任一年 margin=0 → REJECT，禁止提交）
        // 缺失 yearly_ok（未校验）→ 不得放行 SUBMITTABLE，标 yearly_pending 走 PROMISING 待补校验
        if (yearlyRequired && yearlyOk === 0) {
            reject.push({ ...a, failure_category: 'YEARLY_DATA_MISSING' });
            failures.push(`${id}: 年度数据期不完整（yearly_ok=0）`);
            continue;
        }
        // 硬顺序：self_corr 先行（有效门严于平台 0.7）
        if (selfCorr >= 0 && selfCorr > selfCorrMax) {
            reject.push({ ...a, failure_category: 'SELF_CORR_HIGH' });
            failures.push(`${id}: self_corr ${selfCorr.toFixed(2)} > ${selfCorrMax}`);
            continue;
        }
        if (prodCorr >= 0 && prodCorr > prodCorrMax) {
            reject.push({ ...a, failure_category: 'PROD_CORR_HIGH' });
            failures.push(`${id}: prod_corr ${prodCorr.toFixed(2)} > ${prodCorrMax}`);
            continue;
        }
        // 六维画像：turnover 区间 + 多空均衡（longCount≈shortCount）
        const turnoverBad = turnover >= 0 && (turnover < turnoverMin || turnover > turnoverMax);
        const balance = longCount >= 0 && shortCount >= 0
            ? Math.abs(longCount - shortCount) / Math.max(longCount, shortCount, 1)
            : -1;
        const balanceBad = balance >= 0 && balance > 0.5;
        if (turnoverBad || balanceBad) {
            reject.push({ ...a, failure_category: turnoverBad ? 'TURNOVER_OUT_OF_RANGE' : 'LONG_SHORT_IMBALANCE' });
            failures.push(`${id}: ${turnoverBad ? `turnover ${turnover.toFixed(3)} 越界 [${turnoverMin},${turnoverMax}]` : `多空失衡 longCount=${longCount}/shortCount=${shortCount}`}`);
            continue;
        }
        // 旋钮设了就必须有数值证据。缺证据不是质量失败（那是取证缺口），所以不判死：
        // 走 PROMISING + evidence_missing，让下一轮/repair 知道该补哪一项 —— 拿它当通过
        // 才是造假，拿它当不合格又会把「平台还没算完」误读成「这条不行」。
        const twoYearMissing = evidenceMissing(a.two_year_sharpe);
        const marginMissing = evidenceMissing(a.margin_bp);
        // 时间稳定性的下限**优先用平台自己给的那一条**（IS_LADDER_SHARPE 行的 limit）。
        // 原来的形状是「调用方设了 two_year_sharpe_min 才拦」——那对旋钮没设就等于这一维
        // 完全不挡人，而平台照样会拒（第十八轮实测 limit=1.58、value=0.89 判 FAIL）。
        // 两者取更严的那个：语料实证 turnover<30% 时平台会把 limit×0.85 写进那一行，
        // 所以这个数是动态的，我们在本地写死一个常数就是造第二真相。
        const platLadderLimit = evidenceMissing(a.ladder_limit) ? 0 : Math.max(0, num(a.ladder_limit, 0));
        const effTwoYearMin = Math.max(twoYearMin, platLadderLimit);
        const missingEvidence = [];
        if (effTwoYearMin > 0 && !twoYearMissing && num(a.two_year_sharpe, 0) < effTwoYearMin) {
            const limitFrom = platLadderLimit >= twoYearMin ? `平台 ${String(a.two_year_source || 'IS_LADDER_SHARPE')} limit` : '本轮 two_year_sharpe_min';
            reject.push({
                ...a, failure_category: 'LOW_2Y_SHARPE',
                two_year_sharpe: num(a.two_year_sharpe, 0),
                ...(a.two_year_source ? { two_year_source: String(a.two_year_source) } : {}),
                two_year_limit_used: effTwoYearMin, two_year_limit_from: limitFrom,
            });
            failures.push(`${id}: 时间稳定性 ${num(a.two_year_sharpe, 0).toFixed(2)} < ${effTwoYearMin}（下限来自${limitFrom}）`);
            continue;
        }
        if (marginMinBp > 0 && !marginMissing && num(a.margin_bp, 0) < marginMinBp) {
            reject.push({ ...a, failure_category: 'LOW_MARGIN', margin_bp: num(a.margin_bp, 0) });
            failures.push(`${id}: 边际 ${num(a.margin_bp, 0).toFixed(1)}bp < ${marginMinBp}bp`);
            continue;
        }
        // 软提醒（群内口径，不拦人）：tvr 出 12%±3 带 / margin <10%
        const softWarnings = [];
        if (turnover >= 0 && (tvrWarnLow > 0 || tvrWarnHigh > 0)) {
            if (tvrWarnLow > 0 && turnover < tvrWarnLow) {
                softWarnings.push(`tvr ${turnover.toFixed(3)} 低于 12%±3 带下沿 ${tvrWarnLow.toFixed(2)}——带外高 sharpe/fitness 常是虚假繁荣，提交前人工复核`);
            }
            else if (tvrWarnHigh > 0 && turnover > tvrWarnHigh) {
                softWarnings.push(`tvr ${turnover.toFixed(3)} 高于 12%±3 带上沿 ${tvrWarnHigh.toFixed(2)}——同上`);
            }
        }
        if (marginWarnPct > 0 && !marginMissing && marginBp >= 0) {
            const marginPct = marginBp / 100;
            if (marginPct < marginWarnPct) {
                softWarnings.push(`margin ${marginPct.toFixed(1)}% < ${marginWarnPct}%——OS 表现差、影响 VF（群内口径）`);
            }
        }
        if (sharpe >= sharpeMin && fitness >= fitnessMin) {
            const entry = { ...a, tier: 'SUBMITTABLE_PENDING',
                ...(softWarnings.length ? { warnings: softWarnings } : {}),
                six_dim: { turnover, longCount, shortCount, balance: balance < 0 ? null : Number(balance.toFixed(2)) } };
            if (pendingChecks)
                missingEvidence.push('platform_checks');
            if (twoYearMin > 0 && twoYearMissing && !missingEvidence.includes('two_year_sharpe'))
                missingEvidence.push('two_year_sharpe');
            if (marginMinBp > 0 && marginMissing && !missingEvidence.includes('margin_bp'))
                missingEvidence.push('margin_bp');
            // 未持有 yearly_ok=1 证据 → 不得进 SUBMITTABLE（红线 9：拿不到标未验证）
            if (yearlyRequired && yearlyOk !== 1) {
                promising.push({ ...entry, tier: 'PROMISING', yearly_pending: true, ...(missingEvidence.length ? { evidence_missing: missingEvidence } : {}) });
                failures.push(`${id}: sharpe/fitness 过线但年度数据期未校验（yearly_ok=${yearlyOk}）`);
            }
            else if (missingEvidence.length) {
                promising.push({ ...entry, tier: 'PROMISING', evidence_missing: missingEvidence });
                failures.push(`${id}: 过线但缺数值证据 ${missingEvidence.join('/')}（旋钮要求核验，平台未给 ⇒ 标未验证）`);
            }
            else {
                submittable.push(entry);
            }
        }
        else if (sharpe >= sharpeMin * 0.7 || fitness >= fitnessMin * 0.7) {
            promising.push({ ...a, tier: 'PROMISING', ...(softWarnings.length ? { warnings: softWarnings } : {}) });
        }
        else {
            reject.push({ ...a, failure_category: 'BELOW_THRESHOLD' });
            failures.push(`${id}: sharpe ${sharpe.toFixed(2)} / fitness ${fitness.toFixed(2)}`);
        }
    }
    ctx?.log?.(`[WQ] 质量门: PENDING ${submittable.length} / PROMISING ${promising.length} / REJECT ${reject.length}`);
    // 三态（清单 P0-4）：batch 空 = 上游 digging 没产出（skipped），不再与「真过线 0 个」混淆
    return ok({ status: batch.length ? 'pass' : 'skipped', submittable, promising, reject, failures }, [`质量门：${submittable.length} 可提交 / ${promising.length} 有潜力 / ${reject.length} 拒绝${batch.length ? '' : '（入站空：上游未产出，本轮为结构性跳过）'}`]);
}
/** 扰动计划（2026-11-22 吸收莫言包 wqb-anti-overfit-gate 的本地化）：对一条表达式生成
 *  结构 / 设置 / 参数三族扰动。结构与参数族产表达式（可再过语法门），设置族只记建议
 *  （不改表达式，本地不跑回测）。返回的每一项都是「非平凡」的候选扰动。 */
