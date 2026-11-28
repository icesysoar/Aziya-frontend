/**
 * port-family-slots.ts — 「一族一颗点」的分组与合并计划（纯函数，零依赖，可单测）
 * 背景（2026-11-02/03 拍定）：接口按族合并、封顶 4 颗；"这颗点指哪个口"由族点下拉菜单答
 * （2026-11-04 令扇形整件撤掉）：点开族点 → 逐行列口 → 点中一行 → 起线。
 * ★ 菜单只是**寻址选择器**不是新数据层：边照旧存真实 handleId，合并是**纯渲染折叠**、图拓扑不改
 *   （所以 ⑤ 必须排在 ④ 前：没有映射就并点 = 丢同族多路身份）。
 * 三条判据（② ③ 组各有反向例）：① 点序**固定**按 V,R,S,K 不随声明顺序变（「位置保持平均」原话）；
 * ② 单口族只有一行（lossless 即此意），但**起线一律要点中那一行**（「必须选择后才能拉线」），
 *    ≥2 口逐行列全并标「已连接」；③ 封顶 4 是**结构上限**不是配额：谁往 PORT_FAMILY_KEYS 加
 *    第 5 族这里会一起涨 —— 所以 ④ 合并完还得钉那条。
 */
import { familyOf, PORT_FAMILY_KEYS, type PortFamily } from './node-port-types.ts'
/** 一个待归族的接口。字段全部由调用方从现成渲染上下文里给（壳那边是 faceOf/handleIdOf） */
export interface SlotPort {
  /** 接口段上的名字（`portDisplayName` 那一份优先序的结果） */
  label: string
  /** 细类型，如 IMAGE / CONDITIONING / STRING —— 菜单每一行要说的是它，不是族名 */
  type: string
  /** 真实 handleId —— 边就存这个，合并后也不改 */
  handleId: string
  /** 现在挂了几条线（`countHandleEdges` 那一份） */
  edges?: number
  /** 画在节点哪条边上；折叠按 (zone, family) 分组，缺省 main */
  zone?: string
}

export interface FamilySlot {
  family: PortFamily
  ports: SlotPort[]
  /** 这一族的点能不能直接代表唯一一个口（≠ 可以不选就起线：起线只有"点中一行"那一条口） */
  lossless: boolean
}

/**
 * 按族分组，**顺序固定** V,R,S,K，空族不占位。
 * 未知类型（族表没登记过）一律落 V —— 与 `familyOf()` 同一个兜底，不留第二套说法；
 * 那种情况由 R10 的「族必填」在源头拦，不靠这里报错。
 */
export function groupPortsByFamily(ports: SlotPort[]): FamilySlot[] {
  const buckets = new Map<PortFamily, SlotPort[]>()
  for (const p of ports || []) {
    const f = familyOf(p.type) as PortFamily
    if (!buckets.has(f)) buckets.set(f, [])
    buckets.get(f)!.push(p)
  }
  const out: FamilySlot[] = []
  for (const f of PORT_FAMILY_KEYS) {
    const list = buckets.get(f as PortFamily)
    if (list && list.length) out.push({ family: f as PortFamily, ports: list, lossless: list.length === 1 })
  }
  return out
}

/** 菜单里的一行：点中它 = 从**这个真实口**起线 */
export interface MenuEntry {
  label: string
  type: string
  handleId: string
  /** 已接线 ⇒ 屏上标「已连接」（用户第 1 条要求） */
  connected: boolean
}

/** 某一族下该列哪几行。按名字稳定排序，声明顺序变了不许让菜单跟着抖。 */
export function menuEntries(slot: FamilySlot | undefined): MenuEntry[] {
  if (!slot) return []
  return slot.ports
    .slice()
    .sort((a, b) => (a.label < b.label ? -1 : a.label > b.label ? 1 : 0))
    .map(p => ({ label: p.label, type: p.type, handleId: p.handleId, connected: (p.edges || 0) > 0 }))
}

export interface MergePlan {
  slots: FamilySlot[]
  /** 画布上该画几颗点 */
  dotCount: number
  /** 封顶 4 —— 超了就是族表被改动过，这条断言负责出声 */
  overCap: boolean
  /** 被折叠掉的接口数（多口共点的那些，减去它们各自那颗点） */
  collapsedPorts: number
  /** 必须走菜单才能点到具体口的族（同族 ≥2 口） */
  ambiguousFamilies: PortFamily[]
}

/** 一个节点单侧（进或出）的合并计划。④ 渲染折叠、⑤ 那一列菜单都吃这一份，别各算一遍。 */
export function mergePlan(ports: SlotPort[]): MergePlan {
  const slots = groupPortsByFamily(ports)
  const collapsedPorts = slots.reduce((n, s) => n + Math.max(0, s.ports.length - 1), 0)
  return {
    slots,
    dotCount: slots.length,
    overCap: slots.length > PORT_FAMILY_KEYS.length,
    collapsedPorts,
    ambiguousFamilies: slots.filter(s => !s.lossless).map(s => s.family),
  }
}

/**
 * 给定 handleId，找出它属于哪颗点（哪一族）。
 * ④ 把点画到一处后，命中测试、悬停高亮、"点跟着线数变粗"都要靠它反查 ——
 * 没有这一跳，同族多口的线宽就会只算第一条（`countHandleEdges` 是按 handleId 数的）。
 */
export function familyOfHandle(plan: MergePlan, handleId: string): FamilySlot | null {
  for (const s of plan.slots) if (s.ports.some(p => p.handleId === handleId)) return s
  return null
}

/** 一颗点该显示的连接数 = 它背后所有口的线数之和 */
export function slotEdgeCount(slot: FamilySlot): number {
  return slot.ports.reduce((n, p) => n + (p.edges || 0), 0)
}

/** 一个口在画布上该摆的那一格：slot = 第几颗点，slots = **同一条边上**一共几颗点 */
export interface PortSlotPos {
  slot: number
  slots: number
  family: PortFamily
  /** 这条点在哪条边上（折叠按 (zone, family) 分组，见下面那条现量理由） */
  zone: string
}

/**
 * ④ 渲染折叠的位置尺：给一侧（进或出）的全部口，算出**每个口该落在第几颗点上**。
 *
 * ★ 为什么只改位置、不减少把手：vue-flow 是按 `handleBounds` 里的 **id** 找边的端点的
 *   （见 port-types.ts 那段：找不到同 id 的把手就把端点画到节点中心）。
 *   所以"一族一颗点"必须是**同族的真实把手全部留着、叠在同一格位置上**，
 *   而不是只渲染一颗 —— 后者会让除第一根以外的所有线一头扎回节点中心，
 *   正是用户报过的那句「连线没有接到接口上」。
 */

/**
 * ★ 位置口径沿用 `portLeft(slot, slots)`：1 颗居中、2 颗从中心分开、4 颗均分 ——
 *   与用户「接口的位置要保持平均」那一条同一把尺，不另定一套坐标。
 *
 * ★ 分组键是 **(zone, family)**，不是 family 单独一个。
 *   现量：能力包里的 zone 取值有 top 497 / bottom 251 / main 58 / left 3 / right 3。
 *   同族的两个口若一个在 top、一个在 right，只按 family 叠位会把它们摆到节点**不同的边上** ——
 *   那不是一颗点而是两颗，且第二颗的位置是凭空的。所以每条边各自数自己那四颗。
 */
export function portSlotPositions(ports: SlotPort[]): Map<string, PortSlotPos> {
  const out = new Map<string, PortSlotPos>()
  const byZone = new Map<string, SlotPort[]>()
  for (const p of ports || []) {
    const z = String((p as SlotPort & { zone?: string }).zone || 'main')
    if (!byZone.has(z)) byZone.set(z, [])
    byZone.get(z)!.push(p)
  }
  for (const [zone, list] of byZone) {
    // Houdini 标准（2026-11-18 用户裁定还掉技术债）：每个口**单独一颗点、均匀铺开**，
    // 不再「一族一颗点叠位」（那是当年没法做每口定位时的临时方案）。每个把手仍在
    // （各自位置），线照旧按 handleId 找到端点 ⇒ 不会重新触发「连线没接到接口上」回归。
    // 族色/族形状仍按 familyOf 给（接口色 ≠ 线色）。
    list.forEach((p, portIndex) => {
      const f = familyOf(p.type) as PortFamily
      out.set(p.handleId, { slot: portIndex, slots: list.length, family: f, zone })
    })
  }
  return out
}
