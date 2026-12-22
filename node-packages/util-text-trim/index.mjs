function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.text-trim",
    title: "文本清理",
    category: '工具',
    icon: "text",
    description: "去首尾空白并可选移除前缀与后缀",
    help: "## 用途\n去首尾空白并可选移除前缀与后缀。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `prefix` / `suffix`\n\n## 输入输出\n- 输入：TEXT；输出：TEXT, CHANGED\n\n## 例子\n- 接上游数据到 TEXT（或保持默认），按默认参数运行，从 TEXT、CHANGED 取「文本清理」结果；离线确定性，重复运行结果一致。",
    widgets: {"prefix":{"type":"text","default":""},"suffix":{"type":"text","default":""}},
    defaults: {"prefix":"","suffix":""},
    inputs: {"TEXT":{"type":"STRING","label":"文本","required":false}},
    outputs: {"TEXT":{"type":"STRING","label":"结果"},"CHANGED":{"type":"NUMBER","label":"是否改变"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      let text = String(inputs.TEXT ?? '').trim(); const before = text; const prefix = String(widgets.prefix ?? ''); const suffix = String(widgets.suffix ?? ''); if (prefix && text.startsWith(prefix)) text = text.slice(prefix.length); if (suffix && text.endsWith(suffix)) text = text.slice(0, text.length - suffix.length); return { TEXT: text.trim(), CHANGED: text.trim() !== before ? 1 : 0 }
    },
  })
}
