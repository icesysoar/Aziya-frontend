/**
 * components/md-blocks.ts — Markdown 子集块 → VNode 树（md-lite 解析结果的唯一渲染映射）
 * ============================================================================
 * 为什么不住 md-lite.ts：那片叶子是**零依赖**的（它在 mock 后端的静态 import 可达图上，
 * 锁 help-tip.test.ts ②-b 用「不许出现任何非相对 import」钉着 —— 2026-10-01 那次
 * 「后端开机即崩」换来的不变量）。VNode 需要 `h`，于是渲染这一层住在本文件：
 *   md-lite（纯解析, 零依赖） → 本文件（块 → VNode） → 各消费方的皮肤
 *
 * 消费方两处、类名前缀两套、映射只有这一份（§0 硬规则 2）:
 *   · HelpTip 传 'alpha-help'（标题栏问号的浮层皮肤）
 *   · RightPanel 信息页传 'rsp-help'（属性栏说明区皮肤）
 * 两处皮肤各挂各的 CSS；哪天列表形状要改，只改这里，两边一起跟上。
 *
 * 安全口径与 md-lite 相同：全程 VNode，不出现 innerHTML / v-html（锁同上）。
 */
import { h, type VNode } from 'vue'
import type { MdBlock, MdInline } from './ui-md-lite.ts'
/** 行内片段 → VNode（strong/code 都是元素，不是把 HTML 拼起来再塞进去） */
function renderInline(parts: MdInline, at: string): VNode[] {
  return parts.map((t, i) => (t.strong
    ? h('strong', { key: at + ':' + i }, t.text)
    : t.code
      ? h('code', { key: at + ':' + i }, t.text)
      : h('span', { key: at + ':' + i }, t.text)))
}

/** 块结构 → VNode 树；`cls` 是类名前缀（如 'alpha-help' ⇒ __h / __p / __list / __li / __bullet） */
export function mdToVNodes(blocks: MdBlock[], cls: string): VNode[] {
  return blocks.map((b, i) => {
    const at = 'b' + i
    if (b.type === 'h') return h('span', { class: cls + '__h ' + cls + '__h--' + b.level, key: at }, renderInline(b.inline, at))
    if (b.type === 'p') return h('span', { class: cls + '__p', key: at }, renderInline(b.inline, at))
    return h('span', { class: [cls + '__list', cls + '__list--' + b.type], key: at },
      b.items.map((it, k) => h('span', { class: cls + '__li', key: at + ':' + k }, [
        h('span', { class: cls + '__bullet' }, b.type === 'ol' ? (k + 1) + '.' : '•'),
        ...renderInline(it, at + ':' + k),
      ])))
  })
}
