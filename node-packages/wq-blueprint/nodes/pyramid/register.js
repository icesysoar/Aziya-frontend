// wq/pyramid 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/pyramid',
    title: 'WQ 点亮矩阵',
    icon: 'pyramid',
    description: 'S0 选区前置（每次 S0 前必跑）：拉平台 Pyramid alpha distribution（genius 页同源，已提交 alpha 的 pyramids 展开，status=ACTIVE）→ alphaCount≥cap 格禁投（记 blocked）→ 输出 UNLIT(0)/PARTIAL(1-cap-1) 目标格（**默认全区**，按「点塔要换区换数据集」裁定）+ **cell_quotas 格配额**（alphaCount 降序、每格 per_cell_exprs 条）+ **budget 产能读数**（当前盘面够撑几轮、离 4000 条/天差多少）+ 全量 matrix 供 UI 画矩阵',
    // 2026-12-06 修订：cell_cap 回归面板（用户裁定）——它是禁投线的唯一真相源，
    //   submit 跟随格上 cap，写死=参数没意义。注意它是**本地禁投策略**阈值：
    //   平台对单格的实际接纳量是另一回事（历史经验单格只认前几条），调大=允许同格多投。
    //   all_regions 已按 2026-10-07 操作员裁定恒为全区铺开，暴露开关只会让人以为
    //   「关了就能只看一个区」—— 那个语义由 region 承担，而它只在本区模式才有意义。
    //   三者一并收进执行器默认值，面板不再给入口（执行器 pick 兜底值不变）。
    widgets: {
        per_cell_exprs: ['INT', { widget_type: 'int', default: 5, min: 1, max: 50 }],
        cell_cap: ['INT', { widget_type: 'int', default: 3, min: 1, max: 10 }],
    },
    inputs: { state_in: 'wq.state', matrix: 'wq.matrix' },
    outputs: { target_cells: 'wq.cells', cell_quotas: 'wq.matrix', budget: 'wq.matrix', blocked: 'wq.cells', matrix: 'wq.matrix', matrix_meta: 'wq.matrix' },
    defaults: { per_cell_exprs: 5, cell_cap: 3 },
    zone: 'right',
};
export const outputMap = { target_cells: 'target_cells', cell_quotas: 'cell_quotas', budget: 'budget', blocked: 'blocked', matrix: 'matrix', matrix_meta: 'matrix_meta' };
