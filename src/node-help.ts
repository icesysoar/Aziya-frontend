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

/** 取节点的详细说明；读不到就返回空串（HelpTip 拿到空串整块不渲染，比挂一个点开没内容的问号诚实） */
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
