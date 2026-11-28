/**
 * seed-repo-tasks.ts —— 新克隆那台机器上的「账从哪儿来」（的连带）。
 * 根翻到 `~\.aziya` 之后，应用读的板账是隐私根那一格，而**入库的那一份**（AGENTS.md §6 说的
 * 「唯一进 git 的任务记录」）留在仓库 `ledger/board.md` —— 不接这一手，新克隆点开对账是空的。
 * 三条边界与 migrate-user-home 同型：① 目标已有 ⇒ 整步跳过（绝不覆盖本机已经写下的账）；
 * ② 源一个字节不动；③ 打包态 PROJECT_ROOT 在 app.asar 里，那份本来就不在场 ⇒ 安静跳过。
 */
import fs from 'node:fs'
import path from 'node:path'
import { PROJECT_ROOT, TASK_LEDGER_FILE } from './core-runtime-data.ts'
export interface RepoTasksSeed {
  copied: boolean
  /** 只有「该补而没补成」才写这里；两种正当跳过（源不在场 / 目标已有）留空串 */
  error: string
}

/** 仓库那份入库账本的落点（**版本兜底落点**，按名字写死 —— 常量已经指新家，从这里推不出"从哪儿搬来"） */
export function repoLedgerFile(): string {
  return path.join(PROJECT_ROOT, 'ledger', 'board.md')
}

export function seedRepoTasks(ledgerFile = TASK_LEDGER_FILE, srcFile = repoLedgerFile()): RepoTasksSeed {
  if (!fs.existsSync(srcFile)) return { copied: false, error: '' }
  if (fs.existsSync(ledgerFile)) return { copied: false, error: '' }
  try {
    fs.mkdirSync(path.dirname(ledgerFile), { recursive: true })
    fs.copyFileSync(srcFile, ledgerFile)
    return { copied: true, error: '' }
  } catch (e) {
    return { copied: false, error: (e as Error).message }
  }
}
