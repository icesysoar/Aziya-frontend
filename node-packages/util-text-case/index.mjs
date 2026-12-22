function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.text-case",
    title: "文本大小写",
    category: '工具',
    icon: "text",
    description: "转换文本为全大写/全小写/标题式/蛇形/短横线/驼峰",
    help: "## 用途\n转换文本为全大写/全小写/标题式/蛇形/短横线/驼峰。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `style`\n\n## 输入输出\n- 输入：TEXT；输出：TEXT\n\n## 例子\n- 接上游数据到 TEXT（或保持默认），按默认参数运行，从 TEXT 取「文本大小写」结果；离线确定性，重复运行结果一致。",
    widgets: {"style":{"type":"select","default":"upper","options":[{"label":"大写","value":"upper"},{"label":"小写","value":"lower"},{"label":"标题式","value":"title"},{"label":"蛇形","value":"snake"},{"label":"短横线","value":"kebab"},{"label":"驼峰","value":"camel"}]}},
    defaults: {"style":"upper"},
    inputs: {"TEXT":{"type":"STRING","label":"文本","required":false}},
    outputs: {"TEXT":{"type":"STRING","label":"结果"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const raw = String(inputs.TEXT ?? '').trim(); const style = String(widgets.style || 'upper'); const words = raw.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[^A-Za-z0-9\u4e00-\u9fff]+/).filter(Boolean); let text = raw; if (style === 'upper') text = raw.toUpperCase(); else if (style === 'lower') text = raw.toLowerCase(); else if (style === 'title') text = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' '); else if (style === 'snake') text = words.map((w) => w.toLowerCase()).join('_'); else if (style === 'kebab') text = words.map((w) => w.toLowerCase()).join('-'); else if (style === 'camel') text = words.map((w, i) => i === 0 ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(''); return { TEXT: text }
    },
  })
}
