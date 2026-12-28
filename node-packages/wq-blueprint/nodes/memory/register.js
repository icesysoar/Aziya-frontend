// wq/memory 节点注册（§7 迁移自 family-defs.ts；spec/outputMap 与原集中版逐字节一致）
export const spec = {
    type: 'wq/memory',
    title: 'WQ 记忆复盘',
    icon: 'database',
    description: 'S9/S9.5 记忆复盘（直接映射 flow.loop_end + alpha_registry 回灌）：STATE 四不变量更新（round+1 + family_pass_count 累加）+ lessons 落盘 + 复盘触发判定（每 3 轮或 no_pass_streak≥2 → self-diagnostic 记分卡）',
    widgets: {
        review_interval: ['INT', { widget_type: 'int', default: 3, min: 1, max: 20 }],
        streak_review_threshold: ['INT', { widget_type: 'int', default: 2, min: 1, max: 10 }],
    },
    inputs: { round_result: 'wq.submitResult', reject_delta: 'wq.alphas', exclude_delta: 'wq.exclude', decision: 'wq.decision', digging_batch: 'wq.alphas' },
    outputs: { state: 'wq.state', lessons: 'wq.lessons', lessons_structured: 'wq.lessons' },
    defaults: { review_interval: 3, streak_review_threshold: 2 },
    zone: 'left',
};
export const outputMap = { state: 'state_patch', lessons: 'lessons', lessons_structured: 'lessons_structured' };
