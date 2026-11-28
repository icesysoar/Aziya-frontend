/**
 * 「请让这颗节点进入改名态」的那一条通知格。
 *
 * 为什么要一格消息而不是把回调一层层传下去：改名这件事有三个入口
 *  （右键菜单「重命名」、信息芯片上双击、右侧面板那一格输入），而**输入框长在节点标题条里**
 *  （`NodeTitleBar`）。右键菜单住在 `useContextMenu`，中间隔着 CanvasPanel 的组装层；
 *  三条路各接一根线迟早有一根忘接（本仓数过的「漏一处是一个新 bug」那一族）。
 *  与 `workflow-engine/node-data-rev.ts` 同一形状：一个模块级 ref，谁要改名就写一格，
 *  标题条自己看着办。
 */
import { ref } from 'vue'
/** 此刻该进改名态的那颗节点 id（空串 = 没人被点名） */
export const renameTarget = ref('')
/** 每次点名都翻一下：连着两次点同一颗也要能重新进改名态（值没变就不会触发 watch） */
export const renameTick = ref(0)

export function requestNodeRename(nodeId: string): void {
  const id = String(nodeId ?? '')
  if (!id) return
  renameTarget.value = id
  renameTick.value++
}

export function clearNodeRename(): void {
  renameTarget.value = ''
}
