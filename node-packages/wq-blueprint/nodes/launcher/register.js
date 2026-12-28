// wq/launcher 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/launcher',
    title: 'WQ 表达式储存器',
    icon: 'zap',
    description: 'S3.8 表达式储存器 = **唯一发射闸口**（同族只投最高 + 分类归并 + 攒批发射，对齐 wq_vault.py 的 add/launch）：**入队准入＝原 S3.5 语法门合并到此**（strict_mode 开关随之搬来；括号配对/算子目录/参数个数，不合格当场挂进 rejected 并告诉填表人）→ 合格的去重入队（回填上轮留队余数）→ **按兼容性键分组**（region｜delay｜language｜instrument_type｜universe 相同才能同批：前四维是平台 multi-sim 硬要求、混批整批 400；universe 是本项目取证口径，比平台底线严一档）→ 组内凑满 chunk_size(≤10) 才发，减少「一列发不满」→ **兜底**：drain=true 手动单发余数，或该组已等够 max_wait_s(默认 300 秒) 时照发（防多人共用池子时最后几条永久卡死）。输出批包（带该批自己的 settings_hint）给下游挖掘引擎按 n_jobs(≤8) 并发逐批投测。组批与发射解耦：本节点不发网络请求，只做队列与批装配',
    widgets: {
        // 装填上限 10（2026-12-10 操作员裁定）：平台 2026-11-14 曾实测 >4 被静默截到 4 且配额照扣，M1 需真发复核。
        chunk_size: ['INT', { widget_type: 'int', default: 10, min: 1, max: 10 }],
        max_wait_s: ['INT', { widget_type: 'int', default: 300, min: 0, max: 86400 }],
        drain: [['false', 'true'], { widget_type: 'combo', default: 'false' }],
        // 语法门合并进来之后留下的开关（2026-10-07）：原来它在独立节点 `wq/verify` 上，
        // 现在同一件事在储存器的入队准入里做。语义照旧：true=未知算子直接拒，
        // false=目录外算子降级放行（让操作员先看到它能跑再决定）。
        // ⚠️ `ts_min`/`ts_max`（本账号实测编译失败）**任何模式都拒** —— 那是账号问题不是严格度问题。
        strict_mode: [['true', 'false'], { widget_type: 'combo', default: 'true' }],
        // emit_at：**同一兼容组**攒到几条就发（0 = 不额外限制，按 chunk_size 攒）。
        //   为什么按组不按总量：平台 multi-sim 要求同批同 region/delay/language/instrumentType，
        //   混组的表达式凑够了也发不出去 —— 那个组才是真正能发的那一列。
        emit_at: ['INT', { widget_type: 'int', default: 0, min: 0, max: 200 }],
        // capacity：队列容量上限（**0 = 无上限**，默认不限）。
        //   超过只**报「装满」**（面板与 launch_stats 都读得到），不自动丢弃、不自动停投 ——
        //   满了要不要停是操作员的决定，程序替他决定就会把「满了」变成「瘫了」。
        capacity: ['INT', { widget_type: 'int', default: 0, min: 0, max: 100000 }],
    },
    inputs: { exprs: 'wq.exprs' },
    outputs: { batch: 'wq.launchBatch', packets: 'wq.batchLedger', launch_stats: 'wq.batchLedger', rejected: 'wq.batchLedger', pending: 'wq.batchLedger', ledger: 'wq.batchLedger', watermark: 'wq.batchLedger' },
    defaults: { chunk_size: 10, max_wait_s: 300, drain: 'false', strict_mode: 'true', emit_at: 0, capacity: 0 },
    zone: 'right',
};
export const outputMap = { batch: 'batch', packets: 'packets', launch_stats: 'launch_stats', rejected: 'rejected', pending: 'pending', ledger: 'ledger', watermark: 'watermark' };
