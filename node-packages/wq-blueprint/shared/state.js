/**
 * node-packages/wq-blueprint/state.js — WQ 状态（STATE 四不变量，自旧树 state.ts 移植并归一）
 * ============================================================================
 * 旧树口径：前端读写 localStorage（openaziya_wq_state_v1）+ mock 侧镜像 data/wq-state.json。
 * 本树归一（宪法 §2.4：localStorage 只做离线兜底，盘上 data/ui-state.json = 真相源）：
 *   · 键 `openaziya_wq_state_v1` 登记进壳 ui-state 白名单 → 写入经 pushUiStateKey
 *     600ms 防抖自动镜像上盘，开机 hydrateUiState 先于各 store 回灌 —— 不再需要专属 mock 路由。
 * T05（2026-12-29）随图改造：STATE 不再是同机全局单例。
 *   · 同一个键现在是「容器」：{ __wqStateV:2, lastScope, scopes:{ <图槽>: STATE } }；
 *     容器键名不变 ⇒ 壳白名单 / 盘上镜像链路原样（白名单是精确键匹配，包侧改不了壳那份）。
 *   · 图槽 = cook 上下文的 page（工作流页键，即图的身份）；同机两张图各用各槽，互不污染。
 *   · 无 page（单节点裸跑 / 旧调用）→ 默认槽 `__default__`；旧版平铺全局状态首读落默认槽（迁移不丢数据）。
 * 更新义务：每轮 wq/memory 必须更新四不变量（缺一不可，ai-worker-skill §3 invariant）。
 * STOP 条件（任一命中即停）：submittable 达标 / 同路径 streak≥3 连续两轮 /
 *   单族 family_pass_count≥15 且新变体全低 / 用户配额到达。
 * ============================================================================
 */
import { pushUiStateKey } from "../lib/adapters/ui-state.js";
export const WQ_STATE_KEY = 'openaziya_wq_state_v1';
/** 容器版本：旧版（平铺全局状态）与新版（按图分槽）共存；旧版读取时当默认槽状态。 */
export const WQ_STATE_ENVELOPE_VERSION = 2;
/** 默认槽：无图身份（page）时用。旧版全局状态迁移到这里。 */
export const WQ_DEFAULT_SCOPE = '__default__';
/** 教训上限：复盘只关心最近的打法，全量历史归 vault_ledger 与 alphas.db */
export const WQ_LESSONS_CAP = 32;
/** T05：repair 变体回流上限 —— 只留最近一批进下一轮 hypothesis（先进先出）。 */
export const WQ_REPAIR_VARIANTS_CAP = 32;
/** 图槽归一：空/非串 → 默认槽。 */
export function normalizeWqScope(scope) {
    const s = scope === undefined || scope === null ? '' : String(scope).trim();
    return s || WQ_DEFAULT_SCOPE;
}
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
        repair_variants: [],
    };
}
/** 读容器：新版 {__wqStateV,scopes,lastScope} 或旧版平铺状态（legacy）。任何坏形状都当空容器。 */
function readContainer() {
    try {
        const raw = localStorage.getItem(WQ_STATE_KEY);
        if (!raw)
            return { scopes: {}, legacy: null, lastScope: '' };
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)
            && parsed.__wqStateV === WQ_STATE_ENVELOPE_VERSION
            && parsed.scopes && typeof parsed.scopes === 'object' && !Array.isArray(parsed.scopes)) {
            return { scopes: parsed.scopes, legacy: null, lastScope: typeof parsed.lastScope === 'string' ? parsed.lastScope : '' };
        }
        // 旧版平铺全局状态：归默认槽（迁移不丢数据；新图槽从空起步 = 随图隔离的本意）
        return { scopes: {}, legacy: parsed, lastScope: '' };
    }
    catch {
        return { scopes: {}, legacy: null, lastScope: '' };
    }
}
/** 逐字段归一（形状不对的字段落空，坏条目丢掉而不是整份作废）。 */
function sanitizeState(parsed) {
    const base = createEmptyWqState();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
        return base;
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
        // T05：repair 变体回流池 —— 只收带表达式的条目，上限裁剪（先进先出）
        repair_variants: Array.isArray(parsed.repair_variants)
            ? parsed.repair_variants.filter((v) => v && typeof v === 'object' && typeof v.expr === 'string' && v.expr).slice(-WQ_REPAIR_VARIANTS_CAP)
            : base.repair_variants,
    };
}
export function readWqState(scope) {
    try {
        const key = normalizeWqScope(scope);
        const { scopes, legacy } = readContainer();
        const raw = key === WQ_DEFAULT_SCOPE && legacy !== null ? legacy : scopes[key];
        return sanitizeState(raw);
    }
    catch {
        return createEmptyWqState();
    }
}
export function writeWqState(s, scope) {
    try {
        const key = normalizeWqScope(scope);
        const cont = readContainer();
        const scopes = { ...cont.scopes };
        // 默认槽写入时先把旧版平铺状态落进来（写语义 = 覆盖该槽；落位保证读写一致）
        if (key === WQ_DEFAULT_SCOPE && cont.legacy !== null && scopes[key] === undefined)
            scopes[key] = cont.legacy;
        scopes[key] = s;
        localStorage.setItem(WQ_STATE_KEY, JSON.stringify({ __wqStateV: WQ_STATE_ENVELOPE_VERSION, lastScope: key, scopes }));
        // 盘上镜像（data/ui-state.json 白名单镜像；离线时静默降级，LS 仍生效）
        pushUiStateKey(WQ_STATE_KEY);
    }
    catch { /* 存储满/隐私模式容错 */ }
}
/** Board 只读用：读最近一次写入的槽（只读窗口跟着最后 cook 的图走；写入隔离不受它影响）。 */
export function readMostRecentWqState() {
    try {
        const { lastScope } = readContainer();
        return readWqState(lastScope || WQ_DEFAULT_SCOPE);
    }
    catch {
        return createEmptyWqState();
    }
}
/** 轮次 +1（memory「结算并下一轮」触发；回环语义的 STATE 版本信号） */
export function nextRound(s) {
    return { ...s, round: s.round + 1 };
}