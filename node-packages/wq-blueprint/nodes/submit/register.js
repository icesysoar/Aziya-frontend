// wq/submit 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/submit',
    title: 'WQ 提交舱',
    icon: 'send',
    description: 'S8 提交（直接映射 auto_submit）：PC 本地预判（prod 直方图 max<0.7 / sharpe×1.1 规则）+ pyramid 单区计数核验（格 alphaCount≥3 禁投）+ 平台门全 PASS + diversity_score 投影排序（USA/AMR 硬编码红线）→ 提交结果。入端口 `pyramid_cells` 接 **pyramid.blocked**（只列已满格；target_cells 只含未满格，接它等于恒放行）。**只做本地核验与记账，不打平台**（真提交走 POST /alphas/{id}/submit）',
    widgets: {
        per_region_limit: ['INT', { widget_type: 'int', default: 3, min: 1, max: 10 }],
        self_corr_max: ['NUMBER', { widget_type: 'number', default: '0.7', min: 0, max: 1, step: 0.01 }],
        prod_corr_max: ['NUMBER', { widget_type: 'number', default: '0.7', min: 0, max: 1, step: 0.01 }],
        pyramid_cell_cap: ['INT', { widget_type: 'int', default: 3, min: 1, max: 10 }],
    },
    inputs: { confirmed: 'wq.alphas', pyramid_cells: 'wq.cells' },
    // grid_source：格位证据来自 pyramid 连线 / STATE 记忆 / 无（面板据此说明「上限是否真的生效」）。
    outputs: { result: 'wq.submitResult', forbidden: 'JSON', grid_source: 'JSON' },
    defaults: { per_region_limit: 3, self_corr_max: 0.7, prod_corr_max: 0.7, pyramid_cell_cap: 3 },
    zone: 'main',
};
export const outputMap = { result: 'result', forbidden: 'forbidden', grid_source: 'grid_source' };
