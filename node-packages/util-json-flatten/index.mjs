function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.json-flatten",
    title: "JSON 扁平化",
    category: '工具',
    icon: "code",
    description: "把嵌套 JSON 对象按点路径展开为一层",
    help: "## 用途\n把嵌套 JSON 对象按点路径展开为一层。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `prefix`\n\n## 输入输出\n- 输入：DATA；输出：FLAT, KEYS",
    widgets: {"prefix":{"type":"text","default":""}},
    defaults: {"prefix":""},
    inputs: {"DATA":{"type":"JSON","label":"对象","required":false}},
    outputs: {"FLAT":{"type":"JSON","label":"扁平对象"},"KEYS":{"type":"NUMBER","label":"键数"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      let data = inputs.DATA; if (typeof data === 'string') { try { data = JSON.parse(data) } catch { data = { value: data } } } const out = {}; const walk = (val, prefix) => { if (val && typeof val === 'object' && !Array.isArray(val)) { for (const k of Object.keys(val)) walk(val[k], prefix ? prefix + '.' + k : k) } else { out[prefix || 'value'] = val } }; walk(data ?? {}, String(widgets.prefix ?? '')); return { FLAT: out, KEYS: Object.keys(out).length }
    },
  })
}
