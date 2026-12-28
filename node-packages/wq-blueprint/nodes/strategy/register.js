// wq/strategy 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/strategy',
    title: 'WQ 开局指挥',
    icon: 'sparkles',
    description: 'S0.0/S0 开局指挥 + STOP 终止判定：先读 vault_hits（库内优选命中→直插复用通道）/ pyramid_cells（点亮矩阵禁投格）→ 路径裁定（A 种子反推 / B 从零 / C 增强）+ 本轮目标',
    widgets: {
        // 2026-12-02 收口：本轮「去哪儿挖」的四个值只在**这一处**设（区/池/数据集/延迟）。
        // 数据源目录与挖掘引擎改为优先读本节点产出的 decision（directives），不再各存一份。
        // 面板侧同名字段（wq-config）是这四格的人点名口；画布侧此前缺这四格 ⇒ 画布上调不到。
        region: ['STRING', { widget_type: 'text', default: 'KR' }],
        universe: ['STRING', { widget_type: 'text', default: 'TOP300' }],
        dataset_id: ['STRING', { widget_type: 'text', default: 'korea' }],
        delay: [['0', '1'], { widget_type: 'combo', default: '1' }],
        target_submittable: ['INT', { widget_type: 'int', default: 1, min: 0, max: 100 }],
        max_rounds: ['INT', { widget_type: 'int', default: 10, min: 1, max: 100 }],
        streak_threshold: ['INT', { widget_type: 'int', default: 3, min: 1, max: 10 }],
        family_cap: ['INT', { widget_type: 'int', default: 15, min: 1, max: 50 }],
    },
    inputs: { state_in: 'wq.state', vault_hits: 'wq.hits', pyramid_cells: 'wq.cells' },
    outputs: { decision: 'wq.decision', stop: 'JSON', playbook: 'JSON' },
    defaults: { region: 'KR', universe: 'TOP300', dataset_id: 'korea', delay: '1', target_submittable: 1, max_rounds: 10, streak_threshold: 3, family_cap: 15 },
    zone: 'main',
};
export const outputMap = { decision: 'decision', stop: 'stop', playbook: 'playbook' };
