// wq/repair 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/repair',
    title: 'WQ 归因修复',
    icon: 'wrench',
    description: 'S7 归因修复/融合（直接映射 attrib.analyze + failure-taxonomy）：归因报告（层消融/年度/风险归因）→ 按 failure_category 策略修复 4 变体 / 8 候选 / 双亲融合（cross-corr<0.5）→ 回 gate 重判。`variants` 是**终端输出**（图里无下游：回 gate 直连会成环，跨轮回灌只走 STATE）',
    widgets: {
        repair_variant_count: ['INT', { widget_type: 'int', default: 4, min: 1, max: 10 }],
        candidate_pool: ['INT', { widget_type: 'int', default: 8, min: 1, max: 20 }],
        fusion_cross_corr_max: ['NUMBER', { widget_type: 'number', default: '0.5', min: 0, max: 1, step: 0.01 }],
    },
    inputs: { promising: 'wq.alphas', attribution: 'JSON' },
    // 2026-11-22 摘除悬空出端口 root_cause_layer：它声明了却 ① 未在 WQ_OUTPUT_MAP 登记
    // ② 执行器不产出 —— 触发 NodePackage invariant fail-fast → 整包 FAILED → 全族 wq/*
    // 类型进隐形表 → WQ 因子研究画布 15 颗节点全被 vue-flow 跳过渲染（用户看到的白屏）。
    // 将来要做「根因层」输出：端口 + OUTPUT_MAP 登记 + 执行器产出三件一次补齐再上。
    outputs: { variants: 'wq.variants' },
    defaults: { repair_variant_count: 4, candidate_pool: 8, fusion_cross_corr_max: 0.5 },
    zone: 'right',
};
export const outputMap = { variants: 'variants' };
