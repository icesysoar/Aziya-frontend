// lib/comfy-dir-plan.ts — 每型「现在实际会从哪些目录读」这一格算法的唯一定义处（第八步）
// ============================================================================
// 为什么从 mock/server.ts 抽出来成一只叶子：同一段 map 原来在 GET 与 PUT 两个回包里**各写一遍**，
// 而两遍已经开始不一样了 —— GET 把内置 llama.cpp 那列 `llamaModelsDirs` 并进 `llm` 型，PUT 忘了。
// 界面保存后拿的是 PUT 那份，于是 llm 那一型刚存完就少一条默认路径（"我填了它怎么又空了"那一族）。
// 一份判据 + 能单测，就是这只文件存在的全部理由；类型表本身仍住 comfy-models.ts（扩一类 = 表加一行）。
//
// 边界：只依赖 node:path，不碰 fs、不读任何全局状态 ⇒ 根（ComfyUI 安装根 / 隐私根）由调用方给，
// 这样它能同时被后端与单测使用，而不会新长出一条 客户端→Node 的跨层边。
import pathMod from 'node:path'
/** 类型表里那一行的形状（comfy-models.ts 的 ComfyModelTypeSpec 是本体的投影，这里只认算路径要用的那几格） */
export interface DirPlanType {
  key: string
  label: string
  /** 根下的目录名清单；`dirs[0]` 是"这一型默认从哪读"的那一格 */
  dirs: string[]
  /** 这一型的模型住在哪个根：缺省 = ComfyUI 安装根，'private' = 我们的隐私根（语音那两型） */
  root?: 'comfy' | 'private'
  /** 基准目录名：缺省 `models`，`input` = ComfyUI 的 LoadImage 下拉来自安装根的 input/ 而不是 models/
   *  （原版那一格真读的是 input/ —— 这里原先按 models 拼，屏上那条"默认路径"指的其实是另一个目录） */
  base?: 'models' | 'input'
}

/** 算路径要读的那几格设置（其余键不参与，所以类型放宽） */
export interface DirPlanSettings {
  modelsRoots?: string[]
  modelsRoot?: string
  modelDirs?: Record<string, string | string[]>
  llamaModelsDirs?: string[]
}

export interface DirPlanRow {
  key: string
  label: string
  /** 这一型现在会真去读的目录，按优先级排好（类型专属 → llama 专属 → 统一模型根 → 默认根） */
  dirs: string[]
  /** 默认那一条落在哪个根下 —— 界面靠这一格说清"留空回到哪"，不说谎 */
  root: 'comfy' | 'private'
}

export interface DirPlanRoots {
  /** 某一型「单独指过的那些目录 + 每一条统一模型根展开」；由调用方现算（判据住 model-store.extraModelRoots） */
  extraRootsOf: (t: DirPlanType) => string[]
  /** ComfyUI 安装根；读不到 = null（没装、或设置里那条路径指向空处） */
  comfyRoot: string | null
  /** 我们的隐私根（语音那两型的模型由应用自己下载到这里） */
  privateRoot: string
}

/**
 * 算「每一型从哪些目录读」的一整列。三条口径都是量出来的，不是设计出来的：
 * ① 语音那两型（`root:'private'`）**永远不拼 ComfyUI 那条** —— 它们的模型由应用下到
 *    `<隐私根>/models/<那一格>`，拼一条 ComfyUI 下的同名目录就是给界面摆一条**永远不存在**的默认路径
 *    （假开关那一族，本仓有账）；
 * ② `llm` 那一型把内置 llama.cpp 的专属目录摆在最前 —— 与 `extraModelRoots` 那条
 *    "类型专属 > 模型根 > 安装根"的优先级同一条线；
 * ③ ComfyUI 根读不到时只少那一条默认，不编一个路径出来。
 */
export function comfyDirPlan(types: readonly DirPlanType[], settings: DirPlanSettings, roots: DirPlanRoots): DirPlanRow[] {
  const rootKind = (t: DirPlanType): 'comfy' | 'private' => (t.root === 'private' ? 'private' : 'comfy')
  return types.map((t) => {
    const kind = rootKind(t)
    // 隐私根那一档恒在 models/ 下（语音两型的下载器写死的就是 `<隐私根>/models/<那一格>`）；
    // ComfyUI 那一档才分 models / input（LoadImage 的下拉来自 input/）。
    const sub = t.base === 'input' ? 'input' : 'models'
    const own = kind === 'private'
      ? [pathMod.join(roots.privateRoot, 'models', t.dirs[0] || '')]
      : roots.comfyRoot ? [pathMod.join(roots.comfyRoot, sub, t.dirs[0] || '')] : []
    return {
      key: t.key,
      label: t.label,
      dirs: [
        ...(t.key === 'llm' ? (settings.llamaModelsDirs || []).map((p) => pathMod.resolve(p)) : []),
        ...roots.extraRootsOf(t),
        ...own,
      ],
      root: kind,
    }
  })
}
