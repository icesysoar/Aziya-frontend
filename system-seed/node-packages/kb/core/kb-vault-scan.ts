'use strict'
/**
 * kb-vault-scan.ts — 「这一枚仓库盘上现在有什么」的扫描 + 它那一份 5 秒缓存（唯一定义处）。
 * ============================================================================
 * 为什么从 `kb-vault-read.ts` 里搬出来：机器面 `knowledge-runtime.runKbSource` 也要读外部库，
 * 而 `kb-vault-read.ts` 反过来 import 本模块的打分函数（`scoreKbLiteral`）—— 直接引过去就是一个
 * ESM 环。搬成叶子之后两侧共读同一份扫描与同一份缓存，`kb-vault-read.ts` 按原名字再导出一次，
 * 老消费者的 import 路径一字不变（`revealOnDisk` 那一族同先例）；这一维仍然只有一处定义
 * （宪法 §0 硬规则 2）。
 *
 * 边界：只读盘、不写盘。写完之后要作废缓存请叫 `dropVaultScanCache`，否则改完看不见。
 */
import fs from 'node:fs'
import pathMod from 'node:path'
import { VAULT_SCAN_CAP, type KbVault } from './kb-vaults.ts'
import { scanKbVaultDir, dropKbAssetCache, kbRelFolder, type KbDocLike } from './kb-knowledge-store.ts'
// 一次列多少篇就停：这不是"参照物的限制"（它没有），是我们给单次扫描设的预算。
// 真实库里 3000 太容易撞（某台样本库已经 1737 篇），撞到之后屏上只是"少了几篇"而没人说 ——
// 所以这条既放宽到 10000，也把 `truncated` 与 `cap` 一起交回，让界面说得出"只列了前多少篇"。
// 扫描上限与「管理仓库」那一屏数篇数用的是**同一枚**（判据住 kb-vaults.ts 一处）
const TTL_MS = 5000
const scanCache = new Map<string, { at: number; docs: KbDocLike[]; truncated: boolean }>()

/** 清掉某一库（或全部）的扫描缓存：写路径接上之后，任何一次改动都要叫这一声，否则改完看不见 */
export function dropVaultScanCache(dir?: string): void {
  if (dir) { scanCache.delete(dir); dropKbAssetCache(dir) }
  // 附件那份名单一起作废：改完盘（新建/改名/删掉一张图）屏上却还列着旧的，
  // 与文档那侧"改完看不见"是同一种坏
  else { scanCache.clear(); dropKbAssetCache() }
}

/** 交回这一库能读的那批文档 + 是不是只读了上限就停（truncated 必须说出来，不能数不完当作没有） */
export function vaultDocs(vault: KbVault, fresh = false): { docs: KbDocLike[]; truncated: boolean } {
  const hit = scanCache.get(vault.path)
  if (!fresh && hit && Date.now() - hit.at < TTL_MS) return { docs: hit.docs, truncated: hit.truncated }
  const r = scanKbVaultDir(vault.path, VAULT_SCAN_CAP)
  scanCache.set(vault.path, { at: Date.now(), docs: r.docs, truncated: r.truncated })
  return r
}

/**
 * **定点找**：按档名在这一库里找出所有同名档（只走目录项，**不碰任何正文**）。
 * 为什么不用 `vaultDocs`：那一趟每篇都要 `readFileSync` + 切一遍 YAML 头（外部库动辄几千篇），
 * 而「打开一篇」只需要知道这一篇住在哪 —— 找路径是 `readdir` 的活，解析是 `readFile` 的活。
 * 遍历顺序与 `scanDir` **逐字同款**（先序深度优先 + readdir 顺序）：同名跨目录时，
 * 「没给目录 ⇒ 取第一篇」的那条老行为落在**同一篇**上，不因换了实现而漂。
 * 返回的 `folder` 是库根内的相对路径（`/` 分隔，与文档那一份 `folder` 同一口径）。
 */
export function findVaultFilesByName(root: string, filename: string): Array<{ folder: string; file: string }> {
  const out: Array<{ folder: string; file: string }> = []
  if (!filename) return out
  const walk = (dir: string): void => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue
      const p = pathMod.join(dir, e.name)
      if (e.isDirectory()) { walk(p); continue }
      if (!e.isFile() || e.name !== filename) continue
      out.push({ folder: kbRelFolder(root, dir), file: p })
    }
  }
  if (fs.existsSync(root)) walk(root)
  return out
}
