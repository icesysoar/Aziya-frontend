/**
 * use-wired-inputs.ts — 「这颗节点的哪些输入口已被连线」的应用态读数（2026-10-26）
 * ============================================================================
 * 需求（用户原话）：复刻节点「通过把参数接过去，来实现控制数据的那个功能。连上之后，
 * 应该是像 comfyUI 那样，而不是像我们现在这样还能调里面的参数」——
 * 编排态（画布节点形态）早有这条链（node-registry 的 isWidgetConnected → createWidget
 * 的 disabled），**应用态板块**此前完全没有：线已接进 prompt，板块上的 prompt 框照样能改，
 * 改了也不算数（提交层连线优先）—— 界面在说谎。
 *
 * 口径：
 *  · 端口名解析走 `port-types.handlePortNameOf` —— 与连线闸 / port-edge-count 同一个口，
 *    出现第二个解析口就是「闸认一条、形状画两条」的旧病（学费条）；
 *  · 只看 `target` 方向（喂进**这颗**的线）；源方向是它给别人供值，与本板无关；
 *  · 返回 `Set<端口名>`，消费方 `wired.value.has(字段名)` ⇒ 控件 disabled + 标注「值由上游供给」。
 *
 * 浏览器侧专用（消费 ui-store 响应式），与 usePreviewCap 同一条禁令：
 * 不许被后端可达图上的文件 import。
 */
import { computed, type Ref } from 'vue'
import { useUiStore } from '../../../src/ui-store.ts'
import { handlePortNameOf } from '../../../src/node-port-types.ts'
export interface WiredInputsLike {
  /** 已连线的输入口名集合（响应式；接线/拆线即更新） */
  wired: Ref<Set<string>>
  /** 便捷判据：这一格是不是已由上游供值 */
  isWired: (portName: string) => boolean
}

export function useWiredInputs(getNodeId: () => string | undefined): WiredInputsLike {
  const ui = useUiStore()
  const wired = computed(() => {
    const set = new Set<string>()
    const id = String(getNodeId() ?? '')
    if (!id) return set
    for (const e of (ui.edges || []) as Array<{ target?: unknown; targetHandle?: unknown }>) {
      if (!e || String(e.target ?? '') !== id) continue
      const p = handlePortNameOf(e.targetHandle)
      if (p) set.add(p)
    }
    return set
  })
  return { wired, isWired: (portName: string) => wired.value.has(String(portName || '')) }
}
