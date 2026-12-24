/**
 * 前端入口 —— 必须导出 register(ctx)。
 *
 * 三条硬约束（详见同目录 PACKAGE-CONTRACT.md）：
 *   ① 顶层零副作用：不联网、不写盘、不起定时器；注册只发生在 register 里
 *   ② 只用 ctx 给的东西：ctx.h / ctx.defineComponent / ctx.assetUrl / ctx.log，别 import vue
 *   ③ 默认值不许写死日期，用运行时算（跨年不失效）
 */
export function register(ctx) {
  const todayISO = () => new Date().toISOString().slice(0, 10)

  ctx.registerNode({
    type: 'my.hello',
    title: '示例节点',
    category: '模板',
    icon: 'sparkles',
    description: '把上游文本按模式输出；无上游时用默认问候语',
    help: [
      '## 用途',
      '示例节点（模板骨架）：把上游 SRC 文本原样输出；没有上游时使用 greeting 默认值；mode=dated 时追加运行当日日期。纯函数，不联网、不写盘。',
      '',
      '## 参数',
      '- `greeting`（text，默认 `你好`）：无上游文本时使用的默认问候语。',
      '- `mode`（select，默认 `plain`）：`plain` 原样输出；`dated` 追加运行当日日期（运行时计算，不写死日期）。',
      '- 原语链参数形态（契约 §16，模板仅示范形态，不新增具体业务原语类型）：`carrier` 固定 `aziya.geo.v1`；单条原语统一签名 `(carrier, params) → carrier`；有序原语列表每项 = 原语名 + params；写入只走壳的 `writeAttribute`，细盖粗覆盖链（vertex > point > primitive > detail）由载体单点负责；参数不得隐式改端口拓扑；串多条原语时逐条传递 carrier，失败即停并报原语序号（从 1 起）。',
      '',
      '## 输入输出',
      '- 输入 `SRC`（STRING，`required: false`，最多 1 条）：上游文本，可不接。',
      '- 输出 `OUT`（STRING）：按模式输出结果。',
      '',
      '## 例子',
      '- 不接上游、`greeting="你好"`、`mode=plain` → `OUT="你好"`。',
      '- `SRC="Aziya"`、`mode=dated` → `OUT="Aziya @ 当天日期"`。',
      '- 原语包照此按参数列表串行多条原语：上一条返回的 carrier 即下一条入参；第 2 条失败即停并报「原语序号 2」。',
    ].join('\n'),
    widgets: {
      greeting: { type: 'text', default: '你好' },
      mode: {
        type: 'select',
        default: 'plain',
        options: [
          { label: '纯文本', value: 'plain' },
          { label: '带日期', value: 'dated' },
        ],
      },
    },
    defaults: { mode: 'plain' },
    inputs: { SRC: { type: 'STRING', label: '上游文本', required: false } },
    outputs: { OUT: { type: 'STRING', label: '结果' } },
    async execute(inputs, widgets) {
      const base = String(inputs?.SRC ?? widgets?.greeting ?? '你好')
      return { OUT: widgets?.mode === 'dated' ? `${base} @ ${todayISO()}` : base }
    },
    renderBoard(view) {
      const value = view?.outputs?.OUT ?? view?.value ?? ''
      return ctx.h('div', { style: 'padding:var(--an-space-3);font:var(--an-text-base2)/1.6 var(--font-family-body);color:var(--an-card-foreground);background:transparent' }, [
        ctx.h('div', { style: 'opacity:.6;margin-bottom:var(--an-space-15)' }, '示例节点输出'),
        ctx.h('div', null, String(value || '还没有运行')),
      ])
    },
  })

  // 复合节点示例：把上面的 my.hello 收进一颗“大节点”。
  // 它的接口就是 subgraph.inputs / subgraph.outputs；执行时壳会递归跑里面的 my.hello。
  // 注意：复合节点不能同时声明 widgets / inputs / outputs / execute。
  ctx.registerNode({
    type: 'my.composite',
    title: '复合节点（示例）',
    category: '模板',
    icon: 'blueprint',
    description: '由 my.hello 组成的大节点：输入文本、输出结果',
    help: [
      '## 用途',
      '复合节点（Houdini HDA 对应物）：把 my.hello 收进一颗大节点，对外只露 subgraph.inputs / subgraph.outputs；执行时壳递归跑内部节点。',
      '',
      '## 参数',
      '- 无普通参数（复合节点不能同时声明 widgets / inputs / outputs / execute）；内部节点的参数写在 subgraph.nodes[].data.widgetValues。',
      '- 原语链参数形态见 §16 与 my.help：单节点可串多条 `(carrier, params) → carrier` 原语，写入只走 `writeAttribute`，失败即停并报原语序号；复合节点用 subgraph 串接，不向壳源码新增具体业务节点类型。',
      '',
      '## 输入输出',
      '- 输入 `文本`（STRING）：接到内部节点 n1 的 SRC。',
      '- 输出 `结果`（STRING）：取内部节点 n1 的 OUT。',
      '',
      '## 例子',
      '- 输入 `"Aziya"` → 内部 n1（greeting=你好，mode=dated）→ 输出 `"Aziya @ 当天日期"`。',
    ].join('\n'),
    subgraph: {
      name: '复合节点',
      inputs: [
        { id: 'in_text', name: '文本', type: 'STRING', from: { nodeId: 'n1', handle: 'type:SRC:STRING' } },
      ],
      outputs: [
        { id: 'out_text', name: '结果', type: 'STRING', from: { nodeId: 'n1', handle: 'type:OUT:STRING' } },
      ],
      nodes: [
        {
          id: 'n1',
          type: 'my.hello',
          position: { x: 0, y: 0 },
          data: {
            label: '示例节点',
            widgetValues: { greeting: '你好', mode: 'dated' },
          },
        },
      ],
      links: [],
    },
  })

  ctx.log.info('my-node: 已注册 2 个节点')
}
