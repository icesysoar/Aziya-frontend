// @ts-nocheck
// platform-09: JS→TS 迁移期标注（原 .js，类型化随后续卡渐进补齐）
/**
 * flow/converter.ts — LiteGraph 工作流 ↔ vue-flow 转换器。
 * - litegraphToVueFlow(workflow, nodeDefs) 读入；vueFlowToLiteGraph(nodes, edges) 存盘。
 * - links[0] 是占位、link id 从 1 起；widgetValues 数组按 inputs 中带 widget 字段的顺序 ↔ 字典。
 * - Handle ID：主端口 `type:<端口类型>`；widget slot `widget:<端口名>`（与 node-registry 同口径）。
 */

import { getNodeDef, isBlueprintUuid } from './node-registry.ts';
import { matchSpecOf } from '../node-packages/bridge/core/bridge-group-switch-match.ts';
// class_type → 我们自己的类型 id（导入别人的 ComfyUI 图时那一步，判据在那份文件头）
import { importTypeForComfyClass, importedWidgetValues, pickReplicaFamily } from '../node-packages/comfy/core/comfy-import-types.ts';
// 导入的 ComfyUI 子图 → 库里那份蓝图的形状对号（判据一份，写在 blueprint-ref.ts，不在这里重算）
import { matchBlueprintByShape } from './node-blueprint-ref.ts';
import { logger } from './core-logger.ts';

// ─── 主转换函数: LiteGraph → vue-flow ──────────────────────────────────

/**
 * 将 LiteGraph 工作流转换为 vue-flow 格式
 * @param {Object} workflow LiteGraph 工作流 JSON
 * @param {Object} [nodeDefs] 节点定义字典 (来自 /object_info), 若未传则从 registry 缓存读
 * @returns {Object} { nodes, edges, viewport, groups, meta }
 *   - nodes: vue-flow 节点数组
 *   - edges: vue-flow 边数组
 *   - viewport: { x, y, zoom } 画布视口 (来自 extra.ds)
 *   - groups: 画布分组 (vue-flow 无原生 group, 保留供自定义渲染)
 *   - meta: { name, lastNodeId, lastLinkId, version } 元信息
 */
export function litegraphToVueFlow(workflow, nodeDefs, bpLibrary: Record<string, unknown> | null = null) {
  if (!workflow || !Array.isArray(workflow.nodes)) {
    return { nodes: [], edges: [], viewport: null, groups: [], meta: {} };
  }

  // 节点定义查询函数 (优先用传入的 nodeDefs, 否则用 registry 缓存)
  const lookupDef = (type) => {
    if (nodeDefs && nodeDefs[type]) return nodeDefs[type];
    return getNodeDef(type);
  };

  const nodes = [];
  const edges = [];

  // 这一页归哪一族，**在换名之前先整页数一次**（的⑤）：
  // `common/replica-submitters.ts` 的判据②是「同时认得出两页就拒提交」，
  // 所以一张图里不能一半 `krea2r/` 一半 `qwen21r/` —— 逐颗各挑各的就等于造出那张交不出去的页。
  const importFamily = pickReplicaFamily((workflow.nodes || []).map((n) => n && n.type));

  // 构建蓝图定义索引 (UUID → subgraph def), 用于蓝图容器节点转换
  // 蓝图可能已展开 (含 nodes) 或仍是压缩引用 (只有 id/name/version)
  const bpIndex = {};
  if (workflow.definitions && Array.isArray(workflow.definitions.subgraphs)) {
    for (const sg of workflow.definitions.subgraphs) {
      if (sg && sg.id) bpIndex[sg.id] = sg;
    }
  }

  // ── 1. 转换节点 ──
  for (const lgNode of workflow.nodes) {
    const vfNode = convertNode(lgNode, lookupDef, bpIndex, importFamily, bpLibrary);
    if (vfNode) nodes.push(vfNode);
  }

  // ── 2. 转换连线 ──
  if (Array.isArray(workflow.links)) {
    for (let i = 0; i < workflow.links.length; i++) {
      const link = workflow.links[i];
      // 跳过占位项 [null, null, null, null, null, null]
      if (!link || link[0] == null) continue;
      const edge = convertLink(link, workflow.nodes, lookupDef);
      if (edge) edges.push(edge);
    }
  }

  // ── 3. 提取画布视口 ──
  let viewport = null;
  if (workflow.extra && workflow.extra.ds) {
    const ds = workflow.extra.ds;
    viewport = {
      x: ds.offset ? ds.offset[0] : 0,
      y: ds.offset ? ds.offset[1] : 0,
      zoom: ds.scale || 1,
    };
  }

  // ── 4. 保留分组 ──
  // ⚠ 字段名必须落到**我们自己的** NodeGroup 形状（lib/node-groups.ts: {id,name,x,y,width,height,color}），
  // 不能照抄 ComfyUI 那一套 `{title, bounding:[x,y,w,h]}`：画布的组层、组标题那对钮、
  // 复刻族「组开关」那块板全都按我们的键读 —— 照抄的结果是**导入后一个组都不显示**，
  // 而那四枚组开关正好是靠组名筛的（properties.matchTitle），组没了它们就没了可管的东西。
  // 2026-10-10 拿参照物那张 29 颗的整合图实测确认过这一条。
  const groups = Array.isArray(workflow.groups) ? workflow.groups.map(g => {
    const b = Array.isArray(g.bounding) ? g.bounding : [0, 0, 0, 0];
    return {
      id: String(g.id),
      name: g.title || g.name || '',
      x: Number(b[0]) || 0,
      y: Number(b[1]) || 0,
      width: Number(b[2]) || 0,
      height: Number(b[3]) || 0,
      color: g.color || '#2a9d8f',
    };
  }) : [];

  // ── 5. 元信息 ──
  const meta = {
    name: workflow.name || '',
    lastNodeId: workflow.last_node_id || 0,
    lastLinkId: workflow.last_link_id || 0,
    version: workflow.version || 0.4,
    workflowId: workflow.id || '',
  };

  return { nodes, edges, viewport, groups, meta };
}

// ─── 节点转换 ──────────────────────────────────────────────────────────

/**
 * 转换单个 LiteGraph 节点为 vue-flow 节点
 * @param {Object} lgNode LiteGraph 节点
 * @param {Function} lookupDef (type) => nodeDef
 * @param {Object} bpIndex 这一页自带的子图正文 (ComfyUI 的 definitions.subgraphs, 按 UUID 索引)
 * @param {String} importFamily 这一页归哪一族（整页数出来的，见 litegraphToVueFlow 头注）
 * @param {Object} bpLibrary 我们库里的蓝图清单（`loadBlueprintDefs()` 的 defs）；缺席 = 只按 UUID 绑
 * @returns {Object|null} vue-flow 节点
 */
function convertNode(lgNode, lookupDef, bpIndex, importFamily = 'qwen21r', bpLibrary: Record<string, unknown> | null = null) {
  if (!lgNode || lgNode.id == null) return null;

  const nodeId = String(lgNode.id);
  const rawTypeEarly = lgNode.type || '未知';
  // ★ 纯注释件直接不导入（2026-10-21 用户裁定「Label (rgthree) 淘汰，完全删除」）：
  //   Label/Note 是 ComfyUI 前端的画布注释，零口零控件，导入进来只是一颗空壳
  //   （「本节点没有控件」那一行就是它）——源图里带了的在这一步丢掉，画布上不再出现。
  //   Fast Groups Bypasser **不在**跳过名单：它有真出口（组开关板按 matchTitle 管组员 bypass）。
  if (rawTypeEarly === 'Label (rgthree)' || rawTypeEarly === 'Note') return null;

  // 别人的 ComfyUI 图带的是 `class_type`（`LoadImage` / `TE_text_display`），而我们仓里的 id 带命名空间。
  // 先照这一张表换一次；换不出来**原样留着**（口径见 comfy-import-types.ts 的③：
  // 留着一个"未注册、说得清"的，好过猜一个近似名字——后者是"连上了而算的是另一件事"）。
  // ⚠ 查定义仍按**原始 class_type**：第二实参那份 nodeDefs 是 ComfyUI 的 object_info，键就是它；
  //   拿换过的 id 去查会一律落空，于是 widget 名与端口名全丢（那才是真的"导入进来但看不懂"）。
  const rawType = rawTypeEarly;
  const nodeType = importTypeForComfyClass(rawType, importFamily) || rawType;
  const def = lookupDef(rawType);
  const isBp = isBlueprintUuid(nodeType);

  // 位置: [x, y] → { x, y }
  const position = {
    x: Array.isArray(lgNode.pos) ? lgNode.pos[0] : 0,
    y: Array.isArray(lgNode.pos) ? lgNode.pos[1] : 0,
  };

  // widgetValues: 数组 → 字典 (按 inputs 中有 widget 字段的顺序)
  // 蓝图容器节点无 widget, 跳过
  const widgetValues = isBp ? {} : convertWidgetValues(lgNode, def, nodeType);

  // 节点 data
  const data = {
    nodeType,
    title: lgNode.title || (def && def.display_name) || nodeType,
    widgetValues,
    status: 'idle',
    progress: null,
    collapsed: false,
  };

  // 蓝图容器节点: 从 bpIndex 提取蓝图元信息 (BlueprintContainerNode 依赖)
  if (isBp && bpIndex && bpIndex[nodeType]) {
    const sg = bpIndex[nodeType];
    // 库里已经有同一份内容 ⇒ 把这颗壳**对回库里那一份**，而不是留着 ComfyUI 现造的 UUID。
    // 判据与依据写在 blueprint-ref.ts 的 matchBlueprintByShape 里（一句话：原版把子图正文存在
    // 工作流文件里，我们存在共享库里 ⇒ 那两个 UUID 在库里永远查不到，屏上就是「找不到这份蓝图」）。
    // 对不上 ⇒ 照旧留 UUID：那一条路口是如实的「没找到」，比猜一个近似的蓝图诚实。
    const lib = matchBlueprintByShape(bpLibrary, sg);
    data.blueprintId = lib ? lib.key : (sg.id || nodeType);
    data.blueprintName = lib ? lib.name : (sg.name || '子图蓝图');
    data.locked = sg.state ? (sg.state.locked !== false) : true;
    data.inputs = Array.isArray(sg.inputs) ? sg.inputs.map(i => ({
      name: i.name || 'input',
      type: Array.isArray(i.type) ? i.type[0] : (i.type || 'STRING'),
    })) : [];
    data.outputs = Array.isArray(sg.outputs) ? sg.outputs.map(o => ({
      name: o.name || 'output',
      type: Array.isArray(o.type) ? o.type[0] : (o.type || 'STRING'),
    })) : [];
    // 蓝图标题优先用蓝图名
    if (!lgNode.title) data.title = sg.name || nodeType;
  }

  // mode 字段 (0=正常, 2=Bypass, 4=Mute)
  if (lgNode.mode && lgNode.mode !== 0) {
    data.mode = lgNode.mode;
    if (lgNode.mode === 2) data.bypass = true;
    if (lgNode.mode === 4) data.muted = true;
  }

  // 参数节点的 _alpha_widget 元信息
  if (lgNode.properties && lgNode.properties._alpha_widget) {
    data.widgetMeta = lgNode.properties._alpha_widget;
  }

  // rgthree 那几枚「组开关」管哪一组，写在**节点属性**上而不是 widget 上（它没有输入口、
  // widgets_values 是 undefined —— 照抄成 widget 就是凭空多一格参数）。少这一份，一张图里
  // 四枚各管一组的开关就变成四块一模一样的全局面板（；判据见 workflow-engine/group-switch-match.ts）。
  const groupSwitch = matchSpecOf(lgNode.properties);
  if (groupSwitch) data.groupSwitch = groupSwitch;

  // 尺寸 (vue-flow 不强制, 但保留供自定义渲染)
  if (Array.isArray(lgNode.size)) {
    data.width = lgNode.size[0];
    data.height = lgNode.size[1];
  }

  return {
    id: nodeId,
    type: nodeType,
    position,
    data,
    selected: false,
  };
}

// ─── widget_values 转换 ────────────────────────────────────────────────

/**
 * widgets_values 数组 → widgetValues 字典：按 lgNode.inputs 中带 widget 字段的顺序，
 * 用 input.name 作 key；节点定义可用时从 input_order 补全缺失项。
 */
function convertWidgetValues(lgNode, def, ourType = '') {
  const widgetValues = {};
  const widgetsArray = Array.isArray(lgNode.widgets_values) ? lgNode.widgets_values : [];

  // 优先用 lgNode.inputs 中的 widget 字段顺序
  if (Array.isArray(lgNode.inputs)) {
    let widgetIdx = 0;
    for (const inp of lgNode.inputs) {
      // 跳过纯数据端口 (无 widget 字段)
      if (!inp.widget) continue;
      if (widgetIdx < widgetsArray.length) {
        const val = widgetsArray[widgetIdx];
        widgetValues[inp.name] = val == null ? '' : String(val);
      }
      widgetIdx++;
    }
  }

  // 补全: 如果 lgNode.inputs 缺失 widget 字段但节点定义有,
  // 用节点定义的 input_order + widgets_values 填充
  if (def && def.input_order && Object.keys(widgetValues).length === 0 && widgetsArray.length > 0) {
    const allInputs = [
      ...(def.input_order.required || []),
      ...(def.input_order.optional || []),
    ].filter(n => !n.startsWith('_'));

    let widgetIdx = 0;
    for (const inputName of allInputs) {
      const widget = getWidget(def, inputName);
      if (!widget || !Array.isArray(widget) || widget.length < 1) continue;
      const meta = widget[1] || {};
      // 跳过纯端口 (widget_type="none")
      if (meta.widget_type === 'none') continue;
      // 跳过 COMFY_AUTOGROW_V3 (多输入)
      if (widget[0] === 'COMFY_AUTOGROW_V3') continue;

      if (widgetIdx < widgetsArray.length) {
        const val = widgetsArray[widgetIdx];
        widgetValues[inputName] = val == null ? '' : String(val);
      }
      widgetIdx++;
    }
  }

  // 离线导入的最后一档（④）：源文件的 `inputs[]` 常常不带 `widget` 标记，
  // 而 nodeDefs 那份 object_info 在没连 ComfyUI 时是空的 ⇒ 上面两条命名路子都落空，
  // 整包 `widgets_values` 被丢掉 = 「节点画出来了而每一格都是空的」。
  // 顺序权威换我们自己的族表（复刻纪律要求控件序逐字照源图，那份对齐有锁钉着）。
  if (Object.keys(widgetValues).length === 0 && widgetsArray.length > 0 && ourType) {
    Object.assign(widgetValues, importedWidgetValues(ourType, widgetsArray))
  }

  return widgetValues;
}

// ─── 连线转换 ──────────────────────────────────────────────────────────

/**
 * 将 LiteGraph link 转换为 vue-flow edge
 * @param {Array} link [link_id, origin_id, origin_slot, target_id, target_slot, type]
 * @param {Array} lgNodes LiteGraph 节点数组 (用于查 slot 序号对应的端口名/类型)
 * @param {Function} lookupDef (type) => nodeDef
 * @returns {Object|null} vue-flow edge
 */
function convertLink(link, lgNodes, lookupDef) {
  if (!Array.isArray(link) || link.length < 6) return null;
  const [linkId, originId, originSlot, targetId, targetSlot, dataType] = link;
  if (linkId == null || originId == null || targetId == null) return null;

  // 查找源节点和目标节点
  const srcNode = lgNodes.find(n => n.id === originId);
  const dstNode = lgNodes.find(n => n.id === targetId);
  if (!srcNode || !dstNode) return null;

  // 解析 sourceHandle: origin_slot → 输出端口类型 → "type:端口类型"
  const sourceHandle = resolveSourceHandle(srcNode, originSlot, lookupDef);
  // 解析 targetHandle: target_slot → 输入端口名 + 是否 widget → "widget:端口名" 或 "type:端口类型"
  const targetHandle = resolveTargetHandle(dstNode, targetSlot, lookupDef);

  return {
    id: 'e_' + linkId,
    source: String(originId),
    target: String(targetId),
    sourceHandle,
    targetHandle,
    // 与 workflow-storage 的边缺省同向 (实线)。这里原本硬编码 true → 蓝图/旧格式转换
    // 进来的图整片跑马虚线，与手工拖出的线不是一套外观。
    animated: false,
    type: 'default',
  };
}

/**
 * 解析源节点的输出 Handle ID
 * @param {Object} srcNode LiteGraph 源节点
 * @param {number} slot 输出端口序号
 * @param {Function} lookupDef
 * @returns {string} Handle ID (如 "type:DATA")
 */
function resolveSourceHandle(srcNode, slot, lookupDef) {
  // 优先从 lgNode.outputs[slot] 获取类型
  if (Array.isArray(srcNode.outputs) && srcNode.outputs[slot]) {
    const out = srcNode.outputs[slot];
    // 我们画布那套把手 id 是 `type:<端口名>:<类型>` 三段（端口名可以带中文 ⇒ 读侧按最后一个冒号切，
    // 见 krea2-replica/client.ts 的 portOf）。以前这里交回两段的 `type:<类型>` ——
    // 别人图里同一类型往往有好几个出口（`IMAGE` 口与 `images` 口都叫 IMAGE），
    // 两段名落到哪一口是"碰运气"，实测就是「线画得出而下游拿到空」。
    return 'type:' + (out.name || out.label || 'output') + ':' + (out.type || 'STRING');
  }
  // 回退: 从节点定义查
  const def = lookupDef(srcNode.type);
  if (def) {
    const outputNames = def.output_name || def.output || [];
    if (slot < outputNames.length) {
      const outputTypes = def.output || [];
      const outPortTypes = def.output_port_types || {};
      const portType = outPortTypes[outputNames[slot]] || outputTypes[slot] || 'STRING';
      return 'type:' + outputNames[slot] + ':' + portType;
    }
  }
  return 'type:STRING';
}

/**
 * 目标节点输入 Handle ID：有 widget 字段 → `widget:<端口名>`；纯数据端口 → `type:<端口类型>`。
 */
function resolveTargetHandle(dstNode, slot, lookupDef) {
  // 优先从 lgNode.inputs[slot] 获取
  if (Array.isArray(dstNode.inputs) && dstNode.inputs[slot]) {
    const inp = dstNode.inputs[slot];
    // 有 widget 字段 → widget slot（这一路是既有约定，`mock/graph.ts` 与
    // `wq-blueprint/boards/WqBoard.vue` 都在读 `widget:` 前缀，不动它）
    if (inp.widget) {
      return 'widget:' + inp.name;
    }
    // 纯数据端口 → 三段 `type:<端口名>:<类型>`（与 sourceHandle 同一条理由：
    // 只交类型的话，端口名不叫类型名时就接不上 —— 参照物那张图里 `input_text`/`images` 全是这种）
    return 'type:' + (inp.name || 'in') + ':' + (inp.type || 'STRING');
  }
  // 回退: 从节点定义查
  const def = lookupDef(dstNode.type);
  if (def && def.input_order) {
    const allInputs = [
      ...(def.input_order.required || []),
      ...(def.input_order.optional || []),
    ].filter(n => !n.startsWith('_'));
    if (slot < allInputs.length) {
      const inputName = allInputs[slot];
      const widget = getWidget(def, inputName);
      // 有 widget 且不是纯端口 → widget slot
      if (widget && Array.isArray(widget) && widget.length >= 1) {
        const meta = widget[1] || {};
        if (meta.widget_type !== 'none' && widget[0] !== 'COMFY_AUTOGROW_V3') {
          return 'widget:' + inputName;
        }
      }
      // 纯端口 → 主端口（同样交三段：端口名 + 类型）
      const portType = def.input_port_types?.[inputName] || 'STRING';
      return 'type:' + inputName + ':' + portType;
    }
  }
  return 'type:STRING';
}

// ─── 反向转换: vue-flow → LiteGraph ────────────────────────────────────

/**
 * 将 vue-flow 节点/边转换为 LiteGraph 工作流格式
 * @param {Array} nodes vue-flow 节点数组
 * @param {Array} edges vue-flow 边数组
 * @param {Object} [meta] 元信息 { name, workflowId }
 * @returns {Object} LiteGraph 工作流 JSON
 */
export function vueFlowToLiteGraph(nodes, edges, meta) {
  const lgNodes = [];
  const lgLinks = [];
  let nodeCounter = 0;
  let linkCounter = 0;

  // 节点 ID 映射: vue-flow string id → LiteGraph int id
  const idMap = new Map();

  // ── 1. 转换节点 ──
  for (const vfNode of nodes) {
    nodeCounter++;
    const intId = nodeCounter;
    idMap.set(vfNode.id, intId);

    const def = getNodeDef(vfNode.type);
    const isBp = isBlueprintUuid(vfNode.type);
    const lgNode = {
      id: intId,
      type: vfNode.type,
      pos: [
        vfNode.position?.x || 0,
        vfNode.position?.y || 0,
      ],
      size: [
        vfNode.data?.width || 140,
        vfNode.data?.height || 100,
      ],
      flags: {},
      order: nodeCounter - 1,
      mode: vfNode.data?.bypass ? 2 : (vfNode.data?.muted ? 4 : 0),
      inputs: isBp ? buildBlueprintInputs(vfNode) : buildLiteGraphInputs(def, vfNode),
      outputs: isBp ? buildBlueprintOutputs(vfNode) : buildLiteGraphOutputs(def),
      properties: {
        'Node name for S&R': vfNode.type,
      },
      widgets_values: isBp ? [] : buildWidgetsArray(def, vfNode.data?.widgetValues || {}),
    };

    // 标题
    if (vfNode.data?.title && vfNode.data.title !== vfNode.type) {
      lgNode.title = vfNode.data.title;
    }

    // 参数节点的 _alpha_widget
    if (vfNode.data?.widgetMeta) {
      lgNode.properties._alpha_widget = vfNode.data.widgetMeta;
    }

    // 组开关那两格属性**导回来要还在**（丢了就等于「导入一次、四枚开关并成一块面板」，
    // 而导出的那张图正是要给别人用的那一份）
    if (vfNode.data?.groupSwitch) {
      lgNode.properties.matchTitle = String(vfNode.data.groupSwitch.matchTitle || '');
      lgNode.properties.matchColors = String(vfNode.data.groupSwitch.matchColors || '');
    }

    lgNodes.push(lgNode);
  }

  // ── 2. 转换连线 ──
  // 占位项
  lgLinks.push([null, null, null, null, null, null]);

  for (const edge of edges) {
    linkCounter++;
    const linkId = linkCounter;
    const originId = idMap.get(edge.source);
    const targetId = idMap.get(edge.target);
    if (originId == null || targetId == null) continue;

    // 解析 slot 序号
    const originSlot = resolveSourceSlot(edge.source, edge.sourceHandle, nodes);
    const targetSlot = resolveTargetSlot(edge.target, edge.targetHandle, nodes);
    const dataType = parseHandleType(edge.sourceHandle);

    lgLinks.push([linkId, originId, originSlot, targetId, targetSlot, dataType]);

    // 更新节点的 inputs/outputs 连接信息
    if (lgNodes[originId - 1] && lgNodes[originId - 1].outputs[originSlot]) {
      const out = lgNodes[originId - 1].outputs[originSlot];
      if (!out.links) out.links = [];
      out.links.push(linkId);
    }
    if (lgNodes[targetId - 1] && lgNodes[targetId - 1].inputs[targetSlot]) {
      lgNodes[targetId - 1].inputs[targetSlot].link = linkId;
    }
  }

  return {
    id: meta?.workflowId || generateUuid(),
    revision: 0,
    last_node_id: nodeCounter,
    last_link_id: linkCounter,
    nodes: lgNodes,
    links: lgLinks,
    groups: [],
    definitions: {},
    config: {},
    extra: {
      ds: { scale: 1, offset: [0, 0] },
      frontendVersion: '1.46.4',
    },
    version: 0.4,
  };
}

// ─── 反向转换辅助函数 ──────────────────────────────────────────────────

/**
 * 从节点定义构建 LiteGraph inputs 数组
 */
function buildLiteGraphInputs(def, vfNode) {
  if (!def || !def.input_order) return [];
  const result = [];
  const allInputs = [
    ...(def.input_order.required || []),
    ...(def.input_order.optional || []),
  ].filter(n => !n.startsWith('_'));

  for (const name of allInputs) {
    const widget = getWidget(def, name);
    const meta = widget && Array.isArray(widget) ? widget[1] || {} : {};
    const portType = def.input_port_types?.[name] || 'STRING';
    const hasWidget = widget && Array.isArray(widget) && meta.widget_type !== 'none' && widget[0] !== 'COMFY_AUTOGROW_V3';

    result.push({
      name,
      label: name,
      type: portType,
      shape: hasWidget ? 7 : undefined,
      widget: hasWidget ? { name } : undefined,
      link: null,  // 连接信息在 buildLinks 时填充
    });
  }
  return result;
}

/**
 * 从节点定义构建 LiteGraph outputs 数组
 */
function buildLiteGraphOutputs(def) {
  if (!def) return [];
  const outputNames = def.output_name || def.output || [];
  const outputTypes = def.output || [];
  const outPortTypes = def.output_port_types || {};

  return outputNames.map((name, i) => ({
    name,
    type: outPortTypes[name] || outputTypes[i] || 'STRING',
    links: null,
  }));
}

/**
 * 蓝图容器节点: 从 vfNode.data.inputs 构建 LiteGraph inputs
 * (蓝图端口是纯数据端口, 无 widget)
 */
function buildBlueprintInputs(vfNode) {
  const inputs = vfNode.data?.inputs || [];
  return inputs.map(inp => ({
    name: inp.name || 'input',
    label: inp.name || 'input',
    type: inp.type || 'STRING',
    link: null,
  }));
}

/**
 * 蓝图容器节点: 从 vfNode.data.outputs 构建 LiteGraph outputs
 */
function buildBlueprintOutputs(vfNode) {
  const outputs = vfNode.data?.outputs || [];
  return outputs.map(out => ({
    name: out.name || 'output',
    type: out.type || 'STRING',
    links: null,
  }));
}

/**
 * 从 widgetValues 字典构建 widgets_values 数组 (按 input_order 顺序)
 */
function buildWidgetsArray(def, widgetValues) {
  if (!def || !def.input_order) return [];
  const result = [];
  const allInputs = [
    ...(def.input_order.required || []),
    ...(def.input_order.optional || []),
  ].filter(n => !n.startsWith('_'));

  for (const name of allInputs) {
    const widget = getWidget(def, name);
    if (!widget || !Array.isArray(widget) || widget.length < 1) continue;
    const meta = widget[1] || {};
    if (meta.widget_type === 'none') continue;
    if (widget[0] === 'COMFY_AUTOGROW_V3') continue;

    result.push(widgetValues[name] != null ? widgetValues[name] : (meta.default != null ? String(meta.default) : ''));
  }
  return result;
}

/**
 * 把手 id 拆成「端口名 + 类型」。
 * 我们画布那套是三段 `type:<端口名>:<类型>`（端口名可以带中文 ⇒ 按**最后一个**冒号切，
 * 这条口径的原文在 `krea2-replica/client.ts` 的 portOf 注释上），
 * 而导入别人 ComfyUI 图的旧路径交回过两段的 `type:<类型>` —— 两种都得认，
 * 否则导出的时候会**静默落到 0 号口**（`'文本:STRING' === 'STRING'` 永远不成立，那才是"线接错"的成因）。
 */
export function splitHandle(handle) {
  const s = String(handle || '');
  if (!s.startsWith('type:')) return { port: '', type: 'STRING' };
  const rest = s.slice(5);
  const i = rest.lastIndexOf(':');
  if (i < 0) return { port: '', type: rest || 'STRING' };
  return { port: rest.slice(0, i), type: rest.slice(i + 1) || 'STRING' };
}

/**
 * 解析 sourceHandle → 输出端口序号
 */
function resolveSourceSlot(nodeId, sourceHandle, nodes) {
  const node = nodes.find(n => n.id === nodeId);
  if (!node) return 0;
  const def = getNodeDef(node.type);
  if (!def) return 0;

  const outputNames = def.output_name || def.output || [];
  const outputTypes = def.output || [];
  const outPortTypes = def.output_port_types || {};

  const { port, type } = splitHandle(sourceHandle);
  // 端口名对得上就用端口名（同名类型有好几个出口时只有它分得清）
  if (port) {
    const byName = outputNames.indexOf(port);
    if (byName >= 0) return byName;
  }
  if (sourceHandle && String(sourceHandle).startsWith('type:')) {
    for (let i = 0; i < outputNames.length; i++) {
      const actualType = outPortTypes[outputNames[i]] || outputTypes[i] || 'STRING';
      if (actualType === type) return i;
    }
  }
  return 0;
}

/**
 * 解析 targetHandle → 输入端口序号
 */
function resolveTargetSlot(nodeId, targetHandle, nodes) {
  const node = nodes.find(n => n.id === nodeId);
  if (!node) return 0;
  const def = getNodeDef(node.type);
  if (!def || !def.input_order) return 0;

  const allInputs = [
    ...(def.input_order.required || []),
    ...(def.input_order.optional || []),
  ].filter(n => !n.startsWith('_'));

  // targetHandle = "widget:端口名" 或 "type:<端口名>:<类型>"（两段的老形状也要认，见 splitHandle）
  if (!targetHandle) return 0;
  if (targetHandle.startsWith('widget:')) {
    const name = targetHandle.substring(7);
    const idx = allInputs.indexOf(name);
    return idx >= 0 ? idx : 0;
  }
  if (targetHandle.startsWith('type:')) {
    const { port, type } = splitHandle(targetHandle);
    if (port) {
      const byName = allInputs.indexOf(port);
      if (byName >= 0) return byName;
    }
    // 找第一个类型匹配的纯端口 (非 widget)
    for (let i = 0; i < allInputs.length; i++) {
      const inputName = allInputs[i];
      const actualType = def.input_port_types?.[inputName] || 'STRING';
      if (actualType === type) return i;
    }
  }
  return 0;
}

/**
 * 从 Handle ID 解析端口类型
 */
function parseHandleType(handleId) {
  if (!handleId) return 'STRING';
  if (handleId.startsWith('type:')) return splitHandle(handleId).type;
  if (handleId.startsWith('widget:')) return 'STRING';  // widget slot 默认 STRING
  return 'STRING';
}

// ─── 通用辅助函数 ──────────────────────────────────────────────────────

/**
 * 从节点定义中获取指定输入的 widget 配置
 */
function getWidget(nodeDef, inputName) {
  if (!nodeDef || !nodeDef.input) return null;
  if (nodeDef.input.required && nodeDef.input.required[inputName]) {
    return nodeDef.input.required[inputName];
  }
  if (nodeDef.input.optional && nodeDef.input.optional[inputName]) {
    return nodeDef.input.optional[inputName];
  }
  return null;
}

/**
 * 生成简单 UUID (非标准, 仅用于工作流标识)
 */
function generateUuid() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}

// ─── 批量转换: 多个工作流 ──────────────────────────────────────────────

/**
 * 批量转换工作流文件
 * @param {Object} workflowMap { 文件名: LiteGraph JSON }
 * @param {Object} nodeDefs 节点定义字典
 * @returns {Object} { 文件名: { nodes, edges, viewport, groups, meta } }
 */
function batchConvert(workflowMap, nodeDefs) {
  const result = {};
  for (const [name, workflow] of Object.entries(workflowMap)) {
    try {
      result[name] = litegraphToVueFlow(workflow, nodeDefs);
      logger.info('Converter', '转换成功:', name, result[name].nodes.length + ' 节点');
    } catch (e) {
      console.error('[Converter] 转换失败:', name, e);
      result[name] = { error: e.message, nodes: [], edges: [] };
    }
  }
  return result;
}

// ─── 暴露调试 API ──────────────────────────────────────────────────────
if (typeof window !== 'undefined') {
  window.AlphaConverter = {
    litegraphToVueFlow,
    vueFlowToLiteGraph,
    batchConvert,
  };
}
