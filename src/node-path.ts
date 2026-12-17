/**
 * node-path.ts — 节点唯一路径（零依赖叶子，前后端共读）。
 *
 * 为什么独立、为什么「不另存一份」：
 * 路径 = 从根到该节点的容器 id 链 + 节点 id，纯派生。下钻链已经由
 * node-canvas-panel 的 _subgraphStack / DrillCrumb 持有；这里只按传入的 id 链
 * 现算，**不写回节点、不新增持久化字段**（写回 = 第二真相源，路径会和下钻链打架）。
 * 兼容根：老图节点没有 path 字段，照样能现算，行为零改。
 *
 * Houdini 同构（清单 N3）：节点有唯一路径供引用/表达式/脚本/依赖可视化；
 * 绝对路径 /a/b/c，相对路径 b/c / ../x 按当前容器链解析。
 *
 * 命名避让：core-runtime-data.ts 的 path 是**文件路径**，此处是节点路径，模块名/函数名分开。
 */

export const NODE_PATH_SEP = '/'

/** 下钻容器链的 id（顺序：根 → 内）。DrillCrumb.id 的形状来源 */
export type DrillId = string

/** 绝对路径以 / 开头；相对路径非空且不以 / 开头 */
export function isNodePath(v: unknown): v is string {
  return typeof v === 'string' && v.length > 0
}

function assertSegment(seg: string, what: string): void {
  if (!seg) throw new Error(`节点路径${what}不能为空`)
  if (seg.includes(NODE_PATH_SEP)) {
    throw new Error(`节点路径${what} "${seg}" 含分隔符 "${NODE_PATH_SEP}"，会造成层级歧义`)
  }
  if (seg === '.' || seg === '..') {
    throw new Error(`节点路径${what} "${seg}" 是保留段`)
  }
}

/**
 * 由下钻容器链 + 节点 id 派生绝对路径。纯函数、无副作用、不写回。
 * @param stack 容器 id 链（空 = 顶层）
 * @param nodeId 目标节点 id
 */
export function nodePathOf(stack: readonly DrillId[], nodeId: string): string {
  assertSegment(nodeId, '节点 id')
  const segs = stack.map((s) => {
    assertSegment(s, '容器 id')
    return s
  })
  return NODE_PATH_SEP + [...segs, nodeId].join(NODE_PATH_SEP)
}

/**
 * 按当前容器链解析路径为绝对路径。
 *  - 绝对路径（/ 开头）原样规范化返回；
 *  - 相对路径先拼到当前容器链，再逐段处理 . 与 ..；
 *  - .. 越过根 → 报错（不静默钳到根）。
 */
export function resolveNodePath(stack: readonly DrillId[], path: string): string {
  if (!isNodePath(path)) throw new Error('节点路径不能为空')
  const absolute = path.startsWith(NODE_PATH_SEP)
  const parts = path.split(NODE_PATH_SEP).filter(Boolean)
  // 相对路径以当前容器链为底座，绝对路径从根起步；之后统一逐段处理 . / ..
  const out: string[] = absolute ? [] : stack.slice()
  for (const part of parts) {
    if (part === '.') continue
    if (part === '..') {
      if (out.length === 0) throw new Error(`节点路径 "${path}" 的 .. 越过根`)
      out.pop()
      continue
    }
    assertSegment(part, '段')
    out.push(part)
  }
  return NODE_PATH_SEP + out.join(NODE_PATH_SEP)
}

/** 从当前容器链到目标绝对路径的相对路径（供复制时引用重映射复用） */
export function relativeNodePath(stack: readonly DrillId[], absoluteTarget: string): string {
  if (!absoluteTarget.startsWith(NODE_PATH_SEP)) {
    throw new Error(`relativeNodePath 目标必须是绝对路径: "${absoluteTarget}"`)
  }
  const target = absoluteTarget.split(NODE_PATH_SEP).filter(Boolean)
  let common = 0
  while (common < stack.length && common < target.length && stack[common] === target[common]) common++
  const ups = stack.length - common
  const downs = target.slice(common)
  if (ups === 0 && downs.length === 0) return '.'
  return [...Array(ups).fill('..'), ...downs].join(NODE_PATH_SEP)
}
