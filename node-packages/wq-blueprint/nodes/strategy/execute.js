// wq/strategy 执行器（§7 迁移自 executors.ts；行为与原集中版 1:1）
import { num } from "../../lib/adapters/num.js";
import { readPlaybook } from "../../shared/playbook.js";
import { ok, pick, str } from "../../shared/exec-helpers.js";
import { cellKey } from "../../shared/cell-identity.js";
export function strategyExec(inputs, wv, ctx) {
    const round = num(inputs?.state_round, 0);
    const submittableCount = num(inputs?.state_submittable_count, 0);
    const target = num(pick(inputs, wv, 'target_submittable'), 1);
    const maxRounds = num(pick(inputs, wv, 'max_rounds'), 10);
    const streak = num(inputs?.state_streak, 0);
    const threshold = num(pick(inputs, wv, 'streak_threshold'), 3);
    const familyCap = num(pick(inputs, wv, 'family_cap'), 15);
    const familyPass = (inputs?.state_family_pass || {});
    // 配额：state.ts:9 文档列的第四条 STOP「用户配额到达」。缺省 5000 是**没观测过**的形状
    // （createEmptyWqState 的初值），所以判据只能是 `<= 0` —— 只有平台真报过 0 才停。
    // 不新增旋钮：配额下限该由平台说，不由面板猜；而 0 这一格现在有了生产者
    // （routes-wq.ts 把 x-ratelimit-remaining 带进返回体 → 后端宿主写进 STATE）。
    const quotaLeft = num(inputs?.state_total_quota_remaining, 5000);
    // 停止是**粘性**的（T-211）：上一轮已判停就别再展开 —— 否则「停了又跑」，
    // 停止判定等于没判，而每多跑一轮烧的都是真配额。这一格的消费者是 STATE（state_last_stop）。
    const lastStop = inputs?.state_last_stop;
    if (lastStop && Array.isArray(lastStop.stopReasons) && lastStop.stopReasons.length > 0) {
        const carried = lastStop.stopReasons.slice();
        const carriedStop = {
            round,
            stopReasons: carried,
            report: `延续第 ${num(lastStop.round, round)} 轮的停止判定（${carried.join(' / ')}）`,
            sticky: true,
        };
        ctx?.log?.(`[WQ] STOP（延续上轮）: ${carried.join(' / ')}`);
        // decision 带 stopped 标记：下游（scope/digging）读它短路退出，不再空转一轮才被兜底
        return ok({ decision: { stopped: true, round, stopReasons: carried }, stop: carriedStop }, ['开局判定：STOP（延续上轮停止态，不再展开）']);
    }
    // STOP 判定（任一命中即停）
    const stopReasons = [];
    if (submittableCount >= target)
        stopReasons.push('submittable 达标');
    if (round >= maxRounds)
        stopReasons.push('轮次上限');
    if (streak >= threshold)
        stopReasons.push(`同路径连败 ${streak} 轮`);
    if (quotaLeft <= 0)
        stopReasons.push('平台配额已用尽（本轮不会提交任何仿真）');
    const familyOverCap = Object.entries(familyPass).filter(([, n]) => num(n, 0) >= familyCap);
    if (familyOverCap.length > 0)
        stopReasons.push(`单族开采完毕（${familyOverCap[0][0]}=${familyOverCap[0][1]}≥${familyCap}）`);
    if (stopReasons.length > 0) {
        const stop = { round, stopReasons, report: `第 ${round} 轮结算：已停（${stopReasons.join(' / ')}）` };
        ctx?.log?.(`[WQ] STOP: ${stopReasons.join(' / ')}`);
        return ok({ decision: { stopped: true, round, stopReasons }, stop }, ['开局判定：STOP']);
    }
    // S0.0 库内优选命中 → 复用通道直插 S6/S8（不再从零挖掘）
    const vaultHits = Array.isArray(inputs?.vault_hits) ? inputs.vault_hits : [];
    const yearlyOkHits = vaultHits.filter((h) => num(h.yearly_ok, 0) === 1);
    if (yearlyOkHits.length > 0) {
        const decision = {
            path: 'VAULT',
            dataset_id: str(pick(inputs, wv, 'dataset_id'), 'korea'),
            region: str(pick(inputs, wv, 'region'), 'KR'),
            universe: str(pick(inputs, wv, 'universe'), 'TOP300'),
            delay: num(pick(inputs, wv, 'delay'), 1),
            round: round + 1,
            reuse: yearlyOkHits.map((h) => h.alpha_id || str(h.id, 'vault-?')),
        };
        ctx?.log?.(`[WQ] S0.0 库内命中 ${yearlyOkHits.length} 条 → 复用通道（直插 S6/S8）`);
        return ok({ status: 'skipped', decision, stop: null }, [`库内优选命中 ${yearlyOkHits.length} 条（yearly_ok=1），跳过从零挖掘`]);
    }
    // S0 点亮矩阵：禁投格（alphaCount≥cap）不作为目标区
    const pyramidCells = Array.isArray(inputs?.pyramid_cells) ? inputs.pyramid_cells : [];
    const blocked = pyramidCells.filter((c) => num(c.alphaCount, 0) >= num(c.cap, 3)).map((c) => cellKey(c));
    // 路径裁定（mock 规则：有种子 → A；round>0 有候选 → C；否则 B）
    const hasSeed = Boolean(inputs?.state_has_seed);
    const path = hasSeed ? 'A' : round > 0 ? 'C' : 'B';
    const decision = {
        path,
        dataset_id: str(pick(inputs, wv, 'dataset_id'), 'korea'),
        region: str(pick(inputs, wv, 'region'), 'KR'),
        universe: str(pick(inputs, wv, 'universe'), 'TOP300'),
        delay: num(pick(inputs, wv, 'delay'), 1),
        round: round + 1,
        blocked_cells: blocked,
    };
    ctx?.log?.(`[WQ] 开局: path=${path} round=${round + 1}${blocked.length ? ` 禁投格=${blocked.join(',')}` : ''}`);
    // 数据集留空是合法选择：把「用哪个数据集」交给下游数据源目录挑，界面必须说出来（空白≠没配好）。
    if (!decision.dataset_id) {
        ctx?.log?.('[WQ] 开局：数据集留空 ⇒ 本轮不指定，交由「WQ 数据源目录」按区/池/覆盖率挑（scope 优先级：裁定 ＞ 离线目录 ＞ 面板）');
    }
    // 方法卡（2026-10-06 接）：把「已验证的方法」与「已排除的路线」交到操作员手上。
    // 为什么落在这里而不是做成面板上的静态说明：**strategy 正是开局裁定所在** ——
    // 操作员每轮都会看到它，而一份没人读的文档等于没写（实测：591 行的 wq-strategy-matrix
    // 与 17 节 alpha-mining-experience 一直只在盘上，工作流运行时**读不到**，面板上无知识面入口）。
    // 落点说明：这里**只报，不裁** —— 换信号/换地区是操作员的决定，本节点不替他改 region/dataset。
    // 唯一会裁的只有金字塔禁投格（alphaCount≥cap，那是配额事实，不是策略）。
    const playbook = readPlaybook();
    const wantedRegion = str(pick(inputs, wv, 'region'), 'KR');
    const cards = playbook.region_playbooks.filter((c) => c.region === wantedRegion);
    const excluded = playbook.excluded_routes;
    if (cards.length > 0) {
        for (const c of cards) {
            const blockers = (c.known_blockers || []).join('；');
            ctx?.log?.(`[WQ] 方法卡·${wantedRegion}【${c.title}】${c.evidence}${blockers ? `｜已知拦点：${blockers}` : ''}${c.fixes?.length ? `｜可用解法 ${c.fixes.length} 条（见面板「本轮可选方法」）` : ''}`);
        }
    }
    else {
        ctx?.log?.(`[WQ] 方法卡：${wantedRegion} 没有已验证的信号锚（playbook 覆盖 ${playbook.region_playbooks.map((c) => c.region).join('/')}）—— 这一格是未测区域，按未验证对待，别当已知可行`);
    }
    if (excluded.length > 0) {
        ctx?.log?.(`[WQ] 已排除路线 ${excluded.length} 条（本轮提醒，别重走）：${excluded.map((e) => e.claim).join('｜')}`);
    }
    return ok({
        decision,
        stop: null,
        // 方法卡原样带给下游与面板：操作员在这里选路线，不在代码里选。
        playbook: {
            region: wantedRegion,
            cards,
            excluded_routes: excluded,
            wall_keys: playbook.wall_keys,
            mix_signal_verdict: playbook.mix_signal_verdict,
            operator_checklist: playbook.operator_checklist,
            pitfalls: playbook.pitfalls,
            updated_at: playbook.updated_at,
            sources: playbook.sources,
        },
    }, [
        `路径裁定: ${path}（本轮目标 ${decision.region}/${decision.universe}${blocked.length ? `；禁投 ${blocked.length} 格` : ''}）`,
        `方法卡: ${wantedRegion} 有 ${cards.length} 条已验证路线 · 已排除 ${excluded.length} 条（版本 ${playbook.updated_at}）`,
    ]);
}
/**
 * pool 入口兼容两种上游形状：
 *   ① 结构化候选记录（宿主/手填，字段名即 vault 规则用的名字）—— 原样通过；
 *   ② KbDoc[]（`kb.source → wq_vault.pool` 直连知识库）—— 就地映射。
 * 映射纪律：**只搬有据可查的字段**。知识库档里没有 self_corr / prod_corr / margin_zero_years
 * 这些证据（它们来自尚未调用的 BRAIN 端点），一律**不发明**——尤其不填 -1：
 * vault 的相关性规则算的是 pc·sc≤corr_max，填 -1 会乘出 +1 变成"相关性过高"，
 * 那是把「未验证」谎报成另一种结论。缺证据的后果由 yearly_ok=0（待补校验）如实承担。
 */
