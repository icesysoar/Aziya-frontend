/**
 * adapters/types/node-capability.ts —— 宿主 `src/workflow-engine/node-capability.ts` 的**类型替身**。
 *
 * 只搬 `BoardCapability` 这一个接口的形状（逻辑层 `family-defs.ts` 用 `import type` 引它）。
 * 宿主那一份还带能力包注册表 / 注销钩子 / Logger —— 那些是壳的地盘，契约-2 R2 不许包碰，
 * 而 v2 的注册入口是 `ctx.registerNode(def)`，语义由壳自己管。
 *
 * 字段与宿主逐字对齐（多一个字段就少一个类型保障，少一个字段就多一处静默错位）。
 */
export {};
