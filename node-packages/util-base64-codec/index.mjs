function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.base64-codec",
    title: "Base64 编解码",
    category: '工具',
    icon: "code",
    description: "UTF-8 文本与 Base64 互转（不依赖 Node Buffer）",
    help: "## 用途\nUTF-8 文本与 Base64 互转（不依赖 Node Buffer）。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `mode`\n\n## 输入输出\n- 输入：TEXT；输出：TEXT\n\n## 例子\n- 接上游数据到 TEXT（或保持默认），按默认参数运行，从 TEXT 取「Base64 编解码」结果；离线确定性，重复运行结果一致。",
    widgets: {"mode":{"type":"select","default":"encode","options":[{"label":"编码","value":"encode"},{"label":"解码","value":"decode"}]}},
    defaults: {"mode":"encode"},
    inputs: {"TEXT":{"type":"STRING","label":"文本","required":false}},
    outputs: {"TEXT":{"type":"STRING","label":"结果"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'; const encode = (s) => { const bytes = new TextEncoder().encode(s); let out = ''; for (let i = 0; i < bytes.length; i += 3) { const a = bytes[i]; const b = bytes[i + 1]; const c = bytes[i + 2]; out += B64[a >> 2] + B64[((a & 3) << 4) | ((b ?? 0) >> 4)] + (b === undefined ? '=' : B64[((b & 15) << 2) | ((c ?? 0) >> 6)]) + (c === undefined ? '=' : B64[c & 63]) } return out }; const decode = (s) => { const clean = s.replace(/[^A-Za-z0-9+/=]/g, ''); const bytes = []; for (let i = 0; i < clean.length; i += 4) { const n = (B64.indexOf(clean[i]) << 18) | (B64.indexOf(clean[i + 1]) << 12) | ((clean[i + 2] === '=' ? 0 : B64.indexOf(clean[i + 2])) << 6) | (clean[i + 3] === '=' ? 0 : B64.indexOf(clean[i + 3])); bytes.push((n >> 16) & 255); if (clean[i + 2] !== '=') bytes.push((n >> 8) & 255); if (clean[i + 3] !== '=') bytes.push(n & 255) } return new TextDecoder().decode(new Uint8Array(bytes)) }; const text = String(inputs.TEXT ?? ''); return { TEXT: String(widgets.mode || 'encode') === 'decode' ? decode(text) : encode(text) }
    },
  })
}
