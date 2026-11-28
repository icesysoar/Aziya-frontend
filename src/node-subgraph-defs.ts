/**
 * subgraph-defs.ts — 机器面读蓝图定义的**唯一**落点
 * ============================================================================
 * 为什么要单独一个文件：蓝图引用的内容不在页面文档里（它只带 `blueprintId`，见
 * `workflow-engine/blueprint-ref.ts` 的 ② 那条选择），所以任何"要把这张图跑起来"的路径
 * 都必须先把定义取进来 —— 浏览器那侧走 `loadBlueprintDefs()`（fetch），机器面这侧走这里
 * （读 `SUBGRAPHS_FILE`）。两侧共读的判据（认哪份、拆不拆壳）仍是 blueprint-ref 那一份。
 *
 * 直接读盘而不是复用 server.ts 那份内存：`persistSubgraphs()` 是同步写穿的，所以盘上恒
 * 不落后于内存；反过来若这里去拿内存那份，run-surface 就得被拖进 server 的闭包里，
 * 而它现在能被单测直调（那一串验证都靠这点）。
 *
 * 读不到就说读不到：坏 JSON 返回空表并出一行声（拿"没读到"冒充"没有蓝图"，
 * 表现就是引用节点静默变成空壳，而空壳与"这份蓝图被清空了"在界面上长得一样）。
 */
import * as fs from 'node:fs'
import * as pathMod from 'node:path'
import { SUBGRAPHS_FILE } from './core-runtime-data.ts'

/**
 * 蓝图定义 = 用户那份 ∪ 出厂那份（同 id 时用户的赢）。
 * 读不到就说读不到：坏 JSON 返回空表并出一行声（拿"没读到"冒充"没有蓝图"，
 * 表现就是引用节点静默变成空壳，而空壳与「这份蓝图被清空了」在界面上长得一样）。
 */
export function readBlueprintDefs(): Record<string, unknown> {
  const merged: Record<string, unknown> = {}
  let readAny = false
  const take = (p: string, 标签: string): boolean => {
    try {
      const j = JSON.parse(fs.readFileSync(p, 'utf-8')) as unknown
      if (!j || typeof j !== 'object' || Array.isArray(j)) return false
      for (const [k, v] of Object.entries(j)) if (!(k in merged)) merged[k] = v
      return true
    } catch (e: unknown) {
      const code = (e as { code?: string })?.code
      if (code !== 'ENOENT') console.warn(`[subgraph-defs] ${标签}读不出来（引用节点会按「没找到蓝图」说话）:`, String(e))
      return false
    }
  }
  if (take(SUBGRAPHS_FILE, '用户那份')) readAny = true
  if (!readAny && !fs.existsSync(SUBGRAPHS_FILE)) return {}
  return merged
}
