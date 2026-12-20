// wq/harden 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { execStatusOf } from "../../shared/exec-state.js";
import { num } from "../../lib/adapters/num.js";
import { ok, pick, str, arr } from "../../shared/exec-helpers.js";
import { screenForQueue } from "../../shared/expr-gate.js";
import { evidenceMissing } from "../../shared/evidence-absent.js";
import { extractWindowLiterals } from "../hypothesis/execute.js";
export function hardenExec(inputs, wv, ctx) {
    const pending = arr(inputs?.pending);
    const window = num(pick(inputs, wv, 'stability_window'), 12);
    const subUniverseList = str(pick(inputs, wv, 'sub_universe_list'), 'TOP100,TOP300').split(',').map((s) => s.trim()).filter(Boolean);
    const stabilityMin = num(pick(inputs, wv, 'stability_min'), 0.7);
    // 扰动稳健筛（2026-11-22 吸收莫言包 wqb-anti-overfit-gate）：默认关。开启后对每条候选
    // 生成结构/设置/参数三族扰动计划，做**本地结构筛**——独立扰动自由度 ≥2 才算不脆弱。
    // 本节点不跑回测（不烧配额），只产出计划 + 结构判据；真正的扰动回测由操作员按计划执行。
    const perturbOn = str(pick(inputs, wv, 'perturb_check'), 'false') === 'true';
    const confirmed = [];
    const downgrade = [];
    for (const a of pending) {
        const region = str(a.region, '');
        // 三项证据各自的「没取到」都必须是能看见的状态，不能塌成「通过」。
        const stabilityMissing = evidenceMissing(a.stability_score);
        const subMissing = evidenceMissing(a.sub_universe_sharpe);
        const stability = stabilityMissing ? -1 : num(a.stability_score, -1);
        const subSharpe = subMissing ? -1 : num(a.sub_universe_sharpe, -1);
        // stability_score **全仓库没有生产者**（2026-10-02 实测坐实：src/ 里只有本函数读它，
        // 数据库表也没这一列；测试里的值全是手喂的）。于是每一条真实候选都必然
        // `stabilityMissing` ⇒ 100% 降级 PROMISING ⇒ `confirmed` 恒空 ⇒ 而 confirmed 正是
        // wq_submit 的唯一输入（图连线 wq_harden -> wq_submit）—— 这条链上物理上不可能出现
        // 可提交。挖得再好也一样：断点不在矿上，在盖章这一步。
        //
        // 药方不能是「造一个数填进去」，那比缺省放行更坏。平台自己就产时间稳定性的权威判据：
        // LOW_2Y_SHARPE / IS_LADDER_SHARPE，且把 value 与 limit 双双写在检查表里（实测
        // E5RXneb9 LOW_2Y_SHARPE value=2.39 limit=1.58）。拿**平台算的值**比**平台给的下限**
        // —— 两端都是平台口径，本地不引入任何新公式。
        const twoYear = evidenceMissing(a.two_year_sharpe) ? -1 : num(a.two_year_sharpe, -1);
        const ladderLimit = evidenceMissing(a.ladder_limit) ? 0 : Math.max(0, num(a.ladder_limit, 0));
        const platformStable = twoYear >= 0 && ladderLimit > 0 && twoYear >= ladderLimit;
        // 本地给了 stability_score 就用本地口径；否则平台证据齐全时认平台口径；都没有 ⇒ 仍然降级。
        const isStable = stabilityMissing ? platformStable : stability >= stabilityMin;
        const stabilitySource = !stabilityMissing
            ? 'local_stability_score'
            : (platformStable || (twoYear >= 0 && ladderLimit > 0) ? 'platform_2y_vs_limit' : null);
        const subSurvived = !subMissing && subSharpe > 0;
        const meaGuard = region.toUpperCase() === 'MEA' ? str(a.mea_guard_passed, '') === 'true' : true;
        const missing = [];
        // 只有「两种口径都拿不到」才算缺证据：平台已给出 2Y 判据时就不再报这一项，
        // 否则 missing 名单会一直挂着 stability_score，repair 永远去补一个不存在生产者字段。
        if (stabilityMissing && !stabilitySource)
            missing.push('stability_score');
        if (subMissing)
            missing.push('sub_universe_sharpe');
        if (region.toUpperCase() === 'MEA' && !a.mea_guard_passed)
            missing.push('mea_guard_passed');
        // 扰动稳健筛（仅 perturb_check 开启时）：生成三族扰动计划，数「独立扰动自由度」。
        // 自由度 = 过语法门且非等价的结构扰动数 + 参数扰动数；<2 ⇒ 结构单一（过拟合形态），
        // 不盖章。计划随结果带出，操作员可按它手动跑扰动回测（本节点不烧配额）。
        let perturb = null;
        if (perturbOn) {
            const expr = str(a.expr || a.expression, '');
            if (expr) {
                const plan = buildPerturbationPlan(expr);
                const structuralValid = plan.structural.filter((e) => e !== expr && screenForQueue(e, true).ok);
                const parameterValid = plan.parameter.filter((e) => e !== expr && screenForQueue(e, true).ok);
                const freedom = structuralValid.length + parameterValid.length;
                perturb = { robust: freedom >= 2, freedom, structural_valid: structuralValid.length, parameter_valid: parameterValid.length, plan };
            }
        }
        const perturbFragile = !!perturb && !perturb.robust;
        if (isStable && subSurvived && meaGuard && !perturbFragile) {
            confirmed.push({
                ...a, tier: 'CONFIRMED', audited_at: new Date().toISOString(),
                stability_score: stabilityMissing ? twoYear : stability,
                // 来源必须带下去：下游要能看出这一格是本地算的还是平台判的，不能混着看。
                stability_source: stabilitySource,
                sub_universe_sharpe: subSharpe,
                sub_universe_ok: true, sub_universe_checked: subUniverseList.join('/'),
                ...(perturb ? { perturb } : {}),
            });
        }
        else {
            const reasons = [];
            if (!isStable)
                reasons.push(missing.includes('stability_score')
                    ? `时序稳定性无实据（窗口 ${window} 周；本地无 stability_score 且平台未给 2Y 判据 ⇒ 不盖章）`
                    : (stabilitySource === 'platform_2y_vs_limit'
                        ? `平台时间稳定性未过（2Y ${twoYear.toFixed(2)} < 平台下限 ${ladderLimit.toFixed(2)}）`
                        : `稳定性不足（${stability.toFixed(2)} < ${stabilityMin}，窗口 ${window} 周）`));
            if (!subSurvived)
                reasons.push(missing.includes('sub_universe_sharpe')
                    ? `子域存活无实据（需按 ${subUniverseList.join('/')} 各跑一轮仿真取 sharpe；未取到 ⇒ 不盖章）`
                    : `子域存活失败（sub_universe_sharpe=${subSharpe}）`);
            if (!meaGuard)
                reasons.push('MEA 未过 mea-stability-guard');
            if (perturbFragile)
                reasons.push(`扰动稳健性不足（本地结构筛：独立扰动自由度 ${perturb.freedom} < 2 ⇒ 结构单一，需扰动回测确认，不盖章）`);
            downgrade.push({ ...a, tier: 'PROMISING', reason: reasons.join('；'), evidence_missing: missing, harden_skipped: true, ...(perturb ? { perturb } : {}) });
        }
    }
    ctx?.log?.(`[WQ] 稳健审计: CONFIRMED ${confirmed.length} / 降级 ${downgrade.length}（无实据一律降级，不默认通过）`);
    // 三态：pending 空 = 上游 gate 未产出（skipped）
    return ok({ status: execStatusOf([confirmed, downgrade]), confirmed, downgrade }, [`稳健审计（${window} 周窗口，子域 ${subUniverseList.join('/')}）：${confirmed.length} 确认 / ${downgrade.length} 降级`]);
}
/** 8. wq/repair — 归因修复（S7；按 failure_category 策略修复，attribution 输入优先） */
export function buildPerturbationPlan(expr) {
    const structural = [];
    const parameter = [];
    const setting = ['neutralization: SUBINDUSTRY→INDUSTRY', 'decay: +6', 'truncation: 0.08→0.15'];
    const windows = extractWindowLiterals(expr);
    const swapTargets = [5, 22, 66, 120, 252];
    for (const w of windows) {
        for (const t of swapTargets) {
            if (t !== w)
                structural.push(expr.replace(new RegExp(`\\b${w}\\b`, 'g'), String(t)));
        }
        const nxt = w >= 66 ? Math.min(504, Math.round(w * 1.5)) : Math.min(504, w + 20);
        if (nxt !== w)
            parameter.push(expr.replace(new RegExp(`\\b${w}\\b`, 'g'), String(nxt)));
    }
    if (!/(^|[^a-z_])rank\s*\(/i.test(expr))
        structural.push(`rank(${expr})`);
    if (!/(^|[^a-z_])zscore\s*\(/i.test(expr))
        structural.push(`zscore(${expr})`);
    return { structural, parameter, setting };
}
/** 7. wq/harden — 稳健审计（S6；时序稳定性 + 子域存活 + MEA guard）
 *
 * 「默认通过」是这一节点原来的病：stability_score 缺省按 1 算、sub_universe_sharpe
 * 缺省按「未知但不降级」算，于是**没有任何证据的候选会被盖章 CONFIRMED** 并送去提交
 * （实测：只带 sharpe/fitness/region 的候选直接通过）。稳健审计默认放行 = 审计不存在。
 * 现在三项判据都要实据：拿不到就降级 PROMISING 并点名缺哪项，让 repair/下一轮去补，
 * 而不是替平台宣称「它稳」。子域存活的真数据来自再跑一轮小 universe 仿真（要配额），
 * 本节点不擅自花配额，只把「该补什么」写清楚。 */
