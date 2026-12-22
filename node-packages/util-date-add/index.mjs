function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.date-add",
    title: "日期加减",
    category: '工具',
    icon: "calendar",
    description: "给日期加减天数/小时数并输出 ISO 文本",
    help: "## 用途\n给日期加减天数/小时数并输出 ISO 文本。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `days` / `hours`\n\n## 输入输出\n- 输入：DATE；输出：ISO, EPOCH_MS",
    widgets: {"days":{"type":"text","default":"1"},"hours":{"type":"text","default":"0"}},
    defaults: {"days":"1","hours":"0"},
    inputs: {"DATE":{"type":"STRING","label":"日期","required":false}},
    outputs: {"ISO":{"type":"STRING","label":"ISO 时间"},"EPOCH_MS":{"type":"NUMBER","label":"毫秒时间戳"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const raw = String(inputs.DATE ?? '').trim(); const base = raw ? (/^-?\d+$/.test(raw) ? new Date(Number(raw)) : new Date(raw)) : new Date(0); if (Number.isNaN(base.getTime())) throw new Error('日期无法解析'); const ms = base.getTime() + Number(widgets.days ?? 0) * 86400000 + Number(widgets.hours ?? 0) * 3600000; const d = new Date(ms); return { ISO: d.toISOString(), EPOCH_MS: ms }
    },
  })
}
