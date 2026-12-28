// wq/harden 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/harden',
    title: 'WQ 稳健审计',
    icon: 'lock',
    description: 'S6 稳健审计：时序稳定性 + 子域存活（sub_universe_list 逐池存活，ROBUST_UNIVERSE_SHARPE FAIL 先切 neutralization=SECTOR）+ region=MEA 强制挂 mea-stability-guard → CONFIRMED / 降级 PROMISING',
    widgets: {
        stability_window: ['INT', { widget_type: 'int', default: 12, min: 1, max: 52 }],
        // stability_min 是决定「CONFIRMED 还是降级」的**唯一本地阈值**
        //（executors.ts：`isStable = stability >= stabilityMin`），此前执行器读了、面板不给
        // 控件 ⇒ 研究者无法放宽/收紧稳健口径。面板上原有那两项都在这条
        // 「恒走不到本地分支」的路径上（stability_score 全仓没有生产者）——
        // 把真正的开关交出去，才不至于两个旋钮都在空转。
        stability_min: ['NUMBER', { widget_type: 'number', default: '0.7', min: 0, max: 3, step: 0.05 }],
        sub_universe_list: ['STRING', { widget_type: 'text', default: 'TOP100,TOP300' }],
        // 扰动稳健筛（2026-11-22 吸收莫言包 wqb-anti-overfit-gate）：默认关闭，开启后对
        // 每条候选生成结构/设置/参数三族扰动计划，做**本地结构筛**——独立扰动自由度
        // ≥2（过语法门且非等价的结构/参数扰动之和）才算不脆弱；不足则降级并点名。
        // 本节点不跑回测、**不烧配额**：计划随结果带出，真跑扰动回测由操作员按计划在下一轮
        // digging 执行。只在怀疑过拟合时手动开启。
        perturb_check: [['false', 'true'], { widget_type: 'combo', default: 'false' }],
    },
    inputs: { pending: 'wq.alphas' },
    outputs: { confirmed: 'wq.alphas', downgrade: 'wq.alphas' },
    defaults: { stability_window: 12, stability_min: 0.7, sub_universe_list: 'TOP100,TOP300', perturb_check: 'false' },
    zone: 'right',
};
export const outputMap = { confirmed: 'confirmed', downgrade: 'downgrade' };
