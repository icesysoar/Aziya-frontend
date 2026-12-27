/**
 * 节点定义 schema 规范化：统一字段结构并提供校验。
 * 统一所有节点定义 (通用/原子/UI/插件) 的字段结构, 提供校验:
 *   - 必填字段 (name / display_name / category / description / color)
 *   - 端口类型合法性 (input_port_types / output_port_types 必须在 PORT_TYPES 表内)
 *   - 端口/输入结构完整性 (input.required/optional widget 形态)
 *
 * 用法:
 *   import { validateNodeDef } from './node-def-schema.ts'
 *   const { valid, errors } = validateNodeDef(def)
 * ============================================================================
 */

import { PORT_TYPES, ZONES } from './node-port-types.ts';

// ─── 字段白名单 ─────────────────────────────────────────────────────────────
// ⚠ 导出是为了让 `src/scripts/contract-schema-drift.ts` 读**同一份**名单 ——
// 那里再抄一份就漏过（本文件 EXTRA_VALID_PORTS 那行记的就是这个旧事故）。
export const NODE_DEF_SCHEMA = {
  // 必填基础字段
  requiredFields: ['name', 'display_name', 'category', 'description', 'color'],
  // 可选标准字段
  optionalFields: [
    'input', 'output', 'output_name', 'input_order',
    'input_port_types', 'output_port_types',
    'api_endpoint', 'exec_func', 'port_types', 'zones',
    'availability', // nodes-10: 节点级可用性探测声明 { check, reason?, ttlMs?, graceMs?, deps? }
    'sink_generic', // nodes-49 V1: STRING/DATA sink 泛型通道显式声明 string[]（[] = 显式收紧）
    'port_cardinality', // nodes-49 V2: 端口基数声明 { 端口名: 'single'|'multiple' }
    'port_accepts', // nodes-49 V4: 端口契约声明 { 端口名: 来源节点类型白名单 string[] }
    'context', 'contexts', 'definitionVersion', 'cacheable', 'timeDependent',
    'subgraph', // 复合节点（Houdini HDA 对应物）：节点本身是一棵子图
    'port_attributes', // 票 06：输出端口声明字段表 { 端口: { 字段名: 类型 } }
    'input_attributes', // 票 06：输入端口声明只消费哪些字段 { 端口: string[] }
    'parmInterface', // HDA 式参数界面布局声明（包作者给初始布局；壳数据根类型级定义与节点实例覆盖优先于它）
    'codeSpec', // 节点包自带的定义本体（NodeCodeSpec：外壳/参数接口/预设/内部原子图）
  ],
  // 颜色格式: #RRGGBB
  colorPattern: /^#[0-9a-fA-F]{6}$/,
};

// 端口类型表在运行时可扩展（ComfyUI 七类媒体端口经 registerComfyPortTypes()
// 注入共享 PORT_TYPES），故「合法端口集」改为**按需计算**而非模块加载时快照 ——
// 否则运行期注册的类型会被 validateNodeDef 误判为「类型非法」。
/** 合法端口类型的额外一档（引擎基础类型之外）。**导出**是为了让锁读同一个事实——
 *  锁里手抄一份就漏过（实测：抄的那份没有 ComfyUI 的 MASK，于是 LoadImage 的 MASK 出口被误判非法）。 */
export const EXTRA_VALID_PORTS = ['*', 'ANY', 'NUMBER', 'INT', 'BOOLEAN', 'BOOL', 'ARRAY', 'OBJECT', 'ID', 'EVENT'];

/**
 * 取当前合法端口类型集（每次包含 PORT_TYPES 的**实时**键 + 通用别名）。
 * 通用别名说明: `*`/`ANY` 任意类型通配符; NUMBER/INT/BOOLEAN/ARRAY/OBJECT 基础数据类型别名;
 * EVENT 事件/触发信号端口 (primitives button/popup 的 trigger 触发钮使用, 纯视图语义不携数据)。
 */
/** 导出：锁要读的是**同一个**合法端口域（上一版在锁里手抄，漏了 ComfyUI 的 MASK，
 *  导致 LoadImage 的 MASK 出口被误判「非法端口类型」—— 同一个事实只在一处定义）。 */
export function validPorts(): Set<string> {
  const s = new Set<string>(Object.keys(PORT_TYPES));
  for (const t of EXTRA_VALID_PORTS) s.add(t);
  return s;
}

/**
 * 校验单个节点定义
 * @param {Object} def 节点定义对象
 * @returns {{ valid: boolean, errors: string[] }}
 */
export function validateNodeDef(def: any): { valid: boolean; errors: string[] } {
  const errors = [];
  if (!def || typeof def !== 'object') {
    return { valid: false, errors: ['节点定义必须是对象'] };
  }

  // 1. 必填字段
  for (const f of NODE_DEF_SCHEMA.requiredFields) {
    if (def[f] === undefined || def[f] === null || def[f] === '') {
      errors.push(`缺少必填字段: ${f}`);
    }
  }
  // 颜色格式
  if (def.color !== undefined && !NODE_DEF_SCHEMA.colorPattern.test(String(def.color))) {
    errors.push(`color 格式非法: ${def.color} (需 #RRGGBB)`);
  }

  // 2. 输入输出端口类型合法性
  const inTypes: Record<string, string> = def.input_port_types || {};
  const outTypes: Record<string, string> = def.output_port_types || {};
  for (const [port, t] of Object.entries(inTypes)) {
    if (!validPorts().has(t)) errors.push(`输入端口 ${port} 类型非法: ${t}`);
  }
  for (const [port, t] of Object.entries(outTypes)) {
    if (!validPorts().has(t)) errors.push(`输出端口 ${port} 类型非法: ${t}`);
  }

  // 2.5 zones 声明校验: 若存在, 每个 zone 值必须是合法枚举
  if (def.zones && typeof def.zones === 'object') {
    for (const [port, z] of Object.entries(def.zones as Record<string, string>)) {
      if (!ZONES.includes(z)) errors.push(`端口 ${port} 的 zone 非法: ${z} (合法: ${ZONES.join('/')})`);
    }
  }

  // 2.6 nodes-10: 可用性声明校验 (若存在)
  if (def.availability !== undefined && def.availability !== null) {
    const av = validateAvailability(def.availability as any);
    if (!av.valid) errors.push(...av.errors.map((e) => `availability: ${e}`));
  }

  // 2.7 nodes-49: 连接规范声明校验（sink_generic / port_cardinality / port_accepts）
  if (def.cacheable !== undefined && typeof def.cacheable !== 'boolean') {
    errors.push('cacheable 须为 boolean（纯函数节点显式 opt-in）')
  }
  if (def.timeDependent !== undefined && typeof def.timeDependent !== 'boolean') {
    errors.push('timeDependent 须为 boolean')
  }
  if (def.definitionVersion !== undefined && (typeof def.definitionVersion !== 'number' || !Number.isFinite(def.definitionVersion) || def.definitionVersion <= 0)) {
    errors.push('definitionVersion 须为正数')
  }
  if (def.context !== undefined && typeof def.context !== 'string') {
    errors.push('context 须为 string')
  }
  if (def.contexts !== undefined && (!Array.isArray(def.contexts) || def.contexts.some((item: unknown) => typeof item !== 'string'))) {
    errors.push('contexts 须为 string[]')
  }
  if (def.sink_generic !== undefined) {
    if (!Array.isArray(def.sink_generic) || (def.sink_generic as unknown[]).some((p) => typeof p !== 'string')) {
      errors.push('sink_generic 须为 string[]（STRING/DATA sink 泛型端口名清单; [] 表示显式收紧）');
    }
  }
  if (def.port_cardinality !== undefined && def.port_cardinality !== null) {
    if (typeof def.port_cardinality !== 'object') {
      errors.push('port_cardinality 须为对象 { 端口名: cardinality }');
    } else {
      for (const [p, v] of Object.entries(def.port_cardinality as Record<string, unknown>)) {
        if (v !== 'single' && v !== 'multiple') errors.push(`端口 ${p} 的 cardinality 非法: ${v} (合法: single/multiple)`);
      }
    }
  }
  if (def.port_accepts !== undefined && def.port_accepts !== null) {
    if (typeof def.port_accepts !== 'object') {
      errors.push('port_accepts 须为对象 { 端口名: 来源节点类型白名单 }');
    } else {
      for (const [p, v] of Object.entries(def.port_accepts as Record<string, unknown>)) {
        if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) errors.push(`端口 ${p} 的 accepts 须为 string[]`);
      }
    }
  }

  // 2.7b 票 06：端口属性流声明形状校验
  if (def.port_attributes !== undefined && def.port_attributes !== null) {
    if (typeof def.port_attributes !== 'object' || Array.isArray(def.port_attributes)) {
      errors.push('port_attributes 须为对象 { 端口名: { 字段名: 类型名 } }');
    } else {
      for (const [p, v] of Object.entries(def.port_attributes as Record<string, unknown>)) {
        if (!v || typeof v !== 'object' || Array.isArray(v) || Object.values(v as Record<string, unknown>).some((t) => typeof t !== 'string')) {
          errors.push(`端口 ${p} 的 port_attributes 须为 { 字段名: 类型名 }`);
        }
      }
    }
  }
  if (def.input_attributes !== undefined && def.input_attributes !== null) {
    if (typeof def.input_attributes !== 'object' || Array.isArray(def.input_attributes)) {
      errors.push('input_attributes 须为对象 { 端口名: 字段名[] }');
    } else {
      for (const [p, v] of Object.entries(def.input_attributes as Record<string, unknown>)) {
        if (!Array.isArray(v) || v.some((x: unknown) => typeof x !== 'string')) errors.push(`端口 ${p} 的 input_attributes 须为 string[]`);
      }
    }
  }

  // 2.8 复合节点（subgraph）结构校验
  if (def.subgraph !== undefined && def.subgraph !== null) {
    if (typeof def.subgraph !== 'object') {
      errors.push('subgraph 须为对象');
    } else {
      if (!Array.isArray(def.subgraph.nodes) || def.subgraph.nodes.length === 0) {
        errors.push('subgraph.nodes 必须是非空数组');
      }
      if (def.subgraph.inputs !== undefined && !Array.isArray(def.subgraph.inputs)) {
        errors.push('subgraph.inputs 须为数组');
      }
      if (def.subgraph.outputs !== undefined && !Array.isArray(def.subgraph.outputs)) {
        errors.push('subgraph.outputs 须为数组');
      }
    }
  }

  // 3. input 结构: widget 形态应为 [typeOrOptions, meta]
  if (def.input) {
    for (const grp of ['required', 'optional']) {
      const g = def.input[grp];
      if (g && typeof g === 'object') {
        for (const [name, w] of Object.entries(g)) {
          if (!Array.isArray(w) || w.length < 1) {
            errors.push(`input.${grp}.${name} widget 形态非法 (应为 [type, meta])`);
          }
        }
      }
    }
  }

  // 4. output 与 output_name 长度匹配 (若有)
  if (Array.isArray(def.output) && Array.isArray(def.output_name) &&
      def.output.length !== def.output_name.length) {
    errors.push(`output(${def.output.length}) 与 output_name(${def.output_name.length}) 长度不一致`);
  }

  return { valid: errors.length === 0, errors };
}

/**
 * 校验单个 availability 声明 (nodes-10)
 * @param {{ check: string; reason?: string; ttlMs?: number; graceMs?: number; deps?: string[] }} av
 * @returns {{ valid: boolean; errors: string[] }}
 */
function validateAvailability(av: any): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  if (!av || typeof av !== 'object') return { valid: false, errors: ['availability 须为对象'] };
  if (typeof av.check !== 'string' || !av.check) errors.push('availability.check 须为非空字符串 (探测 key)');
  if (av.reason !== undefined && typeof av.reason !== 'string') errors.push('availability.reason 须为 string');
  if (av.deps !== undefined && (!Array.isArray(av.deps) || av.deps.some((d: any) => typeof d !== 'string'))) {
    errors.push('availability.deps 须为 string[]');
  }
  if (av.ttlMs !== undefined && (!Number.isFinite(av.ttlMs) || av.ttlMs < 0)) errors.push('availability.ttlMs 须为非负数');
  if (av.graceMs !== undefined && (!Number.isFinite(av.graceMs) || av.graceMs < 0)) errors.push('availability.graceMs 须为非负数');
  return { valid: errors.length === 0, errors };
}

/**
 * 校验一组节点定义
 * @param {Object} defs { 节点类型: 定义 }
 * @returns {{ valid: boolean, errors: Array<{nodeType:string, errors:string[]}> }}
 */
export function validateNodeDefs(defs: any): { valid: boolean; errors: Array<{ nodeType: string; errors: string[] }> } {
  const errors = [];
  let valid = true;
  for (const [name, def] of Object.entries(defs || {})) {
    const r = validateNodeDef(def);
    if (!r.valid) {
      valid = false;
      errors.push({ nodeType: name, errors: r.errors });
    }
  }
  return { valid, errors };
}

/**
 * 把定义规整为统一结构 (补缺字段), 便于下游组件消费
 * @param {Object} def
 * @returns {Object} 规整后的定义 (不修改原对象)
 */
export function normalizeNodeDef(def: any): any {
  const out = { ...def };
  out.input = out.input || { required: {}, optional: {} };
  out.output = out.output || [];
  out.output_name = out.output_name || out.output;
  out.input_port_types = out.input_port_types || {};
  out.output_port_types = out.output_port_types || {};
  out.input_order = out.input_order || {
    required: Object.keys(out.input.required || {}),
    optional: Object.keys(out.input.optional || {}),
  };
  return out;
}

// ─── N7.2: 板块节点能力包 (BoardCapability) schema 强校验 ──────────────────
// 能力包是板块节点唯一定义源, 注册/执行启动路径必须 fail-fast (缺必填段抛错);
// 渲染路径软校验 (缺字段兜底不炸, 见 capabilityToNodeDef / page-renderer 读侧)。
const BOARD_CAP_REQUIRED = ['canvas', 'app', 'usage', 'data'];

// ─── nodes-51 契约 v1: 端口 zone 规范 ─────────────────────────────────────
// 规范: 顶部=输入, 底部=输出, 左右两侧不提供接口。main = 输入贴顶/输出贴底(默认), 视为合规。
// 存量 6 包 left/right 已迁移, 违规升级为 fail-fast (errors)。
const PORT_ZONE_SPEC = {
  allowed: ['top', 'bottom', 'main'],
  forbidden: ['left', 'right', 'overlay'],
} as const;

/**
 * 校验一个能力包对象 (不修改原对象)。
 * @param {Object} cap 能力包 { type, canvas, app, usage, data }
 * @returns {{ valid: boolean, errors: string[], warnings: string[] }} errors=阻断项; warnings=契约 v1 违规告警(不阻断)
 */
export function validateBoardCapability(cap: any): { valid: boolean; errors: string[]; warnings: string[] } {
  const errors = [];
  const warnings: string[] = [];
  if (!cap || typeof cap !== 'object' || !cap.type) {
    return { valid: false, errors: ['能力包必须含 type'], warnings: [] };
  }
  if (typeof cap.type !== 'string' || cap.type.length === 0) {
    errors.push('type 须为非空字符串');
  }
  for (const key of BOARD_CAP_REQUIRED) {
    if (!cap[key] || typeof cap[key] !== 'object') {
      errors.push(`缺少必填段 ${key}`);
    }
  }
  // usage.block 必须在 (渲染器注册键)
  if (cap.usage && (typeof cap.usage.block !== 'string' || !cap.usage.block)) {
    errors.push('usage.block 须为非空字符串 (渲染器注册键)');
  }
  // usage.layout 布局声明段软校验 (可选; 若声明须含 strategy, sizeKey/dims/zone 可选)
  if (cap.usage && cap.usage.layout != null) {
    const L = cap.usage.layout;
    if (typeof L !== 'object') {
      errors.push('usage.layout 须为对象');
    } else if (!L.strategy || typeof L.strategy !== 'string') {
      errors.push('usage.layout.strategy 缺失');
    } else if (L.sizeKey != null && typeof L.sizeKey !== 'string') {
      errors.push('usage.layout.sizeKey 须为字符串');
    } else if (L.dims != null && !Array.isArray(L.dims)) {
      errors.push('usage.layout.dims 须为数组');
    }
  }
  // canvas 必须有 title (画布节点名来源)
  if (cap.canvas && (!cap.canvas.title || typeof cap.canvas.title !== 'string')) {
    errors.push('canvas.title 须为非空字符串');
  }
  // 契约 v1: canvas.icon 必填 (节点收起态图标条的唯一来源, fail-fast)
  if (cap.canvas && (!cap.canvas.icon || typeof cap.canvas.icon !== 'string')) {
    errors.push('canvas.icon 须为非空字符串 (契约 v1: 收起态图标唯一来源)');
  }
  // canvas.ports 端口声明校验（type ∈ VALID_PORTS / zone / cardinality / accepts）
  if (cap.canvas?.ports && typeof cap.canvas.ports === 'object') {
    const portsObj = cap.canvas.ports as Record<string, unknown>;
    for (const dir of ['input', 'output']) {
      const m = portsObj[dir];
      if (!m || typeof m !== 'object') continue;
      for (const [p, decl] of Object.entries(m as Record<string, any>)) {
        if (!decl || typeof decl !== 'object') continue;
        if (decl.type !== undefined && !validPorts().has(decl.type)) {
          errors.push(`canvas.ports.${dir}.${p} 类型非法: ${decl.type}`);
        }
        if (decl.zone !== undefined && !ZONES.includes(decl.zone)) {
          errors.push(`canvas.ports.${dir}.${p} zone 非法: ${decl.zone} (合法: ${ZONES.join('/')})`);
        }
        // /ui-56 契约 v1: 顶进底出, 左右禁端口 —— 存量已迁移, 违规 fail-fast
        if (decl.zone !== undefined && (PORT_ZONE_SPEC.forbidden as readonly string[]).includes(decl.zone)) {
          errors.push(`canvas.ports.${dir}.${p} zone '${decl.zone}' 违反顶进底出规范 (合法: ${PORT_ZONE_SPEC.allowed.join('/')})`);
        }
        if (decl.cardinality !== undefined && decl.cardinality !== 'single' && decl.cardinality !== 'multiple') {
          errors.push(`canvas.ports.${dir}.${p} cardinality 非法: ${decl.cardinality} (合法: single/multiple)`);
        }
        if (decl.accepts !== undefined && (!Array.isArray(decl.accepts) || decl.accepts.some((x: unknown) => typeof x !== 'string'))) {
          errors.push(`canvas.ports.${dir}.${p} accepts 须为 string[]`);
        }
        // §11 P6：端口 required 只收布尔（true=必连 / false=可选）；写别的值无法判必连
        if (dir === 'input' && decl.required !== undefined && typeof decl.required !== 'boolean') {
          errors.push(`canvas.ports.input.${p} required 须为布尔 (true=必连 / false=可选)`);
        }
      }
    }
  }
  // app 段若存在必须含 panel (应用态面板描述)
  if (cap.app && !cap.app.panel) {
    errors.push('app.panel 缺失 (应用状态面板描述)');
  }
  return { valid: errors.length === 0, errors, warnings };
}
