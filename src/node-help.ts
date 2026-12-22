/**
 * 第③笔 · 节点「详细说明」文案的唯一取法（一片叶子，零 import）
 *
 * 为什么要有这个文件而不是两处各写 `def.description || ''`：
 * 「这个节点的详细说明是什么」是一件事实，读它的却有两个宿主 —— 画布节点的标题栏
 * （node-registry.ts 的工厂，编排态与应用形态同一条 DOM）与配置表单/属性栏的内容
 * （node-content.ts）。两份各写各的，下一次有人加「能力包 description 也算」就会只加在一边，
 * 于是同一个节点在画布上悬停有说明、在面板里没有（§0 硬规则 2）。
 *
 * 刻意做成纯函数、不吃 type 字符串也不 import 注册表：调用方把自己那份 def/cap 交进来。
 * 这样它不会把 node-registry 拖进 node-content（那两处本来就互相看不见的方向），
 * 也不会多出一条「谁初始化谁」的循环依赖。
 */

type HelpBearing = {
  help?: unknown
  description?: unknown
  canvas?: { description?: unknown }
  meta?: { description?: unknown }
} | null | undefined

/** C04：节点帮助必须包含的四段（用途 / 参数 / 输入输出 / 例子） */
export const NODE_HELP_SECTION_KEYS = ['用途', '参数', '输入输出', '例子'] as const

/** 缺哪几段（空数组 = 结构完整）；按 `## 段名` 标题行判定 */
export function missingHelpSections(text: unknown): string[] {
  const s = typeof text === 'string' ? text : ''
  const missing: string[] = []
  for (const key of NODE_HELP_SECTION_KEYS) {
    const re = new RegExp(`^##\\s*${key}\\s*$`, 'm')
    if (!re.test(s)) missing.push(key)
  }
  return missing
}

/**
 * C04 · manifest 可用包的节点帮助目录（四段结构：用途 / 参数 / 输入输出 / 例子）。
 * 单一真相源：核心节点定义（core-nodes.ts）直接引用本表写进 def.help；
 * manifest 可用但定义不在壳内的包节点（如 example.hello）读取不到 def.help 时由本表兜底。
 * 30 节点目标由 H01 复核时在此表逐包补齐。
 */
export const NODE_HELP_CATALOG: Record<string, string> = {
  '合并': [
    '## 用途',
    '把多个同型输入按连接顺序合并成单一输出（对齐 Houdini Sop/merge）。几何输入做真几何合并：点/面拼接、面索引偏移、属性并集补 0；非几何输入沿用旧值合并。单输入原样透传，bypass 时只导出第一个输入。',
    '',
    '## 参数',
    '- 无控件参数；输入连接顺序即合并顺序。',
    '- `max_inputs`：最多 9999 个输入；超过上限执行器抛错。',
    '',
    '## 输入输出',
    '- 输入 `IN`（DATA，非必填，最多 9999 条）：按连接顺序消费的各路数据或几何。',
    '- 输出 `MERGED`（DATA）：合并后的单一结果。',
    '',
    '## 例子',
    '- 几何源输出的三角形 ×2 分别连到 `合并.IN` 的两条入线，`MERGED` 得到 6 个点、2 个面的合并几何。',
    '- 数组源 `value="1,2,3"`（单输入）连入 `合并.IN`，`MERGED` 原样透传该值。',
  ].join('\n'),
  '分裂': [
    '## 用途',
    '把一个输入拆成多个输出（合并的反操作）。`IN` 接数组时，`OUT1/OUT2/OUT3` 分别取第 1/2/3 个元素；输入非数组时三个口都拿到原值。',
    '',
    '## 参数',
    '- 无控件参数。',
    '',
    '## 输入输出',
    '- 输入 `IN`（DATA，非必填，最多 1 条）。',
    '- 输出 `OUT1` / `OUT2` / `OUT3`（DATA，可扇出）。',
    '',
    '## 例子',
    '- 数组源 `value="1,2,3"` → `分裂.IN`：`OUT1=1`、`OUT2=2`、`OUT3=3`。',
    '- 输入 `42` → `OUT1=OUT2=OUT3=42`（广播）。',
  ].join('\n'),
  '循环': [
    '## 用途',
    '子图容器：把循环体子图重复执行 `count` 次，每轮从出口拿到的值收集成数组从 `OUT` 输出（对齐 Houdini Sop/loop，带特殊框）。循环体内部可接 `IN` 口与迭代下标 `i` 口。',
    '',
    '## 参数',
    '- `count`（INT，默认 3，最小 1、最大 100）：循环次数；这是参数控件，不是端口。',
    '- 子图 `循环体`：每轮执行的节点子图。',
    '',
    '## 输入输出',
    '- 输入 `IN`（DATA，非必填，最多 1 条）：传入循环体的数据。',
    '- 输出 `OUT`（DATA）：长度为 `count` 的结果数组。',
    '',
    '## 例子',
    '- `count=50` 时循环体执行 50 轮，`OUT` 为 50 个元素的数组；运行中节点环按真实执行时长推进进度。',
    '- `count=3` 且循环体每轮回传迭代值时，`OUT` 得到三轮结果 `[v0, v1, v2]`。',
  ].join('\n'),
  '几何源': [
    '## 用途',
    '按点坐标与面索引构造一份几何体，从 `GEO` 口输出供合并节点消费。点/面属性由几何内核按 Houdini Sop/merge 规则处理。',
    '',
    '## 参数',
    '- `points`（STRING，默认 `[[0,0,0],[1,0,0],[0,1,0]]`）：点坐标数组的 JSON 文本。',
    '- `faces`（STRING，默认 `[[0,1,2]]`）：面索引数组的 JSON 文本。',
    '',
    '## 输入输出',
    '- 无数据输入端口（`points`/`faces` 是参数控件）。',
    '- 输出 `GEO`（DATA）：构造出的几何体。',
    '',
    '## 例子',
    '- 保持默认参数运行，`GEO` 输出 3 个点、1 个三角形面的几何体。',
    '- 两个几何源分别连入 `合并.IN`，合并后点/面按连接顺序拼接。',
  ].join('\n'),
  'example.hello': [
    '## 用途',
    '示例节点（样板包 `example-node`）：把上游文本按模式输出；无上游输入时使用默认问候语。纯函数节点，不联网、不写盘。',
    '',
    '## 参数',
    '- `greeting`（text，默认 `你好`）：无上游文本时的默认问候语。',
    '- `mode`（select，默认 `plain`）：`plain` 纯文本；`dated` 在文本后追加运行当日日期。',
    '',
    '## 输入输出',
    '- 输入 `SRC`（STRING，可选，最多 1 条）：上游文本；不接时用 `greeting`。',
    '- 输出 `OUT`（STRING）：按模式输出结果。',
    '',
    '## 例子',
    '- `SRC="Aziya"`、`mode=plain` → `OUT="Aziya"`。',
    '- `SRC="Aziya"`、`mode=dated` → `OUT="Aziya @ 2026-12-22"`（日期取运行当日）。',
  ].join('\n'),
}

/** 取节点的详细说明（契约 R10：help 优先于 description，占位空文案不算说明） */
export function helpTextOf(def: HelpBearing): string {
  if (!def) return ''
  // 契约 R10：help（详述）优先于 description（一句话）；help 空/非字符串时回落 description
  const help = def.help
  const raw = (typeof help === 'string' && help.trim() !== '')
    ? help
    : (def.description ?? def.canvas?.description ?? def.meta?.description)
  if (raw == null) return ''
  const text = String(raw).trim()
  // 占位式空文案（'-'、'无'、'TODO'）不算说明：那些字出现在浮层里，用户会以为节点坏了
  if (text === '' || text === '-' || text === '无' || /^todo\b/i.test(text)) return ''
  return text
}

/**
 * C04 统一取法：节点完整帮助（四段结构）。
 *   ① def.help 已是四段结构 → 直接用（包作者自带的完整帮助优先）；
 *   ② 否则查 NODE_HELP_CATALOG[type]（manifest 可用包兜底）；
 *   ③ 都没有 → 回落 helpTextOf(def)（老包只有一句话时仍能显示，不造假内容）。
 */
export function nodeHelpOf(type: string | null | undefined, def?: HelpBearing): string {
  const own = def?.help
  if (typeof own === 'string' && own.trim() !== '' && missingHelpSections(own).length === 0) {
    return own.trim()
  }
  const key = typeof type === 'string' ? type : ''
  const fromCatalog = key ? NODE_HELP_CATALOG[key] : ''
  if (typeof fromCatalog === 'string' && fromCatalog.trim() !== '' && missingHelpSections(fromCatalog).length === 0) {
    return fromCatalog
  }
  return helpTextOf(def)
}
