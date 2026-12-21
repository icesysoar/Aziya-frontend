/**
 * sub-text-clean —— 默认子图包之一：文本清洗 → 合并 → 输出。
 *   subtext.clean 叶子：文本清洗（空白折叠 / 去空行 / 行拆分）
 *   subtext.flow  复合：subgraph 内 文本清洗 → 合并 → 输出（接口 文本 → 结果）
 * 顶层零副作用；纯函数，不联网、不写盘。
 */

function cleanLines(raw, whitespace, blank) {
  const lines = String(raw == null ? '' : raw)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      const normalized = whitespace === 'keep' ? line : line.replace(/[ \t]+/g, ' ')
      return normalized.trim()
    })
  return blank === 'keep' ? lines : lines.filter((line) => line.length > 0)
}

export function register(ctx) {
  ctx.registerNode({
    type: 'subtext.clean',
    title: '文本清洗',
    category: '子图',
    icon: 'text',
    description: '把文本按行规整：折叠行内多余空白、去掉首尾空白，可选丢空行',
    help: [
      '## 用途',
      '纯函数文本清洗：把输入文本按行拆分，折叠行内多余空白并去首尾空白，可按参数决定是否丢空行；输出清洗后的文本、行数组与行数。',
      '',
      '## 参数',
      '- `whitespace`（select，默认 `collapse`）：`collapse` 把行内连续空格/制表符折成单空格；`keep` 保留行内空白。',
      '- `blank`（select，默认 `drop`）：`drop` 丢弃空行；`keep` 保留空行。',
      '',
      '## 输入输出',
      '- 输入 `TEXT`（STRING，`required: false`）：待清洗文本（可为多行）。',
      '- 输出 `TEXT`（STRING）：清洗后按行用 `\\n` 拼回的文本；`LINES`（JSON）：清洗后的行数组；`COUNT`（NUMBER）：行数。',
      '',
      '## 例子',
      '- `TEXT="  hello   world \\n\\n  Aziya  "`、`whitespace=collapse`、`blank=drop` → `TEXT="hello world\\nAziya"`、`LINES=["hello world","Aziya"]`、`COUNT=2`。',
    ].join('\n'),
    widgets: {
      whitespace: {
        type: 'select',
        default: 'collapse',
        options: [
          { label: '折叠多余空白', value: 'collapse' },
          { label: '保留行内空白', value: 'keep' },
        ],
      },
      blank: {
        type: 'select',
        default: 'drop',
        options: [
          { label: '丢弃空行', value: 'drop' },
          { label: '保留空行', value: 'keep' },
        ],
      },
    },
    defaults: { whitespace: 'collapse', blank: 'drop' },
    inputs: { TEXT: { type: 'STRING', label: '待清洗文本', required: false } },
    outputs: {
      TEXT: { type: 'STRING', label: '清洗后文本' },
      LINES: { type: 'JSON', label: '清洗后行数组' },
      COUNT: { type: 'NUMBER', label: '行数' },
    },
    execute(inputs, widgets) {
      const lines = cleanLines(inputs && inputs.TEXT, String((widgets && widgets.whitespace) || 'collapse'), String((widgets && widgets.blank) || 'drop'))
      return { TEXT: lines.join('\n'), LINES: lines, COUNT: lines.length }
    },
  })

  ctx.registerNode({
    type: 'subtext.merge',
    title: '合并文本',
    category: '子图',
    icon: 'graph',
    description: '把多路文本按接入顺序合并成一段文本（单路原样透传）',
    help: [
      '## 用途',
      '纯函数合并：把接入 IN 的一路或多路文本按顺序合并（多路以换行连接），单路原样透传；供子图链「文本清洗 → 合并 → 输出」使用。',
      '',
      '## 参数',
      '- 无参数（纯合并口）。',
      '',
      '## 输入输出',
      '- 输入 `IN`（STRING，`required: false`）：可接一路或多路文本（同口多源成数组）。',
      '- 输出 `MERGED`（STRING）：合并后的文本；无输入时为 undefined。',
      '',
      '## 例子',
      '- `IN=["hello world","Aziya"]` → `MERGED="hello world\\nAziya"`；单路 `IN="Aziya"` → `MERGED="Aziya"`。',
    ].join('\n'),
    inputs: { IN: { type: 'STRING', label: '待合并文本', required: false } },
    outputs: { MERGED: { type: 'STRING', label: '合并结果' } },
    execute(inputs) {
      const raw = inputs && inputs.IN
      const values = (Array.isArray(raw) ? raw : raw === undefined || raw === null ? [] : [raw]).filter((value) => value !== undefined && value !== null)
      if (!values.length) return { MERGED: undefined }
      return { MERGED: values.map((value) => String(value)).join('\n') }
    },
  })

  ctx.registerNode({
    type: 'subtext.flow',
    title: '文本清洗合并（子图）',
    category: '子图',
    icon: 'text',
    description: '复合节点：内部 文本清洗 → 合并 → 输出，外层只露 文本 进 / 结果 出',
    help: [
      '## 用途',
      '默认子图包 sub-text-clean 的复合节点：把「文本清洗 → 合并 → 输出」收进一颗大节点，接口为 subgraph.inputs / subgraph.outputs。',
      '',
      '## 参数',
      '- 无普通参数（复合节点不能同时声明 widgets / inputs / outputs / execute）；内部参数写在 subgraph.nodes[].data.widgetValues。',
      '',
      '## 输入输出',
      '- 输入 `TEXT`（STRING）：接到内部文本清洗节点（默认折叠空白、丢空行）。',
      '- 输出 `RESULT`（STRING）：取内部合并文本节点 MERGED（单输入原样透传清洗后的文本）。',
      '',
      '## 例子',
      '- 输入 `"  hello   world \\n\\n  Aziya  "` → 内部清洗 → 合并 → `RESULT="hello world\\nAziya"`。',
    ].join('\n'),
    subgraph: {
      name: '文本清洗 → 合并',
      inputs: [
        { id: 'TEXT', name: '文本', type: 'STRING', from: { nodeId: 'n_clean', handle: 'type:TEXT:STRING' } },
      ],
      outputs: [
        { id: 'RESULT', name: '结果', type: 'STRING', from: { nodeId: 'n_merge', handle: 'type:MERGED:STRING' } },
      ],
      nodes: [
        {
          id: 'n_clean',
          type: 'subtext.clean',
          position: { x: 0, y: 0 },
          data: { label: '文本清洗', nodeType: 'subtext.clean', widgetValues: { whitespace: 'collapse', blank: 'drop' } },
        },
        {
          id: 'n_merge',
          type: 'subtext.merge',
          position: { x: 240, y: 0 },
          data: { label: '合并文本', nodeType: 'subtext.merge', widgetValues: {} },
        },
      ],
      links: [
        { id: 'l_clean_merge', source: 'n_clean', sourceHandle: 'type:TEXT:STRING', target: 'n_merge', targetHandle: 'type:IN:STRING' },
      ],
    },
  })

  ctx.log.info('sub-text-clean: 已注册 3 个节点')
}
