/**
 * node-appearance-contract.ts — C05a 包外观声明闸（唯一判据）。
 *
 * 设计权归壳（契约 §12 / R8 / DS-01）：节点包只声明 icon / help / category / description
 * 与参数、端口名/类型、业务逻辑；形状、旗标、端口坐标角度、颜色一律由壳按类型查表发放。
 * 本模块只做一件事：对「registerNode 传入的节点定义」逐字段判定，任何越权声明 100% 报错：
 *   · R8  shape / flags / 端口坐标与角度（顶层、canvas、ports 任一层出现都判红）
 *   · DS-01 颜色外观字段（color / bgColor / backgroundColor / iconColor）出现裸色值判红；
 *           只放行壳语义 token `var(--an-*)`（或不声明，让壳按类型派生）。
 *
 * 纯函数、零依赖：sys-check-shell-package（运行闸）与测试共用同一份判据。
 */

export const APPEARANCE_COLOR_FIELDS = ['color', 'bgColor', 'backgroundColor', 'iconColor'] as const

/** 端口上禁止的坐标/角度字段（R8：端口位置与出线角度归壳的形状锚点） */
export const PORT_COORD_FIELDS = [
  'x', 'y', 'angle', 'angleIn', 'angleOut', 'anchor', 'anchors', 'position', 'pos',
  'coord', 'coords', 'coordinates', 'slot', 'offsetX', 'offsetY', 'dx', 'dy',
] as const

/** 顶层禁止的坐标表字段 */
export const FORBIDDEN_TOP_PORT_FIELDS = ['port_positions', 'port_angles', 'port_anchors', 'anchors'] as const

const SHELL_TOKEN_RE = /^var\(--an-[a-zA-Z0-9-]+\)$/

/** 壳语义颜色 token（var(--an-*)）；不接受带回退值/私有变量/裸色值 */
export function isShellTokenColor(value: unknown): boolean {
  return typeof value === 'string' && SHELL_TOKEN_RE.test(value.trim())
}

/** 是否裸色值：任何非空、且不是壳语义 token 的值（hex/rgb/hsl/命名色/私有变量/非字符串） */
export function isRawColorValue(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value !== 'string') return true
  const s = value.trim()
  if (!s) return false
  return !isShellTokenColor(s)
}

type Dict = Record<string, unknown>

function isDict(v: unknown): v is Dict {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function errPath(base: string, key: string): string {
  return base ? `${base}.${key}` : key
}

function checkColorFields(out: string[], label: string, obj: Dict, base: string): void {
  for (const field of APPEARANCE_COLOR_FIELDS) {
    if (obj[field] === undefined) continue
    const value = obj[field]
    if (isRawColorValue(value)) {
      out.push(`DS-01 ${errPath(label, base ? `${base}.${field}` : field)} 出现硬编码颜色/裸色值 ${JSON.stringify(value)} —— 颜色归壳，包只准用 var(--an-*) 语义 token 或省略让壳按类型派生`)
    }
  }
}

function checkPortEntry(out: string[], label: string, entry: unknown, pathName: string): void {
  if (!isDict(entry)) return
  for (const key of ['shape', 'flags'] as const) {
    if (entry[key] !== undefined) {
      out.push(`R8 外观字段禁止由节点声明（契约 R8）：${pathName}.${key} —— 形状与旗标由壳按类型派生，请删掉该字段`)
    }
  }
  for (const key of PORT_COORD_FIELDS) {
    if (entry[key] !== undefined) {
      out.push(`R8 端口坐标/角度禁止由节点声明（契约 R8）：${pathName}.${key} —— 端口位置与出线角度由壳按形状锚点自动决定，请删掉该字段`)
    }
  }
  checkColorFields(out, label, entry, pathName.replace(`${label}.`, ''))
}

function checkPortsMap(out: string[], label: string, ports: unknown, basePath: string): void {
  if (!isDict(ports)) return
  // 两种形状都认：canvas.ports.{input,output,tools,config}.<port> 与扁平 ports.<port>
  const groups = ['input', 'output', 'tools', 'config'] as const
  let handledGroup = false
  for (const group of groups) {
    const map = ports[group]
    if (!isDict(map)) continue
    handledGroup = true
    for (const [portName, entry] of Object.entries(map)) {
      checkPortEntry(out, label, entry, `${basePath}.${group}.${portName}`)
    }
  }
  if (!handledGroup) {
    for (const [portName, entry] of Object.entries(ports)) {
      if (isDict(entry)) checkPortEntry(out, label, entry, `${basePath}.${portName}`)
    }
  }
}

/**
 * 校验单条节点定义的外观声明；返回全部错误（空数组 = 合规）。
 * @param label 节点类型/标签（用于错误定位）
 * @param def   registerNode(def) 收到的定义对象
 */
export function appearanceDeclarationErrors(label: string, def: unknown): string[] {
  const out: string[] = []
  if (!isDict(def)) return out
  const tag = String(label || def.type || '(未命名节点)')

  // ① 顶层 shape / flags
  for (const key of ['shape', 'flags'] as const) {
    if (def[key] !== undefined) {
      out.push(`R8 外观字段禁止由节点声明（契约 R8）：${tag}.${key} —— 形状与旗标由壳按类型派生，请删掉该字段`)
    }
  }
  // ② 顶层端口坐标表
  for (const key of FORBIDDEN_TOP_PORT_FIELDS) {
    if (def[key] !== undefined) {
      out.push(`R8 端口坐标/角度禁止由节点声明（契约 R8）：${tag}.${key} —— 端口位置与出线角度由壳按形状锚点自动决定，请删掉该字段`)
    }
  }
  // ③ 顶层颜色字段
  checkColorFields(out, tag, def, '')

  // ④ canvas 段
  const canvas = def.canvas
  if (isDict(canvas)) {
    for (const key of ['shape', 'flags'] as const) {
      if (canvas[key] !== undefined) {
        out.push(`R8 外观字段禁止由节点声明（契约 R8）：${tag}.canvas.${key} —— 形状与旗标由壳按类型派生，请删掉该字段`)
      }
    }
    checkColorFields(out, tag, canvas, 'canvas')
    checkPortsMap(out, tag, canvas.ports, `${tag}.canvas.ports`)
  }

  // ⑤ 旧式扁平 ports 段
  if (def.ports !== undefined) {
    checkPortsMap(out, tag, def.ports, `${tag}.ports`)
  }

  return out
}
