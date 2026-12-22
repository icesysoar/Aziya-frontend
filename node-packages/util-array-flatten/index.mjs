function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.array-flatten",
    title: "数组扁平化",
    category: '工具',
    icon: "list",
    description: "按指定深度扁平化嵌套数组",
    help: "## 用途\n按指定深度扁平化嵌套数组。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `depth`\n\n## 输入输出\n- 输入：ITEMS；输出：ITEMS, COUNT\n\n## 例子\n- 接上游数据到 ITEMS（或保持默认），按默认参数运行，从 ITEMS、COUNT 取「数组扁平化」结果；离线确定性，重复运行结果一致。",
    widgets: {"depth":{"type":"text","default":"1"}},
    defaults: {"depth":"1"},
    inputs: {"ITEMS":{"type":"JSON","label":"数组","required":false}},
    outputs: {"ITEMS":{"type":"JSON","label":"扁平数组"},"COUNT":{"type":"NUMBER","label":"元素数"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      let items = inputs.ITEMS; if (typeof items === 'string') { try { items = JSON.parse(items) } catch { items = [items] } } if (!Array.isArray(items)) items = []; const depth = Math.max(0, Math.floor(Number(widgets.depth ?? 1) || 0)); const flat = items.flat(depth === 0 ? 0 : depth); return { ITEMS: flat, COUNT: flat.length }
    },
  })
}
