// wq/data-source 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/data-source',
    title: 'WQ 数据源目录',
    icon: 'database',
    description: 'P0 离线数据源（零配额，不打平台）：读 catalog 目录索引（wq_catalog.py 摊平产物）→ 三重剪枝（区/延迟/宇宙精确匹配 + 分类优先 + alphaCount/coverage 有则过滤、无则让路并计数，失败族 excluded_datasets 有则剔除）→ 候选数据集清单喂 wq/scope，PATH_B 不再吃写死的 dataset_id',
    widgets: {
        // 2026-12-02：区/池/数据集/延迟改为**跟随开局指挥裁定**（follow_directives）。
        // 此前本节点另存一份同名 panel 值，用户在「开局指挥」改了区，这里仍按旧值挑数据源，
        // 不报错、只是挑错 —— 同一决定存三份且无人规定哪份算数（硬规则 2 违例）。
        // follow=false 或本轮无裁定时，才回落到下面这四个面板值（单独跑本节点的场合）。
        follow_directives: [['true', 'false'], { widget_type: 'combo', default: 'true' }],
        region: ['STRING', { widget_type: 'text', default: 'EUR' }],
        delay: [['0', '1'], { widget_type: 'combo', default: '1' }],
        universe: ['STRING', { widget_type: 'text', default: 'TOP2500' }],
        min_coverage: ['FLOAT', { widget_type: 'number', default: 0 }],
        alpha_band: ['STRING', { widget_type: 'text', default: '' }],
        top_n: ['INT', { widget_type: 'int', default: 12, min: 1, max: 100 }],
    },
    inputs: { directives: 'wq.decision', target_cells: 'wq.cells', state_in: 'wq.state' },
    outputs: { datasets: 'wq.datasets' },
    defaults: { follow_directives: 'true', region: 'EUR', delay: '1', universe: 'TOP2500', min_coverage: 0, alpha_band: '', top_n: 12 },
    zone: 'left',
};
export const outputMap = { datasets: 'datasets' };
