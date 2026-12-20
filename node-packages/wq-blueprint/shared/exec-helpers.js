// 共享执行器基建（§7 迁移自 executors.ts 头部；全部节点共用）
export function ok(data, log) {
    log?.forEach((m) => { });
    return { ok: true, data, log: log || [] };
}
export function fail(error) {
    return { ok: false, error };
}
/** 通用取参：入站端口优先，其次节点 widgetValues */
export function pick(inputs, wv, k, dflt) {
    const v = inputs && inputs[k] !== undefined && inputs[k] !== '' ? inputs[k] : wv?.[k];
    return v === undefined || v === '' ? dflt : v;
}
export function str(v, fallback = '') {
    return v === undefined || v === null ? fallback : String(v);
}
export function arr(v) {
    return Array.isArray(v) ? v : [];
}
/** 受限并发池：n_jobs 语义的落地——平台 multi-sim 并发上限 8，超发会被平台侧拒。
 *  逐批取号、批与批之间不互相等待，任一 job 抛错由调用方在结果里如实记录（不连坐整轮）。 */
export async function runPool(items, limit, fn) {
    const out = new Array(items.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
        for (;;) {
            const i = cursor++;
            if (i >= items.length)
                return;
            out[i] = await fn(items[i], i);
        }
    });
    await Promise.all(workers);
    return out;
}
/** region 面板码 → 平台码归一：widget 里写 KR/TOP600 这类「设置面」简称，而平台
 *  （pyramids.name、/users/self/alphas 的 settings.region）用 KOR/JPN/HKG/TWN。
 *  此前只有 scope 一处归一，点亮矩阵再写一份就是一域两份判据（§0 硬规则 2）——收口到此。 */
export const REGION_ALIAS = { KR: 'KOR', JP: 'JPN', HK: 'HKG', TW: 'TWN' };
export function normRegion(r) {
    return REGION_ALIAS[r.trim().toUpperCase()] || r.trim().toUpperCase();
}
/** 1. wq/strategy — 开局指挥（S0.0/S0 + STOP 判定；mock 裁定逻辑，真实 STOP 四条件） */
export function toPoolRecords(raw) {
    if (!Array.isArray(raw))
        return [];
    const out = [];
    for (const item of raw) {
        if (!item || typeof item !== 'object')
            continue;
        const d = item;
        const isKbDoc = typeof d.filename === 'string' && typeof d.body === 'string';
        if (!isKbDoc) {
            out.push(d);
            continue;
        }
        // 知识档里没有 alpha_id 主键 ⇒ 不是候选（契约档 / 台账档都属此类，直接跳过）
        if (typeof d.alpha_id !== 'string' || !d.alpha_id)
            continue;
        out.push({
            alpha_id: d.alpha_id,
            expression: String(d.expression ?? d.title ?? ''),
            sharpe: typeof d.sharpe === 'number' ? d.sharpe : Number(d.sharpe ?? NaN),
            fitness: typeof d.fitness === 'number' ? d.fitness : Number(d.fitness ?? NaN),
            turnover: typeof d.turnover === 'number' ? d.turnover : Number(d.turnover ?? NaN),
            returns: typeof d.returns === 'number' ? d.returns : Number(d.returns ?? NaN),
            longCount: d.long_count,
            shortCount: d.short_count,
            // ⚠️ 不读 d.status：知识档的 status 是**文档生命周期**（active/archived…），
            // 与 pool 要的**alpha 提交态**（UNSUBMITTED/SUBMITTED）是两回事。实测撞过：
            // 语料带 status:"active" 被当成"已提交"，50 条候选在 status 门上全灭。
            // 提交态只认显式的 alpha_status；没有就留给 vault 的默认口径（与旧结构化 pool 一致）。
            status: typeof d.alpha_status === 'string' ? d.alpha_status : undefined,
            // 溯源带上，池子里的来源一眼可辨（引擎 mock / 真机 brain / 知识库档）
            pool_origin: 'kb-doc',
            kb_filename: d.filename,
        });
    }
    return out;
}
/** 1.5 wq/vault — S0.0 库内优选（每轮入口先跑；pool 数据源未配置 → 空 + 显式说明） */
/**
 * 表达式 → 数据字段名（种子反推与预检共用的口径）。
 * 算子名单是权威那一份（核心 84 件 + 扩展层，见 brain/valid-ops.ts），所以这里**不需要再手抄一份**：
 * 手抄就是第二真相，而这个函数存在的意义恰恰是「字段与算子分得清」这一件事只判一次。
 * 扩展层算子同样不算字段 —— 否则 `ts_median(close, 20)` 会把 ts_median 当字段去查数据集归属。
 * group 参数（industry/market/…）不是字段，混进字段池会让下一轮把「换分组」当成「换字段」。
 */
/**
 * 开局停止守卫（2026-12-05 ParityMind 评审定案）：strategy 已判停时下游节点零成本让路。
 * 病史：STOP 只写日志不改执行流 = 注释不是控制流 —— 连败 516 期间 scope/hypothesis/launcher
 * 每轮全量空转（目录请求/表达式生成/批次计算全白烧），只靠 digging 幂等跳过兜配额。
 * 两层拦截：粘性场景读 `state_last_stop`（STATE 落盘的上一轮判定，withState 已注入）；
 * 当轮新判场景由 adapt.ts 的 roundStopReasons 缓存注入同形字段（同一次执行内 strategy → 下游）。
 * 返回 null = 未停，放行；返回字符串 = 停止说明，执行器应以其构造空 ok 返回。
 */
export function openingStopGuard(inputs) {
    const ls = inputs?.state_last_stop;
    if (ls && Array.isArray(ls.stopReasons) && ls.stopReasons.length > 0) {
        return `开局停止态（${ls.stopReasons.join(' / ')}）—— strategy 已判停，本轮不展开`;
    }
    return null;
}
