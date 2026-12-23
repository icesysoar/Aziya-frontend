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
import { NODE_HELP_CATALOG } from './node-help.ts'
import { shellAgentDefs } from './shell-agent-asset.ts'
import { SHELL_BUILTIN_TYPE_IDS } from './shell-builtin-defs.ts'
import { GEO_CONTAINER_DEF, GEO_CONTAINER_TYPE } from './geo-container-node.ts'

/**
 * Houdini Sop/merge 的输入上限（官方文档：maximum of 9999 inputs）。
 * 单一出处：节点定义声明与执行器闸口共读这一个常量，避免两处各写 9999 漂移。
 */
export const MERGE_MAX_INPUTS = 9999;

export const nodeDefs: Record<string, unknown> = {
  /* 合并 (Merge)：多个同型输入合并为一个输出（1:1 Houdini Sop/merge） */
  合并: {
    name: '合并',
    display_name: '合并 (Merge)',
    category: '通用',
    description: '把多个输入合并成单一几何流。几何输入按连接顺序做真几何合并（点/面拼接、面索引偏移、属性并集补 0，对齐 Houdini Sop/merge）；非几何输入沿用旧值合并路径。单输入原样透传，最多 9999 个输入；bypass 时只导出第一个输入。画布下方白框逐行列出输入及其顺序。',
    help: NODE_HELP_CATALOG['合并'],
    // 颜色不在此声明：Houdini 21.0.440 default.nodecolors 无 Sop/merge 条目，原版不染色。
    // 按颜色铁律交给壳的 resolveNodeColor：用户选色 > 类型色 > null（CSS 中性灰兜底）。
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
    max_inputs: MERGE_MAX_INPUTS,
    merge_semantics: 'houdini-sop-merge',
    // 几何内核合并的属性层级（point/primitive/detail）。vertex 级按方案列范围外。
    geometry_attributes: ['point', 'primitive', 'detail'],
  },

  /* 几何源 (Geometry Source)：无输入、输出几何，给合并节点喂数据（Houdini 几何源对应物） */
  几何源: {
    name: '几何源',
    display_name: '几何源 (Geometry Source)',
    category: '通用',
    description: '按点坐标与面索引构造一份几何体，从 GEO 口输出，供合并节点消费。点/面属性由几何内核按 Houdini Sop/merge 规则处理。',
    help: NODE_HELP_CATALOG['几何源'],
    // 颜色不在此声明：按颜色铁律交给壳的 resolveNodeColor（类型色/中性灰兜底）。
    input: {
      required: {},
      optional: {
        points: ['STRING', { widget_type: 'string', default: '[[0,0,0],[1,0,0],[0,1,0]]' }],
        faces: ['STRING', { widget_type: 'string', default: '[[0,1,2]]' }],
      },
    },
    output: ['DATA'],
    output_name: ['GEO'],
    input_order: { required: [], optional: ['points', 'faces'] },
    output_port_types: { GEO: 'DATA' },
    zones: { GEO: 'bottom' },
  },

  /* 分裂 (Split)：一个输入拆成多个输出，合并的反操作 */
  分裂: {
    name: '分裂',
    display_name: '分裂 (Split)',
    category: '通用',
    description: '把一个输入拆分成多个输出。IN 口接一个数组，OUT1/OUT2/OUT3 分别拿到第 1/2/3 个元素；非数组时三个口都拿到原值。合并节点的反操作。',
    help: NODE_HELP_CATALOG['分裂'],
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
    help: NODE_HELP_CATALOG['循环'],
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

  /* 决策循环 (Decision Loop)：T6 决策循环节点，与数据批处理「循环」(E03) 区分 */
  决策循环: {
    name: '决策循环',
    display_name: '决策循环 (Decision Loop)',
    category: '通用',
    description: '决策循环：子图作为回合体重复执行（目标→执行→判停→续跑）；回合体输出 DONE/STOP 真值即判停，maxIterations 限迭代预算，INTERRUPT 口或执行中止信号即中断；与数据批处理「循环」区分。',
    help: NODE_HELP_CATALOG['决策循环'],
    color: '#8E5BD9',
    loopProtocol: 'decision',
    input: {
      required: {},
      optional: {
        IN: ['DATA', { widget_type: 'none' }],
        INTERRUPT: ['BOOLEAN', { widget_type: 'none' }],
        goal: ['STRING', { widget_type: 'text', default: '' }],
        maxIterations: ['INT', { widget_type: 'int', default: 3, min: 1, max: 100 }],
        budgetMs: ['INT', { widget_type: 'int', default: 0, min: 0, max: 3600000 }],
      },
    },
    output: ['DATA', 'INT', 'STRING'],
    output_name: ['OUT', 'iterations', 'stopReason'],
    input_order: { required: [], optional: ['IN', 'INTERRUPT', 'goal', 'maxIterations', 'budgetMs'] },
    input_port_types: { IN: 'DATA', INTERRUPT: 'BOOLEAN', goal: 'STRING', maxIterations: 'INT', budgetMs: 'INT' },
    output_port_types: { OUT: 'DATA', iterations: 'INT', stopReason: 'STRING' },
    zones: { IN: 'top', INTERRUPT: 'top', OUT: 'bottom', iterations: 'bottom', stopReason: 'bottom' },
    subgraph: {
      name: '决策循环体',
      inputs: [
        { id: 'IN', name: 'IN', type: 'DATA', from: { nodeId: 'loop_exec', handle: 'type:IN:DATA' } },
      ],
      outputs: [
        { id: 'OUT', name: 'OUT', type: 'DATA', from: { nodeId: 'loop_exec', handle: 'type:MERGED:DATA' } },
      ],
      nodes: [
        { id: 'loop_exec', type: '合并', position: { x: 0, y: 0 }, data: { label: '循环体 · 执行', nodeType: '合并', widgetValues: {} } },
      ],
      links: [],
    },
  },
  /* geo 容器 (Geo Container)：带变换 / 显示开关 / 内部子网的 aziya.geo.v1 载体容器（D3） */
  [GEO_CONTAINER_TYPE]: GEO_CONTAINER_DEF,
  ...shellAgentDefs,
};

// geo 容器属壳内建节点：并入壳内建登记表，使 R14 包契约与内置 seam 锁同认它
const shellBuiltinIds = SHELL_BUILTIN_TYPE_IDS as string[];
if (!shellBuiltinIds.includes(GEO_CONTAINER_TYPE)) shellBuiltinIds.push(GEO_CONTAINER_TYPE);

export default { nodeDefs }