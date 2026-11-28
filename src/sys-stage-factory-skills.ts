/**
 * src/scripts/stage-factory-skills.ts —— 把技能**整包镜像进出厂格**（2026-11-11 用户裁定「全带，除 _external」）
 * ============================================================================
 * 为什么要有这一支：出厂包那格 `system-seed/skills/` 从立项起就是空的（只放一份 README），
 * 那是 11-08 技能根换到 `data/skills` **之前**的旧裁定。装机包此后一直不带任何技能 —— 用户装完
 * 打开技能面板只剩一份说明书。2026-11-11 用户裁定改为全带：`data/skills`（唯一编辑源）里
 * 每一枚真技能都随包出厂，`_external` 与运行残骸（`isSkillJunk` 同一把尺）不带。
 *
 * 三条边界：
 *  ① **镜像不是 overlay**：备料格是仓库里的派生件，源里删了的那份备料也删 —— 与运行时部署根
 *     「只加不删」那条铁律是两回事（部署根是用户的数据，这里是我们自己的出厂快照）；
 *  ② 只认「含 `SKILL.md` 的顶层目录」，顺手跳过嵌套 `.git` 子树与 `isSkillJunk` 点名的残骸
 *     （`__pycache__` / `fields_*.json` / 下划线探针…）；
 *  ②-bis **自带 `.git` 的顶层目录不随包走**（soara-rule-power 这一族）：那是独立嵌套小仓，
 *     外层 .gitignore 刻意不收 —— 隔离树出包（git archive）里根本没有它，镜像若把它带上，
 *     「主树备料」与「隔离树备料」就会出现两份不同的出厂格（2026-11-11 实测踩到）。规则一致：
 *     出厂只带外层仓真跟踪的东西。
 *  ③ 备料格根上那份 `README.md` 不参与镜像 —— 它写的是「出厂这份怎么用」，不是编辑源那份的复述。
 *
 * 用法：node src/scripts/stage-factory-skills.ts（默认 dry-run）/ --write / --check
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isSkillJunk } from '../node-packages/skill/core/skill-store.ts'
const root = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const SRC = path.join(root, 'data', 'skills')
const DST = path.join(root, 'system-seed', 'skills')
/** 备料格根上不参与镜像的那一格：出厂说明书，别被编辑源的 README 顶掉。 */
const KEEP_IN_DST = new Set(['README.md'])

interface FileRow { rel: string, src: string, bytes: number }
interface MirrorPlan { copy: FileRow[], remove: string[], skills: string[] }

function listBundle(dir: string): Map<string, number> {
  const out = new Map<string, number>()
  const walk = (d: string, rel: string) => {
    let ents: fs.Dirent[]
    try { ents = fs.readdirSync(d, { withFileTypes: true }) } catch { return }
    for (const e of ents) {
      const childRel = rel ? `${rel}/${e.name}` : e.name
      if (isSkillJunk(childRel)) continue
      if (e.name === '.git') continue
      const p = path.join(d, e.name)
      if (e.isDirectory()) { walk(p, childRel); continue }
      let bytes = 0
      try { bytes = fs.statSync(p).size } catch { continue }
      out.set(childRel, bytes)
    }
  }
  walk(dir, '')
  return out
}

function plan(): MirrorPlan {
  const skills: string[] = []
  let ents: fs.Dirent[] = []
  try { ents = fs.readdirSync(SRC, { withFileTypes: true }) } catch { /* 没有编辑源就空手回 */ }
  for (const e of ents) {
    if (!e.isDirectory()) continue
    if (isSkillJunk(e.name)) continue
    // 独立嵌套 git 仓（顶层有自己的 .git）不随包走：外层仓不跟踪它，隔离树出包时它也不在树里
    if (fs.existsSync(path.join(SRC, e.name, '.git'))) continue
    if (fs.existsSync(path.join(SRC, e.name, 'SKILL.md'))) skills.push(e.name)
  }
  skills.sort()
  const copy: FileRow[] = []
  const srcFiles = new Map<string, number>()
  for (const s of skills) {
    for (const [rel, bytes] of listBundle(path.join(SRC, s))) {
      const full = `${s}/${rel}`
      srcFiles.set(full, bytes)
      copy.push({ rel: full, src: path.join(SRC, s, rel), bytes })
    }
  }
  const dstFiles = fs.existsSync(DST) ? listBundle(DST) : new Map<string, number>()
  const remove: string[] = []
  for (const rel of dstFiles.keys()) {
    if (KEEP_IN_DST.has(rel.split('/')[0]) && !rel.includes('/')) continue
    if (!srcFiles.has(rel)) remove.push(rel)
  }
  remove.sort()
  return { copy, remove, skills }
}

function main(argv: string[]): number {
  const p = plan()
  const heads = `出厂技能 ${p.skills.length} 枚 / 拷 ${p.copy.length} 件 / 清 ${p.remove.length} 件`
  if (argv.includes('--check')) {
    if (!fs.existsSync(SRC)) { console.error('CHECK=RED 编辑源 data/skills 读不到 ⇒ 先确认这一棵树是完整的'); return 1 }
    const staleCopy = p.copy.filter((f) => {
      const dst = path.join(DST, ...f.rel.split('/'))
      return !fs.existsSync(dst) || fs.statSync(dst).size !== f.bytes
    })
    if (staleCopy.length || p.remove.length) {
      console.error(`CHECK=RED 出厂技能备料与编辑源不同步：缺/旧 ${staleCopy.length} 件（首例 ${staleCopy[0]?.rel ?? ''}）、残 ${p.remove.length} 件（首例 ${p.remove[0] ?? ''}）⇒ 跑 --write`)
      return 1
    }
    console.log(`CHECK=OK system-seed/skills ${heads}`)
    return 0
  }
  console.log(`DRY-RUN 读数：${heads}`)
  console.log(`  ${p.skills.join(', ')}`)
  if (p.remove.length) console.log(`  将清除（源里已没有）：${p.remove.slice(0, 6).join(', ')}${p.remove.length > 6 ? ` … 共 ${p.remove.length}` : ''}`)
  if (!argv.includes('--write')) {
    console.log('  --write 才落盘（镜像语义：源里删了的备料也删，README.md 那一格不动）')
    return 0
  }
  if (!fs.existsSync(DST)) fs.mkdirSync(DST, { recursive: true })
  let wrote = 0
  for (const f of p.copy) {
    const dst = path.join(DST, ...f.rel.split('/'))
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    fs.copyFileSync(f.src, dst)
    wrote++
  }
  for (const rel of [...p.remove].sort((a, b) => b.length - a.length)) {
    const dst = path.join(DST, ...rel.split('/'))
    try { fs.rmSync(dst, { force: true }) } catch { /* 清不掉就留在 --check 里报 */ }
  }
  // 清完把空目录也收掉（镜像语义的一部分；README 那格永远在）
  const prune = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      if (e.isDirectory()) { prune(path.join(d, e.name)) }
    }
    const leftovers = fs.readdirSync(d).filter((n) => !(n === 'README.md' && path.resolve(d) === path.resolve(DST)))
    if (!leftovers.length && path.resolve(d) !== path.resolve(DST)) fs.rmSync(d, { recursive: true, force: true })
  }
  prune(DST)
  const after = plan()
  console.log(`WROTE=1 ${heads} · 实写 ${wrote} 件${after.remove.length ? ` · ⚠ 清后仍残 ${after.remove.length} 件（--check 会拦）` : ''}`)
  return after.remove.length ? 1 : 0
}

process.exit(main(process.argv.slice(2)))
