/* apply-exe-identity.ts —— 把"我们的身份"写进打包出来的 exe，并且**量回来证明写进去了**；为什么要有这一支：electron-builder.yml 里 `signAndEditExecutable: false` 是 10-19 定死的；（非管理员机器解不开 winCodeSign 的符号链接，整包都出不来），而 electron-builder 的；"写图标/版本资源"恰好挂在同一个开关上 ⇒ 关掉它 = 装机 exe 一直是 Electron 的默认图标；用户 2026-10-21 的原话：上次就定过"运行的 exe 必须是我们这个 logo"，这次又变回默认 ——；说明这件事没被系统地钉住。所以这里用 rcedit 单独补做那一半，并把**验**做成退出码；用法：node src/scripts/apply-exe-identity.ts [--exe=<路径>] [--check-only] */
import { execFileSync } from 'node:child_process'
const SELF_NAME = import.meta.url.split('/').pop()
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
const ROOT = path.resolve(fileURLToPath(new URL('.', import.meta.url)), '..')
const ICO = path.join(ROOT, 'src', 'app-icon.ico')

/** 我们那份 .ico 里最大的一枚图标的原始字节（PNG 或 BMP），拿它当"这图标是我们的"的指纹 */
function icoFingerprint(): { label: string, bytes: Buffer } {
  const ico = fs.readFileSync(ICO)
  const n = ico.readUInt16LE(4)
  let best = { off: 0, len: 0, w: 0 }
  for (let i = 0; i < n; i++) {
    const e = 6 + i * 16
    const len = ico.readUInt32LE(e + 8)
    const off = ico.readUInt32LE(e + 12)
    const w = ico[e] === 0 ? 256 : ico[e]
    if (len > best.len) best = { off, len, w }
  }
  if (!best.len) throw new Error('app-icon.ico 读不出任何图标项')
  return { label: `${best.w}px / ${best.len}B`, bytes: ico.slice(best.off, best.off + Math.min(best.len, 4096)) }
}

function contains(exe: string, frag: Buffer): boolean {
  const b = fs.readFileSync(exe)
  return b.indexOf(frag) >= 0
}

function main(argv: string[]) {
  const argOf = (k: string, d: string) => {
    const h = argv.find((a) => a.startsWith(`--${k}=`))
    return h ? h.slice(k.length + 3) : d
  }
  const exe = path.resolve(ROOT, argOf('exe', 'out/win-unpacked/Aziya.exe'))
  const checkOnly = argv.includes('--check-only')
  if (!fs.existsSync(exe)) { console.error(`CHECK=RED 找不到 exe：${exe}（先跑 electron-builder --dir）`); return 1 }
  if (!fs.existsSync(ICO)) { console.error(`CHECK=RED 图标源不在盘上：${ICO}`); return 1 }
  const fp = icoFingerprint()
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as { version?: string, name?: string }
  const version = String(pkg.version || '0.0.0')

  if (!checkOnly) {
    // 2026-12-14：这台机器对「中文路径下的 EXE 执行」一律 exit 5 静默死（app-builder/7za/rcedit 全家）——
    // rcedit 在 node_modules（中文路径）里 ⇒ 优先用 AZIYA_RCEDIT_PATH 指向的英文路径副本（release.cjs 搬运），没有才回落 node_modules
    const rcedit = process.env.AZIYA_RCEDIT_PATH || path.join(ROOT, 'node_modules', 'rcedit', 'bin', process.platform === 'win32' ? 'rcedit-x64.exe' : 'rcedit')
    if (!fs.existsSync(rcedit)) { console.error('CHECK=RED 依赖里没有 rcedit（node_modules/rcedit/bin）'); return 1 }
    // ⚠ 这台机器上 %TEMP% 里建临时文件会被拒（esbuild 同一族），rcedit 也要写临时 ⇒ 指进仓内
    const tmp = path.join(ROOT, '.tmp', 'apply-exe-identity')
    fs.mkdirSync(tmp, { recursive: true })
    execFileSync(rcedit, [exe,
      '--set-icon', ICO,
      '--set-version-string', 'ProductName', 'Aziya',
      '--set-version-string', 'FileDescription', 'Aziya',
      '--set-version-string', 'CompanyName', 'Aziya',
      // ⚠ 这一版 rcedit 不认 `--set-version-number`（报 Unrecognized argument）⇒ 版本号走字符串项
      '--set-version-string', 'FileVersion', version,
      '--set-version-string', 'ProductVersion', version,
    ], { stdio: 'inherit', env: { ...process.env, TEMP: tmp, TMP: tmp } })
  }

  const ok = contains(exe, fp.bytes)
  console.log(ok
    ? `CHECK=OK exe 里带我们的图标（指纹 ${fp.label}）：${exe}`
    : `CHECK=RED exe 里量不到我们的图标（指纹 ${fp.label}）⇒ Windows 会显示 Electron 默认图标：${exe}`)
  return ok ? 0 : 1
}

if ((process.argv[1] ?? '').replace(/\\/g, '/').endsWith('/' + SELF_NAME)) {
  process.exit(main(process.argv.slice(2)))
}
