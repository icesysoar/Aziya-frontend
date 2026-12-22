function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.array-group",
    title: "数组分组",
    category: '工具',
    icon: "table",
    description: "按对象字段把数组分组为映射",
    help: "## 用途\n按对象字段把数组分组为映射。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `key`\n\n## 输入输出\n- 输入：ITEMS；输出：GROUPS, COUNT\n\n## 例子\n- 接上游数据到 ITEMS（或保持默认），按默认参数运行，从 GROUPS、COUNT 取「数组分组」结果；离线确定性，重复运行结果一致。",
    widgets: {"key":{"type":"text","default":"type"}},
    defaults: {"key":"type"},
    inputs: {"ITEMS":{"type":"JSON","label":"数组","required":false}},
    outputs: {"GROUPS":{"type":"JSON","label":"分组映射"},"COUNT":{"type":"NUMBER","label":"组数"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      let items = inputs.ITEMS; if (typeof items === 'string') { try { items = JSON.parse(items) } catch { items = [] } } if (!Array.isArray(items)) items = []; const key = String(widgets.key ?? 'type'); const groups = {}; for (const it of items) { const k = String(it && typeof it === 'object' ? (it[key] ?? '') : ''); if (!groups[k]) groups[k] = []; groups[k].push(it) } return { GROUPS: groups, COUNT: Object.keys(groups).length }
    },
  })
}
