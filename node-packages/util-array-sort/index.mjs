function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.array-sort",
    title: "数组排序",
    category: '工具',
    icon: "list",
    description: "按数值/文本或对象字段排序数组",
    help: "## 用途\n按数值/文本或对象字段排序数组。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `key` / `order` / `numeric`\n\n## 输入输出\n- 输入：ITEMS；输出：ITEMS\n\n## 例子\n- 接上游数据到 ITEMS（或保持默认），按默认参数运行，从 ITEMS 取「数组排序」结果；离线确定性，重复运行结果一致。",
    widgets: {"key":{"type":"text","default":""},"order":{"type":"select","default":"asc","options":[{"label":"升序","value":"asc"},{"label":"降序","value":"desc"}]},"numeric":{"type":"select","default":"auto","options":[{"label":"自动","value":"auto"},{"label":"数值","value":"yes"},{"label":"文本","value":"no"}]}},
    defaults: {"key":"","order":"asc","numeric":"auto"},
    inputs: {"ITEMS":{"type":"JSON","label":"数组","required":false}},
    outputs: {"ITEMS":{"type":"JSON","label":"排序后数组"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      let items = inputs.ITEMS; if (typeof items === 'string') { try { items = JSON.parse(items) } catch { items = items.split(',') } } if (!Array.isArray(items)) items = items == null ? [] : [items]; const key = String(widgets.key ?? ''); const pick = (v) => key && v && typeof v === 'object' ? v[key] : v; const mode = String(widgets.numeric || 'auto'); const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : 0 }; const a = [...items]; a.sort((x, y) => { const vx = pick(x); const vy = pick(y); const cmp = mode === 'yes' || (mode === 'auto' && typeof num(vx) === 'number' && typeof num(vy) === 'number' && vx !== '' && vy !== '' && !Number.isNaN(Number(vx)) && !Number.isNaN(Number(vy))) ? num(vx) - num(vy) : String(vx ?? '').localeCompare(String(vy ?? '')); return String(widgets.order || 'asc') === 'desc' ? -cmp : cmp }); return { ITEMS: a }
    },
  })
}
