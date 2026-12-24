// §7 迁移样板：wq/gate 的 spec 已搬到 src/nodes/gate/register.ts，这里只聚合。
// 类型 WqStepSpec 仍住本文件（迁移期过渡态，节点迁完后归位 src/shared/）。
export const WQ_PLUGIN_ID = 'wq';
/** 节点族色（量化金融 · 青绿） */
const WQ_COLOR = 'var(--an-primary)';
/** 图标直通（2026-12-19）：删掉旧降级表（lock→param / zap→python / search,vault→data …）。
 *  壳目录已补齐 lock/search/vault/zap 等字形（见 node-icon-catalog.ts），外观归壳：
 *  包只声明语义 key，壳按 key 出图；目录里没有的 key 由 catalogGlyph 统一兜底并告警。 */
/** 面板字段 kind 从 widget 元组推导（旧树一律 text/combo，此处按 widget_type 精确化） */
function fieldKindOf(w) {
    const tuple = w;
    if (Array.isArray(tuple?.[0]))
        return 'combo';
    const meta = (tuple?.[1] || {});
    const wt = String(meta.widget_type || '');
    if (wt === 'textarea')
        return 'textarea';
    if (wt === 'int' || wt === 'number')
        return 'number';
    return 'text';
}
/** 步骤 def：端口全部顶进底出（契约 v1）；zone 声明 = 1 节点 1 板块 */
export function wqCapability(spec) {
    const widgets = spec.widgets || {};
    const inputs = spec.inputs || {};
    const outputs = spec.outputs || {};
    const zone = spec.zone || '';
    const isBoard = zone === 'left' || zone === 'right' || zone === 'main';
    return {
        type: spec.type,
        canvas: {
            title: spec.title,
            icon: spec.icon || 'data',
            category: spec.category || 'WQ 因子研究',
            color: WQ_COLOR,
            description: spec.description,
            widgets,
            ports: {
                // §11 P6：输入口显式表态 required；本包旧声明未标 required（运行时等价默认按可选），
                // 执行器均由 panel/state 兜底，故显式声明 false，不改既有工作流的连接语义。
                input: Object.fromEntries(Object.entries(inputs).map(([p, t]) => [p, { type: t, zone: 'top', required: false }])),
                output: Object.fromEntries(Object.entries(outputs).map(([p, t]) => [p, { type: t, zone: 'bottom' }])),
            },
        },
        app: {
            panel: {
                title: spec.title,
                fields: Object.entries(widgets).map(([key, w]) => ({
                    key,
                    label: key,
                    kind: fieldKindOf(w),
                })),
            },
        },
        // usage.block 契约 v1 非空（本树差异 ②）
        usage: isBoard
            ? { block: spec.type, layout: { strategy: 'inline', zone } }
            : { block: spec.type, layout: { strategy: 'inline' } },
        data: { defaults: spec.defaults || {}, boardMeta: spec.boardMeta || null },
    };
}
