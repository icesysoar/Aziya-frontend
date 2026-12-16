/* sys-git-spawn-safe.ts —— git 子进程的安全封装（dev-tmp-gc.ts 的依赖）。
 * 纪律：git 答不出来就抛错停手，绝不把「测不到」当成「安全」继续删文件。 */
import { spawnSync } from 'node:child_process'

export interface GitResult {
  code: number | null
  out: string
  err: string
  spawnErr?: string
}

/** git 执行结果（不抛错，供调用方按退出码分档）。 */
export function gitSpawnSync(args: string[], opts: { cwd?: string } = {}): GitResult {
  const r = spawnSync('git', args, { cwd: opts.cwd, encoding: 'utf8', windowsHide: true })
  return {
    code: r.status,
    out: typeof r.stdout === 'string' ? r.stdout : '',
    err: typeof r.stderr === 'string' ? r.stderr : '',
    spawnErr: r.error ? String(r.error.message) : undefined,
  }
}

/** git 执行成功才返回输出，失败抛错。 */
export function gitCaptureSafe(args: string[], opts: { cwd?: string } = {}): { out: string; err: string } {
  const r = gitSpawnSync(args, opts)
  if (r.code !== 0) throw new Error(`git ${args.join(' ')} 失败（exit=${r.code}）：${r.err || r.spawnErr || '无输出'}`)
  return { out: r.out, err: r.err }
}

/** 无输出版本：git 成功返回 stdout，失败抛错。 */
export function gitRunSafe(args: string[], opts: { cwd?: string } = {}): string {
  return gitCaptureSafe(args, opts).out
}

/** check-ignore 的退出码只能折成三档：0=被忽略、1=没被忽略、其他=测不出来。 */
export function classifyIgnoreExit(code: number | null): 'ignored' | 'not-ignored' | 'unmeasurable' {
  if (code === 0) return 'ignored'
  if (code === 1) return 'not-ignored'
  return 'unmeasurable'
}

/** git 不可测量的致命错误——调用方据此停手，不继续删。 */
export class GitUnmeasurable extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'GitUnmeasurable'
  }
}

/** 从退出码推出审计入口的进程退出码。 */
export function exitCodeOfAudit(main: () => void | number, label: string, argv: string[]): number {
  try {
    const r = main()
    return typeof r === 'number' ? r : 0
  } catch (e) {
    console.error(`[${label}] 审计失败：`, e instanceof Error ? e.message : String(e))
    return 1
  }
}
