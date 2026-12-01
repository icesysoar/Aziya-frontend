/* sys-dist-locks.ts —— 打包产物「被占用」的侦测 / 自动释放 / 重试删除；背景（2026-11-29 用户裁定）：打安装包必须全自动 —— 旧版本自己清掉，不要人再跑；`npm run dist:guard -- --prune`、也不要人手动去关占着 asar 的进程；上一轮为什么清不掉：旧产物的 `resources/app.asar` 还被某个从 `out/` 或 `dist-v0XX/`；里跑起来的 electron 进程握着。`fs.rmSync` / `rd /s /q` / `Stop-Process` 全被拒；于是当时的做法是「复制一份 builder-v0XX.yml 改 output 绕开」——那正是 dist-v0XX 越堆越多的源头；本模块的正解：**先查是谁，再决定能不能动**；· 可执行文件落在本仓内 ⇒ 是我们自己构建出来的产物进程，关掉它没有任何副作用 ⇒ 直接结束；· 可执行文件在仓外（Aziya 装机版、编辑器、杀毒索引）⇒ **不动**，点名报出来；因为杀别人装的软件是越界行为，宁可停也不静默乱杀；安全红线：`isOwnProcess` 只认 exe 路径前缀，绝不按进程名匹配（`Aziya.exe` 可能是；`C:\Users\...\Programs\Aziya\` 下的装机版，杀掉会影响用户正在用的软件） */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export interface Locker {
  pid: number
  app: string
  name: string
  exe: string
}

export interface RemoveResult {
  ok: boolean
  /** 仍然删不掉的文件（绝对路径） */
  blocked: string[]
  /** 被我们结束掉的 pid */
  killed: Locker[]
  /** 仓外进程，不能动，交给用户 */
  foreign: Locker[]
}

/** Restart Manager：给一批文件，查出各自被哪些进程握着手柄（Windows 原生 API，无外部依赖） */
const LOCKER_PS = String.raw`
param([string]$Files)
$src = @"
using System;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
public class DistRm {
  [StructLayout(LayoutKind.Sequential)]
  public struct RM_UNIQUE_PROCESS { public int dwProcessId; public System.Runtime.InteropServices.ComTypes.FILETIME ProcessStartTime; }
  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  public struct RM_PROCESS_INFO {
    public RM_UNIQUE_PROCESS Process;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=256)] public string strAppName;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=64)] public string strServiceShortName;
    public int ApplicationType;
    public uint AppStatus;
    public uint TSSessionId;
    [MarshalAs(UnmanagedType.Bool)] public bool bRestartable;
  }
  [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)]
  public static extern int RmStartSession(out uint h, int flags, string key);
  [DllImport("rstrtmgr.dll")] public static extern int RmEndSession(uint h);
  [DllImport("rstrtmgr.dll", CharSet=CharSet.Unicode)]
  public static extern int RmRegisterResources(uint h, uint nFiles, string[] files, uint nApps, RM_UNIQUE_PROCESS[] apps, uint nServices, string[] services);
  [DllImport("rstrtmgr.dll")]
  public static extern int RmGetList(uint h, out uint needed, ref uint count, [In, Out] RM_PROCESS_INFO[] arr, out uint reasons);
}
"@
Add-Type -TypeDefinition $src
$list = @($Files -split ';' | Where-Object { $_ })
if ($list.Count -eq 0) { exit 0 }
$h = [uint32]0
$key = [Guid]::NewGuid().ToString('N')
if ([DistRm]::RmStartSession([ref]$h, 0, $key) -ne 0) { Write-Output 'RMFAIL start'; exit 1 }
try {
  if ([DistRm]::RmRegisterResources($h, [uint32]$list.Count, $list, 0, $null, 0, $null) -ne 0) { Write-Output 'RMFAIL register'; exit 1 }
  $needed = [uint32]0; $count = [uint32]0; $reason = [uint32]0
  $rc = [DistRm]::RmGetList($h, [ref]$needed, [ref]$count, $null, [ref]$reason)
  if ($needed -gt 0) {
    $arr = New-Object DistRm+RM_PROCESS_INFO[] $needed
    $count = $needed
    [void][DistRm]::RmGetList($h, [ref]$needed, [ref]$count, $arr, [ref]$reason)
    for ($i = 0; $i -lt $count; $i++) {
      $pid2 = $arr[$i].Process.dwProcessId
      $p = Get-CimInstance Win32_Process -Filter "ProcessId=$pid2" -ErrorAction SilentlyContinue
      Write-Output ("LOCKER|{0}|{1}|{2}|{3}" -f $pid2, $arr[$i].strAppName, $p.Name, $p.ExecutablePath)
    }
  }
} finally { [void][DistRm]::RmEndSession($h) }
`

/** 查占用。非 Windows / PowerShell 不可用时返回空数组（由调用方按「未识别」处理） */
export function whoLocks(files: string[]): Locker[] {
  if (!files.length) return []
  if (process.platform !== 'win32') return []
  const psFile = path.join(REPO_ROOT, '.tmp', 'dist-locks', 'locker.ps1')
  try {
    fs.mkdirSync(path.dirname(psFile), { recursive: true })
    fs.writeFileSync(psFile, LOCKER_PS, 'utf8')
  } catch {
    return []
  }
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psFile, '-Files', files.slice(0, 16).join(';')], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  })
  return String(r.stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('LOCKER|'))
    .map((l) => {
      const [, pid, app, name, exe] = l.split('|')
      return { pid: Number(pid) || 0, app: app || '', name: name || '', exe: exe || '' }
    })
    .filter((l) => l.pid > 0 && l.pid !== process.pid)
}

/* 是不是「我们自己构建出来的进程」——判据只有一条：可执行文件在本仓目录下；于是 `out/win-unpacked/Aziya.exe`、`dist-v012/win-unpacked/Aziya.exe` 都算我们的；`C:\Users\X\AppData\Local\Programs\Aziya\Aziya.exe`（装机版）不算 */
export function isOwnProcess(l: Locker, root: string = REPO_ROOT): boolean {
  if (!l.exe) return false
  const norm = (s: string): string => path.resolve(s).replace(/\\/g, '/').toLowerCase()
  return norm(l.exe).startsWith(norm(root) + '/')
}

function tryRm(target: string): boolean {
  try {
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 2, retryDelay: 150 })
  } catch {
    /* 落到下面的存在性判断 */
  }
  return !fs.existsSync(target)
}

/** 逐文件删；删不掉的收进 failures。目录只在空了以后才收掉 */
function sweepTree(dir: string, failures: string[]): void {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch (e) {
    if (fs.existsSync(dir)) failures.push(dir)
    void e
    return
  }
  for (const ent of entries) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) {
      sweepTree(p, failures)
      try {
        fs.rmdirSync(p)
      } catch {
        /* 里面还有删不掉的文件 ⇒ 目录留着，由 failures 点名 */
      }
    } else {
      try {
        fs.rmSync(p, { force: true })
      } catch {
        failures.push(p)
      }
    }
  }
}

function killPids(lockers: Locker[]): Locker[] {
  const killed: Locker[] = []
  for (const l of lockers) {
    if (process.platform === 'win32') {
      // /T 连子进程一起（electron 的 renderer/gpu 子进程也握着 asar）
      spawnSync('taskkill', ['/PID', String(l.pid), '/T', '/F'], { windowsHide: true, encoding: 'utf8' })
    } else {
      try {
        process.kill(l.pid, 'SIGKILL')
      } catch {
        /* 已退出 */
      }
    }
    killed.push(l)
  }
  return killed
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    // EPERM = 进程在但不是我们的；ESRCH = 已退出
    return (e as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/* 等进程真正退出。Windows 上 taskkill 返回后进程镜像还要一小会儿才释放句柄；立刻重删会撞上 EBUSY —— 上一轮「删不掉 asar」的体感就来自这里 */
function waitExit(pids: number[], timeoutMs = 5000): void {
  const sab = new Int32Array(new SharedArrayBuffer(4))
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (!pids.some(pidAlive)) return
    Atomics.wait(sab, 0, 0, 120)
  }
}

/* 删一个文件或一棵目录，占用了就自动处理：1. 直接删；删不掉 →；2. 逐文件删，收集删不掉的那批 →；3. Restart Manager 查占用者；本仓进程直接结束，仓外进程只报不动 →；4. 再删一次；返回 ok 表示目标已不存在。**永不抛异常**，也不因单个文件失败而中断整条打包链 */
export function removeTree(target: string, root: string = REPO_ROOT): RemoveResult {
  const result: RemoveResult = { ok: true, blocked: [], killed: [], foreign: [] }
  if (!fs.existsSync(target)) return result
  if (tryRm(target)) return result

  const failures: string[] = []
  sweepTree(target, failures)
  if (!failures.length) {
    try {
      fs.rmdirSync(target)
    } catch {
      /* 非空或已被删 */
    }
    result.ok = !fs.existsSync(target)
    if (result.ok) return result
  }

  const lockers = whoLocks(failures)
  const mine = lockers.filter((l) => isOwnProcess(l, root))
  result.foreign = lockers.filter((l) => !isOwnProcess(l, root))

  if (!mine.length) {
    result.ok = false
    result.blocked = failures.length ? failures : [target]
    return result
  }

  const killedPids = new Set<number>()
  let pending = mine
  // 三轮足够：杀 → 等退出 → 重删；新冒出来的本仓进程再杀一轮
  for (let round = 0; round < 3 && pending.length; round++) {
    result.killed.push(...killPids(pending))
    for (const p of pending) killedPids.add(p.pid)
    waitExit(pending.map((p) => p.pid))
    pending = []
    if (tryRm(target)) return result

    const leftover: string[] = []
    sweepTree(target, leftover)
    if (!leftover.length) {
      try {
        fs.rmdirSync(target)
      } catch {
        /* 非空或已删 */
      }
      if (!fs.existsSync(target)) return result
    }
    pending = whoLocks(leftover).filter((l) => isOwnProcess(l, root) && !killedPids.has(l.pid))
    if (!pending.length) {
      result.ok = !fs.existsSync(target)
      result.blocked = result.ok ? [] : leftover
      return result
    }
  }

  result.ok = !fs.existsSync(target)
  if (!result.ok) {
    const rest: string[] = []
    sweepTree(target, rest)
    result.blocked = rest.length ? rest : [target]
  }
  return result
}

export function describeLockers(lockers: Locker[]): string[] {
  return lockers.map((l) => `${l.name || l.app || '(未知)'} pid=${l.pid}  ${l.exe || l.app || ''}`)
}
