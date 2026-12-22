function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.json-sort-keys",
    title: "JSON 键排序",
    category: '工具',
    icon: "code",
    description: "递归按键名排序并序列化为稳定文本",
    help: "## 用途\n递归按键名排序并序列化为稳定文本。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `indent`\n\n## 输入输出\n- 输入：DATA；输出：TEXT, KEYS",
    widgets: {"indent":{"type":"text","default":"2"}},
    defaults: {"indent":"2"},
    inputs: {"DATA":{"type":"JSON","label":"对象","required":false}},
    outputs: {"TEXT":{"type":"STRING","label":"稳定 JSON"},"KEYS":{"type":"NUMBER","label":"顶层键数"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      let data = inputs.DATA; if (typeof data === 'string') { try { data = JSON.parse(data) } catch { data = data } } const sort = (v) => { if (Array.isArray(v)) return v.map(sort); if (v && typeof v === 'object') { const out = {}; for (const k of Object.keys(v).sort()) out[k] = sort(v[k]); return out } return v }; const sorted = sort(data); const indent = Math.max(0, Math.floor(Number(widgets.indent ?? 2) || 0)); return { TEXT: JSON.stringify(sorted, null, indent), KEYS: sorted && typeof sorted === 'object' && !Array.isArray(sorted) ? Object.keys(sorted).length : 0 }
    },
  })
}
