/**
 * shell-extensions.ts — 壳内浏览器的 Chrome 扩展装载（用户 2026-10-16 需求）
 * ============================================================================
 * 他要的是：把现成的浏览器插件（如 Browser extension/Browser extension，抓社区 + 平台增强）
 * 编进应用壳的「AI 浏览器」里，不用再装到系统 Chrome/Edge。
 *
 * 做法：壳浏览器那条独立 partition（`SHELL_BROWSER_PARTITION`）的 session 上，
 * 启动时对 `.aziya/extensions/<子目录>/manifest.json` 逐个 `session.loadExtension`。
 * 目录在隐私根 ⇒ 插件本体不入库；E 盘原件仍是真相源，拷进来只是运行时副本。
 *
 * ★ 诚实边界（Electron 的 MV3 支持现状，2026-10 查证）：
 *  · `content_scripts`（插件里做平台页面增强/抓取的那一层）—— **支持**，注入照常；
 *  · MV3 `background.service_worker` —— Electron 不跑，插件靠 background 汇总/存数据的
 *    那部分链路**会断**（side_panel 同理不可用）。页面内看得见的效果都在，跨页汇总没有。
 *  · 所以装载失败/半生效都只 warn 不阻断启动 —— 浏览器本体永远要能开。
 */
import { session } from 'electron'
import fs from 'fs'
import path from 'path'
import { defaultWritableRoots } from './core-workspace-roots.ts'
import os from 'node:os'
import { SHELL_BROWSER_PARTITION } from './sys-shell-browser-shared.ts'
/** 插件目录：隐私根 .aziya/extensions/（一格一个插件，子目录里有 manifest.json 即算）。
 *  隐私根 = ~\.aziya，与装机同一格（：根目录不再特殊）。 */
function extensionsRoot(): string {
  return path.join(defaultWritableRoots(os.homedir(), 'data').privateRoot, 'extensions')
}

/** 找出所有带 manifest.json 的插件目录（一层子目录，不做递归） */
function discoverExtensionDirs(): string[] {
  const root = extensionsRoot()
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => path.join(root, d.name))
      .filter((p) => fs.existsSync(path.join(p, 'manifest.json')))
  } catch {
    return [] // 目录不存在 = 用户还没放插件，静默即可
  }
}

/**
 * 把 .aziya/extensions/ 下的插件全部装进壳浏览器的 partition。
 * 在 app.whenReady 之后调用（session 要 ready）；失败只 warn —— 扩展是增强不是依赖。
 * 返回装载成功的插件名列表（给日志/横幅用）。
 */
export async function loadShellBrowserExtensions(): Promise<string[]> {
  const sess = session.fromPartition(SHELL_BROWSER_PARTITION)
  const loaded: string[] = []
  const disabled = readDisabled()
  for (const dir of discoverExtensionDirs()) {
    const name = path.basename(dir)
    if (disabled.includes(name)) { console.log(`[shell-extensions] 跳过停用插件 ${name}`); continue }
    try {
      const ext = await sess.loadExtension(dir, { allowFileAccess: false })
      loaded.push(ext.name || name)
      console.log(`[shell-extensions] 已装载 ${ext.name || name} (${name})`)
    } catch (err) {
      // MV3 service_worker 之类 Electron 不支持的部分会在这里抛 —— 不阻断，浏览器照常开
      console.warn(`[shell-extensions] 装载 ${name} 失败（不影响浏览器使用）: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  if (!loaded.length) console.log('[shell-extensions] .aziya/extensions/ 下没有可装载的插件（放带 manifest.json 的目录即可，重启生效）')
  return loaded
}

// ─── B 案：扩展管理页的三个 IPC 后端（2026-10-16 用户裁定）────────────────
// 停用清单落隐私根 disabled.json（一行一个目录名）——装载时跳过、开关切换即读写它。

function disabledFile(): string {
  return path.join(extensionsRoot(), 'disabled.json')
}

function readDisabled(): string[] {
  try {
    const v = JSON.parse(fs.readFileSync(disabledFile(), 'utf-8'))
    return Array.isArray(v) ? v.map(String) : []
  } catch {
    return []
  }
}

function writeDisabled(list: string[]): void {
  fs.mkdirSync(extensionsRoot(), { recursive: true })
  fs.writeFileSync(disabledFile(), JSON.stringify(list, null, 1), 'utf-8')
}

/** 管理页读数：磁盘目录 ∪ 已装 session，逐个报 名称/版本/目录/启用态 */
export async function listShellBrowserExtensions(): Promise<Array<{ dir: string; name: string; version: string; enabled: boolean; loaded: boolean }>> {
  const sess = session.fromPartition(SHELL_BROWSER_PARTITION)
  const disabled = readDisabled()
  const loadedMap = new Map<string, Electron.Extension>()
  for (const e of sess.getAllExtensions()) loadedMap.set(path.basename(e.path), e)
  const out: Array<{ dir: string; name: string; version: string; enabled: boolean; loaded: boolean }> = []
  for (const dir of discoverExtensionDirs()) {
    const dirName = path.basename(dir)
    let manifest: any = {}
    try { manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf-8')) } catch { /* 坏 manifest 仍列出 */ }
    const ext = loadedMap.get(dirName)
    const enabled = !disabled.includes(dirName)
    out.push({
      dir,
      name: String(manifest.name || ext?.name || dirName),
      version: String(manifest.version || ext?.version || '?'),
      enabled,
      loaded: !!ext, // enabled 但没 loaded = 需要重启（或装载失败，看启动日志）
    })
  }
  return out
}

/** 装载单个（管理页「开关打开」或首次添加）；已装载则跳过返回成功 */
export async function enableShellBrowserExtension(dir: string): Promise<{ ok: boolean; error?: string }> {
  try {
    const sess = session.fromPartition(SHELL_BROWSER_PARTITION)
    const dirName = path.basename(dir)
    const already = sess.getAllExtensions().some((e) => path.basename(e.path) === dirName)
    if (!already) await sess.loadExtension(dir, { allowFileAccess: false })
    writeDisabled(readDisabled().filter((n) => n !== dirName))
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

/** 停用（session.removeExtension）+ 写停用清单；「移除」= 停用 + 删目录 */
export async function disableShellBrowserExtension(dir: string, removeDir = false): Promise<{ ok: boolean; error?: string }> {
  try {
    const sess = session.fromPartition(SHELL_BROWSER_PARTITION)
    const dirName = path.basename(dir)
    const ext = sess.getAllExtensions().find((e) => path.basename(e.path) === dirName)
    if (ext) sess.removeExtension(ext.id)
    writeDisabled([...new Set([...readDisabled(), dirName])])
    if (removeDir) fs.rmSync(dir, { recursive: true, force: true })
    return { ok: true }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}
