function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.json-merge",
    title: "JSON 合并",
    category: '工具',
    icon: "code",
    description: "把两份 JSON 对象合并（后者覆盖前者）",
    help: "## 用途\n把两份 JSON 对象合并（后者覆盖前者）。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `mode`\n\n## 输入输出\n- 输入：A, B；输出：DATA\n\n## 例子\n- 接上游数据到 A / B（或保持默认），按默认参数运行，从 DATA 取「JSON 合并」结果；离线确定性，重复运行结果一致。",
    widgets: {"mode":{"type":"select","default":"shallow","options":[{"label":"浅合并","value":"shallow"},{"label":"深合并","value":"deep"}]}},
    defaults: {"mode":"shallow"},
    inputs: {"A":{"type":"JSON","label":"对象 A","required":false},"B":{"type":"JSON","label":"对象 B","required":false}},
    outputs: {"DATA":{"type":"JSON","label":"合并结果"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const parse = (v) => { if (typeof v === 'string') { try { return JSON.parse(v) } catch { return v } } return v }; const merge = (a, b) => { if (!a || typeof a !== 'object' || Array.isArray(a)) return b; if (!b || typeof b !== 'object' || Array.isArray(b)) return b; const out = { ...a }; for (const k of Object.keys(b)) out[k] = String(widgets.mode || 'shallow') === 'deep' ? merge(a[k], b[k]) : b[k]; return out }; return { DATA: merge(parse(inputs.A) ?? {}, parse(inputs.B) ?? {}) }
    },
  })
}
