// wq/repair 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { execStatusOf } from "../../shared/exec-state.js";
import { num } from "../../lib/adapters/num.js";
import { ok, pick, str, arr } from "../../shared/exec-helpers.js";
import { exprFieldNames, repairVariantOk } from "../../shared/expr-gate.js";
import { readLaunchQueue, writeLaunchQueue } from "../../shared/launch-queue.js";
export function repairExec(inputs, wv, ctx) {
    // promising 端口双源（gate→promising + harden→downgrade 映射同一端口）经 collectInputs
    // 合并为嵌套数组 [arr1, arr2]——先展平再迭代，否则逐元素拿到的是数组而非 alpha 记录
    const promising = [];
    for (const it of arr(inputs?.promising)) {
        if (Array.isArray(it))
            promising.push(...it);
        else
            promising.push(it);
    }
    const variantCount = num(pick(inputs, wv, 'repair_variant_count'), 4);
    const fusionCrossCorrMax = num(pick(inputs, wv, 'fusion_cross_corr_max'), 0.5);
    // 候选池大小：此前**写死 5**（`promising.slice(0, 5)`），而面板上 `candidate_pool`
    // 明明白白标着「候选池 8」且允许拖到 20 —— 用户把 8 调到 2 也照样处理前 5 条、
    // 调到 20 也只有前 5 条，而面板数字比真实值大（用户以为覆盖了 8 条，实测第 6 条起
    // 永远拿不到修复）。这属本仓最忌的一类**界面假话**：标了却不生效，且生效值还与标的不符。
    const candidatePool = Math.max(1, num(pick(inputs, wv, 'candidate_pool'), 8));
    const attribution = inputs?.attribution ? inputs.attribution : null;
    const variants = [];
    if (promising.length > candidatePool) {
        ctx?.log?.(`[WQ] 修复舱：候选 ${promising.length} 条，本轮按候选池上限只修前 ${candidatePool} 条` +
            `（后面 ${promising.length - candidatePool} 条本轮不动；要全修请调大「候选池」）`);
    }
    for (const a of promising.slice(0, candidatePool)) {
        const base = str(a.expr || a.expression, '');
        // core 是兜底变体的扰动基底。原实现 base.replace(/[()]/g,'').split(/[+*\-/]/)[0]
        // 会把 `ts_mean(rank(vec_avg(x)),5)` 剥成 `ts_meanrankvec_avgx,5` —— 括号逗号全没了，
        // 下游语法门（scanCalls 扫不到任何左括号）误判为「无算子 = 合法」而放行，假表达式直接
        // 流进 digging 烧配额。基底必须保留**完整、合法的原始表达式本身**，扰动只在它外面套乘法。
        const core = base.trim() || 'close';
        const category = str(a.failure_category, 'BELOW_THRESHOLD');
        const strategy = REPAIR_STRATEGY_BY_CATEGORY[category] || REPAIR_STRATEGY_BY_CATEGORY.BELOW_THRESHOLD;
        // 有平台检查名单时按检查项开药（真挡点），没有才退回旧的「按 failure_category 扰动」形状
        const checks = failingChecksOf(a);
        const Rx = checks
            .map((n) => CHECK_AWARE_FIXES.find((f) => f.test(n.toUpperCase())))
            .filter(Boolean);
        // 已经在这条表达式里做过的药不再做一遍：等价变体会烧掉一条仿真配额，而它在研究中
        // 看起来像「又试了一次新配方」，实际结论不可能变（第十二轮实测撞到的形状）。
        const fresh = Rx.filter((f) => !f.already || !f.already(base));
        const skipped = Rx.filter((f) => f.already && f.already(base));
        if (skipped.length) {
            ctx?.log?.(`[WQ] 归因修复：${str(a.alpha_id || a.id, '?')} 的这些挡点在表达式里已经做过，不再生成等价变体：${skipped.map((f) => f.fixes.split(' → ')[0]).join('、')}`);
        }
        // ATOM 化优先于参数扰动：IS_LADDER / PROD_CORRELATION 这两类挡点，语料的实证结论是
        // 「调参、中性化、truncation 都无效」（红线 24①：十六轮 45+ 候选全撞 PROD_CORR），
        // 而单数据集表达式**免 IS Ladder**（红线 14）。第十八轮的真读数正好落在这条上：
        // 三条 IS_LADDER_SHARPE FAIL 的候选都是 `…_rescaled × volume(pv1)` 这种两数据集相乘。
        const fds = (a.field_datasets && typeof a.field_datasets === 'object' && !Array.isArray(a.field_datasets))
            ? a.field_datasets : null;
        // ATOM 化只服务于 IS_LADDER（红线 14 免的是阶梯门）。**PROD_CORR 不走 ATOM**：
        // 第二十五轮实测正好把这条区分出来 —— 同一族的 ATOM 版 `ZYbV8nVd`（只留图像腿、去掉
        // volume）prod 反而 0.7433 且 LOW_FITNESS，而跨族组合才是语料 §10.1 有成功案例的路。
        // 把两个挡点混成一条药，等于用「换数据集」去解「信息维度重叠」，方向不同。
        const wantAtom = !!fds && checks.some((n) => /IS_LADDER/.test(n.toUpperCase()));
        if (base && wantAtom) {
            const atom = atomizeExpr(base, fds);
            if (atom && atom !== base) {
                variants.push({
                    parent_id: str(a.alpha_id || a.id, 'alpha-?'),
                    expr: atom,
                    strategy: '收敛为单数据集（ATOM ⇒ 语料红线 14 免 IS Ladder，且 prod 相关性天然更低）',
                    variant: 1,
                    failure_category: category,
                    fixes_checks: checks.filter((n) => /IS_LADDER|PROD_CORR/.test(n.toUpperCase())),
                    atom_from_datasets: Object.values(fds).filter((v, i, arr) => arr.indexOf(v) === i),
                    atom_to_datasets: [...new Set(exprFieldNames(atom).map((f) => fds[f]).filter(Boolean))],
                });
                ctx?.log?.(`[WQ] 归因修复：${str(a.alpha_id || a.id, '?')} 跨 ${Object.keys(fds).length} 个字段/多个数据集 ⇒ 开一条 ATOM 变体（单数据集免 IS Ladder）`);
                continue;
            }
            ctx?.log?.(`[WQ] 归因修复：${str(a.alpha_id || a.id, '?')} 想收敛成单数据集，但拆不出「只剩主数据集」的那一半 —— 说明跨数据集的部分不是顶层因子，改结构要回假设层，不在这里硬凑`);
        }
        if (base && fresh.length > 0) {
            let expr = base;
            const fixes = [];
            const hint = {};
            for (const f of new Set(fresh)) {
                expr = f.apply(expr);
                fixes.push(f.fixes);
                if (f.settings_hint)
                    Object.assign(hint, f.settings_hint);
            }
            variants.push({
                parent_id: str(a.alpha_id || a.id, 'alpha-?'),
                expr,
                strategy: fixes.join(' ｜ '),
                variant: 1,
                failure_category: category,
                fixes_checks: checks,
                ...(Object.keys(hint).length ? { settings_hint: hint } : {}),
            });
            // 第二条：只治第一项的保守变体（多药同用有时互相抵消，留一条单药路）
            if (fresh.length > 1) {
                // 单药变体也必须带 fixes_checks：丢了它，两条变体在账上就分不出谁治哪一项，
                // 而下一轮归因（哪个挡点真的松动了）只能靠猜。
                const first = fresh[0];
                variants.push({
                    parent_id: str(a.alpha_id || a.id, 'alpha-?'),
                    expr: first.apply(base),
                    strategy: first.fixes + '（单药）',
                    variant: 2,
                    failure_category: category,
                    fixes_checks: checks.filter((n) => first.test(n.toUpperCase())),
                    ...(Object.keys(first.settings_hint || {}).length ? { settings_hint: first.settings_hint } : {}),
                });
            }
            continue;
        }
        if (base && Rx.length > 0 && fresh.length === 0) {
            // 药都下过了 → 换档，不是换药：分组中性化从 subindustry 抬到 industry / market。
            // 抬不动（没有可抬的组）就如实落到下面的「按 failure_category 给建议」那条，
            // 而不是伪造一条看起来是新配方的等价表达式。
            const coarsened = coarsenGroupNeutralize(base);
            if (coarsened) {
                variants.push({
                    parent_id: str(a.alpha_id || a.id, 'alpha-?'),
                    expr: coarsened,
                    strategy: '挡点已治过 → 中性化档位上调一档（subindustry→industry→market）',
                    variant: 1,
                    failure_category: category,
                    fixes_checks: checks,
                    settings_hint: { neutralization: 'SECTOR' },
                });
                continue;
            }
            ctx?.log?.(`[WQ] 归因修复：${str(a.alpha_id || a.id, '?')} 的平台挡点药已全部在表达式里，且没有可上调的中性化档位 ⇒ 这条需要换假设（不是换参数），按 failure_category 给建议`);
        }
        for (let i = 1; i <= variantCount; i++) {
            variants.push({
                parent_id: str(a.alpha_id || a.id, 'alpha-?'),
                expr: `${core} * (1 + ${(i * 0.1).toFixed(1)} * ts_rank(${core}, 20))`,
                strategy: i % 2 === 0 ? '冻结核心字段' : strategy,
                variant: i,
                failure_category: category,
            });
        }
    }
    // 双亲融合（fusion）：cross-corr<0.5 才融合（wqb-alpha-fusion 语义）
    if (promising.length >= 2 && fusionCrossCorrMax >= 0) {
        const p1 = promising[0];
        const p2 = promising[1];
        const cross = num(p1.cross_corr ?? p2.cross_corr, -1);
        // 父表达式必须取到真的那一条。此前这里读 `p1.expr` 而 gate 带回的字段叫
        // `expression` ⇒ 恒空 ⇒ 回落到字面量 'close'，于是产出一条
        // `0.5 * rank(close) + 0.5 * rank(close)`（第十二轮实测原文）：两个父都是
        // vec_avg(...) 类字段，融合出来的却是同一个价格因子乘两遍 —— 它会被真的
        // 送进下一轮回测并烧一条配额，而研究的人以为自己在看两条 alpha 的融合。
        const e1 = str(p1.expr || p1.expression).trim();
        const e2 = str(p2.expr || p2.expression).trim();
        if ((!e1 || !e2) && cross < 0) {
            ctx?.log?.('[WQ] 归因修复：跳过双亲融合 —— 两个父的表达式都没取到，用字面字段凑一条融合式会把「融合」做成假实验');
        }
        else if (!e1 || !e2) {
            ctx?.log?.('[WQ] 归因修复：跳过双亲融合 —— 只取到一个父的表达式，融合需要两条都是真的');
        }
        else if (cross < 0 || cross < fusionCrossCorrMax) {
            variants.push({
                parent_id: `${str(p1.alpha_id || p1.id, '?')}+${str(p2.alpha_id || p2.id, '?')}`,
                expr: `0.5 * rank(${e1}) + 0.5 * rank(${e2})`,
                strategy: `双亲融合（cross-corr=${cross < 0 ? '未知' : cross.toFixed(2)}<${fusionCrossCorrMax}）`,
                variant: 0,
                is_fusion: true,
            });
        }
    }
    // 自检：丢弃任何一个语法层面非法的变体（括号不配对 / 未知算子 / 参数个数越界）。
    // 否则剥坏的表达式（如 ts_meanrankvec_avgx,5）会被语法门误判「无算子=合法」而放行，
    // 直接流进 digging 烧一条仿真配额且研究侧以为是新配方。
    const kept = [];
    let dropped = 0;
    for (const v of variants) {
        const chk = repairVariantOk(String(v.expr));
        if (chk.ok)
            kept.push(v);
        else {
            dropped++;
            ctx?.log?.(`[WQ] 归因修复：丢弃非法变体（${chk.why}）：${String(v.expr)}`);
        }
    }
    ctx?.log?.(`[WQ] 归因修复: 生成 ${variants.length} 个变体（归因 ${attribution ? '已接入' : '未接入，按 failure_category 推断'}，待回 gate 重判${dropped ? `，自检丢弃 ${dropped} 个非法` : ''}）`);
    // ── 回流闭环（清单 P2-1，2026-12-07）：变体写发射队列 —— 静态图不能加 repair→gate 边
    //   （repair 在 gate 下游，加边成环），所以回流走「队列」：变体条目 {expr, settings_hint} 进
    //   留队真相源 → 下一次发射（launcher 回填或 digging 队列消费）自然重投 → gate 重判。
    //   防重：同表达式已在队列的不重复入队；每轮 cap 8 条（防失败洪水灌满队列）。
    try {
        const queuedNow = readLaunchQueue();
        const seenExpr = new Set(queuedNow.map((q) => str(q.expr ?? q.expression ?? '').trim()).filter(Boolean));
        const incoming = kept.filter((v) => {
            const e = str(v.expr || v.expression, '').trim();
            return e && !seenExpr.has(e);
        }).slice(0, 8);
        for (const v of incoming)
            seenExpr.add(str(v.expr || v.expression, '').trim());
        if (incoming.length > 0) {
            const entries = incoming.map((v) => ({
                expr: str(v.expr || v.expression, ''),
                source: 'repair',
                parent_id: str(v.parent_id, ''),
                strategy: str(v.strategy, ''),
            }));
            writeLaunchQueue([...queuedNow, ...entries]);
            ctx?.log?.(`[WQ] repair 回流：${incoming.length} 个变体已入发射队列（下轮发射重新投测 → gate 重判；队列现有 ${queuedNow.length + incoming.length} 条）`);
        }
    }
    catch (e) {
        ctx?.log?.(`[WQ] repair 变体入队失败（不阻断本节点）：${e instanceof Error ? e.message : String(e)}`);
    }
    return ok({ status: execStatusOf([promising]), variants: kept, ...(dropped ? { dropped_variants: dropped } : {}) }, [`生成 ${kept.length} 个修复变体（按 failure_category 策略）${dropped ? `，丢弃 ${dropped} 个非法` : ''}`]);
}
/** 9. wq/submit — 提交舱（S8；PC 精确核验 + pyramid 单区计数 + diversity 排序 + USA/AMR 红线） */
export const REPAIR_STRATEGY_BY_CATEGORY = {
    SELF_CORR_HIGH: '换 dataset（同区同源锁死禁参数网格，红线 21）',
    PROD_CORR_HIGH: '换数据类别（撞池=信息维度重叠，换 data category）',
    LOW_ROBUST_UNIVERSE_SHARPE: '优先切 neutralization=SECTOR（IND 实测唯一 PASS 路径）',
    YEARLY_DATA_MISSING: '改回测区间或换数据集（年度数据期完整才可提交）',
    TURNOVER_OUT_OF_RANGE: '调 truncation/decay 压 turnover 回 [0.01,0.70]',
    LONG_SHORT_IMBALANCE: '加多空均衡约束（longCount≈shortCount）',
    // 下面三条是 gate 本轮新长出来的判据。名单不跟着长，repair 就会把它们一律落到
    // BELOW_THRESHOLD 的「结构性升级」建议上 —— 那是给错药，比不给药更浪费一轮配额。
    LOW_2Y_SHARPE: '两年期稳定性不足：加长经济窗口（66/120/252）＋ decay 平滑，或换数据集重做假设（实测挡点就是 LOW_2Y_SHARPE）',
    LOW_MARGIN: '边际不足：压换手（加长窗口/降频）或换 coverage 更高、区分度更强的字段',
    PLATFORM_CHECK_FAIL: '按平台 FAIL 项逐条改（名单在 platform_failed 里，别绕开它自己猜是哪一项）',
    MISSING_METRICS: '先修取证链路，别改表达式：缺 IS 数值说明这一轮根本没跑成或没取到',
    SUB_UNIVERSE_EVIDENCE_MISSING: '补子域存活证据：按 sub_universe_list 各跑一轮小 universe 仿真再回 harden',
    BELOW_THRESHOLD: '结构性升级（换算子/换字段种类，勿纯调参）',
};
/**
 * 按平台检查项开药（第十轮只读核验量出来的真实挡点）：
 * 本地库 sharpe 2.5-3.18 的 8 颗 EUR alpha 全卡在两道平台检查上 ——
 * CONCENTRATED_WEIGHT（4 颗）与 LOW_SUB_UNIVERSE_SHARPE（6 颗），另有 IS_LADDER_SHARPE、
 * LOW_2Y_SHARPE。旧的 repair 只会生成 `<core> * (1 + 0.1*ts_rank(<core>,20))` 这类
 * 与挡点无关的扰动，等于没治。
 *
 * **只用我们自己语法门认得的算子**（权威 84 件目录里没有 truncate/clamp，
 * 生成一个被自家 verify 判死的变体，比不修更坏 —— 它会把配额烧在一条根本进不了
 * digging 的表达式上）。每个变体都带 `fixes`（治哪一项）与可选 `settings_hint`
 * （中性化/衰减这类不在表达式里的旋钮，交给下一轮 digging 的裁定）。
 */
export const CHECK_AWARE_FIXES = [
    {
        // 权重集中：winsorize 削极值 + rank 把暴露摊平（平台口径 single weight <10%）
        test: (n) => n.includes('CONCENTRATED_WEIGHT'),
        apply: (e) => `rank(winsorize(${e}, std=4))`,
        already: (e) => e.includes('winsorize('),
        fixes: 'CONCENTRATED_WEIGHT → winsorize 削极值 + rank 摊平暴露',
    },
    {
        // 子域存活不足：把行业组内的共同暴露扣掉。取 industry 而非 subindustry ——
        // 本文件 REPAIR_STRATEGY 里那条既有判据写着「IND 实测唯一 PASS 路径」，
        // 同一张卡里两个地方对同一个挡点给两种药，早晚要有人来对齐，这里以那条为准。
        test: (n) => n.includes('SUB_UNIVERSE'),
        // 已经带分组中性化的表达式：**换档而不是再套一层**。套第二层得到的是
        // `group_neutralize(group_neutralize(x, industry), industry)` —— 同一条药下两遍，
        // 而平台上等价（实测首版就是这个形状，被 ⑯ 钉住）。
        apply: (e) => coarsenGroupNeutralize(e) || `group_neutralize(${e}, industry)`,
        already: (e) => {
            const keys = groupNeutralizeKeys(e);
            return keys.length > 0 && keys.every((k) => !GROUP_LADDER[k]);
        },
        fixes: 'LOW_SUB_UNIVERSE_SHARPE → industry 组内中性化（并把 neutralization 切 SECTOR 再测）',
        settings_hint: { neutralization: 'SECTOR' },
    },
    {
        // 两年期不稳：窗口拉到经济白名单（短窗是 LOW_2Y 的直接来源）
        test: (n) => n.includes('2Y'),
        apply: (e) => `ts_decay_linear(${e.replace(/\b(?:[5-9]|[1-5][0-9])\b(?! \d)/g, '66')}, 10)`,
        already: (e) => e.includes('ts_decay_linear('),
        fixes: 'LOW_2Y_SHARPE → 短窗口整体拉到 66 + decay 平滑',
    },
    {
        // IS 阶梯（历史长度/稳定性不够）：市场组内标准化 + 平滑
        test: (n) => n.includes('IS_LADDER'),
        apply: (e) => `ts_decay_linear(group_neutralize(${e}, market), 5)`,
        already: (e) => e.includes('ts_decay_linear(') && /group_neutralize\(/.test(e),
        fixes: 'IS_LADDER_SHARPE → market 组内中性化 + decay 平滑（提升跨期稳定性）',
    },
    {
        // PROD_CORRELATION：语料 §10.1 的实证处方 —— **跨信号族 0.5/0.5 加权**是破 0.7 门唯一
        // 有成功案例的路（GBR 估值腿单独 0.7184 → 组合周价格成分后 0.6808 PASS 并 ACTIVE）。
        // 第二十五轮量到的正是这个形状：`E5pnjEnG` sharpe 3.23 / 2Y 2.84 / sub 1.89 / self 0.26，
        // 唯一 FAIL 是 PROD_CORRELATION 0.7347 —— 差 0.035，而微调结构下限已被语料 §8 判死。
        // 所以这里加的是**第二条腿**（价格成分），不是权重网格：单信号再怎么调都还在同一信息维度里。
        test: (n) => n.includes('PROD_CORR'),
        apply: (e) => `0.5 * rank(${e}) + 0.5 * rank(-(close - ts_mean(close, 5)))`,
        already: (e) => e.includes('ts_mean(close, 5)'),
        fixes: 'PROD_CORRELATION → 与价格成分 0.5/0.5 跨族加权（语料 §10.1 实证把 0.7184 稀释到 0.6808）',
    },
    {
        test: (n) => n.includes('LOW_SHARPE') || n.includes('LOW_FITNESS'),
        apply: (e) => `ts_decay_linear(rank(${e}), 10)`,
        already: (e) => e.includes('ts_decay_linear(') && e.includes('rank('),
        fixes: 'LOW_SHARPE/LOW_FITNESS → rank 归一 + decay 平滑（结构性，不调参）',
    },
];
/** 分组中性化的档位递进：同名包裹是等价变体（见上面 already 的注），所以下一档只能换组。
 * 到 market 为止 —— 再往上是 sector，而跨 sector 会把因子本身抹平。 */
export const GROUP_LADDER = { subindustry: 'industry', industry: 'market' };
/**
 * 扫出表达式里所有 `group_neutralize(<arg>, <key>)` 的分组键及其在原文中的位置。
 * **必须按括号深度找第一个逗号**：实测父表达式是
 * `group_neutralize(ts_mean(rank(vec_avg(x)),60), industry)`，而用 `[^,]+` 的正则会在
 * `ts_mean(...)` 那个逗号上就匹配失败 ⇒ 「这一档已经中性化过」永远判不出来 ⇒ 节点照样
 * 套出 `group_neutralize(group_neutralize(…, industry), industry)` 这种等价变体
 * （第十二轮首版就是这么错的，被 ⑯ 的锁钉住）。
 */
export function scanGroupNeutralize(expr) {
    const out = [];
    const token = 'group_neutralize(';
    let i = expr.indexOf(token);
    while (i >= 0) {
        let k = i + token.length;
        let depth = 1;
        let comma = -1;
        while (k < expr.length && depth > 0) {
            const c = expr[k];
            if (c === '(')
                depth++;
            else if (c === ')')
                depth--;
            else if (c === ',' && depth === 1 && comma < 0)
                comma = k;
            k++;
        }
        // k 此时停在收尾括号之后 ⇒ 键的文本区间是 (comma, k-1)
        if (comma > 0 && depth === 0 && k > comma + 1) {
            const raw = expr.slice(comma + 1, k - 1);
            const lead = raw.length - raw.trimStart().length;
            const key = raw.trim();
            if (key)
                out.push({ key, keyStart: comma + 1 + lead, keyEnd: comma + 1 + raw.trimEnd().length });
        }
        i = expr.indexOf(token, i + token.length);
    }
    return out;
}
/** 表达式里已有的分组键（小写），供 already 判据用 */
export function groupNeutralizeKeys(expr) {
    return scanGroupNeutralize(expr).map((h) => h.key.toLowerCase());
}
export function coarsenGroupNeutralize(expr) {
    for (const h of scanGroupNeutralize(expr)) {
        const to = GROUP_LADDER[h.key.toLowerCase()];
        if (to)
            return `${expr.slice(0, h.keyStart)}${to}${expr.slice(h.keyEnd)}`;
    }
    return '';
}
/**
 * 按**顶层**运算符切开表达式（深度感知，引号内不算）。
 * 和 `scanGroupNeutralize` 同一个教训：逗号/星号在括号里出现是常态
 * （`ts_mean(a, 60) * sqrt(ts_rank(volume, 66))`），用 split('*') 会切成三段碎渣。
 */
export function splitTopLevel(expr, sep) {
    const out = [];
    let depth = 0;
    let cur = '';
    for (let i = 0; i < expr.length; i++) {
        const ch = expr[i];
        if (ch === '(')
            depth++;
        else if (ch === ')')
            depth--;
        if (ch === sep && depth === 0) {
            out.push(cur);
            cur = '';
            continue;
        }
        cur += ch;
    }
    out.push(cur);
    return out.map((x) => x.trim()).filter(Boolean);
}
/**
 * ATOM 化：把表达式收敛回**单一数据集**（语料红线 14：单数据集 alpha 免 IS Ladder，
 * 且 prod 相关性天然更低 —— 第十八轮实测那三条 IS_LADDER_SHARPE FAIL 的候选恰好都是
 * 两数据集相乘 `…net_market_share_std_rescaled… × volume(pv1)`）。
 * 只在能确定归属时才动手：字段查不到数据集就返回空，**不猜** —— 把双数据集的式子标成
 * ATOM 等于替平台开一条免检路，那比不修更坏。
 */
export function atomizeExpr(expr, fieldDatasets) {
    const entries = Object.entries(fieldDatasets || {});
    if (entries.length < 2)
        return '';
    const counts = {};
    // 注意是遍历 entries 的**第二个元素**：`Object.values(entries)` 在这种「元组数组」上
    // 返回的是元组本身，于是数据集名会变成 ["a_field","ds1"] 这种东西，
    // 后面每一次 `=== dominant` 都恒假 ⇒ 整个 ATOM 通道静默产不出变体（我自己踩过一次，
    // 是靠 ㉑ 的行为例红了一次才暴露的 —— 单向的源码断言永远看不见这种错）。
    for (const [, ds] of entries)
        counts[ds] = (counts[ds] || 0) + 1;
    const dominant = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
    if (!dominant || Object.keys(counts).length < 2)
        return '';
    const dsOfField = new Map(entries.map(([f, d]) => [f.toLowerCase(), d]));
    const datasetsOf = (text) => [...new Set(exprFieldNames(text).map((f) => f.toLowerCase()).filter((f) => dsOfField.has(f)).map((f) => dsOfField.get(f)))];
    // 在这一层按顶层运算符切：只留「因子全部属主数据集」的那些，其余因子是外来的
    const keepAt = (text) => {
        for (const sep of ['*', '+']) {
            const parts = splitTopLevel(text, sep);
            if (parts.length < 2)
                continue;
            const keep = parts.filter((x) => {
                const ds = datasetsOf(x);
                return ds.length === 1 && ds[0] === dominant;
            });
            if (keep.length > 0 && keep.length < parts.length) {
                return keep.length === 1 ? keep[0] : keep.join(` ${sep} `);
            }
        }
        return '';
    };
    // 第二十轮补的递归：乘积常常**嵌在实参里** —— 实测两条父式都是
    // `group_neutralize(A × B, industry)` / `ts_decay_linear(group_neutralize(group_neutralize(A × B, …), …), 5)`，
    // 只看顶层 ⇒ ATOM 收敛 0 条（日志会老实说「拆不出」，但那等于红线 14 这条杠杆摸不到）。
    // 做法：把「整条式子 + 每一个实参区间」都当候选层，由外向内找第一处能摘掉外来因子的层，
    // 摘完按原文精确替换回去（候选就是原文的子串，所以替换是位置的、不重排任何东西）。
    const layers = [{ text: String(expr) }];
    for (let m = 0; m < expr.length; m++) {
        if (!/[a-z_(]/i.test(expr[m]))
            continue;
        if (expr[m] !== '(')
            continue;
        let depth = 0;
        let from = m + 1;
        for (let k = m; k < expr.length; k++) {
            const c = expr[k];
            if (c === '(')
                depth++;
            else if (c === ')') {
                depth--;
                if (depth === 0) {
                    layers.push({ text: expr.slice(from, k) });
                    break;
                }
            }
            else if (c === ',' && depth === 1) {
                layers.push({ text: expr.slice(from, k) });
                from = k + 1;
            }
        }
    }
    for (const layer of layers) {
        const reduced = keepAt(layer.text);
        if (reduced && expr.includes(layer.text)) {
            return expr.replace(layer.text, reduced);
        }
    }
    return '';
}
/** 把平台 FAIL/WARNING 名单摊平成待治的检查项名 */
export function failingChecksOf(a) {
    const out = [];
    for (const key of ['check_failed', 'platform_failed']) {
        const v = a[key];
        if (Array.isArray(v))
            out.push(...v.map(String));
    }
    return [...new Set(out)];
}
/** repair 自检已收口到 shared/expr-gate.ts 的统一判据（最严档）；此处保留重导出兼容旧引用 */
export { repairVariantOk } from "../../shared/expr-gate.js";
