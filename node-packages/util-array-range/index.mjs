function safeNum(v) { const n = Number(v); return Number.isFinite(n) ? n : 0 }
export function register(ctx) {
  ctx.registerNode({
    type: "util.array-range",
    title: "数字区间",
    category: '工具',
    icon: "list",
    description: "生成从 start 到 end 的整数数组（可指定步长）",
    help: "## 用途\n生成从 start 到 end 的整数数组（可指定步长）。纯函数、离线确定性、无副作用、不联网不写盘。\n\n## 参数\n- `start` / `end` / `step`\n\n## 输入输出\n- 输入：(无)；输出：ITEMS, COUNT\n\n## 例子\n- 不接输入，按默认参数运行，从 ITEMS、COUNT 取「数字区间」结果；离线确定性，重复运行结果一致。",
    widgets: {"start":{"type":"text","default":"1"},"end":{"type":"text","default":"5"},"step":{"type":"text","default":"1"}},
    defaults: {"start":"1","end":"5","step":"1"},
    inputs: {},
    outputs: {"ITEMS":{"type":"JSON","label":"整数数组"},"COUNT":{"type":"NUMBER","label":"数量"}},
    execute(inputs, widgets) {
      inputs = inputs || {}
      widgets = widgets || {}
      const start = Math.floor(Number(widgets.start ?? 1) || 0); const end = Math.floor(Number(widgets.end ?? 5) || 0); const step = Math.max(1, Math.abs(Math.floor(Number(widgets.step ?? 1) || 1))); const items = []; for (let i = start; step > 0 && i <= end && items.length < 10000; i += step) items.push(i); return { ITEMS: items, COUNT: items.length }
    },
  })
}
