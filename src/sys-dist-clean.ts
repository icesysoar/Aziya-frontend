/**
 * dist-clean.ts —— 打包前把**固定**成品目录清空（2026-11-07：产物只留一份）
 * ============================================================================
 * 规则：electron-builder 的成品落点永远只有 `dist-out/` 一个（electron-builder.yml
 * 的 `directories.output`）；重新打包 = 先清空它，再写进去，绝不再造 dist-out2/3/4。
 * 清不掉（上一份的 asar/exe 句柄还被占着）时**不换目录、不静默改名**：点名哪个文件、
 * 哪个进程（Restart Manager 查句柄），交给人关掉后重跑 —— 这样"换个名字绕开"的
 * 旧做法就没有存在理由了。
 * 用法：node src/sys-dist-clean.ts [--dir=dist-out]
 * 退出码：0 = 目录已空（或本来就不存在，已建空目录）；1 = 有文件被占用，打包必须停。
 */
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const arg = (name: string, dflt: string): string => {
  const hit = process.argv.find((a) => a.startsWith(`--${name}=`))
  return hit ? hit.slice(name.length + 3) : dflt
}

const TARGET_REL = arg('dir', 'dist-out')
const TARGET = path.resolve(ROOT, TARGET_REL)

/** 逐文件删；删不掉的收进 failures。目录只收空壳，留着的目录由调用方决定 */
function clearDir(dir: string, failures: string[]): void {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch (e) {
    failures.push(`${dir} :: ${(e as Error).message}`)
    return
  }
  for (const ent of entries) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) {
      clearDir(p, failures)
      try {
        fs.rmdirSync(p)
      } catch {
        /* 里面还有删不掉的文件 ⇒ 目录留着，由 failures 点名 */
      }
    } else {
      try {
        fs.rmSync(p, { force: true })
      } catch (e) {
        failures.push(`${p} :: ${(e as Error).message}`)
      }
    }
  }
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

function whoLocks(files: string[]): string[] {
  if (!files.length) return []
  const psFile = path.join(ROOT, '.tmp', 'dist-clean', 'locker.ps1')
  fs.mkdirSync(path.dirname(psFile), { recursive: true })
  fs.writeFileSync(psFile, LOCKER_PS, 'utf8')
  const r = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', psFile, '-Files', files.slice(0, 16).join(';')], {
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  })
  return String(r.stdout || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith('LOCKER|'))
}

function main(): number {
  if (!fs.existsSync(TARGET)) {
    fs.mkdirSync(TARGET, { recursive: true })
    console.log(`[dist] ${TARGET_REL} 不存在，已建空目录（成品只落这一格）`)
    return 0
  }
  const failures: string[] = []
  clearDir(TARGET, failures)
  if (!failures.length) {
    console.log(`[dist] 已清空 ${TARGET_REL}：旧产物全部删除，下一次写入的是同一目录`)
    return 0
  }
  console.error(`[dist] 无法清空 ${TARGET_REL}：${failures.length} 个文件被占用 —— 不换目录、不继续打包`)
  for (const f of failures.slice(0, 12)) console.error(`  - ${path.relative(ROOT, f.split(' :: ')[0])}`)
  if (failures.length > 12) console.error(`  ...（另有 ${failures.length - 12} 个）`)
  const holders = whoLocks(failures.map((f) => f.split(' :: ')[0]))
  if (holders.length) {
    console.error('[dist] 占用进程（关掉它们再重跑）：')
    for (const h of holders) {
      const [, pid, app, name, exe] = h.split('|')
      console.error(`  - ${name || app} pid=${pid}  ${exe || app}`)
    }
  } else {
    console.error('[dist] 未能识别占用进程（可能是杀毒/索引服务临时扫描）；请关闭打开该目录的窗口后重跑')
  }
  console.error(`[dist] 重跑命令：npm run dist:dir`)
  return 1
}

process.exit(main())
