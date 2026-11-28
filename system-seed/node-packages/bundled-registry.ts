/**
 * bundled-registry.ts —— 编译期节点包表（今天的老路径，第三步把它挪出 index.ts）。
 * 为什么单独一个文件：`import.meta.glob(..., { eager: true })` 被 Vite 改写成**文件顶部的静态 import**，
 * 在 index.ts 里加三元开关拦不住它执行 —— 只有让它待在这个「不被 import 就不加载」的模块里，
 * 外置模式才能真正不拉起 138 只包。
 *
 * LocalEngine（2026-11-20 宪法② 节点包规范）：aziya 的 175 个单层包已全部下架，
 * glob 只拾**新格式节点包** —— `<slug>/nodes/<节点>/index.ts`（包根须有 workflow.json，
 * 与 executor-loader.ts 的盘上扫描同一判据，两侧口径只此一处概念：包 = 工作流 + 节点们）。
 * glob 键重写为 `./<节点slug>/index.ts`：装载器 slugOfGlobKey 取首段作包 id，
 * 一节点一 id（monitor-engine / monitor-window / …），包级归属在 manifest.description 里带出。
 */
import { adoptBundledPackages } from './index.ts'

// 两条形状都要进同一张表（2026-11-21）：
//  · 工作流包：`./<包>/nodes/<节点>/index.ts`（宪法② 的新形状，现在盘上只有 dsh-workflow、model-monitor）
//  · 扁平包：`./<包>/index.ts`（README §3 说"壳静态引用的基础设施包保留在 node-packages/"——51 个；
//    src 里没有任何 import 走到它们的 index.ts ⇒ 以前编译期这一路只拾工作流形状，dev 下这 51 枚进不了表。
//    装机那一路扫 `<slug>/index.mjs` 是认扁平形状的（node-package-host.ts:156），两条口对同一件事给了不同答案。）
const workflowModules = import.meta.glob('./\x2a/nodes/\x2a/index.ts', { eager: true })
const flatModules = import.meta.glob('./*/index.ts', { eager: true })

/** glob 键 `./<包>/nodes/<节点>/index.ts` → 装载器约定键 `./<节点>/index.ts` */
const packageModules: Record<string, unknown> = {}
for (const [key, mod] of Object.entries(workflowModules)) {
  const parts = key.split('/')
  const nodeSlug = parts[3]
  if (nodeSlug) packageModules[`./${nodeSlug}/index.ts`] = mod
}
for (const [key, mod] of Object.entries(flatModules)) packageModules[key] = mod

adoptBundledPackages(packageModules)

export { packageModules }
