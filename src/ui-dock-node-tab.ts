/**
 * dock-node-tab.ts —— 应用态板块页签（全壳规范「图标常驻 + 未激活只剩图标」的第三处落点）
 * 用户 2026-11-02 的缺口：这一排此前是 dockview 自带页签，**只有文字**，而画布上那颗节点的头是图标
 * —— 同一颗节点两种形态两副面孔。
 * 三条口径全部复用，不另起一份：名称 resolveNodeTitle、图标 resolveNodeIcon → createTypeIcon
 * （与画布节点头同一条链；⚠ key 必须显式传，让工厂自己按类型名推断会出现"两处两个字形"，
 * 参照物那边实拍过）、底色 resolveNodeColor（与配置表单那一格同一处）。
 * 装配：AppDockLayout 传 `:default-tab-component` —— dockview-vue 对没有显式 tabComponent 的
 * 面板回落到它，旧布局快照反序列化出来的那些页签一并覆盖。
 */
import { computed, defineComponent, h, inject, type InjectionKey, type Ref } from 'vue'
import { NODE_INDEX_KEY } from './node-index.ts'
import { resolveNodeTitle, resolveNodeIcon, resolveNodeColor } from './node-content.ts'
import { nodeChip } from './node-chip.ts'
import type { StripTextValue } from './core-status-strip-visibility.ts'
import { IconClose } from './node-alpha-icons.ts'
import { logger } from './core-logger.ts'
type AnyNode = { id?: string; type?: string; data?: Record<string, any> } | null | undefined

/** 应用态右键菜单的「显示文字」按面板生效：容器给表，页签只查自己那一项 */
export const DOCK_STRIP_TEXT_KEY: InjectionKey<Ref<Record<string, StripTextValue>>> = Symbol('aziya-dock-strip-text')

export default defineComponent({
  name: 'DockNodeTab',
  // dockview-vue 页签组件的契约与面板组件同形：真实参数在 props.params.params
  props: { params: { type: Object, default: null } },
  setup(props) {
    const nodeIndex = inject(NODE_INDEX_KEY, null)
    const stripText = inject(DOCK_STRIP_TEXT_KEY, null)
    const nodeId = computed(() => String((((props.params as any)?.params || {}) as Record<string, unknown>).nodeId ?? ''))
    const node = computed<AnyNode>(() => {
      const id = nodeId.value
      if (!id || !nodeIndex) return null
      return (nodeIndex.value.get(id) as AnyNode) || null
    })
    return () => {
      const n = node.value
      // 占位栏（rail-panel）没有 nodeId、查不到节点 ⇒ 空标签，不摆假图标（它那组 tab 栏本来就被藏）
      if (!n) return h('div', { class: 'dock-node-tab dock-node-tab--bare' })
      const type = String(n.type || '')
      const title = resolveNodeTitle(n)
      const panelApi = (props.params as any)?.api
      // 稳定抓手：节点类型名把点换下划线（st.mainstation → dock-tab-st_mainstation），
      // 页面不必再靠「类名 + 文本」两条件去认一枚页签。
      // 原版 Trae 面板标题只出现在面板头：这类页签常驻图标，不重复展开文字（应用态由 CSS 收起）
      const mode = stripText?.value?.[nodeId.value]
      const cls = [
        'dock-node-tab',
        type.startsWith('trae.') ? 'dock-node-tab--no-title' : '',
        mode === false || mode === 'off' ? 'dock-node-tab--text-off' : '',
        // 「仅激活显示」靠 dockview 自己加在 .dv-tab 上的 dv-active-tab 判，别在组件里猜激活态
        mode === 'active' ? 'dock-node-tab--text-active-only' : '',
      ]
      return h('div', { class: cls, title, 'data-testid': `dock-tab-${type.replace(/\./g, '_')}` }, [
        // 芯片 = 四处共用的那一枚（圆底 + 字形 + 运行进度环，见 node-chip.ts 头注）。
        // 底色给的是这一颗节点自己的类型色，几何/圆角/字色一律由那一族 CSS 给 ——
        // 页签这一侧只许补排布（app-dock-theme.css 里那一行 flex: 0 0 auto）。
        nodeChip({
          type,
          iconKey: resolveNodeIcon(type, title),
          color: resolveNodeColor(n),
          node: n as any,
          surface: 'tab',
        }),
        h('span', { class: 'dock-node-tab__label' }, [
          // 内层才是文案本体 —— 外层是 0fr⇄1fr 的折叠载体（与顶栏那两处同一个机制）
          h('span', { class: 'dock-node-tab__text' }, title),
        ]),
        // 类名沿用 dockview 自带页签那一枚：app-dock-theme.css 里「使用态藏 X」那条规则吃的就是
        // `.dv-default-tab-action`，沿用 ⇒ 既有语义一字不改继续成立。宽度由激活态撑（CSS 那一族），
        // 不是条件渲染 —— 与顶栏页签同一条理由。
        h('button', {
          class: 'dv-default-tab-action dock-node-tab__close',
          type: 'button',
          title: '收起这块板块（拖回暂存区也可）',
          'aria-label': '关闭面板',
          onPointerdown: (e: Event) => e.stopPropagation(),
          onClick: (e: Event) => {
            e.stopPropagation()
            e.preventDefault()
            try { panelApi?.close?.() } catch (err) { logger.warn('DockNodeTab', '关闭面板失败:', err) }
          },
        }, [h(IconClose, { size: 14 })]),
      ])
    }
  },
})
