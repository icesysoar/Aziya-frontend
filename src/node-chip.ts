/**
 * node-chip.ts — 身份图标芯片的唯一渲染处（圆底 + 字形 + 那一圈运行进度环）
 * ============================================================================
 * 用户 2026-11-02 驳回上一版时点的就是这件事：图标应当是**圆的**、位置应当**对齐**、
 * 配色应当与节点模式一致 —— 参照物那边更早也点过同一条（「应用状态的图标跟节点模式、
 * 浮窗、右侧属性栏都不统一，尺寸也不按标准」，改动前实测 20 方 / 22 圆 / 18 圆 三档不一）。
 *
 * 所以这枚芯片不许有四个宿主各画一遍（画布瓦片 / 应用态页签 / 暂存区瓷砖 / 右栏标题）。
 * 这里一处画完，各处只递参数：
 *   · 底 = 节点类型色（`color` 不给就走 CSS 那条四级链，见 alpha-node-layout-fix.css 的 F10）；
 *   · 字形 = `createTypeIcon` 那一条链（键由 `nodeIconKey` 解析，见 node-icon-key.ts）；
 *   · 环 = `runProgressOf` 那一份读数（execution-status 一处出口，蓝图壳自己折内部各格）。
 *
 * 尺寸/圆角/字形/字形色/环宽/环距只在 `styles/alpha-design-tokens.css` 的 --an-node-chip-*
 * 一处定义 —— 宿主侧只许补排布（`flex: 0 0 auto` 那一类），不许再写一档几何。
 *
 * 环的三档颜色（都在 CSS 里）：0 ⇒ 只有灰轨道（"排到了但还没跑"）；0<v<1 ⇒ 主色扫过一段 + 呼吸；
 * 1 ⇒ 主色满环；范围里有格子出错 ⇒ 走错误色（与整卡 error 皮肤同一件事）。
 * 静止的格子（本轮没排上、也没在跑）**不画环** —— 一圈灰环挂在没动的节点上就是界面在说假话。
 */
import { defineComponent, h, type PropType } from 'vue'
import { createTypeIcon } from './node-widget-renderers.ts'
import { runProgressOf } from './core-execution-status.ts'
/** 环的几何：viewBox 24 网格内切一颗 r=10.5 的圆（描边 2 ⇒ 外缘 21.5，留 1.25 余量） */
const RING_R = 10.5
const RING_C = 2 * Math.PI * RING_R
/**
 * 0% 那一档也画得出东西：一圈里至少露出这一小段（≈22°，用户 2026-11-02「0% 就只有一点点扇形」）。
 * 为什么非要留这一段：环从「看不见」长到「看得见」才是「在跑」，从「什么都没有」直接跳到半圈不是。
 * 满环仍按 1 算（dashoffset 归零），这一段不会把完成态顶歪。
 */
const RING_MIN_ARC = 0.06

export interface NodeChipOpts {
  /** 节点类型 id（决定画哪枚字形） */
  type: string
  /** 已解析好的图标键（不给就由工厂那条兜底链去猜 —— 消费点应当走 resolveNodeIcon 递进来） */
  iconKey?: string | null
  /** 芯片底色 = 节点类型色 */
  color?: string | null
  /** 读进度环的那一颗（要有 id；容器靠 data.subgraph 折内部各格） */
  node?: { id?: string | number; data?: unknown } | null
  /** 哪一屏在用这枚芯片（只管排布，不管长相） */
  surface?: 'tile' | 'tab' | 'panel' | 'rsp' | string
}

export function nodeChip(o: NodeChipOpts) {
  const p = o.node && o.node.id != null ? runProgressOf(o.node) : null
  const value = p ? Math.max(0, Math.min(1, Number(p.value) || 0)) : 0
  // 画进环的那一段：0% 也露一点点，100% 转满（中间按比例，不四舍五入成"全有全无"）
  const arc = value >= 1 ? 1 : Math.max(value, RING_MIN_ARC)
  const cls = ['an-chip', `an-chip--${o.surface || 'panel'}`]
  if (p) cls.push('an-chip--ring')
  if (p?.active) cls.push('is-running')
  if (p?.failed) cls.push('is-failed')
  if (p && value >= 1) cls.push('is-complete')
  if (p?.indeterminate) cls.push('an-chip--sweep')
  const title = !p
    ? undefined
    : p.indeterminate
      ? '运行中（这一颗没有分步读数，说不出几成）'
      : `运行进度 ${p.done}/${p.total}（${Math.round(value * 100)}%）`
  return h('span', {
    class: cls.join(' '),
    style: o.color ? { '--an-chip-bg': String(o.color) } : undefined,
    'aria-hidden': 'true',
    title,
  }, [
    p
      ? h('svg', {
        class: 'an-chip__ring',
        viewBox: '0 0 24 24',
        'aria-hidden': 'true',
      }, [
        h('circle', { class: 'an-chip__ring-track', cx: '12', cy: '12', r: String(RING_R) }),
        h('circle', {
          class: 'an-chip__ring-value',
          cx: '12', cy: '12', r: String(RING_R),
          // 从 12 点方向顺时针扫：SVG 的 dash 从 3 点起画，整圈转 -90°
          transform: 'rotate(-90 12 12)',
          'stroke-dasharray': RING_C.toFixed(2),
          'stroke-dashoffset': (RING_C * (1 - arc)).toFixed(2),
        }),
      ])
      : null,
    createTypeIcon(o.type, o.iconKey || null, 'an-chip__icon'),
  ])
}

export const NodeChip = defineComponent({
  name: 'NodeChip',
  props: {
    type: { type: String, required: true },
    iconKey: { type: String as PropType<string | null>, default: null },
    color: { type: String as PropType<string | null>, default: null },
    node: { type: Object as PropType<{ id?: string | number; data?: unknown } | null>, default: null },
    surface: { type: String, default: 'panel' },
  },
  setup: (p) => () => nodeChip({
    type: p.type,
    iconKey: p.iconKey,
    color: p.color,
    node: p.node as any,
    surface: p.surface,
  }),
})
