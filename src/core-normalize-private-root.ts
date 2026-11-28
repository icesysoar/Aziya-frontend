/**
 * normalize-private-root.ts —— 把隐私根**根上的散文件**收进对应文件夹（）。
 * 与 migrate-user-home 那一支同型但方向不同：那支是「只补不搬」（怕洗掉用户改过的），
 * 这一支是**同一份文件换格子** ⇒ 真搬（rename）。三条边界：
 * ① 目标已存在 ⇒ 不覆盖，把根上那份挪进 `settings/backup/` 留档；② 一个文件都不删；
 * ③ 「我的」那几枚旧落点只有在新家已经有 profile 时才搬 —— 否则它们是 migrate-user-home 的**源**，
 *    搬走等于替用户把没迁完的数据藏起来。名单外的散文件只点名、不代改。
 */
import fs from 'node:fs'
import path from 'node:path'
import { COMFY_LAUNCH_LOG, DATA_ROOT, PRIVATE_ROOT, USER_HOME, USER_PROFILE_FILE, settingsFile } from './core-runtime-data.ts'
import { LEGACY_DIR, SETTINGS_BASENAMES, SETTINGS_DIR } from './core-user-layout.ts'
export interface RootNormalize {
  /** 换格子成功的文件名 */
  moved: string[]
  /** 目标已存在 ⇒ 挪进 backup/ 留档的文件名 */
  archived: string[]
  /** 根上剩下不认识的散文件（只点名，不动手） */
  unknown: string[]
}

const day = () => new Date().toISOString().slice(0, 10).replace(/-/g, '')

/** 挪进 toDir；那个名字已被占就加日期，还占就加序号 —— 永不覆盖，也永不静默失败 */
function relocate(from: string, toDir: string, keep: string): string | null {
  try {
    fs.mkdirSync(toDir, { recursive: true })
    let to = path.join(toDir, keep)
    for (let i = 0; fs.existsSync(to); i++) to = path.join(toDir, i === 0 ? `${keep}.from-root-${day()}` : `${keep}.from-root-${day()}-${i}`)
    fs.renameSync(from, to)
    return to
  } catch { return null }
}

function relocateInto(from: string, to: string, backupDir: string, out: RootNormalize): void {
  if (!fs.existsSync(from)) return
  const keep = path.basename(from)
  // 走没走 backup 由"目标在不在"决定，不由落点目录决定 —— 那一格与目标同格时（agents/me/legacy）会认错
  const clash = fs.existsSync(to)
  const at = relocate(from, clash ? backupDir : path.dirname(to), keep)
  if (!at) return
  ;(clash ? out.archived : out.moved).push(keep)
}

/** 根上那 13 枚配置 → `settings/`；启动日志 → 与后端日志同格；「我的」旧落点 → `agents/me/legacy/` */
export function normalizePrivateRoot(): RootNormalize {
  const out: RootNormalize = { moved: [], archived: [], unknown: [] }
  const settingsBackup = path.join(PRIVATE_ROOT, SETTINGS_DIR, 'backup')
  for (const name of SETTINGS_BASENAMES) {
    relocateInto(path.join(PRIVATE_ROOT, name), settingsFile(PRIVATE_ROOT, name), settingsBackup, out)
  }
  const logsBackup = path.join(DATA_ROOT, 'logs', 'backup')
  relocateInto(path.join(PRIVATE_ROOT, 'comfy-launch.log'), COMFY_LAUNCH_LOG, logsBackup, out)

  const meLegacy = path.join(USER_HOME, LEGACY_DIR)
  if (fs.existsSync(USER_PROFILE_FILE)) {
    try {
      for (const f of fs.readdirSync(PRIVATE_ROOT)) {
        if (!fs.statSync(path.join(PRIVATE_ROOT, f)).isFile()) continue
        if (!/^user-(profile|memory)\.json/.test(f)) continue
        relocateInto(path.join(PRIVATE_ROOT, f), path.join(meLegacy, f), meLegacy, out)
      }
    } catch { /* 读不到就当没有 */ }
  }
  try {
    out.unknown = fs.readdirSync(PRIVATE_ROOT).filter((f) => {
      try { return fs.statSync(path.join(PRIVATE_ROOT, f)).isFile() } catch { return false }
    })
  } catch { /* 读不到根目录就报空，不拿失败冒充"已经干净" */ }
  return out
}
