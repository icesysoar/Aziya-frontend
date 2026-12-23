function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.text-pad",
    title: "文本补齐截断",
    category: '工具',
    icon: "text",
    description: "按宽度左/右补齐或在指定长度截断",
    help: "## 用途\n按宽度左/右补齐或在指定长度截断。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `width` / `fill` / `align`\n\n## 输入输出\n- 输入：TEXT；输出：TEXT\n\n## 例子\n- 接上游数据到 TEXT（或保持默认），按默认参数运行，从 TEXT 取「文本补齐截断」结果；离线确定性，重复运行结果一致。",
    widgets: {"width":{"type":"text","default":"8"},"fill":{"type":"text","default":"0"},"align":{"type":"select","default":"left","options":[{"label":"右侧补齐","value":"left"},{"label":"左侧补齐","value":"right"}]}},
    defaults: {"width":"8","fill":"0","align":"left"},
    inputs: {"TEXT":{"type":"STRING","label":"文本","required":false}},
    outputs: {"TEXT":{"type":"STRING","label":"结果"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      let text = String(inputs.TEXT ?? ''); const width = Math.max(0, Math.floor(Number(widgets.width ?? 8) || 0)); const fill = String(widgets.fill ?? '0') || '0'; if (text.length > width) text = text.slice(0, width); while (text.length < width) text = String(widgets.align || 'left') === 'right' ? fill + text : text + fill; return { TEXT: text.slice(0, width) }
    },
  })
}
