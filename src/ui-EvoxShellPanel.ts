/**
 * ui-EvoxShellPanel.ts —— REQ-05 三节点整体迁入壳四区布局（r25）
 * dockview 内容组件：一个面板承载 EvoX 三节点（会话导航/会话主区/文件面板），
 * 四个板块（左侧栏/消息区/底部输入区/右侧文件面板）的几何、皮肤、拖放、缩放全归壳
 * renderEvoxShell；包内不再自绘四区框架。
 * 与 DockNodePanel 同源：从共享 NODE_INDEX_KEY（或 VueFlow store）拿真实节点对象，
 * 用同一个 NodePagePanel(embedded) 渲染三颗节点内容。
 */
import { computed, defineComponent, h, inject, ref } from 'vue'
import { useVueFlow } from '@vue-flow/core'
import { NODE_INDEX_KEY } from './node-index.ts'
import { NodePagePanel } from './node-content.ts'
import { renderEvoxShell, type DroppedFile, type EvoxShellLayout } from './core-evox-shell.ts'

const FLOW_ID = 'alpha-main-flow'
export const EVOX_SHELL_PANEL_COMPONENT = 'evox-shell-panel'

export const EvoxShellPanel = defineComponent({
  name: 'EvoxShellPanel',
  props: {
    /** dockview-vue 包装契约：真实参数在 props.params.params */
    params: { type: Object as () => { params?: Record<string, unknown> } | undefined, default: undefined },
  },
  setup(props) {
    const flow = useVueFlow(FLOW_ID)
    const nodeIndex = inject(NODE_INDEX_KEY, null)
    const inner = computed(() => (props.params?.params || {}) as Record<string, unknown>)

    const nodeIds = computed(() => {
      const raw = inner.value.nodeIds
      if (raw && typeof raw === 'object') {
        const r = raw as Record<string, unknown>
        return {
          sidebar: String(r.sidebar || ''),
          chat: String(r.chat || ''),
          files: String(r.files || ''),
        }
      }
      return {
        sidebar: String(inner.value.sidebarNodeId || ''),
        chat: String(inner.value.chatNodeId || ''),
        files: String(inner.value.filesNodeId || ''),
      }
    })

    const nodeOf = (id: string): any => {
      if (!id) return null
      if (nodeIndex) return (nodeIndex.value.get(id) as any) || null
      return ((flow.nodes.value || []) as any[]).find((n) => n && n.id === id) || null
    }
    const nodes = computed(() => ({
      sidebar: nodeOf(nodeIds.value.sidebar),
      chat: nodeOf(nodeIds.value.chat),
      files: nodeOf(nodeIds.value.files),
    }))

    const initial = (inner.value.layout && typeof inner.value.layout === 'object')
      ? inner.value.layout as EvoxShellLayout
      : {}
    const layout = ref<EvoxShellLayout>({ sidebarWidth: 286, filesWidth: 338, ...initial })

    const onLayoutChange = (patch: Partial<EvoxShellLayout>): void => {
      layout.value = { ...layout.value, ...patch }
    }
    const onTogglePane = (pane: 'sidebar' | 'files'): void => {
      if (pane === 'sidebar') layout.value = { ...layout.value, sidebarCollapsed: !layout.value.sidebarCollapsed }
      else layout.value = { ...layout.value, filesCollapsed: !layout.value.filesCollapsed }
    }
    /** 拖入附件：壳只交路径清单，包内 chat 节点收；不认识的事件没人接也不炸 */
    const onDropFiles = (files: DroppedFile[]): void => {
      if (typeof window === 'undefined' || !files.length) return
      window.dispatchEvent(new CustomEvent('evox:drop-files', {
        detail: { sessionId: nodeIds.value.chat, files },
      }))
    }

    return () => h('div', {
      class: 'dock-evox-shell-panel',
      'data-shell-migration': 'evox-shell-panel',
      'data-node-ids': `${nodeIds.value.sidebar}|${nodeIds.value.chat}|${nodeIds.value.files}`,
    }, [
      renderEvoxShell({
        sidebar: nodes.value.sidebar ? h(NodePagePanel, { node: nodes.value.sidebar, embedded: true }) : null,
        chat: nodes.value.chat ? h(NodePagePanel, { node: nodes.value.chat, embedded: true }) : null,
        composer: null,
        files: nodes.value.files ? h(NodePagePanel, { node: nodes.value.files, embedded: true }) : null,
        layout: layout.value,
        onLayoutChange,
        onTogglePane,
        onDropFiles,
      }),
    ])
  },
})
