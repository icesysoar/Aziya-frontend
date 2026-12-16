// shell-review-checks.ts —— 壳自审判据纯函数（源码真相源），后端与测试共读，避免判据只在 bundle 漂移
// 无 Node 内置依赖：字符串进来，判定出去

/** 从 AGENTS.md 文本实读「N 条 `shell_*` 命令」声明数；读不到返回 null（跳过，不判红）。 */
export function declaredCommandCount(agentsMd: string): number | null {
  const m = agentsMd.match(/(\d+)\s*条\s*`?shell_\*?`?\s*(?:自动化)?命令/)
  return m ? Number(m[1]) : null
}

/** 从 PACKAGE-CONTRACT.md 文本只认首屏「契约版本：contract-N」声明行；正文 contract-N 不参与。 */
export function declaredContractVersion(doc: string): number | null {
  const m = doc.match(/契约版本[：:]\s*`?contract-(\d+)`?/m)
  return m ? Number(m[1]) : null
}

export interface ReviewCheck { name: string; ok: boolean; detail: string }

/** 命令数真闸：声明数来自 AGENTS.md 实读，真表数来自 SHELL_AUTOMATION_TOOLS.length。
 *  不接受前端传的 commandsCount/actualCount——那是自比较假闸（两个都填真表长度，永远相等）。 */
export function commandCountCheck(declared: number | null, actual: number): ReviewCheck {
  if (declared == null) {
    return { name: 'AGENTS 命令数=真表', ok: true, detail: 'AGENTS.md 无「N 条 shell_* 命令」声明，跳过（不冒充通过）' }
  }
  const ok = declared === actual
  return {
    name: 'AGENTS 命令数=真表',
    ok,
    detail: `AGENTS.md 声明 ${declared} 条 vs 真表 ${actual} 条${ok ? '' : ' —— 改命令表必须同步 AGENTS.md 条数'}`,
  }
}
