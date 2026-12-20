/** lib/kb-col-order.mjs — 列序判据（原版 kb-base-view/kb-col-order.ts 逐函数移植） */

/** 把 order 套到列上：列出来的按那个顺序在前，没列出来的原样跟后面（新属性不许被一次换序挤掉） */
export function applyOrder(cols, order) {
  const list = [...cols]
  if (!order || !order.length) return list
  const by = new Map(list.map((c) => [c.key, c]))
  const out = []
  for (const k of order) {
    const c = by.get(k)
    if (c) { out.push(c); by.delete(k) }
  }
  for (const c of list) if (by.has(c.key)) out.push(c)
  return out
}

/** 把 from 挪到 to 的前/后；没动位置 ⇒ null（调用方据此不写、也不报"换好了"） */
export function moveColumn(order, from, to, side) {
  const list = [...order]
  const i = list.indexOf(from)
  if (i < 0) return null
  list.splice(i, 1)
  const j = list.indexOf(to)
  if (j < 0) return null
  list.splice(side === 'before' ? j : j + 1, 0, from)
  return list.every((k, n) => k === order[n]) ? null : list
}

export function sameOrder(a, b) {
  return a.length === b.length && a.every((k, i) => k === b[i])
}
