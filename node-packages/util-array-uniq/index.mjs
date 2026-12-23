function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.array-uniq",
    title: "数组去重",
    category: '工具',
    icon: "list",
    description: "按 JSON 值去重并可选按指定字段去重",
    help: "## 用途\n按 JSON 值去重并可选按指定字段去重。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `key`\n\n## 输入输出\n- 输入：ITEMS；输出：ITEMS, REMOVED\n\n## 例子\n- 接上游数据到 ITEMS（或保持默认），按默认参数运行，从 ITEMS、REMOVED 取「数组去重」结果；离线确定性，重复运行结果一致。",
    widgets: {"key":{"type":"text","default":""}},
    defaults: {"key":""},
    inputs: {"ITEMS":{"type":"JSON","label":"数组","required":false}},
    outputs: {"ITEMS":{"type":"JSON","label":"去重数组"},"REMOVED":{"type":"NUMBER","label":"移除数量"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      let items = inputs.ITEMS; if (typeof items === 'string') { try { items = JSON.parse(items) } catch { items = items.split(',') } } if (!Array.isArray(items)) items = items == null ? [] : [items]; const key = String(widgets.key ?? ''); const seen = new Set(); const out = []; for (const it of items) { const k = key && it && typeof it === 'object' ? JSON.stringify(it[key]) : JSON.stringify(it); if (seen.has(k)) continue; seen.add(k); out.push(it) } return { ITEMS: out, REMOVED: items.length - out.length }
    },
  })
}
