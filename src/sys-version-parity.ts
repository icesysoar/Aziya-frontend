/* sys-version-parity.ts —— **版本互校闸**（2026-11-30）
 * ============================================================================
 * 照 Houdini 的做法抄（知识库 18 章「版本三处互证」）：
 *   Houdini：目录名 `Houdini 21.0.440` / `houdini_setup_bash` 的
 *   HOUDINI_MAJOR_RELEASE+MINOR+BUILD / `bin/houdini.exe` 的 FileVersion(21,0,0,440)
 *   —— 三处互证，任一处不同步，交叉核对立刻发现。
 *
 * Aziya 对应物：**一处手写（package.json）+ 五处互校（本脚本）**。
 * 只做「一处为准」防不住「忘了同步」—— 忘了同步是**静默**的：包打出来了，
 * 名字是 A 版本，关于页显示 B 版本，updater 又指向 C 版本。
 *
 * 互校的 5 处：
 *   ① package.json version          —— 唯一手写点（基准）
 *   ② electron-builder.yml extraMetadata.version（未写则继承 package.json）—— builder 真正用的那一格
 *   ③ out/latest.yml version        —— updater 的更新源（装机后据此查新版本）
 *   ④ app.asar 内的 package.json version —— 装机态 electron 读到的版本
 *   ⑤ exe 的 FileVersion/ProductVersion —— Windows 资源管理器「属性」里看到的那一串
 *
 * 用法：
 *   node src/sys-version-parity.ts            —— 全部能查的都查（缺件算 SKIP 不算红）
 *   node src/sys-version-parity.ts --strict   —— 缺件也算红（发布前用）
 * 退出码：0 = 一致；1 = 有不一致
 * ============================================================================
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { appVersion } from './sys-version-source.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const STRICT = process.argv.includes('--strict')

type Row = { label: string; state: 'ok' | 'red' | 'skip'; detail: string }
const rows: Row[] = []

/** 记一行；三态：ok 一致 / red 不一致 / skip 查不到（件不在，strict 下按红算） */
function add(label: string, found: string | null, expected: string): void {
  if (found === null) {
    rows.push({ label, state: STRICT ? 'red' : 'skip', detail: '查不到（件不在盘上）' })
    return
  }
  rows.push({
    label,
    state: found === expected ? 'ok' : 'red',
    detail: found === expected ? found : `实测 ${found} ≠ 基准 ${expected}`,
  })
}

/**
 * 记一行**产物**的版本；三态多一档：stale（过期，归入 skip）。
 *
 * ⚠ 关键区分（2026-11-30 实测踩到）：改完版本号、还没重打包时，
 * out/latest.yml 与 app.asar 里装的**还是旧版本** —— 那是**正常**的
 * （还没重新构建而已），不是「版本对不上」的真 bug。若把它判红，
 * 每次改版本号都会假红一次，改的人只会学会忽略这个闸 —— 闸一旦被学会忽略，
 * 就等于没有。
 *
 * 判据：**产物比真相源旧 ⇒ stale（该重打了）；产物不比真相源旧却版本不同
 * ⇒ 真不一致（red）**。
 * 「比真相源旧」用 mtime 比：package.json 改过版本号的那一刻就是真相源的版本时刻。
 */
function addArtifact(label: string, found: string | null, expected: string, artifactPath: string): void {
  if (found === null) {
    rows.push({ label, state: STRICT ? 'red' : 'skip', detail: '查不到（件不在盘上）' })
    return
  }
  if (found === expected) {
    rows.push({ label, state: 'ok', detail: found })
    return
  }
  // 版本对不上 ⇒ 分辨是「过期待重打」还是「真不一致」
  if (isOlderThan(artifactPath, PACKAGE_JSON_MTIME)) {
    rows.push({ label, state: 'skip', detail: `实测 ${found} —— 产物早于版本号改动（还没重打包），待重打` })
    return
  }
  rows.push({ label, state: 'red', detail: `实测 ${found} ≠ 基准 ${expected}（产物不比真相源旧 ⇒ 真不一致）` })
}

/** 真相源 package.json 的改动时刻（= 版本号那一刻） */
const PACKAGE_JSON_MTIME = (() => {
  try {
    return fs.statSync(path.join(ROOT, 'package.json')).mtimeMs
  } catch {
    return 0
  }
})()

/** file 是否比 timeMoment（ms）更早 */
function isOlderThan(file: string, timeMoment: number): boolean {
  if (!timeMoment) return false
  try {
    return fs.statSync(file).mtimeMs < timeMoment
  } catch {
    return false
  }
}

/** 读文本文件里的某个标量；读不到返回 null */
function readText(file: string): string | null {
  try {
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null
  } catch {
    return null
  }
}

/**
 * 从 app.asar 里读出**根 package.json** 的 version。
 *
 * ⚠ 不能在 asar 二进制里正则搜 `"version":"x"` —— 实测会先撞上**依赖包里**的
 * version（app.asar 里装着整个 node_modules 闭包，第一处 version 可能是
 * 某个第三方库的），量出来的数与壳的版本无关。2026-11-30 实测：正则扫出来的是
 * `1.0.0`（某个依赖的版本），而壳自己是 0.1.1 ⇒ 假红。
 *
 * asar 的结构（见 @electron/asar/lib/disk.js:128 `readArchiveHeaderSync`）：
 *   [0,8)      一个 pickle：内容是 uint32 = 后面 header 的字节数
 *   [8, 8+size) 一个 pickle：内容是字符串 = 归档索引的 JSON
 *   之后        文件数据区；索引里每个条目带 offset（相对数据区起点）与 size
 * 索引 JSON 里 `files['package.json']` 就是根 package.json 那一片。
 *
 * 本函数不引第三方 asar 库（那会让一个只读检查多一个依赖），按上面的格式自己读。
 */
function readAsarPackageVersion(asarPath: string): string | null {
  try {
    const fd = fs.openSync(asarPath, 'r')
    try {
      // ① 8 字节：pickle 头。pickle 布局 = [payloadSize:u32][payload]，
      //    这里 payload 就是一个 u32 的长度值 ⇒ 取 [4,8) 即为 header 字节数。
      const sizeBuf = Buffer.alloc(8)
      fs.readSync(fd, sizeBuf, 0, 8, 0)
      const headerSize = sizeBuf.readUInt32LE(4)
      if (!headerSize || headerSize > 64 * 1024 * 1024) return null

      // ② header 区：pickle 头 [payloadSize:u32][payload]，
      //    payload = [stringLen:u32][stringBytes...] ⇒ 取 [4,8) 得串长，再读串。
      const headerBuf = Buffer.alloc(headerSize)
      fs.readSync(fd, headerBuf, 0, headerSize, 8)
      const stringLen = headerBuf.readUInt32LE(4)
      if (!stringLen || stringLen + 4 > headerSize) return null
      const headerJson = headerBuf.toString('utf8', 8, 8 + stringLen)
      const header = JSON.parse(headerJson) as {
        files?: Record<string, { offset?: string, size?: number }>
      }
      const entry = header.files?.['package.json']
      if (!entry || entry.offset === undefined || entry.size === undefined) return null

      // ③ 数据区起点 = 8 + headerSize；条目内容在该起点 + offset 处，长度 size
      const dataStart = 8 + headerSize
      const content = Buffer.alloc(entry.size)
      fs.readSync(fd, content, 0, entry.size, dataStart + Number(entry.offset))
      const pkg = JSON.parse(content.toString('utf8')) as { version?: string }
      return pkg.version ? String(pkg.version) : null
    } finally {
      fs.closeSync(fd)
    }
  } catch {
    return null
  }
}

// ── ① 基准：package.json ────────────────────────────────────────────────
const base = appVersion()
if (!base) {
  console.error('[version-parity] 读不到 package.json 的 version —— 没有基准可比')
  process.exit(1)
}
rows.push({ label: '① package.json（基准）', state: 'ok', detail: base })

// ── ② electron-builder.yml 的 extraMetadata.version ────────────────────
{
  const file = path.join(ROOT, 'dist-electron', 'electron-builder.yml')
  const raw = readText(file)
  if (raw === null) {
    rows.push({ label: '② builder extraMetadata', state: STRICT ? 'red' : 'skip', detail: '配置文件不在' })
  } else {
    const hit = /^extraMetadata:\s*\r?\n\s+version:\s*(\S+)/m.exec(raw)
    if (hit) {
      add('② builder extraMetadata', hit[1].replace(/^['"]|['"]$/g, ''), base)
    } else {
      rows.push({
        label: '② builder extraMetadata',
        state: 'ok',
        detail: '未写 version（electron-builder 默认继承 package.json）',
      })
    }
  }
}

// ── ③ out/latest.yml（updater 的更新源）──────────────────────────────────
{
  const file = path.join(ROOT, 'out', 'latest.yml')
  const raw = readText(file)
  if (raw === null) {
    rows.push({ label: '③ out/latest.yml', state: STRICT ? 'red' : 'skip', detail: '没打过包' })
  } else {
    const hit = /^version:\s*(\S+)/m.exec(raw)
    addArtifact('③ out/latest.yml', hit ? hit[1].trim() : null, base, file)
  }
}

// ── ④ app.asar 内的 package.json（装机态 electron 读到的版本）─────────────
{
  const asar = path.join(ROOT, 'out', 'win-unpacked', 'resources', 'app.asar')
  if (!fs.existsSync(asar)) {
    rows.push({ label: '④ app.asar 内版本', state: STRICT ? 'red' : 'skip', detail: '没解包过（先跑 dist:dir）' })
  } else {
    addArtifact('④ app.asar 内版本', readAsarPackageVersion(asar), base, asar)
  }
}

// ── ⑤ exe 的 FileVersion / ProductVersion（Windows 属性里那串）──────────
{
  const exe = path.join(ROOT, 'out', 'win-unpacked', 'Aziya.exe')
  // 2026-12-14：本机对「中文路径下的 EXE 执行」一律 exit 5 静默死 —— rcedit 在 node_modules（中文路径）里，
  // 读版本资源也一样死（实测「查不到」）⇒ 优先用 AZIYA_RCEDIT_PATH 指向的英文路径副本（release.cjs 搬运）
  const rcedit = process.env.AZIYA_RCEDIT_PATH || path.join(ROOT, 'node_modules', 'rcedit', 'bin', process.platform === 'win32' ? 'rcedit-x64.exe' : 'rcedit')
  if (!fs.existsSync(exe)) {
    rows.push({ label: '⑤ exe FileVersion', state: STRICT ? 'red' : 'skip', detail: '没解包过（先跑 dist:dir）' })
  } else if (!fs.existsSync(rcedit)) {
    rows.push({ label: '⑤ exe FileVersion', state: 'skip', detail: '依赖里没有 rcedit' })
  } else {
    // ⚠ 这台机器上 %TEMP% 里建临时文件会被拒（esbuild 同一族）⇒ 指进仓内
    const tmp = path.join(ROOT, '.tmp', 'version-parity')
    fs.mkdirSync(tmp, { recursive: true })
    const readOne = (key: string): string | null => {
      try {
        const out = execFileSync(rcedit, [exe, '--get-version-string', key], {
          encoding: 'utf8',
          env: { ...process.env, TEMP: tmp, TMP: tmp },
        })
        return String(out).trim() || null
      } catch {
        return null
      }
    }
    const fileVer = readOne('FileVersion')
    const prodVer = readOne('ProductVersion')
    addArtifact('⑤ exe FileVersion', fileVer, base, exe)
    // ProductVersion 与 FileVersion 由同一支 rcedit 写（core-apply-exe-identity.ts:56-57），
    // 两处都验 —— 只验一个的话，另一处被漏改就查不出来
    addArtifact('⑤ exe ProductVersion', prodVer, base, exe)
  }
}

const red = rows.filter((r) => r.state === 'red')
const skip = rows.filter((r) => r.state === 'skip')
for (const row of rows) {
  const mark = row.state === 'ok' ? '✓' : row.state === 'red' ? '✗' : '·'
  console.log(`${mark} ${row.label} —— ${row.detail}`)
}
if (red.length) {
  console.log(`CHECK=RED ${red.length} 处版本对不上（基准 ${base}）：版本号在几个地方各说各话`)
  process.exit(1)
}
if (!skip.length && new Set(rows.map((r) => r.label[0])).size === 5) {
  console.log('VERSION-PARITY: OK 5/5')
}
console.log(
  `CHECK=OK 版本互校通过（基准 ${base}，一致 ${rows.length - skip.length} 处` +
    `${skip.length ? `，跳过 ${skip.length} 处（件不在或待重打）` : ''}）`,
)
