/**
 * adapters/server/comfy-runtime.ts —— routes-wq.ts 对 comfy-runtime 的**唯一消费是 killTree**。
 * 原版那片 686 行拖着一整条 ComfyUI 依赖链（proxy / models / python），装进包不值当；
 * killTree 的唯一实现住在 lib/kill-tree.ts（T-519 收编版），这里只做转出口。
 */
export { killProcessTree as killTree } from "./lib/kill-tree.js";
