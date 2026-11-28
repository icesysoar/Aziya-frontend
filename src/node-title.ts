/**
 * 节点名字的判据（用户 2026-10-09 第 11 条：「所有节点在工作流里面是可以被命名的，
 * 并且重复的话会自动命名后面添加数字尾号来区别」）。
 *
 * 为什么"重复要自动加尾号"：同一张图上有三颗「Base 视图」而它们各指一个视图、各调一套参数
 * （参数独立的落点就是节点自己那一格），**屏上三行字一模一样** ⇒ 用户分不清刚才调的是哪一颗，
 * 参数独立这件事就白做了。所以"造出一颗新节点"的那几个动作（拖出 / 克隆 / 粘贴）必须
 * 自己把名字让开 —— 让开的是**继承来的**名字，不是人选过的名字。
 *
 * 尾号形状与 Obsidian 的 `getAvailablePath` 同一条（`Untitled 1/2/3`），也与本仓
 * `kb-shelf.ts` 的 `nextRowName`（文档重名）同一条：**先剥掉已有的尾号，再从那个数往上找空位**，
 * 所以「文件列表 2」再克隆一次是「文件列表 3」，不是「文件列表 2 2」。
 */

/** 一颗节点此刻显示的名字 —— 与 `NodeTitleBar` 那颗信息芯片同一串回落（`title → nodeType → type`），
 *  两处各写一份迟早一边带尾号一边不带 */
export function nodeTitleOf(node: { id?: string; type?: string; data?: Record<string, unknown> } | undefined | null): string {
  const d = (node?.data || {}) as { title?: unknown; nodeType?: unknown }
  const t = String(d.title ?? '').trim();
  if (t) return t;
  const nt = String(d.nodeType ?? '').trim();
  if (nt) return nt;
  return String(node?.type ?? '') || '节点';
}

const TRAILING = /^(.*?) (\d+)$/

/**
 * 找一个不撞名的名字。
 * @param taken 此刻图上已有的名字（含大小写原样；判据按**不区分大小写**比，与文件系统同手感）
 * @param base  想要的那个名字（通常是继承来的那一份）
 *
 * 三条边界，各有一条反向例在 `node-title-rename.test.ts`：
 *  · base 没人用 ⇒ **原样返回**（不许给第一颗也挂个 " 2"）；
 *  · base 带着尾号 ⇒ 剥掉尾号往上找（「X 2」撞了出「X 3」，不是「X 2 2」）；
 *  · 空白/没名字 ⇒ 退回 `节点`，仍然走同一套避让。
 */
export function uniqueNodeTitle(taken: Iterable<string>, base: string): string {
  const want = String(base ?? '').trim() || '节点'
  const used = new Set<string>()
  for (const t of taken) {
    const s = String(t ?? '').trim()
    if (s) used.add(s.toLowerCase())
  }
  if (!used.has(want.toLowerCase())) return want
  const m = TRAILING.exec(want)
  const stem = m ? m[1] : want
  let n = m ? Number(m[2]) + 1 : 2
  if (!Number.isFinite(n) || n < 2) n = 2
  // 上限 999：真撞到这个数说明这张图有 999 颗同名节点，那时候"再猜一个名字"不如让人自己命名
  for (; n <= 999; n++) {
    const cand = `${stem} ${n}`
    if (!used.has(cand.toLowerCase())) return cand
  }
  return `${stem} ${n}`
}

/**
 * 「造出一颗新节点」那几个入口共用的命名动作（拖出 / 克隆 / 粘贴 / 右键添加 / 蓝图壳 / 套模板）。
 * 收成一处是因为这些动作的命名规则**必须一模一样**：一边让位一边不让位，用户就会读到
 * "有的重名有的不重名"，而那条规则根本没法讲清。就地写 `data.title` 并返回同一颗节点，
 * 调用方只多一个函数包裹，不改动它原有的 push 次序。
 * @param nameOf 按哪一串名字让位 —— **必须传画布真正念的那一串**（`graph-identity.ts` 递给它的
 *   `canvasNameOf`）。默认那一份 `nodeTitleOf` 会退回类型串，于是让位让的是
 *   `comfyui-nodes/load-image 2` 这种屏上根本不出现的串，而用户看到的是「加载图像」。
 */
export function nameNewNode<T extends { type?: string; data?: Record<string, unknown> }>(
  node: T, taken: Iterable<string>, nameOf: (n: T) => string = nodeTitleOf,
): T {
  const data = (node.data ||= {}) as Record<string, unknown>
  data.title = uniqueNodeTitle(taken, nameOf(node))
  return node
}

// ── 人**亲手输入**的名字撞了也给尾号（用户 2026-11-04 推翻 2026-10-09 那条「照原样收」：
// 「每一个名词都是唯一的，如果是重复的，必须在后面加尾缀号」）。这一段**没有实现**，
// 实现落在 `useNodeOperations.onUpdateNodeTitle`（唯一那条标题写口）与 CanvasPanel 那层接线：
// 两条口径的差别不在名字归谁管，而在**要不要出声** —— 这一路改的是人刚打下去的那一串，
// 所以写口必须把真正落下来的那串交回调用方，由它当场说一句「图上已经有了，落成 X 2」。
// 让位可以，静默让位不行（那正是"我明明写的是这个而它显示另一个"那一族假读数）。
// 写成文档注释（`/** */`）会被读成"下面有个导出没写完"，所以这里用行注释。
