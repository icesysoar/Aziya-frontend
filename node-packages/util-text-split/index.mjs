function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.text-split",
    title: "文本拆分",
    category: '工具',
    icon: "list",
    description: "按分隔符拆分文本并可选取第 N 段",
    help: "## 用途\n按分隔符拆分文本并可选取第 N 段。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `separator` / `index`\n\n## 输入输出\n- 输入：TEXT；输出：PARTS, COUNT, PICKED\n\n## 例子\n- 接上游数据到 TEXT（或保持默认），按默认参数运行，从 PARTS、COUNT、PICKED 取「文本拆分」结果；离线确定性，重复运行结果一致。",
    widgets: {"separator":{"type":"text","default":","},"index":{"type":"text","default":""}},
    defaults: {"separator":",","index":""},
    inputs: {"TEXT":{"type":"STRING","label":"文本","required":false}},
    outputs: {"PARTS":{"type":"JSON","label":"分段数组"},"COUNT":{"type":"NUMBER","label":"段数"},"PICKED":{"type":"STRING","label":"指定段"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const sep = String(widgets.separator ?? ','); const text = String(inputs.TEXT ?? ''); const parts = text === '' ? [] : (sep === '' ? [...text] : text.split(sep)); const idx = String(widgets.index ?? '').trim(); const picked = idx === '' ? '' : (parts[Number(idx)] ?? ''); return { PARTS: parts, COUNT: parts.length, PICKED: picked }
    },
  })
}
