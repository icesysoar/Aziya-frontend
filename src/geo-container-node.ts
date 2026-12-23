/** geo-container-node.ts — D3「geo 容器」节点：带变换 / 显示开关 / 内部子网的 aziya.geo.v1 载体容器；变换只走 readAttribute/writeAttribute，无载体沿老值透传。 */
import {
  isDataCarrier,
  readAttribute,
  writeAttribute,
  type DataCarrier,
} from './core-data-carrier.ts'
import { geometryFromCarrier, mergeCarriers } from './geometry-kernel.ts'
import { isContainerNode, runContainerSubgraph } from './node-subgraph-run.ts'
import { setNodeExecutor } from './node-executors.ts'

export const GEO_CONTAINER_TYPE = 'geo-container'

type Vec3 = [number, number, number]
type SubgraphCtx = NonNullable<Parameters<typeof runContainerSubgraph>[2]>

interface TransformSpec {
  scale: Vec3
  translate: Vec3
  rotate: Vec3
}

interface GeoContainerCtx {
  __currentNode?: { id?: string; data?: Record<string, unknown> }
  runGraph?: unknown
  log?: (message: string) => void
  warn?: (message: string) => void
  [k: string]: unknown
}

const GEO_HELP = [
  '## 用途',
  'geo 对象容器：接收 aziya.geo.v1 四层载体与内部子网，按 transform 对点位置 P 做缩放/旋转/平移写回，display 开关写出显示标记并透传载体。',
  '',
  '## 参数',
  '- `transform`：JSON 对象 `{scale, translate, rotate}`（rotate 为角度）。',
  '- `scale` / `translate` / `rotate`：分项数值或 JSON 数组，transform 同名键优先。',
  '- `display`（BOOLEAN，默认 true）：显示开关，写 detail.display 并输出 DISPLAY。',
  '- `render`（BOOLEAN，默认 true）：false 时不烘焙变换，只透传载体。',
  '',
  '## 输入输出',
  '- 输入 `IN`（DATA，非必填）：上游载体或老值；子网 `geo 容器子网` 为内部节点图。',
  '- 输出 `OUT`（DATA）：变换后的载体（无载体时透传原值）；`DISPLAY`（BOOLEAN）：显示开关状态。',
  '',
  '## 例子',
  '- 几何源 → geo 容器（scale=2, translate="[1,2,3]"）→ 属性读：点 [1,0,0] 读得 [3,2,3]。',
  '- geo 容器带内部子网时，子网先跑、载体进出四层不丢，再叠加容器变换。',
].join('\n')

/** geo 容器节点定义（core-nodes 合并进 _nodesDef；执行器由 registerGeoContainerExecutor 进 NODE_EXECUTORS） */
export const GEO_CONTAINER_DEF = {
  name: GEO_CONTAINER_TYPE,
  display_name: 'geo 容器 (Geo Container)',
  category: '通用',
  description: 'geo 对象容器：接 aziya.geo.v1 载体与内部子网，按 transform（缩放/旋转/平移）改写点属性 P 并经 writeAttribute 写回，display 开关写出显示标记与 DISPLAY 输出；无载体时沿老几何/普通值路径透传。',
  help: GEO_HELP,
  color: '#4F8CFF',
  input: {
    required: {},
    optional: {
      IN: ['DATA', { widget_type: 'none' }],
      transform: ['STRING', { widget_type: 'text', default: '{"scale":[1,1,1],"translate":[0,0,0],"rotate":[0,0,0]}' }],
      scale: ['NUMBER', { widget_type: 'number', default: 1, step: 0.1 }],
      translate: ['STRING', { widget_type: 'text', default: '[0,0,0]' }],
      rotate: ['STRING', { widget_type: 'text', default: '[0,0,0]' }],
      display: ['BOOLEAN', { widget_type: 'bool', default: true }],
      render: ['BOOLEAN', { widget_type: 'bool', default: true }],
    },
  },
  output: ['DATA', 'BOOLEAN'],
  output_name: ['OUT', 'DISPLAY'],
  input_order: { required: [], optional: ['IN', 'transform', 'scale', 'translate', 'rotate', 'display', 'render'] },
  input_port_types: {
    IN: 'DATA', transform: 'STRING', scale: 'NUMBER', translate: 'STRING', rotate: 'STRING', display: 'BOOLEAN', render: 'BOOLEAN',
  },
  output_port_types: { OUT: 'DATA', DISPLAY: 'BOOLEAN' },
  zones: {
    IN: 'top', transform: 'top', scale: 'top', translate: 'top', rotate: 'top', display: 'top', render: 'top',
    OUT: 'bottom', DISPLAY: 'bottom',
  },
  subgraph: {
    name: 'geo 容器子网',
    inputs: [{ id: 'IN', name: 'IN', type: 'DATA', from: { nodeId: 'geo_body', handle: 'IN' } }],
    outputs: [{ id: 'OUT', name: 'OUT', type: 'DATA', from: { nodeId: 'geo_body', handle: 'MERGED' } }],
    nodes: [
      {
        id: 'geo_body', type: '合并', position: { x: 0, y: 0 },
        data: { label: '容器体 · 合并', nodeType: '合并', widgetValues: {} },
      },
    ],
    links: [],
  },
} as const

/** 尝试把字符串解析为 JSON；失败返回原文 */
function parseJsonish(value: unknown): unknown {
  if (typeof value !== 'string') return value
  const text = value.trim()
  if (!text) return undefined
  try { return JSON.parse(text) } catch { return value }
}

/** 归一为三分量：数值/单元素数组按统一值展开，数组缺位补 pad，非法回落 fallback */
function toVec3(value: unknown, fallback: Vec3, pad: number): Vec3 {
  const parsed = parseJsonish(value)
  if (typeof parsed === 'number' && Number.isFinite(parsed)) return [parsed, parsed, parsed]
  if (typeof parsed === 'string' && parsed.trim()) {
    const nums = parsed.trim().split(/[,\s]+/).map((s) => Number(s))
    if (nums.length && nums.length <= 3 && nums.every((n) => Number.isFinite(n))) {
      if (nums.length === 1) return [nums[0], nums[0], nums[0]]
      return [nums[0], nums[1], nums[2] ?? pad]
    }
  }
  if (Array.isArray(parsed)) {
    const nums = parsed.slice(0, 3).map((x) => (typeof x === 'number' && Number.isFinite(x) ? x : NaN))
    if (nums.length && nums.every((n) => Number.isFinite(n))) {
      if (nums.length === 1) return [nums[0], nums[0], nums[0]]
      return [nums[0], nums[1], nums[2] ?? pad]
    }
  }
  return fallback
}

/** 解析 transform 参数：transform 同名键优先，其次 scale/translate/rotate 分项 widget */
function transformSpecOf(wv: Record<string, unknown> | null | undefined): TransformSpec {
  const widgets = wv || {}
  const raw = parseJsonish(widgets.transform)
  const block = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const pick = (key: string, fallback: unknown): unknown => (block[key] !== undefined ? block[key] : (widgets[key] !== undefined ? widgets[key] : fallback))
  return {
    scale: toVec3(pick('scale', 1), [1, 1, 1], 1),
    translate: toVec3(pick('translate', 0), [0, 0, 0], 0),
    rotate: toVec3(pick('rotate', 0), [0, 0, 0], 0),
  }
}

/** 布尔开关解析：缺省/空值走 fallback，识别常见真假字符串 */
function flagOf(wv: Record<string, unknown> | null | undefined, key: string, fallback: boolean): boolean {
  const raw = (wv || {})[key]
  if (raw === undefined || raw === null || raw === '') return fallback
  if (typeof raw === 'string') {
    const t = raw.trim().toLowerCase()
    if (['false', '0', 'off', 'no'].includes(t)) return false
    if (['true', '1', 'on', 'yes'].includes(t)) return true
    return fallback
  }
  return !!raw
}

/** 从值或数组里挑出载体 */
function carriersOf(value: unknown): DataCarrier[] {
  if (isDataCarrier(value)) return [value]
  if (Array.isArray(value)) return value.filter(isDataCarrier)
  return []
}

/** 从输入端口找载体：先 IN，再扫描全部端口，最后兜底非枚举 __carrier__ 视图；多载体复用 mergeCarriers */
export function inputCarrierOf(inputs: Record<string, unknown> | null | undefined): DataCarrier | null {
  if (!inputs) return null
  let found = carriersOf(inputs.IN)
  if (!found.length) {
    for (const [port, value] of Object.entries(inputs)) {
      if (port === 'IN') continue
      found = carriersOf(value)
      if (found.length) break
    }
  }
  if (!found.length) {
    const view = inputs.__carrier__ as { carriers?: unknown } | undefined
    if (view && Array.isArray(view.carriers)) found = view.carriers.filter(isDataCarrier)
  }
  if (!found.length) return null
  return found.length === 1 ? found[0] : (mergeCarriers(found) ?? found[0])
}

/** 从子图运行结果里找载体（非枚举 __carrier__ 优先，其次各可见端口值） */
function carrierOfResult(result: Record<string, unknown> | null | undefined): DataCarrier | null {
  if (!result) return null
  if (isDataCarrier(result.__carrier__)) return result.__carrier__
  for (const key of ['OUT', 'MERGED', 'GEO']) {
    const hit = carriersOf(result[key])
    if (hit.length) return hit[0]
  }
  for (const value of Object.values(result)) {
    const hit = carriersOf(value)
    if (hit.length) return hit[0]
  }
  return null
}

/** 无载体时透传的旧值：IN 优先，否则第一个端口值 */
function legacyValueOf(inputs: Record<string, unknown> | null | undefined): unknown {
  if (!inputs) return undefined
  if (inputs.IN !== undefined) return inputs.IN
  for (const [port, value] of Object.entries(inputs)) {
    if (port === '__carrier__') continue
    return value
  }
  return undefined
}

/** 绕 X→Y→Z 轴依次旋转（角度制） */
function rotateVec(v: Vec3, deg: Vec3): Vec3 {
  let [x, y, z] = v
  const rad = (d: number) => (d * Math.PI) / 180
  const rx = rad(deg[0])
  if (rx) {
    const c = Math.cos(rx), s = Math.sin(rx)
    const ny = y * c - z * s
    z = y * s + z * c
    y = ny
  }
  const ry = rad(deg[1])
  if (ry) {
    const c = Math.cos(ry), s = Math.sin(ry)
    const nx = x * c + z * s
    z = -x * s + z * c
    x = nx
  }
  const rz = rad(deg[2])
  if (rz) {
    const c = Math.cos(rz), s = Math.sin(rz)
    const nx = x * c - y * s
    y = x * s + y * c
    x = nx
  }
  return [x, y, z]
}

/** 点变换：scale → rotate → translate */
function transformPoint(p: Vec3, spec: TransformSpec): Vec3 {
  const scaled: Vec3 = [p[0] * spec.scale[0], p[1] * spec.scale[1], p[2] * spec.scale[2]]
  const rotated = rotateVec(scaled, spec.rotate)
  return [rotated[0] + spec.translate[0], rotated[1] + spec.translate[1], rotated[2] + spec.translate[2]]
}

/** 深拷贝载体（复用 mergeCarriers 单输入拷贝）并只经 readAttribute/writeAttribute 变换 point 层 P */
function applyTransform(carrier: DataCarrier, spec: TransformSpec): DataCarrier {
  const out = mergeCarriers([carrier])
  if (!out) return carrier
  const pointCount = geometryFromCarrier(out).points.length
  for (let i = 0; i < pointCount; i++) {
    const found = readAttribute(out, 'point', i, 'P')
    if (found.foundAt !== 'point') continue
    const val = found.value
    if (!Array.isArray(val) || val.length !== 3 || !val.every((n) => typeof n === 'number' && Number.isFinite(n))) continue
    writeAttribute(out, 'point', i, 'P', transformPoint(val as Vec3, spec))
  }
  return out
}

/** geo 容器执行器：内部子网（有节点时）→ 取载体 → 变换/显示标记 → 输出载体与 DISPLAY */
export const geoContainerExecutor = async (
  inputs: Record<string, unknown>,
  widgetValues: Record<string, unknown>,
  ctx: GeoContainerCtx,
): Promise<Record<string, unknown>> => {
  const wv = widgetValues || {}
  const display = flagOf(wv, 'display', true)
  const render = flagOf(wv, 'render', true)
  let carrier = inputCarrierOf(inputs)
  const node = ctx?.__currentNode
  const sub = node?.data?.subgraph as { nodes?: unknown[] } | undefined
  const hasInnerNodes = isContainerNode(node) && Array.isArray(sub?.nodes) && sub.nodes.length > 0
  if (hasInnerNodes && typeof ctx?.runGraph === 'function') {
    const innerOut = await runContainerSubgraph(inputs ?? {}, wv, ctx as unknown as SubgraphCtx)
    const innerCarrier = carrierOfResult(innerOut)
    if (innerCarrier) carrier = innerCarrier
  }
  if (!carrier) {
    ctx?.log?.('[geo 容器] 输入无 aziya.geo.v1 载体，沿老值路径透传')
    return { OUT: legacyValueOf(inputs), DISPLAY: display }
  }
  const spec = transformSpecOf(wv)
  const out = render ? applyTransform(carrier, spec) : (mergeCarriers([carrier]) ?? carrier)
  writeAttribute(out, 'detail', 0, 'display', display ? 1 : 0)
  ctx?.log?.(`[geo 容器] 载体变换 scale=${spec.scale.join(',')} rotate=${spec.rotate.join(',')} translate=${spec.translate.join(',')} display=${display}`)
  return { OUT: out, DISPLAY: display, __carrier__: out }
}

/** 把 geo 容器执行器注册进 NODE_EXECUTORS（幂等，重复可调） */
export function registerGeoContainerExecutor() {
  setNodeExecutor(GEO_CONTAINER_TYPE, geoContainerExecutor)
  return geoContainerExecutor
}
