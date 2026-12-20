/**
 * node-packages/wq-blueprint/state.ts — WQ 全局状态（STATE 四不变量，自旧树 state.ts 移植并归一）
 * ============================================================================
 * 旧树口径：前端读写 localStorage（openaziya_wq_state_v1）+ mock 侧镜像 data/wq-state.json。
 * 本树归一（宪法 §2.4：localStorage 只做离线兜底，盘上 data/ui-state.json = 真相源）：
 *   · 键 `openaziya_wq_state_v1` 登记进 src/lib/ui-state.ts 白名单 → 写入经 pushUiStateKey
 *     600ms 防抖自动镜像上盘，开机 hydrateUiState 先于各 store 回灌 —— 不再需要专属 mock 路由。
 * 更新义务：每轮 wq/memory 必须更新四不变量（缺一不可，ai-worker-skill §3 invariant）。
 * STOP 条件（任一命中即停）：submittable 达标 / 同路径 streak≥3 连续两轮 /
 *   单族 family_pass_count≥15 且新变体全低 / 用户配额到达。
 * ============================================================================
 */
import { pushUiStateKey } from "../lib/adapters/ui-state.js";
export const WQ_STATE_KEY = 'openaziya_wq_state_v1';
/** 教训上限：复盘只关心最近的打法，全量历史归 vault_ledger 与 alphas.db */
export const WQ_LESSONS_CAP = 32;
export function createEmptyWqState() {
    return {
        round: 0,
        path: 'B',
        last_stop: null,
        forbidden_cells: [],
        excluded_datasets: [],
        family_pass_count: {},
        submittable: [],
        no_pass_streak: 0,
        no_pass_streak_by_line: {},
        rounds_by_line: {},
        total_backtests: 0,
        total_passed: 0,
        total_failed: 0,
        total_quota_remaining: 5000,
        pass_rate_history: [],
        pass_rate_baseline: 0,
        lessons: [],
    };
}
export function readWqState() {
    try {
        const raw = localStorage.getItem(WQ_STATE_KEY);
        if (!raw)
            return createEmptyWqState();
        const parsed = JSON.parse(raw);
        const base = createEmptyWqState();
        return {
            round: typeof parsed.round === 'number' ? parsed.round : base.round,
            path: parsed.path === 'A' || parsed.path === 'B' || parsed.path === 'C' ? parsed.path : base.path,
            // 停止态：形状不对一律当「未停」，绝不折成「已停」（折错方向 = 整条链提前收工）
            last_stop: parsed.last_stop && typeof parsed.last_stop === 'object'
                && Array.isArray(parsed.last_stop.stopReasons)
                ? parsed.last_stop
                : null,
            // 禁投格记忆：逐条过形状，坏条目丢掉而不是整份作废（一份坏格不该让全部记忆消失）
            forbidden_cells: Array.isArray(parsed.forbidden_cells)
                ? parsed.forbidden_cells.filter((c) => c && typeof c.region === 'string' && typeof c.category === 'string')
                : base.forbidden_cells,
            excluded_datasets: Array.isArray(parsed.excluded_datasets) ? parsed.excluded_datasets : base.excluded_datasets,
            family_pass_count: parsed.family_pass_count && typeof parsed.family_pass_count === 'object' ? parsed.family_pass_count : base.family_pass_count,
            submittable: Array.isArray(parsed.submittable) ? parsed.submittable : base.submittable,
            no_pass_streak: typeof parsed.no_pass_streak === 'number' ? parsed.no_pass_streak : base.no_pass_streak,
            no_pass_streak_by_line: parsed.no_pass_streak_by_line && typeof parsed.no_pass_streak_by_line === 'object'
                ? parsed.no_pass_streak_by_line
                : base.no_pass_streak_by_line,
            rounds_by_line: parsed.rounds_by_line && typeof parsed.rounds_by_line === 'object'
                ? parsed.rounds_by_line
                : base.rounds_by_line,
            total_backtests: typeof parsed.total_backtests === 'number' ? parsed.total_backtests : base.total_backtests,
            total_passed: typeof parsed.total_passed === 'number' ? parsed.total_passed : base.total_passed,
            total_failed: typeof parsed.total_failed === 'number' ? parsed.total_failed : base.total_failed,
            total_quota_remaining: typeof parsed.total_quota_remaining === 'number' ? parsed.total_quota_remaining : base.total_quota_remaining,
            // 坏条目丢掉而不是整份作废（与 forbidden_cells 同一条纪律）；非有限数不进历史
            pass_rate_history: Array.isArray(parsed.pass_rate_history)
                ? parsed.pass_rate_history.filter((n) => typeof n === 'number' && Number.isFinite(n)).slice(-10)
                : base.pass_rate_history,
            pass_rate_baseline: typeof parsed.pass_rate_baseline === 'number' && Number.isFinite(parsed.pass_rate_baseline)
                ? parsed.pass_rate_baseline
                : base.pass_rate_baseline,
            lessons: Array.isArray(parsed.lessons)
                ? parsed.lessons.filter((l) => l && typeof l === 'object' && typeof l.kind === 'string' && typeof l.counter_measure === 'string')
                : base.lessons,
        };
    }
    catch {
        return createEmptyWqState();
    }
}
export function writeWqState(s) {
    try {
        localStorage.setItem(WQ_STATE_KEY, JSON.stringify(s));
        // 盘上镜像（data/ui-state.json 白名单镜像；离线时静默降级，LS 仍生效）
        pushUiStateKey(WQ_STATE_KEY);
    }
    catch { /* 存储满/隐私模式容错 */ }
}
/** 轮次 +1（memory「结算并下一轮」触发；回环语义的 STATE 版本信号） */
export function nextRound(s) {
    return { ...s, round: s.round + 1 };
}
