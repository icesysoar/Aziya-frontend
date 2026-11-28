/**
 * replica-display-only.ts — 「哪些 class 是前端注释件，不许进 /prompt」的**唯一**一张表
 * ============================================================================
 * 为什么单独一片（2026-10-10 实测逼出来的）：这张表原来长住在 `krea2-replica/replica-defs.ts`，
 * 而**千问那一族的序列化器根本没读它** ⇒ 导入的参照物里那颗 `Label (rgthree)` 被一起提交上去，
 * 我们自己的运行时把那一份 ComfyUI 拉起来之后，上游回的是整图拒绝：
 *   `HTTP 400 {"type":"missing_node_type","message":"Node 'Label (rgthree)' not found…","details":"Node ID '#243'"}`
 * —— 一颗注释件把 ④ 出图与 ⑤ 放大**全连带**挡在外面，而报错看起来像"他环境缺包"。
 * 两族各持一份（或一份被漏掉）就是本仓那条老病：一处改了另一处不会跟。
 *
 * 语义依据（不是猜）：rgthree 的 `Label` / ComfyUI 的 `Note` 都是**前端画布注释**，
 * 原版 ComfyUI 前端在出 prompt 时就不把它们序列化进去 —— 我们直提 `/prompt` 绕过前端，
 * 就必须在提交层自己补这一步，这才是「ComfyUI 那边怎么样就怎么样」。
 */
export const DISPLAY_ONLY_CLASSES: ReadonlySet<string> = new Set<string>([
  'Label (rgthree)',
  'Note',
  // 2026-10-10 同一轮实测的第二条上游拒绝逼出来的：`missing_node_type — Node 'Fast Groups Bypasser (rgthree)' not found`。
  // rgthree 的组开关是**前端件**：它没有后端执行类，作用就是在前端改组员的 mute/bypass 状态 ——
  // 而那件事我们**已经实现了**（那块板按 matchTitle 只命中的那一组写 `data.bypass`，//）。
  // 所以它既不该进 /prompt，也**不是"功能没做"**：功能是做了的，只是不在这张提交图里做。
  'Fast Groups Bypasser (rgthree)',
])

/** 名单里为什么**没有** `PrimitiveStringMultiline (rgthree)`：它在我们族表里是有出口的（不像 Label/Note 零口），
 * 而今天这一轮实测没有证过它会被上游拒绝 —— 没证过就不写进"不许提交"的表，那是把猜测冻结成口径。
 * 真要加，得先拿到它那一条上游拒绝或一份原版实现依据。 */

/** 这一型是不是纯注释件（提交层与执行层都只问这一句，别各写一份名单） */
export function isDisplayOnlyClass(comfyClass: string): boolean {
  return DISPLAY_ONLY_CLASSES.has(String(comfyClass || ''))
}
