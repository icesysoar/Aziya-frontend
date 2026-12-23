function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.url-build",
    title: "URL 查询串",
    category: '工具',
    icon: "code",
    description: "构造带查询参数的 URL 或解析查询串为对象",
    help: "## 用途\n构造带查询参数的 URL 或解析查询串为对象。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `mode`\n\n## 输入输出\n- 输入：BASE, PARAMS；输出：URL, PARAMS\n\n## 例子\n- 接上游数据到 BASE / PARAMS（或保持默认），按默认参数运行，从 URL、PARAMS 取「URL 查询串」结果；离线确定性，重复运行结果一致。",
    widgets: {"mode":{"type":"select","default":"build","options":[{"label":"构造","value":"build"},{"label":"解析","value":"parse"}]}},
    defaults: {"mode":"build"},
    inputs: {"BASE":{"type":"STRING","label":"基址或查询串","required":false},"PARAMS":{"type":"JSON","label":"参数对象","required":false}},
    outputs: {"URL":{"type":"STRING","label":"URL"},"PARAMS":{"type":"JSON","label":"参数对象"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const parse = (v) => { if (typeof v === 'string') { try { return JSON.parse(v) } catch { return {} } } return v && typeof v === 'object' ? v : {} }; if (String(widgets.mode || 'build') === 'parse') { const raw = String(inputs.BASE ?? ''); const q = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw; const params = {}; for (const [k, v] of new URLSearchParams(q)) params[k] = v; return { URL: raw, PARAMS: params } } const params = parse(inputs.PARAMS); const q = new URLSearchParams(); for (const k of Object.keys(params)) q.set(k, String(params[k])); const base = String(inputs.BASE ?? ''); const url = q.toString() ? base + (base.includes('?') ? '&' : '?') + q.toString() : base; return { URL: url, PARAMS: params }
    },
  })
}
