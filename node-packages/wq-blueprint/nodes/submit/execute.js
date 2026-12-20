// wq/submit 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { num } from "../../lib/adapters/num.js";
import { gateFor } from "../../shared/thresholds.js";
import { ok, pick, str, arr } from "../../shared/exec-helpers.js";
import { evidenceMissing as isEvidenceMissing, evidenceToSentinel } from "../../shared/evidence-absent.js";
import { sameCell } from "../../shared/cell-identity.js";
export function submitExec(inputs, wv, ctx) {
    const confirmed = arr(inputs?.confirmed);
    // 漏跑提示：confirmed 来自 harden/gate 链，单独运行本节点时恒空
    if (!confirmed.length)
        ctx?.log?.('[WQ] submit 入站 confirmed 为空 —— 本节点只做核验记账；想跑整条链请点 submit 本身（画布自动带上全部上游）');
    const selfCorrMax = num(pick(inputs, wv, 'self_corr_max'), 0.7);
    const prodCorrMax = num(pick(inputs, wv, 'prod_corr_max'), 0.7);
    const perRegionLimit = num(pick(inputs, wv, 'per_region_limit'), 3);
    // 兜底 cap：唯一真相源在 pyramid 的 cell_cap（每格自带 cap 字段随 blocked/target 下发）；
    // 本旋钮只在格位无 cap（旧图 / STATE 行）时生效。
    const pyramidCellCap = num(pick(inputs, wv, 'pyramid_cell_cap'), 3);
    const FORBIDDEN_REGIONS = ['USA', 'AMR']; // 硬编码红线
    const pyramidCells = Array.isArray(inputs?.pyramid_cells) ? inputs.pyramid_cells : [];
    // 格位上限的第二来源：pyramid 没给出可投格（旧图无 pyramid→submit 连线 / 单节点裸跑）时，
    // 从 STATE 的禁投格记忆补 —— 缺这一条时 cellOver 恒 false，上限就是个摆设。
    const stateForbiddenCells = Array.isArray(inputs?.state_forbidden_cells) ? inputs.state_forbidden_cells : [];
    // 格位证据来源：连线到达（数组存在，哪怕是空数组 = 本轮无满格）就算有证据；
    // 没连线才回落到 STATE 记忆；两处都没有才算「无证据」（不把「没满格」误报成「没数据」）。
    const gridSource = Array.isArray(inputs?.pyramid_cells) ? 'pyramid' : (stateForbiddenCells.length > 0 ? 'state' : 'none');
    // PC 本地预判（红线 15/18）：prod_corr max≥0.7 → 须 sharpe≥相关 alpha sharpe×1.1；n>0.7 大 → 判死
    // 红线 9：prod_corr 缺失（未验证）→ 不 PASS，标 PC_UNVERIFIED 待官方 correlations/prod 核验
    const pcPass = (a) => {
        if (isEvidenceMissing(a.prod_corr))
            return false;
        const pc = num(a.prod_corr, 0);
        if (pc < prodCorrMax)
            return true;
        const related = num(a.related_sharpe, num(a.sharpe, 0));
        return num(a.sharpe, 0) >= related * 1.1;
    };
    const result = [];
    const forbidden = [];
    // pyramid 单区计数：该 (region,category,delay) 格 alphaCount≥cap 禁投（红线 11/22）
    const regionCount = {};
    for (const a of confirmed) {
        const region = str(a.region, '');
        regionCount[region] = (regionCount[region] || 0) + 1;
    }
    // diversity 排序（红线 22 两要素）：先按 diversity_score 投影排序（选提交后 S_A×S_P×S_H 增幅最大者）
    const ranked = [...confirmed].sort((x, y) => (num(y.diversity_score, 0) - num(x.diversity_score, 0)));
    for (const a of ranked) {
        const region = str(a.region, '');
        const cell = pyramidCells.find((c) => sameCell(c, a));
        const stateCell = stateForbiddenCells.find((c) => sameCell(c, a));
        // 收到的格位一律来自「禁投清单」（pyramid.blocked）⇒ 只要格里有 alphaCount 就按 cap 比，
        // 没有 alphaCount（STATE 记忆行）等同已满。原先 `cell ? ... : false` 让无格时恒放行（fail-open）。
        const cellCap = cell ? num(cell.cap, pyramidCellCap) : pyramidCellCap;
        const cellOver = cell
            ? (cell.alphaCount === undefined ? true : num(cell.alphaCount, 0) >= cellCap)
            : Boolean(stateCell);
        const regionOver = (regionCount[region] || 0) > perRegionLimit;
        // 「拿不到」与「拿到了但不达标」必须分开写。这里原来的形状是
        // `num(a.self_corr, 0) < selfCorrMax` —— 缺 self_corr 会被折成 0，而相关性 0 是
        // **最好**的可能值，于是没证据的候选在这一格拿到一个真绿勾（和 T-71 在 gate 里
        // 堵掉的 null↔0 是同一个洞，只是换了张卡）。
        const selfCorr = evidenceToSentinel(a.self_corr);
        const checksFailed = Array.isArray(a.check_failed) ? a.check_failed.map(String).filter(Boolean) : [];
        const checksPending = a.checks_pending === true || (a.checks_count !== undefined && a.checks_count !== null && num(a.checks_count, 0) === 0);
        const evidenceMissing = Array.isArray(a.evidence_missing) ? a.evidence_missing.map(String) : [];
        // IS 门槛**现取于表**：d0 是 2.69/1.5、CHN 的 2Y 是 2.07 —— 写死 1.58/1.0 会让这些区的候选
        // 在这一格本地「过线」而平台吃 403（见 thresholds.ts 头注：与 mine_*.py 各写 pc=0.78 同一型）
        const g = gateFor(region, str(a.delay, '1'));
        const checks = [
            { item: `IS 全过线（门槛 ${g.basis}）`, pass: num(a.sharpe, -99) >= g.sh && num(a.fitness, -99) >= g.fit },
            { item: 'SELF_CORRELATION < 0.7 非 PENDING', pass: selfCorr >= 0 && selfCorr < selfCorrMax, evidence: selfCorr >= 0 ? '已取' : '未取到（不判通过）' },
            { item: 'PC 本地预判（prod max<0.7 或 sharpe≥1.1×相关）', pass: pcPass(a) },
            {
                item: '平台检查无 FAIL',
                pass: checksFailed.length === 0 && !checksPending,
                evidence: checksFailed.length ? `FAIL: ${checksFailed.join(',')}` : checksPending ? '检查表未生成（未验证）' : '无 FAIL',
            },
            { item: 'gate 未点名缺证据', pass: evidenceMissing.length === 0, evidence: evidenceMissing.join('/') || '无' },
            // ★ 平台提交态必须**先核验过**才准判（2026-10-07 Round 17 实测的坑）：
            //   本地 `status` 是入库那一刻的快照，平台之后把它翻成 SUBMITTED/ACTIVE/FAIL_*
            //   时本地永远停在旧值 —— 实测 6 条「本地 UNSUBMITTED」拿去 verify
            //   **全是 ALREADY_SUBMITTED**，而「125 条可直接提交」就是这么虚高的。
            //   所以这里**不看 status 的字面值**，先看它有没有被平台核验过（status_verified）：
            //     未核验 ⇒ 判不过 + 拒绝理由点名「先补验」，绝不凭快照放行（fail-closed）。
            //   这与 §1.6 那条同形：把「没问过平台」当成「平台说它还没提交」，是最贵的假象。
            {
                item: '平台提交态已核验（非本地快照）',
                pass: a.status_verified === true,
                evidence: a.status_verified === true
                    ? `平台 ${str(a.status, '?')}（核验于 ${str(a.status_checked_at, '未知时刻')}）`
                    : '未核验：本地 status 只是入库快照，拿它判「能不能提交」会撞 ALREADY_SUBMITTED',
            },
            // 这一项只在上面那项通过之后才有意义：核验过的 UNSUBMITTED 才是「真的还没交」。
            { item: '平台态 UNSUBMITTED', pass: str(a.status, 'UNSUBMITTED') === 'UNSUBMITTED' },
            // ★ 年度稳健三道门（2026-11-22 吸收莫言包 wqb-robustness-audit）：
            //   数据由 vault_yearly.py 产出（yearly_sharpe 数组 / margin_zero_years），submit 此前不查。
            //   口径沿用本域 -1 哨兵 + fail-closed：拿不到证据不判通过，标未验证走 repair 补。
            //   ① 年度一致性：yearly_cv = std(yearly_sharpe)/|mean(yearly_sharpe)| < 0.5
            //   ② 最差年度：min(yearly_sharpe) > 0（任一年为负 ⇒ 时间稳定性存疑）
            //   ③ 负年度计数：neg_years ≤ 1（两年以上亏损 ⇒ 不是稳健信号）
            {
                item: '年度一致性（yearly_cv < 0.5）',
                pass: (() => {
                    const ys = Array.isArray(a.yearly_sharpe) ? a.yearly_sharpe.map(Number).filter(Number.isFinite) : [];
                    if (ys.length < 2)
                        return false; // 至少两年数据才能算 cv
                    const mean = ys.reduce((s, v) => s + v, 0) / ys.length;
                    if (Math.abs(mean) < 1e-9)
                        return false;
                    const std = Math.sqrt(ys.reduce((s, v) => s + (v - mean) ** 2, 0) / ys.length);
                    return std / Math.abs(mean) < 0.5;
                })(),
                evidence: Array.isArray(a.yearly_sharpe) && a.yearly_sharpe.length >= 2
                    ? '已取' : '未取到（须 vault_yearly.py 补校验）',
            },
            {
                item: '最差年度为正（min yearly_sharpe > 0）',
                pass: (() => {
                    const ys = Array.isArray(a.yearly_sharpe) ? a.yearly_sharpe.map(Number).filter(Number.isFinite) : [];
                    return ys.length > 0 && Math.min(...ys) > 0;
                })(),
                evidence: Array.isArray(a.yearly_sharpe) && a.yearly_sharpe.length > 0
                    ? `min=${Math.min(...a.yearly_sharpe.map(Number).filter(Number.isFinite)).toFixed(2)}`
                    : '未取到',
            },
            {
                item: '负年度 ≤ 1（neg_years ≤ 1）',
                pass: (() => {
                    const ys = Array.isArray(a.yearly_sharpe) ? a.yearly_sharpe.map(Number).filter(Number.isFinite) : [];
                    if (ys.length === 0)
                        return false;
                    return ys.filter((v) => v < 0).length <= 1;
                })(),
                evidence: Array.isArray(a.yearly_sharpe) && a.yearly_sharpe.length > 0
                    ? `${a.yearly_sharpe.filter((v) => Number(v) < 0).length} 个负年度`
                    : '未取到',
            },
        ];
        const allPass = checks.every((c) => c.pass);
        if (FORBIDDEN_REGIONS.includes(region.toUpperCase())) {
            forbidden.push({ ...a, reason: `硬编码红线区域 ${region}` });
            continue;
        }
        if (cellOver) {
            const why = cell
                ? `已达 ${cellCap} 点亮`
                : `STATE 记忆已禁投（${str(stateCell?.reason, '上轮判死')}）`;
            forbidden.push({ ...a, reason: `金字塔格 ${region}/${str(a.category, '?')}/d${str(a.delay, '1')} ${why}，禁投` });
            continue;
        }
        if (regionOver) {
            forbidden.push({ ...a, reason: `单区 ${region} 超过上限 ${perRegionLimit}` });
            continue;
        }
        if (allPass) {
            // ⚠️ 这一步**没有向平台提交任何东西**（2026-10-05 全节点实测 P2-2）：submitExec 只做
            // 核验与记账，真正打平台的那条路不在本函数里。原先写 `submitted_at` 是**语义说谎** ——
            // 那个键名在整条链里已被理解为「平台已受理」（launcher 台账行也用同名键表示真实发射），
            // 这里复用它会让下游把一次本地判定读成一次实提交。
            // 改为 staged_at + simulated:true：字段名自带口径，谁读都不会误。
            result.push({
                ...a,
                staged_at: new Date().toISOString(),
                submitted: false,
                simulated: true,
                stage: 'OS',
                sort_rank: num(a.diversity_score, 0),
                note: '本地核验通过并记账；未向平台提交（平台提交需走 POST /alphas/{id}/submit 并回查 status=ACTIVE）',
            });
        }
        else {
            // 区分三种拒绝（红线 9：拿不到标未验证，禁止口头补全）：
            //   ① 提交态未核验 ⇒ 下一步是**补验 status**（跑 /api/run/wq/backfill 打 /alphas/{id}），
            //      不是补 SC/PC —— 这两件事的下一步动作完全相反，合成一句会把人引到错的那条路上；
            //   ② SC/PC 证据缺 ⇒ 走官方 correlations 核验；③ 其余 = 真没过门。
            const statusUnverified = a.status_verified !== true;
            const corrAbsent = ['prod_corr', 'self_corr'].some((k) => isEvidenceMissing(a[k]));
            const reason = statusUnverified
                ? '提交态未核验（本地 status 是快照，须先打 /alphas/{id} 补验，否则会撞 ALREADY_SUBMITTED）'
                : corrAbsent
                    ? '核验证据缺失（SC/PC 未验证，待官方 correlations/self|prod 核验）'
                    : '提交核验未全过';
            forbidden.push({ ...a, reason, checks });
        }
    }
    ctx?.log?.(`[WQ] 提交舱: ${result.length} 提交 / ${forbidden.length} 门禁（含红线 ${FORBIDDEN_REGIONS.join('/')} + 格位 ${gridSource === 'none' ? '无证据' : gridSource}）⇒ SIMULATED：本地记账，未打平台`);
    if (gridSource === 'none') {
        ctx?.log?.('[WQ] 提交舱：格位证据为空（pyramid 未连 blocked 且 STATE 无禁投记录）⇒ 格位上限本轮未生效');
    }
    return ok({ status: confirmed.length ? 'pass' : 'skipped', result, forbidden, per_region_limit: perRegionLimit, grid_source: gridSource, submit_mode: 'local_staging' }, [`SIMULATED 本地记账 提交 ${result.length} / 拒绝 ${forbidden.length}（按 diversity 排序；真提交须走 POST /alphas/{id}/submit）`]);
}
/** 10. wq/memory — 记忆复盘（S9/S9.5；STATE 四不变量 + family_pass_count 回灌 + lessons 落盘 + 复盘触发） */
