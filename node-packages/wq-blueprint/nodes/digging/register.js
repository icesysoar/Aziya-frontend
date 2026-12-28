// wq/digging 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/digging',
    title: 'WQ 挖掘引擎',
    icon: 'zap',
    description: 'S4 挖掘（直接映射 exec.digging，N0041 契约）：数据集 5 参数 + 阈值 + 并发 → batch_result；批量模式对齐平台 multi-sim（5-10/请求，投前 data-fields 验证字段 + universe 查证 + 去重哈希缓存）',
    widgets: {
        // 2026-12-02：区/池/数据集/延迟改为跟随开局指挥裁定，与「数据源目录」同一口径。
        // 此前本节点只认自己的面板值，于是出现「数据源目录按 EUR 挑集、挖掘在 KR 上投测」
        // 的静默错配（历史注释里那句 dataset_id:'korea' 与 region:'EUR' 同框即此）。
        // follow=false 或无裁定时才用下面四个面板值。
        follow_directives: [['true', 'false'], { widget_type: 'combo', default: 'true' }],
        dataset_id: ['STRING', { widget_type: 'text', default: '' }],
        region: ['STRING', { widget_type: 'text', default: 'KR' }],
        universe: ['STRING', { widget_type: 'text', default: 'TOP300' }],
        delay: [['0', '1'], { widget_type: 'combo', default: '1' }],
        neutralization: ['STRING', { widget_type: 'text', default: 'SUBINDUSTRY' }],
        // decay 此前**执行器真读了**（executors.ts: `pick(inputs, wv, 'decay')`，进 /simulations
        // 的 settings.decay，且 repair 的「LOW_TURNOVER → 调 truncation/decay 压 turnover」
        // 明示它是标准处置动作），但两层面板都没给控件 ⇒ 用户改不动、也看不见，
        // 而图里存着一个遗留的 decay=13（pick 的兜底是 5）—— 于是「面板上找不到」
        // 与「实际在用 13」同时成立，是最难自查的一种假话。
        decay: ['INT', { widget_type: 'int', default: 5, min: 0, max: 50 }],
        max_run: ['INT', { widget_type: 'int', default: 10, min: 1, max: 100 }],
        sharpe_th: ['NUMBER', { widget_type: 'number', default: '1.25', min: 0, max: 5, step: 0.01 }],
        fitness_th: ['NUMBER', { widget_type: 'number', default: '1.0', min: 0, max: 5, step: 0.01 }],
        n_jobs: ['INT', { widget_type: 'int', default: 1, min: 1, max: 8 }],
        batch_mode: [['single', 'batch'], { widget_type: 'combo', default: 'batch' }],
        preflight_fields: [['true', 'false'], { widget_type: 'combo', default: 'true' }],
    },
    inputs: { batch: 'wq.launchBatch', directives: 'wq.decision' },
    outputs: { result: 'wq.alphas' },
    // 注：longCount_th / shortCount_th 曾在此声明但**全仓零消费**（本地多空判定用写死的
    // 0.5 比例，见 executors.ts 的 balance 段；payload 里也没这两个键），已于本轮删除 ——
    // 标了却不生效的面板项是界面假话，判据住 wq-loop-closure.test.ts 的 ⑤ 组。
    defaults: { follow_directives: 'true', dataset_id: '', region: 'EUR', universe: 'TOP2500', delay: 1, decay: 5, neutralization: 'SUBINDUSTRY', max_run: 10, sharpe_th: 1.25, fitness_th: 1.0, n_jobs: 1, batch_mode: 'batch', preflight_fields: 'true' },
    zone: 'right',
};
export const outputMap = { result: 'batch' };
