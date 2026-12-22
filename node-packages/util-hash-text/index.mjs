function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.hash-text",
    title: "文本哈希",
    category: '工具',
    icon: "code",
    description: "计算文本的 FNV-1a 32 位哈希（十进制与十六进制）",
    help: "## 用途\n计算文本的 FNV-1a 32 位哈希（十进制与十六进制）。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- \n\n## 输入输出\n- 输入：TEXT；输出：HASH, HEX\n\n## 例子\n- 接上游数据到 TEXT（或保持默认），按默认参数运行，从 HASH、HEX 取「文本哈希」结果；离线确定性，重复运行结果一致。",
    widgets: {},
    defaults: {},
    inputs: {"TEXT":{"type":"STRING","label":"文本","required":false}},
    outputs: {"HASH":{"type":"NUMBER","label":"十进制哈希"},"HEX":{"type":"STRING","label":"十六进制"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const text = String(inputs.TEXT ?? ''); let h = 0x811c9dc5; for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0 } return { HASH: h, HEX: h.toString(16).padStart(8, '0') }
    },
  })
}
