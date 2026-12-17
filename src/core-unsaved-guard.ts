// core-unsaved-guard.ts — 离开页面前的「未保存」提醒判据（单一出处）。
// 保存仍是纯手动（用户 2026-09-15 定标，自动保存已删）；本模块不写盘，
// 只在有未保存改动时让浏览器弹原生确认，避免「加了节点没存、关掉就没了还不知道」。
export type BeforeUnloadLike = {
  preventDefault: () => void
  returnValue?: string
}

/** 浏览器原生确认文案：只提示"有未保存改动"，不编造有哪些节点 */
export const UNSAVED_EXIT_MESSAGE = '当前工作流有未保存的改动，离开后这些改动会丢失。确定要离开吗？'

/** 生成一个 beforeunload 处理器：dirty=true 时阻止离开并给浏览器提示语，否则放行 */
export function createUnsavedGuard(isDirty: () => boolean): (ev: BeforeUnloadLike) => void {
  return (ev: BeforeUnloadLike) => {
    if (!isDirty()) return
    ev.preventDefault()
    ev.returnValue = UNSAVED_EXIT_MESSAGE // 现代浏览器只读 returnValue 非空来决定是否弹确认
  }
}
