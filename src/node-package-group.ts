/**
 * node-package-group.ts —— 「大包」这一层的唯一判据（）。
 * 用户要的层级是：一枚大包（= 一个域/一条工作流，例如「聊天节点包」约十枚）套着若干小节点包，
 * 大包一个总开关、每一行还能单独启停。
 * 为什么不新建一个字段：分组轴用**已有的** slug 前缀 + `node.json` 的 `category`（节点库那几组就是它），
 * 再引一个新属性等于造第二份真相（宪法 §0 硬规则 2；用户 2026-10-14 也裁过「直接在已有字段里配」）。
 * 前缀表排在分类之前，因为 `板块` 这一枚 category 混着聊天、知识库、侧栏三种完全不同的东西。
 */

export interface PackageGroup {
  /** 稳定 id（写进状态、当 key 用，不随措辞变） */
  id: string
  /** 屏上那一行大包的标题 */
  title: string
}

/** 前缀 → 大包。顺序即优先级，第一条命中就停。 */
const BY_PREFIX: Array<[RegExp, string, string]> = [
  [/^(chat-|group-)/, 'chat', '聊天'],
  [/^assistant$/, 'chat', '聊天'],
  [/^kb-/, 'kb', '知识库'],
  // 2026-10-21 用户裁定：白板读的是知识库的 *.canvas ⇒ 归知识库，不跟「板块」那堆应用形态板混在界面骨架里。
  // 走前缀而不是只改包里的 category：外置包目录里的 package.json 是构建产物，装好的机器上那份是旧的，
  // 分组不该等一次重新打包才对。
  [/^canvas-/, 'kb', '知识库'],
  [/^nv-/, 'novel', '小说'],
  [/^stock-/, 'stock', '炒股'],
  [/^wq-/, 'wq', 'WQ 回测'],
  [/^verify-/, 'verify', '验证'],
  [/^auto-/, 'auto', '自动化'],
  [/^sidebar-/, 'shell', '界面骨架'],
  [/^(comfyui-|compositor$|krea2-|minimax-|qwen21-|prompt-enhancer)/, 'comfy', 'ComfyUI 复刻'],
  [/^task-/, 'task', '任务规划'],
]

/**
 * 前缀没命中时，按 `category` 原文成组（中文原样当标题，不另造英文键）。
 * ⚠ 标题撞上前面表里已有的那一组时**并到同一格**（现读：slug 没前缀但 category 写「自动化」的那枚
 * 会与 `auto-*` 长成两张同名卡 ⇒ 用户看到的正是"两个自动化"，2026-10-20 量出来的）。
 */
const ID_BY_TITLE = new Map<string, string>(BY_PREFIX.map(([, id, title]) => [title, id]))
function groupOfCategory(category: string): PackageGroup {
  const c = String(category || '').trim()
  if (!c || c === '板块') return { id: 'shell', title: '界面骨架' }
  return { id: ID_BY_TITLE.get(c) || 'cat:' + c, title: c }
}

/** 一枚包属于哪个大包 —— 纯函数，永远给得出一个组（落单的进「其他」，不许有包没家） */
export function groupOfPackage(slug: string, category?: string | null): PackageGroup {
  const s = String(slug || '')
  for (const [re, id, title] of BY_PREFIX) if (re.test(s)) return { id, title }
  return groupOfCategory(String(category || ''))
}

/** 一组分几种状态：整组开着 / 部分开 / 整组关着 —— 大包那一行的开关要能说出这三种 */
export type GroupState = 'all-on' | 'some' | 'none'
export function groupStateOf(members: string[], opened: Set<string>): GroupState {
  if (!members.length) return 'none'
  const on = members.filter((s) => opened.has(s)).length
  return on === members.length ? 'all-on' : on === 0 ? 'none' : 'some'
}
