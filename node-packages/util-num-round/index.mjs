function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.num-round",
    title: "数值舍入",
    category: '工具',
    icon: "code",
    description: "按指定小数位四舍五入并可选输出百分比文本",
    help: "## 用途\n按指定小数位四舍五入并可选输出百分比文本。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `digits` / `percent`\n\n## 输入输出\n- 输入：VALUE；输出：VALUE, TEXT\n\n## 例子\n- 接上游数据到 VALUE（或保持默认），按默认参数运行，从 VALUE、TEXT 取「数值舍入」结果；离线确定性，重复运行结果一致。",
    widgets: {"digits":{"type":"text","default":"2"},"percent":{"type":"select","default":"no","options":[{"label":"否","value":"no"},{"label":"是","value":"yes"}]}},
    defaults: {"digits":"2","percent":"no"},
    inputs: {"VALUE":{"type":"NUMBER","label":"数值","required":false}},
    outputs: {"VALUE":{"type":"NUMBER","label":"结果"},"TEXT":{"type":"STRING","label":"文本"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const raw = Number(inputs.VALUE ?? 0); const digits = Math.max(0, Math.min(10, Math.floor(Number(widgets.digits ?? 2) || 0))); const factor = 10 ** digits; const value = Math.round((raw + Number.EPSILON) * factor) / factor; const text = String(widgets.percent || 'no') === 'yes' ? (value * 100).toFixed(digits) + '%' : value.toFixed(digits); return { VALUE: value, TEXT: text }
    },
  })
}
