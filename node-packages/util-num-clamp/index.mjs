function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.num-clamp",
    title: "数值钳制",
    category: '工具',
    icon: "code",
    description: "把数值限制在最小值与最大值之间并可选取整",
    help: "## 用途\n把数值限制在最小值与最大值之间并可选取整。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `min` / `max` / `round`\n\n## 输入输出\n- 输入：VALUE；输出：VALUE, CLAMPED\n\n## 例子\n- 接上游数据到 VALUE（或保持默认），按默认参数运行，从 VALUE、CLAMPED 取「数值钳制」结果；离线确定性，重复运行结果一致。",
    widgets: {"min":{"type":"text","default":"0"},"max":{"type":"text","default":"100"},"round":{"type":"select","default":"no","options":[{"label":"不取整","value":"no"},{"label":"四舍五入","value":"yes"}]}},
    defaults: {"min":"0","max":"100","round":"no"},
    inputs: {"VALUE":{"type":"NUMBER","label":"数值","required":false}},
    outputs: {"VALUE":{"type":"NUMBER","label":"结果"},"CLAMPED":{"type":"NUMBER","label":"是否钳制"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      let value = Number(inputs.VALUE ?? 0); const min = Number(widgets.min ?? 0); const max = Number(widgets.max ?? 100); const clamped = Math.min(Math.max(value, min), max); value = String(widgets.round || 'no') === 'yes' ? Math.round(clamped) : clamped; return { VALUE: value, CLAMPED: value !== Number(inputs.VALUE ?? 0) ? 1 : 0 }
    },
  })
}
