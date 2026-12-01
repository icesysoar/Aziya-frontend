/**
 * core-nodes.ts — 核心节点包（壳内置通用节点）。
 * ============================================================================
 * 这一份是壳自己带的「通用节点」，跟外部 node-packages 不同：它们直接住进 src/，
 * 由 loadNodeDefs 合并进 _nodesDef、执行器住 NODE_EXECUTORS（见 node-executors.ts）。
 * 2026-12-01 按 Houdini 节点模型补齐三颗：合并 (Merge) / 循环 (Loop) / 分裂 (Split)。
 *   - 合并：多个同型输入 → 一个输出（merge）
 *   - 分裂：一个输入 → 多个输出（split，合并的反操作）
 *   - 循环：子图容器 + count，把循环体跑 count 次并聚合输出（Houdini Sop/loop 对应物，带特殊框）
 * 定义用 /object_info 的 legacy 形状（与 node-packages 下的 node.json 同源），
 * 数据口用 ['TYPE', { widget_type: 'none' }]、参数用 ['TYPE', { widget_type: 'int', ... }]。
 */

export const nodeDefs: Record<string, unknown> = {
  /* 合并 (Merge)：多个同型输入合并为一个输出 */
  合并: {
    name: '合并',
    display_name: '合并 (Merge)',
    category: '通用',
    description: '把同类型的多个输入合并成一个输出。多个节点接进 IN 口，值会合并（数组拼接 / 对象合并 / 字符串拼接）后从 MERGED 口输出。Houdini Sop/merge 对应物。',
    color: '#4F8CFF',
    input: {
      required: {},
      optional: {
        IN: ['DATA', { widget_type: 'none' }],
      },
    },
    output: ['DATA'],
    output_name: ['MERGED'],
    input_order: { required: [], optional: ['IN'] },
    input_port_types: { IN: 'DATA' },
    output_port_types: { MERGED: 'DATA' },
    zones: { IN: 'top', MERGED: 'bottom' },
    port_cardinality: { IN: 'multiple' },
  },

  /* 分裂 (Split)：一个输入拆成多个输出，合并的反操作 */
  分裂: {
    name: '分裂',
    display_name: '分裂 (Split)',
    category: '通用',
    description: '把一个输入拆分成多个输出。IN 口接一个数组，OUT1/OUT2/OUT3 分别拿到第 1/2/3 个元素；非数组时三个口都拿到原值。合并节点的反操作。',
    color: '#4F8CFF',
    input: {
      required: {},
      optional: {
        IN: ['DATA', { widget_type: 'none' }],
      },
    },
    output: ['DATA', 'DATA', 'DATA'],
    output_name: ['OUT1', 'OUT2', 'OUT3'],
    input_order: { required: [], optional: ['IN'] },
    input_port_types: { IN: 'DATA' },
    output_port_types: { OUT1: 'DATA', OUT2: 'DATA', OUT3: 'DATA' },
    zones: { IN: 'top', OUT1: 'bottom', OUT2: 'bottom', OUT3: 'bottom' },
  },

  /* 循环 (Loop)：子图容器 + count，把循环体跑 count 次并聚合输出（Houdini Sop/loop 对应物） */
  循环: {
    name: '循环',
    display_name: '循环 (Loop)',
    category: '通用',
    description: '把子图里的循环体重复执行 count 次，每轮从出口拿到的值收集成数组从 OUT 口输出。Houdini Sop/loop 对应物，带特殊框。循环体内部可接 IN 口与一个 i 口（迭代下标）。',
    color: '#8E5BD9',
    input: {
      required: {},
      optional: {
        IN: ['DATA', { widget_type: 'none' }],
        count: ['INT', { widget_type: 'int', default: 3, min: 1, max: 100 }],
      },
    },
    output: ['DATA'],
    output_name: ['OUT'],
    input_order: { required: [], optional: ['IN', 'count'] },
    input_port_types: { IN: 'DATA', count: 'INT' },
    output_port_types: { OUT: 'DATA' },
    zones: { IN: 'top', count: 'top', OUT: 'bottom' },
    subgraph: {
      name: '循环体',
      inputs: [],
      outputs: [],
      nodes: [
        { id: 'loop_n1', type: '合并', position: { x: 0, y: 0 }, data: { label: '循环体节点 1', widgetValues: {} } },
        { id: 'loop_n2', type: '合并', position: { x: 200, y: 0 }, data: { label: '循环体节点 2', widgetValues: {} } },
        { id: 'loop_n3', type: '合并', position: { x: 400, y: 0 }, data: { label: '循环体节点 3', widgetValues: {} } },
      ],
      links: [],
    },
  },
};

export default { nodeDefs }