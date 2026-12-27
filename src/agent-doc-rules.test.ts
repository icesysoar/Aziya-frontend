/* agent-doc-rules.test.ts — 把 CLAUDE.md §4.1（端口裁定）与文档纪律从「文字」变成「代码闸」。
   三组断言：a) 端口唯一真相源（33366 白名单 + 全 src 禁 8100/8101）；b) 幽灵命令（md 里
   npm run <name> 必须存在于 package.json scripts）；c) shell 命令数防漂（AGENTS.md 声明数 = 真表数）。 */
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { SHELL_AUTOMATION_TOOLS } from './shell-automation-contract.ts'
import { declaredCommandCount } from './shell-review-checks.ts'

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SRC_DIR, '..')

function readRel(rel: string): string {
  return readFileSync(path.join(REPO_ROOT, rel), 'utf8')
}

/* ── a) 端口唯一真相源 ───────────────────────────────────────────── */

/* 本文件是闸的宿主，自身含端口数字面量，扫描时排除自己（否则永远自红） */
const SELF_REL = 'src/agent-doc-rules.test.ts'

/** 允许出现 33366 的文件白名单（CLAUDE.md §4.1：唯一真源 server.port + 开发态入口） */
const PORT_33366_WHITELIST = new Set([
  'vite.config.ts',
  'src/dev-url.ts',
  'src/core-connection-config.ts',
  'src/dev-shell.ts',
  'src/sys-server.ts',
])

/** 递归收集 src/ 下文本源码文件（跳过二进制素材与 node_modules） */
function collectSrcFiles(): string[] {
  const out: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules') continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(ts|tsx|vue|js|mjs|cjs|css|html|json|md)$/.test(entry.name)) out.push(full)
    }
  }
  walk(SRC_DIR)
  return out
}

describe('端口唯一真相源（CLAUDE.md §4.1，2026-11-29 用户裁定）', () => {
  it('33366 只允许出现在白名单文件里', () => {
    const offenders: string[] = []
    for (const file of collectSrcFiles()) {
      const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/')
      if (rel === SELF_REL || PORT_33366_WHITELIST.has(rel)) continue
      if (/\b33366\b/.test(readFileSync(file, 'utf8'))) offenders.push(rel)
    }
    expect(offenders, `以下文件出现 33366，但不在白名单：${offenders.join(', ')}`).toEqual([])
  })

  it('白名单文件自身必须仍然承载 33366（防止搬空后白名单变成掩护）', () => {
    for (const rel of ['vite.config.ts', 'src/dev-url.ts', 'src/core-connection-config.ts']) {
      expect(readRel(rel), `${rel} 不再包含 33366 —— 端口真源漂移`).toMatch(/\b33366\b/)
    }
  })

  it('全 src/ 禁止把 8100/8101 当端口用（该段归 D:\\NInfer，串端口是真实事故）', () => {
    const offenders: string[] = []
    for (const file of collectSrcFiles()) {
      const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/')
      if (rel === SELF_REL) continue
      const text = readFileSync(file, 'utf8')
      // 只匹配独立数字（前后非数字/小数点），避开几何数据 0.8101；
      // 注释/文档里叙述「8100/8101 整段归 NInfer」这类禁令本身是合法引用，放行；
      // 真事故形态是代码/URL 里把这两个号当端口用（:8100、localhost:8100、port 8100 等）。
      const portUse = /(?::\/\/[^\s'"`]*|(?<![\w.])localhost:|127\.0\.0\.1:|port["'\s:=]+)\s*810[01]\b/.test(text)
      if (portUse) offenders.push(rel)
    }
    expect(offenders, `以下文件把 8100/8101 当端口使用：${offenders.join(', ')}`).toEqual([])
  })
})

/* ── b) 幽灵命令闸：md 文档里的 npm run <name> 必须真实存在 ─────────── */

const DOC_FILES = [
  'CLAUDE.md',
  'CONTRIBUTING.md',
  'README.md',
  '.github/PULL_REQUEST_TEMPLATE.md',
  'node-packages/AGENTS.md',
]

function collectCursorMd(): string[] {
  const base = path.join(REPO_ROOT, '.cursor')
  if (!existsSync(base)) return []
  const out: string[] = []
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (entry.name.endsWith('.md')) out.push(full)
    }
  }
  walk(base)
  return out
}

describe('幽灵命令闸：文档里的 npm run <name> 必须存在于 package.json scripts', () => {
  it('所有 md 引用的命令名都在 scripts 里（当前预期红：diff:node 等幽灵命令，等文档修复）', () => {
    const scripts = new Set(Object.keys(JSON.parse(readRel('package.json')).scripts ?? {}))
    const ghosts: string[] = []
    const docTargets = [
      ...DOC_FILES.filter((f) => existsSync(path.join(REPO_ROOT, f))).map((f) => path.join(REPO_ROOT, f)),
      ...collectCursorMd(),
    ]
    expect(docTargets.length, '一个待扫的 md 都没找到 —— 文档清单或路径坏了').toBeGreaterThan(0)
    for (const file of docTargets) {
      const text = readFileSync(file, 'utf8')
      for (const m of text.matchAll(/npm run ([a-zA-Z0-9:_-]+)/g)) {
        const name = m[1]
        if (!scripts.has(name)) {
          ghosts.push(`${path.relative(REPO_ROOT, file).replace(/\\/g, '/')}: ${name}`)
        }
      }
    }
    expect([...new Set(ghosts)], '以下 npm run 命令在 package.json scripts 中不存在').toEqual([])
  })
})

/* ── c) shell 命令数防漂：AGENTS.md 声明数 = 真表数 ─────────────────── */

describe('shell 命令数防漂（仿 shell-review-checks 的 declaredCount 模式）', () => {
  it('SHELL_AUTOMATION_TOOLS 非空且命令名唯一', () => {
    expect(SHELL_AUTOMATION_TOOLS.length).toBeGreaterThan(0)
    const names = SHELL_AUTOMATION_TOOLS.map((t) => t.name)
    expect(new Set(names).size, `命令名有重复：${names.filter((n, i) => names.indexOf(n) !== i).join(', ')}`).toBe(names.length)
  })

  it('node-packages/AGENTS.md 声明的命令条数与真表一致', () => {
    const agentsMd = readRel('node-packages/AGENTS.md')
    const declared = declaredCommandCount(agentsMd)
    expect(declared, 'AGENTS.md 缺少「N 条 shell_* 命令」声明行').not.toBeNull()
    expect(declared).toBe(SHELL_AUTOMATION_TOOLS.length)
  })
})