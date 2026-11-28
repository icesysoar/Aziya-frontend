/**
 * mock/sqlite-runtime.ts — `node:sqlite` 的**唯一加载口**（运行时 require，不用 import）
 * ============================================================================
 * 为什么不能写成 `import { DatabaseSync } from 'node:sqlite'`（2026-09-30 实测，工具链缺陷）：
 *   vite-node 的 `normalizeRequestId()`（`vite-node/dist/utils.mjs:56`）**无条件**把说明符开头的
 *   `node:` 剥掉，而同一文件第 35 行的 `prefixedBuiltins` 例外名单只写了 `node:test`
 *   （vitest 自己那份副本已补上 `node:sqlite`，vite-node 这份没有）⇒ 请求被改写成裸名 `sqlite`
 *   ⇒ vite 报 `Failed to load url sqlite (resolved id: sqlite)`。
 * 后果不是一条用例红：整个 `wq-platform` 模块（提交前闸 = 不可逆的外部提交）在测试里
 * **一行都跑不到**（9 例里 8 例收集期就炸）。
 *
 * 走 `createRequire` 则完全绕开说明符改写那一层：`node:module` 的裸名 `module` 是合法内建，
 * 外置交给 Node 自己的解析器。两个消费者（`routes-wq-db.ts` / `wq-platform.ts`）共读本模块 ——
 * 各写一次 require 就是同一事实的第二份定义（§0 硬规则 2）。
 *
 * 运行期零成本：TypeScript 的 `import type` 会被擦除，所以本模块只依赖 `node:module` 一个内建。
 */
import { createRequire } from 'node:module'
const nodeRequire = createRequire(import.meta.url)

/** 取 sqlite 模块（`DatabaseSync` 等）。调用点**不要在别处再 require 一次**。 */
export function sqliteModule(): typeof import('node:sqlite') {
  return nodeRequire('node:sqlite') as typeof import('node:sqlite')
}
