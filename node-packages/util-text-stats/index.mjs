function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.text-stats",
    title: "文本统计",
    category: '工具',
    icon: "text",
    description: "统计文本字符数、去空白字符数、行数与词数",
    help: "## 用途\n统计文本字符数、去空白字符数、行数与词数。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `mode`\n\n## 输入输出\n- 输入：TEXT；输出：CHARS, NONSPACE, LINES, WORDS\n\n## 例子\n- 接上游数据到 TEXT（或保持默认），按默认参数运行，从 CHARS、NONSPACE、LINES、WORDS 取「文本统计」结果；离线确定性，重复运行结果一致。",
    widgets: {"mode":{"type":"select","default":"all","options":[{"label":"全部","value":"all"},{"label":"仅字符数","value":"chars"}]}},
    defaults: {"mode":"all"},
    inputs: {"TEXT":{"type":"STRING","label":"文本","required":false}},
    outputs: {"CHARS":{"type":"NUMBER","label":"字符数"},"NONSPACE":{"type":"NUMBER","label":"非空白字符数"},"LINES":{"type":"NUMBER","label":"行数"},"WORDS":{"type":"NUMBER","label":"词数"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const text = String(inputs.TEXT ?? ''); const chars = [...text].length; const nonSpace = [...text.replace(/\s+/g, '')].length; const lines = text ? text.split(/\r?\n/).length : 0; const words = (text.match(/[A-Za-z0-9_\u4e00-\u9fff]+/g) || []).length; return { CHARS: chars, NONSPACE: nonSpace, LINES: lines, WORDS: words }
    },
  })
}
