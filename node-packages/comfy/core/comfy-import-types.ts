/**
 * comfy-import-types.ts — 导入别人的 ComfyUI 图时 class_type → 我们类型 id 的表（）。
 * 病：litegraphToVueFlow 过去把 lgNode.type 原样当类型用，而我们的 id 带命名空间 ⇒ 29 颗真图 15 型全「取不到定义」。
 * 三条口径：① 官方镜像优先（node-specs 是合并后的唯一官方件，先撞族表等于拆回去）；
 * ② 官方没有、两族都声明时先 qwen21r 再 krea2r（混族会让 replica-submitters 判据②永远拒提交；真导 Krea2
 * 要先加「这一页归哪族」的人为选择，未做）；③ 认不出就原样留着（不猜近似名，猜错=连上了而算另一件事）。
 */
// comfyui-nodes / qwen21-replica / krea2-replica 包已移除 —— spec 注册表空桩（导入判据恒 unknown）
//
// ⚠️ 形状必须是**数组**，不是对象（2026-11-23 崩过一次）：
// 下面 MIRROR_BY_CLASS / classesOf / widgetNamesOf 都对这三张表做 `.map()` 与展开。
// 桩成 `{}` ⇒ `nodeSpecs.map is not a function`（构建后 minify 成 `t3.map`）⇒
// 整个模块 import 即炸 ⇒ 连带 core-converter / routes-comfy 一起挂（界面整片白屏）。
// 这三张表原本就是数组（ComfyNodeSpec[] / ReplicaSpec[]），桩也只能是数组。
type ComfySpecLike = { id?: string; comfyClass?: string; widgetPorts?: Array<{ name?: string }> }
const nodeSpecs: ComfySpecLike[] = []
const q21rSpecs: ComfySpecLike[] = []
const k2rSpecs: ComfySpecLike[] = []
const q21rTypeOf = (_comfyClass: string): string | null => null
const k2rTypeOf = (_comfyClass: string): string | null => null

/** 已经是我们自己的 id（带命名空间）或子图 UUID ⇒ 不该被这张表动它 */
function isAlreadyOurs(type: string): boolean {
  return type.includes('/') || /^[0-9a-f-]{20,}$/i.test(type)
}

const MIRROR_BY_CLASS = new Map<string, string>(
  nodeSpecs
    .map((s) => [String(s.comfyClass || ''), String(s.id || '')] as const)
    .filter(([cls, id]) => cls && id),
)

/** 一张图落在哪一族（的⑤）：一页只许有一族，混族会撞提交登记表的判据② */
export type ReplicaFamily = 'qwen21r' | 'krea2r'

const FAMILIES: Record<ReplicaFamily, { specs: ComfySpecLike[]; typeOf: (cls: string) => string | null }> = {
  qwen21r: { specs: q21rSpecs, typeOf: q21rTypeOf },
  krea2r: { specs: k2rSpecs, typeOf: k2rTypeOf },
}

const classesOf = (fam: ReplicaFamily) => new Set(FAMILIES[fam].specs.map((s) => String(s.comfyClass || '')).filter(Boolean))
const Q21_ONLY = [...classesOf('qwen21r')].filter((c) => !classesOf('krea2r').has(c))
const K2R_ONLY = [...classesOf('krea2r')].filter((c) => !classesOf('qwen21r').has(c))

/**
 * 这一页归哪一族 —— **数出来的，不是猜的**：只数"这一族独家声明"的那些类各中了几颗，
 * 两族共有的类不投票（否则两张都有的那批会互相抵消，等于没量）。
 * 平票（或整页没有独家类）⇒ `qwen21r`，理由是本轮要对齐的那张参照物是「▶千问2.1 扩展整合」；
 * 这不是"默认值随便挑一个"，是一条写死的、可测的规则，两族各自的真图都能验到（见锁 ⑥）。
 */
export function pickReplicaFamily(classTypes: Iterable<unknown>): ReplicaFamily {
  let q = 0
  let k = 0
  for (const t of classTypes) {
    const cls = String(t || '')
    if (Q21_ONLY.includes(cls)) q++
    else if (K2R_ONLY.includes(cls)) k++
  }
  return k > q ? 'krea2r' : 'qwen21r'
}

/**
 * 应用侧已有真实现的型（）：`QwenTE_SkillLoader` 在我们的节点库里有一份**应用态**的
 * `prompt-enhancer/qwen-skill-loader`（端口名逐字相同：`skill` / `加载文件名` / `加载文件内容` → `skill加载器`，
 * 取文逻辑住 `common/skill-source.ts`，两侧共读、读的是应用自己的技能库）。
 * 导进来时指到它，而不是指到某一族的复刻颗：① 这样一页不会因为这一颗而混族
 * （混族撞 `common/replica-submitters.ts` 判据②「认得出两页就拒提交」）；
 * ② 这一型本来就不该被交给 ComfyUI 跑 —— 目标里那句「② 提示词/Skill 链在我们自己引擎里跑」说的就是它。
 * 只对**裸 class_type** 生效（已经是我们的 id 一律不动，见 `isAlreadyOurs`），所以两张老页零变化。
 */
const APP_SIDE_BY_CLASS: Record<string, string> = {
  QwenTE_SkillLoader: 'prompt-enhancer/qwen-skill-loader',
}

/**
 * `class_type` → 我们的类型 id。认不出来回 `''`（调用侧据此**原样保留**）。
 * @param family 这一页的族（见 `pickReplicaFamily`）；只影响**两族都声明同一个 comfyClass** 的那几型
 */
export function importTypeForComfyClass(classType: unknown, family: ReplicaFamily = 'qwen21r'): string {
  const cls = String(classType || '').trim()
  if (!cls || isAlreadyOurs(cls)) return ''
  const mirror = MIRROR_BY_CLASS.get(cls)
  if (mirror) return mirror
  const appSide = APP_SIDE_BY_CLASS[cls]
  if (appSide) return appSide
  const order: ReplicaFamily[] = family === 'krea2r' ? ['krea2r', 'qwen21r'] : ['qwen21r', 'krea2r']
  for (const f of order) {
    const hit = FAMILIES[f].typeOf(cls)
    if (hit) return hit
  }
  return ''
}

/** 三张族表里那一型的**控件顺序**（导入时给定位式 `widgets_values` 起名用） */
function widgetNamesOf(ourType: string): string[] {
  const all = [...nodeSpecs, ...q21rSpecs, ...k2rSpecs]
  const spec = all.find((s) => String(s.id || '') === ourType)
  return (spec?.widgetPorts || []).map((w) => String(w?.name || '')).filter(Boolean)
}

/**
 * 离线导入时给 `widgets_values` 那串**定位式数组**起名字（的④）。
 * 顺序权威 = 我们自己的族表 `widgetPorts`（复刻纪律要求它逐字照源图的控件序，
 * 那份对齐早就有锁钉着：`defaults` 与 `widgetPorts` 下标一一对应）。
 * 为什么不是"跳过这一格"：源文件里 `inputs[]` 常常不带 `widget` 标记（参照物那张实测如此），
 * 于是既有两条命名路子都落空、整包值被丢掉 ⇒ 「节点画出来了而每一格都是空的」，
 * 那比名字猜错更难解释。取不到顺序时交回空数组，调用侧照旧不写值（不编名字）。
 */
export function importedWidgetValues(ourType: string, widgetsArray: unknown[]): Record<string, string> {
  const names = widgetNamesOf(ourType)
  const out: Record<string, string> = {}
  if (!names.length) return out
  names.slice(0, widgetsArray.length).forEach((name, i) => {
    const v = widgetsArray[i]
    out[name] = v == null ? '' : String(v)
  })
  return out
}
