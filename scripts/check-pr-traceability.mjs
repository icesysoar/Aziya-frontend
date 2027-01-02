#!/usr/bin/env node
/* check-pr-traceability.mjs — PR 流程追溯闸 CLI（issue #34，CLAUDE.md §4.2.1 机器收口）。
   规则：master 与 PR 分支上的每个提交必须可追溯——
     - 挂卡号：标题含 ASCII (#N)（squash 合并与流水线提交）
     - 发版：release: vX.Y.Z（scripts/release/release.mjs 固定 bump）
     - 同步：merge: ... / Merge branch ...（§4.3 允许的 git merge origin/master）
   范围解析：
     - PR 构建（CI 注入 GITHUB_BASE_REF）：origin/<base>..HEAD，只查本 PR 的提交
     - master 构建 / 本地：--since=<ISO>（默认闸上线时刻 2027-01-02T15:46:00Z，历史存量豁免）
   退出码：0 全部可追溯；1 有违例（逐条列出）。 */

import { execFileSync } from 'node:child_process'

const GATE_SINCE_DEFAULT = '2027-01-02T15:46:00Z'

function parseArgs(argv) {
  const out = { since: GATE_SINCE_DEFAULT, range: null }
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i]
    if (a === '--since') out.since = argv[++i]
    else if (a.startsWith('--since=')) out.since = a.slice('--since='.length)
    else if (a === '--range') out.range = argv[++i]
    else if (a.startsWith('--range=')) out.range = a.slice('--range='.length)
  }
  return out
}

/** 读提交标题（%s）与短哈希（%h），跳过 merge commit 本体（同步合并类别看的是改写标题，非 git merge commit 对象） */
function collectSubjects(range) {
  const raw = execFileSync('git', ['log', '--no-merges', '--format=%h%x09%s', range], {
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
  return raw
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => {
      const [hash, ...rest] = l.split('\t')
      return { hash, subject: rest.join('\t') }
    })
}

async function main() {
  const { classifyCommitSubject, violationSubjects } = await import(
    new URL('../src/core-pr-trace.ts', import.meta.url)
  )
  const args = parseArgs(process.argv)

  const baseRef = process.env.GITHUB_BASE_REF
  const range = args.range || (baseRef ? `origin/${baseRef}..HEAD` : `--since=${args.since}`)
  const scope = baseRef ? `PR(${baseRef}..HEAD)` : `master(--since=${args.since})`

  let commits
  try {
    commits = collectSubjects(range)
  } catch (err) {
    console.error(`[pr-trace] 无法读取提交范围 ${range}：${err.message}`)
    process.exit(1)
  }

  const bad = commits.filter((c) => classifyCommitSubject(c.subject) === 'violation')
  console.log(`[pr-trace] 范围=${scope} 提交数=${commits.length}`)
  if (bad.length === 0) {
    console.log('[pr-trace] PASS：全部提交可追溯（挂卡号 / 发版 / 分支同步）')
    return
  }
  console.error(`[pr-trace] FAIL：${bad.length} 个提交绕过 Issue→PR 流程，不可追溯：`)
  for (const c of bad) console.error(`  ${c.hash} ${c.subject}`)
  console.error('按 CLAUDE.md §4.2.1：改代码必须先立卡（ai-ready）→ claim → PR。直推不留痕 = 违例。')
  process.exit(1)
}

main()
