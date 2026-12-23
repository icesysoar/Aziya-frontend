function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.num-stats",
    title: "数值统计",
    category: '工具',
    icon: "table",
    description: "计算数值数组的数量、总和、均值、最值",
    help: "## 用途\n计算数值数组的数量、总和、均值、最值。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `precision`\n\n## 输入输出\n- 输入：ITEMS；输出：COUNT, SUM, AVG, MIN, MAX\n\n## 例子\n- 接上游数据到 ITEMS（或保持默认），按默认参数运行，从 COUNT、SUM、AVG、MIN、MAX 取「数值统计」结果；离线确定性，重复运行结果一致。",
    widgets: {"precision":{"type":"text","default":"2"}},
    defaults: {"precision":"2"},
    inputs: {"ITEMS":{"type":"JSON","label":"数值数组","required":false}},
    outputs: {"COUNT":{"type":"NUMBER","label":"数量"},"SUM":{"type":"NUMBER","label":"总和"},"AVG":{"type":"NUMBER","label":"均值"},"MIN":{"type":"NUMBER","label":"最小值"},"MAX":{"type":"NUMBER","label":"最大值"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      let items = inputs.ITEMS; if (typeof items === 'string') { try { items = JSON.parse(items) } catch { items = items.split(',') } } if (!Array.isArray(items)) items = []; const nums = items.map((v) => Number(v)).filter((n) => Number.isFinite(n)); const sum = nums.reduce((a, b) => a + b, 0); const p = 10 ** Math.max(0, Math.min(10, Math.floor(Number(widgets.precision ?? 2) || 0))); const r = (n) => Math.round((n + Number.EPSILON) * p) / p; return { COUNT: nums.length, SUM: r(sum), AVG: nums.length ? r(sum / nums.length) : 0, MIN: nums.length ? Math.min(...nums) : 0, MAX: nums.length ? Math.max(...nums) : 0 }
    },
  })
}
