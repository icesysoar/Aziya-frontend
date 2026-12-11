/* sys-patch-install.ts —— 把本地 `dist/` 热替换进**已安装**的 Aziya（免重装看效果）；背景：改源码后 `npm run dev` / 静态预览都看不见，因为用户平时开的是装好的 exe；它读的是 `<安装目录>/resources/app.asar`。这里只做一件事：把新 dist 塞回那份 asar；做法（不改 asar 结构、不动 dist-electron / package.json）：1. 解 <安装目录>/resources/app.asar → `.tmp/asar-patch/`；2. 用仓根 `dist/` 整目录换掉其中的 `dist/`；3. 重打 `.tmp/app-patched.asar`，把原件备份成 `app.asar.bak-<时间戳>`（只留最近 N 份）；4. 覆盖回 `<安装目录>/resources/app.asar`；用法：npm run patch:install [-- --dir="C:\path\to\Aziya"] [--keep=3] [--with-electron]；--dir   安装目录（缺省 `%LOCALAPPDATA%\Programs\Aziya`）；--keep  保留几份备份（缺省 3）；--with-electron 连主进程一起换（仓根 dist-electron/*.cjs → asar 的 dist-electron/，改了 sys-electron-main 等主进程源码后用，2026-12-09）；退出码：0 = 已替换；1 = 前置条件不满足（没装、没 dist、asar 被独占）；注意：Electron 对 asar 是**按需读**，应用开着时替换可能让在跑的实例读到坏数据；检测到 Aziya.exe 在跑会先告警；替换完**必须完全退出再重开**才看得见新界面 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync, execSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ASAR_BIN = path.join(ROOT, 'node_modules', '@electron', 'asar', 'bin', 'asar.js')
const WITH_ELECTRON = process.argv.includes('--with-electron')

const arg = (name: string, dflt: string): string => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3).replace(/^"|"$/g, '') : dflt
}

const INSTALL_DIR = path.resolve(arg('dir', path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Aziya')))
const KEEP = Math.max(1, Number(arg('keep', '3')) || 3)
const ASAR = path.join(INSTALL_DIR, 'resources', 'app.asar')
const DIST = path.join(ROOT, 'dist')
const WORK = path.join(ROOT, '.tmp', 'asar-patch')
const OUT_ASAR = path.join(ROOT, '.tmp', 'app-patched.asar')

const asar = (...a: string[]): void => {
  execFileSync(process.execPath, [ASAR_BIN, ...a], { stdio: 'pipe' })
}

function stamp(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

function runningApp(): string[] {
  try {
    const out = execSync('tasklist /FI "IMAGENAME eq Aziya.exe" /NH', { encoding: 'utf8' })
    return out.split(/\r?\n/).map((l) => l.trim()).filter((l) => /^Aziya\.exe\s+\d+/i.test(l))
  } catch {
    return []
  }
}

function pruneBackups(dir: string): void {
  const baks = fs
    .readdirSync(dir)
    .filter((f) => /^app\.asar\.bak-/.test(f))
    .map((f) => ({ f, t: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => b.t - a.t)
  for (const old of baks.slice(KEEP)) {
    fs.rmSync(path.join(dir, old.f), { force: true })
    console.log(`[patch] 删旧备份 ${old.f}`)
  }
}

function main(): number {
  if (!fs.existsSync(ASAR)) {
    console.error(`[patch] 找不到 ${ASAR}`)
    console.error('[patch] 用 --dir=<安装目录> 指到 Aziya.exe 所在目录（缺省 %LOCALAPPDATA%\\Programs\\Aziya）')
    return 1
  }
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    console.error(`[patch] ${path.relative(ROOT, DIST)}/index.html 不存在 —— 先跑 npm run build`)
    return 1
  }

  const procs = runningApp()
  if (procs.length) {
    console.warn(`[patch] ⚠ Aziya 正在运行（${procs.length} 个进程）。替换后请**完全退出再重开**。`)
  }

  // 1) 解 → 换 dist → 重打
  fs.rmSync(WORK, { recursive: true, force: true })
  fs.mkdirSync(WORK, { recursive: true })
  asar('extract', ASAR, WORK)
  fs.rmSync(path.join(WORK, 'dist'), { recursive: true, force: true })
  fs.cpSync(DIST, path.join(WORK, 'dist'), { recursive: true })
  if (WITH_ELECTRON) {
    if (!fs.existsSync(path.join(ROOT, 'dist-electron', 'main.cjs'))) { console.error('[patch] --with-electron 需要 dist-electron/main.cjs —— 先跑 npm run build:electron'); return 1 }
    fs.cpSync(path.join(ROOT, 'dist-electron'), path.join(WORK, 'dist-electron'), { recursive: true })
    console.log('[patch] 主进程一并替换：dist-electron/ ← 仓根 build 产物')
  }
  asar('pack', WORK, OUT_ASAR)

  // 2) 备份原件 → 覆盖
  const bak = `${ASAR}.bak-${stamp()}`
  fs.copyFileSync(ASAR, bak)
  try {
    fs.copyFileSync(OUT_ASAR, ASAR)
  } catch (e) {
    console.error(`[patch] 覆盖失败：${(e as Error).message}`)
    console.error('[patch] 先完全退出 Aziya 再重跑；原件未受影响，备份在 ' + bak)
    return 1
  }
  pruneBackups(path.dirname(ASAR))

  const mb = (fs.statSync(ASAR).size / 1024 / 1024).toFixed(2)
  console.log(`[patch] OK ${ASAR} ← dist/（${mb} MB）`)
  console.log(`[patch] 备份 ${path.basename(bak)}；重开 Aziya 即见新界面`)
  return 0
}

process.exit(main())
