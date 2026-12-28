// wq/hypothesis 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/hypothesis',
    title: 'WQ 假设生成',
    icon: 'text',
    description: 'S2.5/S3 多通道假设生成（P3）：template 模板（原 L0）+ mutation 库存变异 + crossover 骨架×字段杂交 + recipe 内置配方 + memory 教训回灌（P4 消费口）+ cold 冷门探索；跨通道与对 prior_art 双层去重，diversity 自查升级为通道覆盖口径。channels=auto 时按到货输入自动启用。⚠️ 自取父骨架时的「父骨架最低夏普」是**本节点自己的旋钮**，与「WQ 范围探索」的「种子最低夏普」是两个独立判据（一个挑种子移植、一个挑变异父本）—— 此前注释说「旋钮在范围探索面板上、不在此重复」，但代码读的是本节点的 widget ⇒ 那个旋钮对父骨架恒按 1.2 生效，用户在范围探索上调它根本没传导过来。现在两边各自给控件、各自生效',
    widgets: {
        hypothesis_count: ['INT', { widget_type: 'int', default: 4, min: 1, max: 10 }],
        // 默认 2 而非 3：族标签只由通道决定（template 单通道最多 2 族）⇒ 默认 3 会恒不达标；按语料严管可调 3。
        min_skeleton_families: ['INT', { widget_type: 'int', default: 2, min: 1, max: 10 }],
        template: ['STRING', { widget_type: 'textarea', default: 'rank(ts_delta({field}, {window}))' }],
        // windows 是高价值旋钮，而它此前**只在 Board 侧栏**（wq-config）有、画布节点面板上没有
        // ⇒ 两个入口对同一个节点给出不同的旋钮清单，用户在画布上会以为这功能不存在。
        // 它还直接关系到成败：写死的 [5,10,20] 正是 LOW_2Y_SHARPE 与低 fitness 的来源
        // （executors.ts 的注释有实测：同一字段 window=5 得 sharpe 0.57、window=20 得 0.06），
        // 语料给的经济窗口白名单是 5/22/66/120/252/504。
        windows: ['STRING', { widget_type: 'text', default: '22,66,120' }],
        // prior_art 自取开关（2026-10-06）：mutation / crossover 都要父本骨架，
        // 而 `prior_art` 入端口在真图上**从未接线** ⇒ 这两个通道每轮静默不启用
        // （实测「六通道只出货 3 个」）。默认 true = 自取本地 alpha 库当父本；
        // 设 false 则只用显式传入的父本（想「从零挖、不借库存」时用这个）。
        prior_art_self_load: [['true', 'false'], { widget_type: 'combo', default: 'true' }],
        // 自取父骨架的本地库门槛；与范围探索的「种子最低夏普」是两个判据（挑父本 vs 挑种子），不共用一份值。
        registry_min_sharpe: ['NUMBER', { widget_type: 'number', default: '1.2', min: 0, max: 5, step: 0.1 }],
        rewrite_limit: ['INT', { widget_type: 'int', default: 2, min: 0, max: 5 }],
        channels: ['STRING', { widget_type: 'text', default: 'auto' }],
        // bandit 后验学习（2026-11-22 吸收莫言包 wqb-hypothesis-designer 的 Thompson
        // 后验思路）：默认关闭，开启后对模板通道的**窗口**用 Thompson sampling 排实例化
        // 优先级——历史成功率高的窗口优先，其余窗口留在池里（探索不丢）。后验两路、
        // 都零额外查询：① priorArt（本地 alpha 库）各窗口出现表达式的成功/失败；
        // ② memory_lessons 的 window:widen 给长窗加先验。窗口从未出现 ⇒ (1,1) 均匀先验。
        // 只重排模板通道的窗口迭代序，不动其它通道。结果落 diversity.bandit。
        bandit_learning: [['false', 'true'], { widget_type: 'combo', default: 'false' }],
    },
    inputs: { fields: 'wq.fields', feedback: 'wq.lessons', prior_art: 'wq.lessons', memory_lessons: 'wq.lessons' },
    outputs: { exprs: 'wq.exprs', diversity: 'JSON' },
    defaults: { hypothesis_count: 4, min_skeleton_families: 2, template: 'rank(ts_delta({field}, {window}))', windows: '22,66,120', prior_art_self_load: 'true', registry_min_sharpe: 1.2, rewrite_limit: 2, channels: 'auto', bandit_learning: 'false' },
    zone: 'left',
};
export const outputMap = { exprs: 'exprs', diversity: 'diversity' };
