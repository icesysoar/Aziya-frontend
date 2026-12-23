function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.date-diff",
    title: "日期差值",
    category: '工具',
    icon: "calendar",
    description: "计算两个日期之间的天数差（按 UTC 日）",
    help: "## 用途\n计算两个日期之间的天数差（按 UTC 日）。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `absolute`\n\n## 输入输出\n- 输入：FROM, TO；输出：DAYS, HOURS\n\n## 例子\n- 接上游数据到 FROM / TO（或保持默认），按默认参数运行，从 DAYS、HOURS 取「日期差值」结果；离线确定性，重复运行结果一致。",
    widgets: {"absolute":{"type":"select","default":"no","options":[{"label":"保留符号","value":"no"},{"label":"取绝对值","value":"yes"}]}},
    defaults: {"absolute":"no"},
    inputs: {"FROM":{"type":"STRING","label":"起始日期","required":false},"TO":{"type":"STRING","label":"结束日期","required":false}},
    outputs: {"DAYS":{"type":"NUMBER","label":"天数差"},"HOURS":{"type":"NUMBER","label":"小时差"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const parse = (v) => { const s = String(v ?? '').trim(); if (/^-?\d+$/.test(s)) return new Date(Number(s)); return new Date(s) }; const a = parse(inputs.FROM); const b = parse(inputs.TO); if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) throw new Error('日期无法解析'); let ms = b.getTime() - a.getTime(); if (String(widgets.absolute || 'no') === 'yes') ms = Math.abs(ms); return { DAYS: Math.round(ms / 86400000), HOURS: Math.round(ms / 3600000) }
    },
  })
}
