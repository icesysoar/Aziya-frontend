// stage-element-selector.ts — 把舞台上点选的 DOM 元素转成稳定的相对 CSS 选择器
// 用途：在单蓝图板块 DIY 舞台里「点哪个元素就改哪个元素」，生成选择器存入该节点
// node.data.diyAppearance.rules（相对模块根，经作用域编译器绑定到 data-diy-scope），
// 因此同一选择器在「应用」模式渲染同一节点时会命中完全对应的元素。

const STATE_CLASSES = new Set([
  'is-active', 'active', 'is-selected', 'selected', 'is-open', 'open', 'is-hover', 'hover',
  'is-focus', 'focus', 'is-dragging', 'dragging', 'is-disabled', 'disabled', 'is-collapsed', 'collapsed',
  'is-complete', 'is-running', 'is-dropping', 'is-drop',
])

function cleanAttr(v: string | null | undefined): string {
  return String(v || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

function segmentFor(el: Element): string {
  const tag = el.tagName.toLowerCase()
  const azEl = el.getAttribute('data-az-el')
  if (azEl) return `[data-az-el="${cleanAttr(azEl)}"]`
  const azRegion = el.getAttribute('data-az-region')
  if (azRegion) return `[data-az-region="${cleanAttr(azRegion)}"]`

  const classes = Array.from(el.classList || [])
    .map((c) => String(c).trim())
    .filter((c) => /^[a-zA-Z_-][a-zA-Z0-9_-]{0,48}$/.test(c) && !STATE_CLASSES.has(c) && !c.startsWith('v-'))
    .slice(0, 2)

  // 只有纯 layout 包装类（如 alpha-node-page__body）且无稳定特征时，配合 nth-of-type 保证唯一
  if (classes.length) {
    let sel = `${tag}.${classes.join('.')}`
    // 父下有多个同 tag 兄弟时补 nth-of-type：即便 class 后续增减也不会漂到别的兄弟上
    const parent = el.parentElement
    if (parent) {
      const sameTag = Array.from(parent.children).filter((sib) => sib.tagName === el.tagName)
      if (sameTag.length > 1) {
        sel += `:nth-of-type(${nthOfType(el)})`
      }
    }
    return sel
  }

  const nth = nthOfType(el)
  return nth > 1 ? `${tag}:nth-of-type(${nth})` : tag
}

function nthOfType(el: Element): number {
  const parent = el.parentElement
  if (!parent) return 1
  const sameTag = Array.from(parent.children).filter((s) => s.tagName === el.tagName)
  const idx = sameTag.indexOf(el)
  return idx >= 0 ? idx + 1 : 1
}

/**
 * 生成相对舞台根元素 rootEl 的 CSS 选择器（rootEl 自身返回空串，交给 root 造型区编辑）。
 * 全程使用直接子代 `>` 链，最多取靠内 5 段（含目标），既精确又不易被外层包装 div 变化打断。
 */
export function selectorForElement(target: Element | null, rootEl: Element | null): string {
  if (!target || !rootEl) return ''
  if (target === rootEl) return ''
  if (!rootEl.contains(target)) return ''
  const segs: string[] = []
  let cur: Element | null = target
  while (cur && cur !== rootEl) {
    segs.unshift(segmentFor(cur))
    cur = cur.parentElement
  }
  const tail = segs.slice(-5)
  let out = tail.join(' > ')
  if (out.length > 270) out = segs.slice(-3).join(' > ').slice(0, 270)
  return out
}

/** 「改所有同类零件」选择器：复用通用零件分类器的同款零件分组规则（无业务硬编码） */
export { groupSelectorForElement } from './core-diy-parts.ts'

/** 从目标元素读取造型摘要（供编辑器展示当前值与做加减运算） */
export function styleSummaryOf(el: Element | null): Record<string, string> {
  if (!el || typeof getComputedStyle !== 'function') return {}
  const cs = getComputedStyle(el)
  return {
    borderRadius: cs.borderRadius || '',
    padding: cs.padding || '',
    fontSize: cs.fontSize || '',
    display: cs.display || '',
    backgroundColor: cs.backgroundColor || '',
    color: cs.color || '',
    borderWidth: cs.borderWidth || '',
    fontWeight: cs.fontWeight || '',
    textAlign: cs.textAlign || '',
    lineHeight: cs.lineHeight || '',
    marginBottom: cs.marginBottom || '',
  }
}
