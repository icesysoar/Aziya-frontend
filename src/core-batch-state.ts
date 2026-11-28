// ============================================================================
// 批量开关的方向判据 —— 「把这几颗都设成同一个状态」这一个问题只在这里答一次
// ============================================================================
// 有两个入口要做这件事：节点上方那颗浮窗菜单，和右键菜单（节点级 + 画布空白级都要）。
// 两处各写一遍取反，就会出现「菜单上写着『忽略这 3 颗』而实际结果是 2 颗被忽略、
// 1 颗被取消忽略」—— 混合选区下逐颗各自取反正是这个形状，而用户点的是**一个**动作。
//
// 纯函数、零 I/O、浏览器与 Node 都能读（画布与后端共用）。
// ============================================================================

/** 只认这一位当前是不是开着那个状态；任何非 true 的形状都算「没开」。 */
function isOn(node: { data?: Record<string, unknown> | null } | null | undefined, flag: string): boolean {
  return node?.data?.[flag] === true
}

/**
 * 批量 toggle 要去的那个值：**整批都已经开着才关，否则（含混合选区）一律开**。
 * 混合选区时把它「做完」比把它拆开更贴近意图 —— 用户说的是「把这几颗都忽略掉」，
 * 不是「把忽略的那颗打开、没忽略的那颗关掉」。
 */
export function batchNext(
  list: ReadonlyArray<{ data?: Record<string, unknown> | null } | null | undefined>,
  flag: string,
): boolean {
  if (!list || list.length === 0) return true
  return !list.every((n) => isOn(n, flag))
}

/** 整批都处于该状态 ⇒ 按钮该亮（与 batchNext 是同一条判据的两面，不另写一份）。 */
export function batchAllOn(
  list: ReadonlyArray<{ data?: Record<string, unknown> | null } | null | undefined>,
  flag: string,
): boolean {
  return !!list && list.length > 0 && list.every((n) => isOn(n, flag))
}
