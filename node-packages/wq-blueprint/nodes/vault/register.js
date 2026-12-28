// wq/vault 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/vault',
    title: 'WQ 库内优选',
    icon: 'vault',
    description: 'S0.0 入口（每轮先跑）：先从本地 Alpha 库取候选（上游给了 pool 就用上游的），再按复用通道规则过筛（未提交/sharpe≥1.58/turnover 0.01-0.40/SC≤0.40/PC≤0.70/无硬项失败）→ 补齐年度校验 → yearly_ok=1 者直插 S6/S8；0 命中则如实报「卡在哪一道」并回 S0 从零挖掘。2026-12-02 合并原「读取阿尔法数据库」节点，两者不再并存。',
    // 2026-12-02 面板收缩：只留「本轮挑几条」这一个真旋钮。
    // 移除的四项都不是操作员偏好，而是**平台红线**（提交线 sharpe≥1.58、换手 0.01–0.40、
    // 自相关≤0.40、生产相关≤0.70、年度证据必须齐）—— 给了控件就等于给了一个
    // 「把不合格候选放进复用通道」的按钮，属红线 8 禁止。执行器仍按同值判，
    // 面板不再给入口；卡在哪一道由 skip.reason 如实报出。
    // corr_max 另属死参数：2026-10-31 已改为 SC/PC 双轴独立判，`void corrMax` 不再生效。
    widgets: {
        pool_limit: ['INT', { widget_type: 'int', default: 10, min: 1, max: 50 }],
        scan_limit: ['INT', { widget_type: 'int', default: 500, min: 50, max: 2000 }],
    },
    inputs: { state_in: 'wq.state', pool: 'wq.pool' },
    outputs: { hits: 'wq.hits', skip: 'JSON', read: 'JSON', candidates: 'wq.pool' },
    defaults: { pool_limit: 10, scan_limit: 500 },
    zone: 'left',
};
export const outputMap = { hits: 'hits', skip: 'skip', read: 'read', candidates: 'candidates' };
