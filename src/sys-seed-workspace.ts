'use strict'
/**
 * seed-workspace.ts — 装机态「首启播种」（起，改成三根）。
 * 出厂件是**只读**的（`resources/…`），后端却按 AZIYA_DATA_ROOT / AZIYA_PRIVATE_ROOT 写用户盘，
 * 不播种 ⇒ 新机器上那几格是空的，界面点开像"功能没做"，而东西其实躺在只读那一份里。
 * 三条边界：① **只补少的**，目标同名的条目一个字节都不动（重跑幂等，用户改过的不会被洗回出厂版）；
 * ② `logs` / `tmp` 不搬 —— 那是造包那台机器的运行残骸，铺进新用户的工作区就是别人的历史；
 * ③ 三个用户根**无论如何都建出来**（哪怕出厂件缺了一格）：用户要往里放技能 / 工作流 / 节点包，
 * 根不存在就等于那一格功能没有入口。
 * 纯函数 + 真 fs，不 import electron ⇒ 能在 vitest 里对着临时目录真求值（先例 backend-launch-roots.test.ts）。
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { SETTINGS_DIR } from './core-user-layout.ts'
import { writeJsonAtomic } from './core-atomic-write.ts'
/** 出厂件里不铺给新工作区的两格：运行残骸，不是内容 */
export const SEED_SKIP = ['logs', 'tmp']

/** 工作流那一根的播种记账（与 `seedSystemRoots` / mock 侧 `seedRepoWorkflows` 共读同一份） */
export const SEED_WORKFLOWS_RECEIPT = 'seed-workflows-applied.json'

/** 出厂件指纹记账（-1105 根治「安装包与根目录不一致」）：每根一份 `<rootKey>: { <条目名>: <sha256> }`。
 *  记了账、用户没动过、出厂件更新了 ⇒ 自动刷新；用户动过 ⇒ 永不洗；没记过账 ⇒ 只认领与出厂逐字一致的。 */
export const SEED_FACTORY_FINGERPRINTS = 'seed-factory-fingerprints.json'

export interface SeedOptions {
  /**
   * 已播种记账文件（JSON: `{ applied: string[] }`）。记过名、目标却不在盘上 ⇒ 视为
   * 「用户自己删了」，这一步不再铺回来（与 routes-mcp 的 `seedAppliedIds` 同口径）。
   * 不传 = 老行为（只补少的，删了会复活）。
   */
  receiptFile?: string
  /** 出厂件指纹记账文件（`SEED_FACTORY_FINGERPRINTS`）。不传 = 关掉版本化刷新，行为与旧版逐字节一致。 */
  fingerprintsFile?: string
  /** 指纹记账里的根键（skills / workflows / node-packages），同一份文件各根各管各的 */
  fingerprintRoot?: string
}

export interface SeedResult {
  /** 本次真的铺下去的顶层条目名 */
  copied: string[]
  /** 本次**刷新**的条目名（出厂件更新 + 用户没动过 ⇒ 旧版换成新版；这是根治病灶那格） */
  refreshed: string[]
  /** 目标已存在 / 用户删过 ⇒ 一条字节没动的顶层条目名 */
  skipped: string[]
  /** 出厂件不在盘上（老包 / 备料漏了一步）⇒ true，调用方必须出声，不能当"已经铺好了" */
  missingSource: boolean
}

function readSeedReceipt(file: string): Set<string> {
  try {
    const o = JSON.parse(fs.readFileSync(file, 'utf-8')) as { applied?: unknown }
    return new Set(Array.isArray(o?.applied) ? o.applied.map(String) : [])
  } catch {
    return new Set()
  }
}

type FingerprintDoc = Record<string, Record<string, string>>

function readFingerprints(file: string): FingerprintDoc {
  try {
    const o = JSON.parse(fs.readFileSync(file, 'utf-8')) as unknown
    return o && typeof o === 'object' ? (o as FingerprintDoc) : {}
  } catch {
    return {}
  }
}

function writeFingerprints(file: string, doc: FingerprintDoc): void {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
    writeJsonAtomic(file, doc)
  } catch {
    /* 记账写不进去不该把播种本身判失败：最坏结果是下次多刷一次 */
  }
}

/** 内容指纹：目录按「排序后的相对路径 + 字节」链式哈希（同一棵树 ⇔ 同一指纹，与 mtime 无关） */
function hashTree(h: crypto.Hash, abs: string, rel: string): void {
  const st = fs.lstatSync(abs)
  if (st.isDirectory()) {
    for (const e of fs.readdirSync(abs, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      hashTree(h, path.join(abs, e.name), rel + '/' + e.name)
    }
    return
  }
  if (!st.isFile()) return
  h.update(rel + '\u0000')
  h.update(fs.readFileSync(abs))
  h.update('\u0001')
}

export function contentFingerprint(p: string): string {
  const h = crypto.createHash('sha256')
  hashTree(h, p, '')
  return h.digest('hex')
}

/** 把「NSIS 备份里的用户自制包」找回装机根（2026-11-05 第二次翻案：NSIS 回补整体废掉，
 *  备份只当保命网；找回这件事搬到启动侧用 TS 做，判据可测）。
 *  规则：备份里每枚带 index.mjs 的包 —— 装机根已有 ⇒ 不动（新出厂件或用户另一份）；
 *  名册（出厂件根）里有的 slug ⇒ 不找回（那是旧出厂包，播种已铺新版）；
 *  名册外 ⇒ 用户自制包，搬回装机根（默认不开，要面板上点开启）。备份本体永远不删。 */
export interface UpgradeBackupMerge {
  /** 名册外、但带**出厂打包器那份 manifest** 的形状 ⇒ 上一版已退役的出厂件：永不找回。
   *  这一档是本格病灶的名字：旧出厂包借"自制包"的名义住进装机根，装机态就永远追不上出厂件
   *  （用户 2026-11-06「那些旧的代码请不要留，不然打包成安装包时很容易出现各种旧版本的问题」）。 */
  skippedRetired: string[]
  /** 从备份找回的用户自制包 */
  restoredCustom: string[]
  /** 看过但没动的（根里已有 / 名册内的旧出厂包） */
  skipped: string[]
}

/**
 * 出厂打包器那份 manifest 的形状（唯一定义处对应 src/scripts/build-node-packages.ts 写盘那一行：
 * `{ slug, entry: 'index.mjs', format: 'esm', category, types, hostModules }`）。
 * 认这条而不是认 slug：`hostModules` 是**宿主页径清单**（`src/...` 那一族 + `vue`），
 * 手工丢进 node-packages 的自制包不会带着它 ⇒ 这条尺子既不误杀自制包，也不让退役出厂件借尸还魂。
 */
function looksLikeFactoryBundle(dir: string): boolean {
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as Record<string, unknown>
    if (m.entry !== 'index.mjs' || m.format !== 'esm') return false
    const hm = m.hostModules
    if (!Array.isArray(hm) || hm.length === 0) return false
    const strs = hm.filter((h) => typeof h === 'string') as string[]
    return strs.length === hm.length && strs.some((h) => h.startsWith('src/'))
  } catch {
    return false
  }
}

export function mergeUpgradeBackup(backupRoot: string, factoryPkgsRoot: string, pkgsRoot: string): UpgradeBackupMerge {
  const out: UpgradeBackupMerge = { restoredCustom: [], skipped: [], skippedRetired: [] }
  if (!backupRoot || !pkgsRoot || !fs.existsSync(backupRoot)) return out
  fs.mkdirSync(pkgsRoot, { recursive: true })
  for (const e of fs.readdirSync(backupRoot, { withFileTypes: true })) {
    if (!e.isDirectory()) continue
    if (!fs.existsSync(path.join(backupRoot, e.name, 'index.mjs'))) continue
    if (fs.existsSync(path.join(pkgsRoot, e.name, 'index.mjs'))) {
      out.skipped.push(e.name)
      continue
    }
    if (factoryPkgsRoot && fs.existsSync(path.join(factoryPkgsRoot, e.name))) {
      out.skipped.push(e.name)
      continue
    }
    if (looksLikeFactoryBundle(path.join(backupRoot, e.name))) {
      // 名册里没有它 = 这一版已退役；而它的 manifest 是出厂打包器写的那份形状 ⇒ 不是用户自制，是旧代码。
      // 从前这一支落在 restoredCustom 里（"名册外一律当自制"），于是每一版退役的出厂包都会在
      // 下一次重装时被备份根请回来，且再也清不掉（备份根只当保命网、本体永不删）。
      out.skippedRetired.push(e.name)
      continue
    }
    try {
      fs.cpSync(path.join(backupRoot, e.name), path.join(pkgsRoot, e.name), { recursive: true })
      out.restoredCustom.push(e.name)
    } catch {
      /* 找不回就算了：备份本体还在，下一轮再试 */
    }
  }
  return out
}

/** 把 `srcRoot` 的顶层条目铺到 `dstRoot`，只补少的 + 版本化刷新。两个根都给绝对路径；srcRoot 不存在 ⇒ 整步跳过并报缺源。 */
export function seedWorkspace(srcRoot: string, dstRoot: string, opts: SeedOptions = {}): SeedResult {
  const out: SeedResult = { copied: [], refreshed: [], skipped: [], missingSource: false }
  if (!srcRoot || !dstRoot) {
    out.missingSource = true
    return out
  }
  if (!fs.existsSync(srcRoot)) {
    out.missingSource = true
    return out
  }
  const applied = opts.receiptFile ? readSeedReceipt(opts.receiptFile) : null
  let receiptChanged = false
  const remember = (name: string) => {
    if (!applied || applied.has(name)) return
    applied.add(name)
    receiptChanged = true
  }
  const fpDoc = opts.fingerprintsFile ? readFingerprints(opts.fingerprintsFile) : null
  const fpKey = opts.fingerprintRoot || ''
  let fpDirty = false
  const recordFp = (name: string, fp: string) => {
    if (!fpDoc) return
    if (!fpDoc[fpKey]) fpDoc[fpKey] = {}
    if (fpDoc[fpKey][name] === fp) return
    fpDoc[fpKey][name] = fp
    fpDirty = true
  }
  fs.mkdirSync(dstRoot, { recursive: true })
  for (const name of fs.readdirSync(srcRoot)) {
    if (SEED_SKIP.includes(name)) {
      out.skipped.push(name)
      continue
    }
    const srcItem = path.join(srcRoot, name)
    const dst = path.join(dstRoot, name)
    if (fs.existsSync(dst)) {
      // 已有 = 用户那一份（可能改过）；记账只是为了「以后他删了别复活」
      remember(name)
      if (fpDoc) {
        const srcFp = contentFingerprint(srcItem)
        const dstFp = contentFingerprint(dst)
        const recorded = fpDoc[fpKey]?.[name]
        if (recorded === undefined) {
          // 从没记过账：内容与当前出厂件逐字一致 ⇒ 认领纳入追踪（老机器升级到这一版的桥）；
          // 对不上 ⇒ 判不出是谁的，一律不动（宁旧勿洗）
          if (dstFp === srcFp) recordFp(name, srcFp)
          out.skipped.push(name)
          continue
        }
        if (dstFp !== recorded || srcFp === recorded) {
          // 用户动过（指纹对不上记账）或出厂没更新 ⇒ 不洗
          out.skipped.push(name)
          continue
        }
        // 用户没动过 + 出厂更新了 ⇒ 刷新；删不掉（被占用）⇒ 保旧版，不拦启动
        try {
          fs.rmSync(dst, { recursive: true, force: true })
          fs.cpSync(srcItem, dst, { recursive: true })
          recordFp(name, srcFp)
          out.refreshed.push(name)
        } catch {
          out.skipped.push(name)
        }
        continue
      }
      out.skipped.push(name)
      continue
    }
    if (applied?.has(name)) {
      // 记过账、盘上却没了 ⇒ 用户自己删的，删除也是用户改动
      out.skipped.push(name)
      continue
    }
    fs.cpSync(srcItem, dst, { recursive: true })
    remember(name)
    if (fpDoc) recordFp(name, contentFingerprint(srcItem))
    out.copied.push(name)
  }
  if (fpDirty && fpDoc && opts.fingerprintsFile) writeFingerprints(opts.fingerprintsFile, fpDoc)
  if (opts.receiptFile && receiptChanged && applied) {
    try {
      fs.mkdirSync(path.dirname(opts.receiptFile), { recursive: true })
      writeJsonAtomic(opts.receiptFile, { applied: [...applied].sort() })
    } catch {
      /* 记账写不进去不该把播种本身判失败：最坏结果是下次多铺一次 */
    }
  }
  return out
}

/** 出厂「系统自带」那一份在包里的根：`resources/system/`（electron-builder 的 extraResources 搬进去）。 */
const SYSTEM_SEED_SUBDIRS = ['skills', 'workflows', 'node-packages'] as const
export type SystemSeedSubdir = (typeof SYSTEM_SEED_SUBDIRS)[number]

/**
 * 出厂示例资产三格（S3）：媒体输入 / geo3d 模型 / 验证专家资产。
 * 落点与 `src/mock/runtime-data.ts` 的 MEDIA_ROOT、`verify-store.ts` 的 VERIFY_ROOT 同源（都相对隐私根），
 * 只补缺、不覆盖；指纹根键独立，不与三根互相干扰。
 */
const SYSTEM_SEED_ASSET_SUBDIRS = [
  { key: 'media-inputs', src: 'assets/media/inputs', dst: ['media', 'inputs'] },
  { key: 'media-geo3d', src: 'assets/media/geo3d', dst: ['media', 'geo3d'] },
  { key: 'verify', src: 'assets/verify', dst: ['verify'] },
] as const
export type SystemSeedAssetKey = (typeof SYSTEM_SEED_ASSET_SUBDIRS)[number]['key']

/**
 * 出厂示例资产三格的**唯一播种实现**：装机首启（`seedSystemRoots`）与开发态首启
 * （mock 侧 `seedRepoWorkflows`）都走这一处 —— 落点、指纹根键只在这里定义，两档不会漂。
 * `factoryRoot` = 出厂件根（装机 `resources/system` / 仓库 `system-seed`，其下有 `assets/`）。
 * 规则与三根一致：只补缺、不覆盖用户已改的文件、独立指纹（`assets-<key>`）。
 */
export function seedFactoryAssets(
  factoryRoot: string,
  privateRoot: string,
  fingerprintsFile?: string,
): Partial<Record<SystemSeedAssetKey, SeedResult>> {
  const out: Partial<Record<SystemSeedAssetKey, SeedResult>> = {}
  if (!factoryRoot || !privateRoot) return out
  for (const a of SYSTEM_SEED_ASSET_SUBDIRS) {
    const dst = path.join(privateRoot, ...a.dst)
    fs.mkdirSync(dst, { recursive: true })
    out[a.key] = seedWorkspace(path.join(factoryRoot, a.src), dst, {
      fingerprintsFile,
      fingerprintRoot: `assets-${a.key}`,
    })
  }
  return out
}

/**
 * 三根落点**只在这一处定义**（定三根，技能挪进隐私根，节点包挪到安装目录旁边）。
 * 技能与工作流住隐私根（`<隐私根>/skills`、`<隐私根>/workflows`），节点包住**安装目录那一格** ——
 * 与 `src/mock/runtime-data.ts` 的 GLOBAL_SKILL_ROOT / WORKFLOWS_ROOT / NODE_PACKAGES_ROOT 同一批路径，
 * 判据 ⑤ 组逐条核对「播种落点 === 应用自己读的那一格」。
 */
export function systemSeedTargets(privateRoot: string, nodePackagesRoot: string): Record<SystemSeedSubdir, string> {
  return {
    skills: path.join(privateRoot, 'skills'),
    workflows: path.join(privateRoot, 'workflows'),
    'node-packages': path.join(nodePackagesRoot),
  }
}

export interface SeedRootsResult {
  /** 每一根一份 seedWorkspace 读数（键 = skills / workflows / node-packages） */
  perRoot: Partial<Record<SystemSeedSubdir, SeedResult>>
  /** 出厂示例资产三格的播种读数（键 = media-inputs / media-geo3d / verify） */
  assetRoots?: Partial<Record<SystemSeedAssetKey, SeedResult>>
  /** 出厂件整根不在盘上（老包 / 备料漏一步）⇒ true；三根照样建，但一格内容也没铺 */
  missingSystemSeed: boolean
  /** 首启写下的那份「开启状态」文档路径；已有文档（哪怕空的）⇒ 空串，表示这一步没动 */
  packagesStateWritten: string
  /** 升级备份找回读数（用户自制包从 NSIS 备份根找回；没给备份根 = 两数组皆空） */
  upgradedBackup?: UpgradeBackupMerge
}

/**
 * 首启给节点包写一份「开着哪些」：出厂铺来的那些**默认开着**（否则用户一开机看到的就是空画布，
 * 已存图上的节点会整套隐形）。此后他自己丢进来的不在 `opened` 里 ⇒ 默认关，要面板上点开启。
 * 已有这份文档就一个字不改 —— 那是用户自己的开关记录，空文档也是他关出来的。
 * `newlySeeded`（-1105）：本轮播种/刷新铺下去的出厂 slug —— 升级带来的**新出厂包**自动进
 * 开启名单（只加不改：用户手动关过的照旧关），否则升级一次新节点就整套隐形。
 */
export function seedPackagesState(privateRoot: string, nodePackagesRoot: string, newlySeeded: string[] = []): string {
  const file = path.join(privateRoot, SETTINGS_DIR, 'node-packages.json')
  if (!fs.existsSync(file)) {
    let slugs: string[] = []
    try {
      slugs = fs.readdirSync(nodePackagesRoot, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.') && fs.existsSync(path.join(nodePackagesRoot, e.name, 'index.mjs')))
        .map((e) => e.name).sort()
    } catch { return '' }
    fs.mkdirSync(path.dirname(file), { recursive: true })
    // ⚠ 一枚可装载的都没扫到时**不写这份文档**（2026-10-21 装机实测：NSIS 钩子把包多套了一层 ⇒
    // 扫出来 0 枚带入口的，而这一写就把 `opened: []` 永久钉死了 —— 文档已存在，以后谁都不会再播种，
    // 用户重装好也还是 0 枚）。留空 = 让渲染层第一轮扫盘成功后再按当时的盘写它的 bootstrap。
    if (!slugs.length) return ''
    writeJsonAtomic(file, { opened: slugs, seen: slugs })
    return file
  }
  if (!newlySeeded.length) return ''
  try {
    const cur = JSON.parse(fs.readFileSync(file, 'utf-8')) as { opened?: unknown; seen?: unknown }
    const opened = new Set(Array.isArray(cur.opened) ? cur.opened.map(String) : [])
    const seen = new Set(Array.isArray(cur.seen) ? cur.seen.map(String) : [])
    let changed = false
    for (const slug of newlySeeded) {
      if (!opened.has(slug)) { opened.add(slug); changed = true }
      if (!seen.has(slug)) { seen.add(slug); changed = true }
    }
    if (changed) writeJsonAtomic(file, { opened: [...opened].sort(), seen: [...seen].sort() })
  } catch {
    /* 名单读不动/写不动都不拦启动 */
  }
  return ''
}

/** 把包内 `resources/system/{skills,workflows,node-packages}` 铺进用户那三根：只补少的 + 版本化刷新。
 *  `opts.upgradeBackupRoot`：NSIS 卸载时的包备份根（`%LOCALAPPDATA%\Aziya-node-packages`）——
 *  给了就在播种后按名册找回用户自制包（出厂 slug 一律不吃备份旧件）。 */
export function seedSystemRoots(
  resourcesPath: string,
  privateRoot: string,
  nodePackagesRoot: string,
  opts: { upgradeBackupRoot?: string } = {},
): SeedRootsResult {
  const targets = systemSeedTargets(privateRoot, nodePackagesRoot)
  const perRoot: Partial<Record<SystemSeedSubdir, SeedResult>> = {}
  const sysRoot = resourcesPath ? path.join(resourcesPath, 'system') : ''
  const missingSystemSeed = !sysRoot || !fs.existsSync(sysRoot)
  const fingerprintsFile = privateRoot ? path.join(privateRoot, SETTINGS_DIR, SEED_FACTORY_FINGERPRINTS) : undefined
  for (const sub of SYSTEM_SEED_SUBDIRS) {
    const dst = targets[sub]
    // 根先建出来再说铺不铺：用户要往里放东西，没有根就没有入口。
    fs.mkdirSync(dst, { recursive: true })
    // 工作流这一根带记账：用户在画布工作流列表里删掉的出厂件不该下次开机又冒出来。
    const receiptFile = sub === 'workflows'
      ? path.join(privateRoot, SETTINGS_DIR, SEED_WORKFLOWS_RECEIPT)
      : undefined
    perRoot[sub] = seedWorkspace(path.join(sysRoot, sub), dst, { receiptFile, fingerprintsFile, fingerprintRoot: sub })
  }
  // 出厂示例资产（S3）：落点相对隐私根，与 media / verify 的运行期读法同源；只补缺、不覆盖。
  // 与开发态首启共用 `seedFactoryAssets` —— 两档的落点与指纹键不可能各自长歪。
  const assetRoots = sysRoot ? seedFactoryAssets(sysRoot, privateRoot, fingerprintsFile) : {}
  // 播种铺完新版出厂件之后，才从备份找回名册外的用户自制包（找回归找回归，绝不让备份旧件占位）
  const upgradedBackup = mergeUpgradeBackup(
    opts.upgradeBackupRoot || '',
    missingSystemSeed ? '' : path.join(sysRoot, 'node-packages'),
    targets['node-packages'],
  )
  const np = perRoot['node-packages']
  const newlySeeded = [...(np?.copied || []), ...(np?.refreshed || [])]
  return { perRoot, assetRoots, missingSystemSeed, packagesStateWritten: seedPackagesState(privateRoot, targets['node-packages'], newlySeeded), upgradedBackup }
}
