function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.array-chunk",
    title: "数组分块",
    category: '工具',
    icon: "list",
    description: "把数组按固定大小切分为多块",
    help: "## 用途\n把数组按固定大小切分为多块。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `size`\n\n## 输入输出\n- 输入：ITEMS；输出：CHUNKS, COUNT\n\n## 例子\n- 接上游数据到 ITEMS（或保持默认），按默认参数运行，从 CHUNKS、COUNT 取「数组分块」结果；离线确定性，重复运行结果一致。",
    widgets: {"size":{"type":"text","default":"2"}},
    defaults: {"size":"2"},
    inputs: {"ITEMS":{"type":"JSON","label":"数组","required":false}},
    outputs: {"CHUNKS":{"type":"JSON","label":"分块数组"},"COUNT":{"type":"NUMBER","label":"块数"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      let items = inputs.ITEMS; if (typeof items === 'string') { try { items = JSON.parse(items) } catch { items = items.split(',') } } if (!Array.isArray(items)) items = items == null ? [] : [items]; const size = Math.max(1, Math.floor(Number(widgets.size ?? 2) || 1)); const chunks = []; for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size)); return { CHUNKS: chunks, COUNT: chunks.length }
    },
  })
}
