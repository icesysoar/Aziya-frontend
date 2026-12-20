// wq/memory 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { execStatusOf } from "../../shared/exec-state.js";
import { num } from "../../lib/adapters/num.js";
import { WQ_LESSONS_CAP } from "../../shared/state.js";
import { ok, pick, str, arr } from "../../shared/exec-helpers.js";
export function memoryExec(inputs, wv, ctx) {
    const roundResult = inputs?.round_result ? arr(inputs.round_result) : [];
    const rejectDelta = inputs?.reject_delta ? arr(inputs.reject_delta) : [];
    const excludeDelta = inputs?.exclude_delta ? (Array.isArray(inputs.exclude_delta) ? inputs.exclude_delta : []) : [];
    const reviewInterval = num(pick(inputs, wv, 'review_interval'), 3);
    const streakThreshold = num(pick(inputs, wv, 'streak_review_threshold'), 2);
    const decisionIn = (inputs?.decision && typeof inputs.decision === 'object' && !Array.isArray(inputs.decision))
        ? inputs.decision
        : null;
    const prevSubmittable = roundResult.filter((r) => str(r.tier, '') === 'SUBMITTABLE_PENDING' || str(r.tier, '') === 'CONFIRMED').length;
    // 「本轮结算过、一个都没过线」才算零过线轮：端口给了数组（哪怕是空数组）即视为已结算。
    // 原来的 `roundResult.length > 0` 恰好把空数组排除在外，而 submit.result 为空正是零过线的形态
    // ⇒ noPass 恒假 ⇒ no_pass_streak 永远 0 ⇒ state.ts:9 的 STOP 条件 #2 是死的
    // （盘上 ui-state 里 round:10 / no_pass_streak:0 就是证据）。
    // 单节点裸跑（上游没连线）时 inputs.round_result 是 undefined ⇒ 不累加，不误伤。
    const roundSettled = Array.isArray(inputs?.round_result);
    // 「这一轮到底跑没跑」必须在算 noPass 之前就知道：toward 下面 T-73 的口径 ——
    // 零回测的轮次既不该计轮、也不该记连败、更不该把这一族写进禁重选清单
    // （禁选一条**从没试过**的族，是把研究结论建立在不存在的证据上）。
    const diggingRaw = inputs?.digging_batch ? arr(inputs.digging_batch) : [];
    // 只认真实回测：后端回落 mock 的行带 source:'mock'（digging 打标），把它们算进轮次会凭空造出连败。
    const mockRows = diggingRaw.filter((r) => str(r.source, '') === 'mock').length;
    const diggingBatch = mockRows > 0 ? diggingRaw.filter((r) => str(r.source, '') !== 'mock') : diggingRaw;
    if (mockRows > 0)
        ctx?.log?.(`[WQ] 记忆复盘：跳过 ${mockRows} 条 mock 回测（本地模拟不计轮次/不计过线/不计连败）`);
    const thisBacktests = diggingBatch.length;
    const countedRound = thisBacktests > 0;
    const noPass = roundSettled && countedRound && prevSubmittable === 0;
    // 失败族记账：零过线轮把本轮目标 (dataset:region) 记入禁重选清单。
    // 此前 exclude 的唯一生产者是 scope，而它三条返回路径全写死 `exclude: null`
    // ⇒ excluded_datasets 永远为空，family-defs 那句「失败族 excluded_datasets 记账」名不副实。
    // 裁定对象里带着本轮目标，所以由 memory 就地记账，不再等一个还不存在的数据源。
    const failBan = [];
    if (noPass && decisionIn?.dataset_id) {
        const pair = [str(decisionIn.dataset_id, ''), str(decisionIn.region, '')];
        if (pair[0])
            failBan.push(pair);
    }
    const banLedger = [];
    for (const p of [
        ...(Array.isArray(inputs?.state_excluded) ? inputs.state_excluded : []),
        ...excludeDelta,
        ...failBan,
    ]) {
        if (p && p[0] && !banLedger.some((q) => q[0] === p[0] && q[1] === p[1]))
            banLedger.push(p);
    }
    const familyPass = { ...(inputs?.state_family_pass || {}) };
    for (const r of roundResult) {
        if (str(r.tier, '') === 'SUBMITTABLE_PENDING' || str(r.tier, '') === 'CONFIRMED') {
            const key = `${str(r.dataset_id, '') || str(r.dataset, '')}:${str(r.region, '')}`;
            if (key !== ':')
                familyPass[key] = (familyPass[key] || 0) + 1;
        }
    }
    const prevBacktests = num(inputs?.state_total_backtests, 0);
    const prevPassed = num(inputs?.state_total_passed, 0);
    const prevFailed = num(inputs?.state_total_failed, 0);
    const thisPassed = diggingBatch.filter((a) => num(a.sharpe, -99) >= 1.25).length;
    // failed 只算「本批里没过线的」：reject_delta 是闸门对同一个 digging_batch 的裁定子集，
    // 再累加一次会把一笔回测算两遍（实测账上出现过 回测 4 / 失败 8）。
    const thisFailed = thisBacktests - thisPassed;
    // 过线率历史（2026-10-31）：口径 = 取证地板 sharpe≥1.25 的占比（与 thisPassed 同源，**不是**六项全过的提交率）。
    // 规则要求「过门率不低于近 10 轮基线、低于则熔断」，此前 STATE 只有全期累加、没有按轮历史 ⇒ 那条规则不可执行。
    // 基线取**历史（不含本轮）的中位数**，且至少 2 轮才立；不足 2 轮沿用上一份（初值 0 = 没有基线）。
    const prevRateHistory = Array.isArray(inputs?.state_pass_rate_history)
        ? inputs.state_pass_rate_history.filter((n) => typeof n === 'number' && Number.isFinite(n)).slice(-10)
        : [];
    const thisRate = thisBacktests > 0 ? thisPassed / thisBacktests : null;
    const rateHistory = thisRate === null ? prevRateHistory : [...prevRateHistory, Number(thisRate.toFixed(4))].slice(-10);
    const medianOf = (xs) => {
        if (xs.length === 0)
            return 0;
        const sorted = [...xs].sort((a, b) => a - b);
        const mid = Math.floor(sorted.length / 2);
        return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
    };
    const rateBaseline = prevRateHistory.length >= 2 ? medianOf(prevRateHistory) : num(inputs?.state_pass_rate_baseline, 0);
    const nextRound = countedRound ? num(inputs?.state_round, 0) + 1 : num(inputs?.state_round, 0);
    // ★ 2026-10-08（操作员反馈）：并行会话共写一个 STATE，全局 round/no_pass_streak 数的是
    // 「所有操作员所有策略线的合计」，round 从 3 跳 7 就是隔壁会话在推进 —— 全局数保留
    // （合计读数 + 兼容既有锁），但判停与复盘触发必须按策略线分账。
    // 线键 = dataset:region（与 family_pass_count 同构）；裸跑（decision 没带目标）退回全局口径。
    const lineKey = decisionIn?.dataset_id && decisionIn?.region
        ? `${str(decisionIn.dataset_id, '')}:${str(decisionIn.region, '')}`
        : '';
    const streakByLine = { ...(inputs?.state_streak_by_line || {}) };
    const roundsByLine = { ...(inputs?.state_rounds_by_line || {}) };
    let lineStreak = lineKey ? num(streakByLine[lineKey], 0) : num(inputs?.state_streak, 0);
    if (lineKey && countedRound) {
        lineStreak = noPass ? lineStreak + 1 : 0;
        streakByLine[lineKey] = lineStreak;
        roundsByLine[lineKey] = num(roundsByLine[lineKey], 0) + 1;
    }
    // P4 结构化教训：归因 + 可执行对策（counter_measure 词表与 hypothesis 记忆通道对齐：
    // window:widen / wrap:ts_decay_linear / wrap:rank / neutralize:group / skip_family:* / inspect:*）。
    // 词表只收 RA_CHECK_NAMES 里真实出现过的归因 + memory 自身的状态类；没收录的归因给
    // inspect:category（点名让人看），不编造对策 —— 拿一个没根据的对策下笔就是 §1.6 的形状。
    // 与 STATE 里的旧教训按 (kind, attribution) 去重后合并，上限 WQ_LESSONS_CAP 条（先进先出）。
    const LESSON_MEASURES = {
        HIGH_TURNOVER: 'wrap:ts_decay_linear',
        LOW_FITNESS: 'wrap:rank',
        LOW_RETURNS: 'window:widen',
        LOW_SHARPE: 'window:widen;wrap:rank',
        IS_LADDER_SHARPE: 'window:widen',
        LOW_2Y_SHARPE: 'window:widen',
        LOW_SUB_UNIVERSE_SHARPE: 'window:widen',
        LOW_ROBUST_UNIVERSE_SHARPE: 'window:widen',
        CONCENTRATED_WEIGHT: 'wrap:rank',
    };
    const prevLessons = Array.isArray(inputs.state_lessons) ? inputs.state_lessons : [];
    const mergedLessons = prevLessons.filter((l) => l && typeof l === 'object' && typeof l.kind === 'string' && typeof l.counter_measure === 'string');
    const pushLesson = (kind, attribution, counter_measure) => {
        if (mergedLessons.some((l) => l.kind === kind && l.attribution === attribution))
            return;
        mergedLessons.push({ kind, attribution, counter_measure, at: new Date().toISOString() });
    };
    for (const r of rejectDelta) {
        const cat = str(r.failure_category, 'UNKNOWN');
        pushLesson('reject', `${cat}:${str(r.alpha_id)}`, LESSON_MEASURES[cat] || 'inspect:category');
    }
    if (noPass && countedRound) {
        const streakNow = lineKey ? lineStreak : num(inputs?.state_streak, 0) + 1;
        pushLesson('no_pass', lineKey
            ? `连续零过线第 ${streakNow} 轮（${lineKey} 线）`
            : `连续零过线第 ${streakNow} 轮`, streakNow >= streakThreshold ? 'window:widen;wrap:ts_decay_linear' : 'window:widen');
    }
    for (const p of failBan)
        pushLesson('family_banned', `禁重选 ${p[0]}:${p[1]}`, `skip_family:${p[0]}:${p[1]}`);
    if (!countedRound)
        pushLesson('no_backtest', '本轮没有提交任何回测', 'inspect:digging');
    if (nextRound % reviewInterval === 0 && nextRound > 0)
        pushLesson('review', `第 ${nextRound} 轮例行复盘`, 'boost_memory_channel');
    const lessonsCapped = mergedLessons.slice(-WQ_LESSONS_CAP);
    // **可提交清单必须真落进 STATE**。此前 state_patch 只写 `submittable_delta`（本轮增量），
    // 而 adapt.ts 的 persistStatePatch 把 `submittable` 原样带过（注释「cur.submittable」）⇒
    // 盘上那份 submittable 永远是空数组，于是 withState 供给 strategy 的
    // `state_submittable_count` 恒为 0 ⇒ STOP 条件 #1「submittable 达标」是**一条没有输入的死判据**：
    // 挖到目标条数以后，工作流照样一轮一轮往下跑，直到撞上轮次上限或连败上限 —— 每一轮都是真配额。
    // 这一格补上之后，「够了就停」才是真的会停。
    const prevSubmittableList = Array.isArray(inputs?.state_submittable)
        ? inputs.state_submittable : [];
    const thisSubmittable = roundResult
        .filter((r) => str(r.tier, '') === 'SUBMITTABLE_PENDING' || str(r.tier, '') === 'CONFIRMED')
        .map((r) => ({
        alpha_id: str(r.alpha_id, ''),
        self_corr: num(r.self_corr, -1),
        verified_at: new Date().toISOString(),
    }))
        .filter((x) => x.alpha_id);
    const submittableList = [...prevSubmittableList];
    for (const x of thisSubmittable) {
        const at = submittableList.findIndex((p) => str(p.alpha_id, '') === x.alpha_id);
        // 同 id 再来一次时**就地刷新**而不是保留旧条目：`verified_at` 与 `self_corr` 是
        // 「这条是什么时候、按什么相关性被判过线的」唯一复盘依据，留旧值就是
        // 拿一次没发生过的核验给下游读数（清单顺序保持稳定，所以位置不动）。
        if (at >= 0)
            submittableList[at] = { ...submittableList[at], ...x };
        else
            submittableList.push(x);
    }
    const statePatch = {
        round: nextRound,
        path: str(decisionIn?.path || inputs?.state_path, 'B'),
        excluded_datasets: banLedger,
        no_pass_streak: countedRound ? (noPass ? num(inputs?.state_streak, 0) + 1 : 0) : num(inputs?.state_streak, 0),
        // 分线账随补丁落 STATE（persistStatePatch 白名单已收；线未知时原样带过，不清账）
        no_pass_streak_by_line: streakByLine,
        rounds_by_line: roundsByLine,
        submittable_delta: prevSubmittable,
        submittable: submittableList,
        family_pass_count: familyPass,
        total_backtests: prevBacktests + thisBacktests,
        total_passed: prevPassed + thisPassed,
        total_failed: prevFailed + thisFailed,
        // 按轮历史 + 基线（缺基线时是 0，下游 flowGate 会判 UNKNOWN 而不是「基线为零 ⇒ 永远过」）
        pass_rate_history: rateHistory,
        pass_rate_baseline: rateBaseline,
        // P4：结构化教训随补丁落 STATE（persistStatePatch 白名单已收 lessons；空数组 = 本轮
        // 没新教训时也整份带过 —— mergedLessons 本身就是「旧 + 新」的合并结果，不会清账）
        lessons: lessonsCapped,
    };
    const passRate = statePatch.total_backtests > 0 ? ((statePatch.total_passed / statePatch.total_backtests) * 100).toFixed(1) : '0';
    const lessons = [];
    if (rejectDelta.length > 0)
        lessons.push(`本轮回灌 ${rejectDelta.length} 条拒绝归因`);
    if (noPass)
        lessons.push(lineKey
            ? `连续零过线第 ${lineStreak} 轮（${lineKey} 线；全局合计第 ${statePatch.no_pass_streak} 轮），触发复盘检查`
            : `连续零过线第 ${statePatch.no_pass_streak} 轮，触发复盘检查`);
    if (!countedRound)
        lessons.push('本轮没有提交任何回测（wq/digging 未产出批次或整批被投前验证拦下）⇒ 不计轮、不记连败、不把该族写进禁重选清单；要看 digging 的 note/error 原文找原因');
    if (failBan.length > 0)
        lessons.push(`零过线族已记账禁重选: ${failBan.map((p) => `${p[0]}:${p[1]}`).join(', ')}`);
    if (statePatch.round % reviewInterval === 0)
        lessons.push(`第 ${statePatch.round} 轮：例行复盘（参数先验/路径权重/纪律升级）`);
    ctx?.log?.(`[WQ] 结算: round=${statePatch.round} streak=${statePatch.no_pass_streak} family_pass=${Object.entries(familyPass).map(([k, v]) => `${k}=${v}`).join(' ')} | 累计回测=${statePatch.total_backtests} 过线=${statePatch.total_passed} 失败=${statePatch.total_failed} 通过率=${passRate}%`);
    return ok({
        status: execStatusOf([roundResult, rejectDelta, excludeDelta, decisionIn, diggingBatch]),
        state_patch: statePatch,
        lessons,
        // P4 回灌口：结构化教训（kind/attribution/counter_measure/at），
        // 图上经 wq_memory.lessons_structured → wq_hypothesis.memory_lessons 消费
        lessons_structured: lessonsCapped,
        round: statePatch.round,
        // 判停按线：本线的「连续」才算连续（2026-10-08）；线未知退回全局口径
        trigger_review: noPass && (lineKey ? lineStreak : statePatch.no_pass_streak) >= streakThreshold,
    }, [`结算完成（round ${statePatch.round}）：${lessons.length ? lessons.join('；') : '无异常'}`]);
}
/** wq/ingest — S7.5 落库（门后候选批量写进本地 Alpha 库，按 alpha_id 去重） */
