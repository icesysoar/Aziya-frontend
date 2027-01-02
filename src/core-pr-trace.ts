/* core-pr-trace.ts — PR 流程追溯闸的提交分类纯函数（issue #34）。
   把 CLAUDE.md §4.2.1「进度只在 GitHub 留痕 / 一卡一分支一 PR」从文字变成机器收口：
   master 与 PR 分支上的每个提交必须能追溯到一张卡（(#N)）或白名单类别，否则判违例。
   CLI 宿主见 scripts/check-pr-traceability.mjs。 */

/** 提交追溯类别 */
export type TraceKind =
  | 'pr' // squash 合并/流水线提交：标题可追溯到卡号 (#N)
  | 'release' // 发版脚本固定 bump：release: vX.Y.Z
  | 'sync' // §4.3 分支同步合并：git merge origin/master（允许改写标题为 merge: ...）
  | 'violation' // 其余：绕过流程直推，不可追溯

/** ASCII 卡号引用：squash 合并标题约定为「<标题> (#N)」，(#N) 允许出现在标题任意位置以兼容「同步（#30-#33）」等写法 */
const PR_REF_RE = /\(#\d+\)/

/** 发版脚本固定提交（scripts/release/release.mjs 自动 bump） */
const RELEASE_RE = /^release:\s*v?\d/

/** 分支同步合并：AGENTS.md「Sync with git merge origin/master（never rebase）」的产物 */
const SYNC_RE = /^(merge:|Merge )/

/** 对单条提交标题做追溯分类 */
export function classifyCommitSubject(subject: string): TraceKind {
  const s = subject.trim()
  if (PR_REF_RE.test(s)) return 'pr'
  if (RELEASE_RE.test(s)) return 'release'
  if (SYNC_RE.test(s)) return 'sync'
  return 'violation'
}

/** 批量分类：返回违例提交的标题列表（保持入参顺序） */
export function violationSubjects(commits: ReadonlyArray<{ subject: string }>): string[] {
  return commits
    .filter((c) => classifyCommitSubject(c.subject) === 'violation')
    .map((c) => c.subject)
}
