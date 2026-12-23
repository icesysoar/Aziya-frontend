function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.json-diff",
    title: "JSON 差异",
    category: '工具',
    icon: "code",
    description: "比较两份 JSON 对象的键差异（新增/删除/变更）",
    help: "## 用途\n比较两份 JSON 对象的键差异（新增/删除/变更）。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `ignore`\n\n## 输入输出\n- 输入：A, B；输出：ADDED, REMOVED, CHANGED\n\n## 例子\n- 接上游数据到 A / B（或保持默认），按默认参数运行，从 ADDED、REMOVED、CHANGED 取「JSON 差异」结果；离线确定性，重复运行结果一致。",
    widgets: {"ignore":{"type":"text","default":""}},
    defaults: {"ignore":""},
    inputs: {"A":{"type":"JSON","label":"旧对象","required":false},"B":{"type":"JSON","label":"新对象","required":false}},
    outputs: {"ADDED":{"type":"JSON","label":"新增键"},"REMOVED":{"type":"JSON","label":"删除键"},"CHANGED":{"type":"JSON","label":"变更键"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const parse = (v) => { if (typeof v === 'string') { try { return JSON.parse(v) } catch { return {} } } return v && typeof v === 'object' ? v : {} }; const a = parse(inputs.A); const b = parse(inputs.B); const ignore = new Set(String(widgets.ignore ?? '').split(',').map((s) => s.trim()).filter(Boolean)); const added = []; const removed = []; const changed = []; for (const k of Object.keys(b)) if (!(k in a) && !ignore.has(k)) added.push(k); for (const k of Object.keys(a)) { if (ignore.has(k)) continue; if (!(k in b)) removed.push(k); else if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) changed.push(k) } return { ADDED: added, REMOVED: removed, CHANGED: changed }
    },
  })
}
