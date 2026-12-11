/* sys-dist-bump.ts —— 发布版本自动 +1：package.json 版本 ≤ 上次发布（out/latest.yml 记录）时 patch+1 写回；--keep-version 跳过自增；首次构建（无 latest.yml）不动 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const keep = process.argv.includes('--keep-version')
const pkgPath = path.join(ROOT, 'package.json')
const raw = fs.readFileSync(pkgPath, 'utf8')
const version = String((JSON.parse(raw) as { version?: string }).version || '')
if (!/^\d+\.\d+\.\d+$/.test(version)) { console.log(`[dist-bump] package.json 版本号不是 x.y.z：${version}，跳过自增`); process.exit(0) }
if (keep) { console.log(`[dist-bump] --keep-version：保持 ${version}`); process.exit(0) }
let prev = ''
try { prev = /^version:\s*([\d.]+)\s*$/m.exec(fs.readFileSync(path.join(ROOT, 'out', 'latest.yml'), 'utf8'))?.[1] || '' } catch {}
if (!prev) { console.log(`[dist-bump] 没有上次发布记录（out/latest.yml 缺失），保持 ${version}`); process.exit(0) }
const cmp = (a: string, b: string): number => { const pa = a.split('.').map(Number), pb = b.split('.').map(Number); for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0) } return 0 }
if (cmp(version, prev) > 0) { console.log(`[dist-bump] ${version} 已新于上次发布 ${prev}，保持不动`); process.exit(0) }
const [maj, min, pat] = version.split('.').map(Number)
const next = `${maj}.${min}.${pat + 1}`
const updated = raw.replace(/"version"\s*:\s*"\d+\.\d+\.\d+"/, `"version": "${next}"`)
if (updated === raw) { console.error('[dist-bump] 写回失败：package.json 里找不到 version 字段'); process.exit(1) }
fs.writeFileSync(pkgPath, updated)
console.log(`[dist-bump] 版本自动 +1：${version} → ${next}（上次发布 ${prev}）`)
