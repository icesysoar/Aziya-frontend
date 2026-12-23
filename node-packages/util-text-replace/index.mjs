function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.text-replace",
    title: "文本替换",
    category: '工具',
    icon: "text",
    description: "字面量或正则查找替换文本",
    help: "## 用途\n字面量或正则查找替换文本。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `find` / `replace` / `regex`\n\n## 输入输出\n- 输入：TEXT；输出：TEXT, HITS\n\n## 例子\n- 接上游数据到 TEXT（或保持默认），按默认参数运行，从 TEXT、HITS 取「文本替换」结果；离线确定性，重复运行结果一致。",
    widgets: {"find":{"type":"text","default":""},"replace":{"type":"text","default":""},"regex":{"type":"select","default":"no","options":[{"label":"字面量","value":"no"},{"label":"正则","value":"yes"}]}},
    defaults: {"find":"","replace":"","regex":"no"},
    inputs: {"TEXT":{"type":"STRING","label":"文本","required":false}},
    outputs: {"TEXT":{"type":"STRING","label":"结果"},"HITS":{"type":"NUMBER","label":"命中次数"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const text = String(inputs.TEXT ?? ''); const find = String(widgets.find ?? ''); const replace = String(widgets.replace ?? ''); if (!find) return { TEXT: text, HITS: 0 }; if (String(widgets.regex || 'no') === 'yes') { const re = new RegExp(find, 'g'); const hits = (text.match(re) || []).length; return { TEXT: text.replace(re, replace), HITS: hits } } const hits = text.split(find).length - 1; return { TEXT: text.split(find).join(replace), HITS: hits }
    },
  })
}
