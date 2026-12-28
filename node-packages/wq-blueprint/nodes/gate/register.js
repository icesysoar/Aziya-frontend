export const spec = {
    type: 'wq/gate',
    title: 'WQ 质量门',
    icon: 'gauge',
    description: 'S5 质量门（直接映射 exec.check 5 色门）：RA 检查 → 阈值门（挖掘 1.25 收集 / 提交 1.58）→ 六维画像（sharpe/fitness/returns/turnover/longCount/shortCount 均衡）→ PC 本地预判（prod 直方图 max≥0.7 判死）→ 年度数据期硬闸（yearly margin=0 判 REJECT）→ SUBMITTABLE_PENDING/PROMISING/REJECT',
    widgets: {
        sharpe_min: ['NUMBER', { widget_type: 'number', default: '1.58', min: 0, max: 5, step: 0.01 }],
        fitness_min: ['NUMBER', { widget_type: 'number', default: '1.0', min: 0, max: 5, step: 0.01 }],
        two_year_sharpe_min: ['NUMBER', { widget_type: 'number', default: '1.6', min: 0, max: 5, step: 0.01 }],
        margin_min_bp: ['NUMBER', { widget_type: 'number', default: '10', min: 0, max: 1000, step: 1 }],
        self_corr_max: ['NUMBER', { widget_type: 'number', default: '0.4', min: 0, max: 1, step: 0.01 }],
        prod_corr_max: ['NUMBER', { widget_type: 'number', default: '0.7', min: 0, max: 1, step: 0.01 }],
        turnover_min: ['NUMBER', { widget_type: 'number', default: '0.01', min: 0, max: 1, step: 0.01 }],
        // 口径非漂移：0.70=质量门（提交前总闸），0.40=库内复用闸（vault/region-gates 取证口径），两级刻意不同。
        turnover_max: ['NUMBER', { widget_type: 'number', default: '0.70', min: 0, max: 1, step: 0.01 }],
        yearly_required: [['true', 'false'], { widget_type: 'combo', default: 'true' }],
        // 软提醒旋钮（executors.ts 读，设 0 = 关闭提醒）：tvr 出 12%±3 标「虚假繁荣需人工复核」、margin<10% 标「OS 差影响 VF」
        tvr_warn_low: ['NUMBER', { widget_type: 'number', default: '0.09', min: 0, max: 1, step: 0.01 }],
        tvr_warn_high: ['NUMBER', { widget_type: 'number', default: '0.15', min: 0, max: 1, step: 0.01 }],
        margin_warn_pct: ['NUMBER', { widget_type: 'number', default: '10', min: 0, max: 100, step: 1 }],
    },
    inputs: { batch: 'wq.alphas' },
    outputs: { submittable: 'wq.alphas', promising: 'wq.alphas', reject: 'wq.alphas' },
    defaults: { sharpe_min: 1.58, fitness_min: 1.0, two_year_sharpe_min: 1.6, margin_min_bp: 10, self_corr_max: 0.4, prod_corr_max: 0.7, turnover_min: 0.01, turnover_max: 0.70, yearly_required: 'true' },
    zone: 'right',
};
