// wq/scope 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/scope',
    title: 'WQ 范围探索',
    icon: 'search',
    description: 'S1 范围探索：PATH_A 种子反推（seed-reverse-mining：种子字段→data-fields 探目标区→recommended_fields）/ PATH_B 从零（field-explorer shortlist≤40 + external-scout 灵感）/ 失败族 excluded_datasets 记账',
    widgets: {
        // 2026-12-02：补跟随开关（此前无条件跟随裁定 ⇒ 面板 path/区/池永远改不动）；默认 true 与旧行为等价。
        follow_directives: [['true', 'false'], { widget_type: 'combo', default: 'true' }],
        path: [['A', 'B', 'C'], { widget_type: 'combo', default: 'B' }],
        dataset_id: ['STRING', { widget_type: 'text', default: 'korea' }],
        region: ['STRING', { widget_type: 'text', default: 'EUR' }],
        universe: ['STRING', { widget_type: 'text', default: 'TOP2500' }],
        shortlist_size: ['INT', { widget_type: 'int', default: 40, min: 1, max: 200 }],
        instrument_type: ['STRING', { widget_type: 'text', default: 'EQUITY' }],
        // registry_min_sharpe 是 PATH_A/C 种子反推时**本地 alpha 库的选种门槛**
        //（executors.ts：fetchLocalAlphas(registry_min_sharpe)，默认 1.2）。
        // 种子质量决定整轮假设族的起点，而此前执行器读了、面板不给控件 ⇒ 门槛锁死 1.2，
        // 「种子质量差」时唯一可调的手段是不存在。
        registry_min_sharpe: ['NUMBER', { widget_type: 'number', default: '1.2', min: 0, max: 5, step: 0.1 }],
        // delay（T-237 补）：scopeExec 真读它（`lookupFieldTypes(picked, region, universe, delay)`），
        // 面板此前**没有** ⇒ 字段类型查询永远拿默认 1，用户在「范围探索」上调不到数据延迟。
        // 这与「转发类」的键不同：它不转发给任何人，只在本节点被消费 ⇒ 属于真缺旋钮，补上。
        delay: [['0', '1'], { widget_type: 'combo', default: '1' }],
    },
    inputs: { directives: 'wq.decision', seeds: 'wq.hits', target_cells: 'wq.cells', datasets: 'wq.datasets' },
    outputs: { fields: 'wq.fields', exclude: 'wq.exclude' },
    defaults: { follow_directives: 'true', path: 'B', dataset_id: 'korea', region: 'EUR', universe: 'TOP2500', shortlist_size: 40, instrument_type: 'EQUITY', registry_min_sharpe: 1.2, delay: '1' },
    zone: 'left',
};
export const outputMap = { fields: 'fields', exclude: 'exclude' };
