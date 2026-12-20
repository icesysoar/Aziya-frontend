# aziya-agent-launch.ps1 — Agent 调起 / 探活 Aziya 壳的唯一入口（本机回环，非远程面）；cmd/双击环境请走同目录 aziya-agent-launch.cmd（.ps1 直接执行会被文件关联当文档打开）
# 用法：
#   powershell -ExecutionPolicy Bypass -File aziya-agent-launch.ps1 status   # 只探活，输出 JSON，不启动
#   powershell -ExecutionPolicy Bypass -File aziya-agent-launch.ps1 start    # 未在跑则拉起 Aziya.exe 并等就绪（≤60s）
#   powershell -ExecutionPolicy Bypass -File aziya-agent-launch.ps1 invoke -Command shell_capabilities
# 就绪判定：GET /api/health 回 app=aziya-shell，且 GET /api/automation/tools 回 200（canvas 桥已接）。
param(
  [Parameter(Position = 0)][string]$Mode = 'status',
  [string]$Command = 'shell_capabilities',
  [Alias('Args')][object]$InvokeArgs,
  [string]$ArgsB64 = '',
  [int]$TimeoutSec = 60,
  [int]$DebugPort = 0
)
$ErrorActionPreference = 'SilentlyContinue'
# 2026-12-14 -DebugPort 转正：命令行 --remote-debugging-port 被 Electron fuse 焊死（bad option），壳只认**用户级**环境变量 AZIYA_CDP_PORT（进程内 appendSwitch 读）—— explorer 代理不继承本会话环境，写会话变量没用，必须写用户级；写入后需重启壳才读到
if ($DebugPort -gt 0 -and $DebugPort -le 65535) {
  [Environment]::SetEnvironmentVariable('AZIYA_CDP_PORT', "$DebugPort", 'User')
}
$Root = Split-Path -Parent $PSScriptRoot   # 本脚本在 <安装根>\node-packages\ → 安装根就是上一级
$Exe = Join-Path $Root 'Aziya.exe'
if (-not (Test-Path $Exe)) { $Exe = Join-Path $Root 'out\win-unpacked\Aziya.exe' }   # 开发目录形态兜底
$Base = 'http://127.0.0.1:8201'
$Token = 'mock'

function Get-Status {
  $h = $null
  try { $h = Invoke-RestMethod -Uri "$Base/api/health" -Headers @{ Authorization = "Bearer $Token" } -TimeoutSec 3 } catch {}
  $tools = $false
  try { $r = Invoke-WebRequest -Uri "$Base/api/automation/tools" -Headers @{ Authorization = "Bearer $Token" } -TimeoutSec 3 -UseBasicParsing; $tools = ($r.StatusCode -eq 200) } catch {}
  return @{ ready = [bool]($h -and $h.app -eq 'aziya-shell'); automationReady = $tools;
            app = if ($h) { $h.app } else { $null }; pid = if ($h) { $h.pid } else { $null };
            version = if ($h) { $h.version } else { $null }; contractVersion = if ($h) { $h.contractVersion } else { $null };
            automationVersion = if ($h -and $h.automation) { $h.automation.version } else { $null };
            base = $Base; token = $Token; exe = $Exe }
}

function Wait-Ready {
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  while ((Get-Date) -lt $deadline) {
    $s = Get-Status
    if ($s.ready -and $s.automationReady) { return $s }
    Start-Sleep -Milliseconds 800
  }
  return Get-Status
}

switch ($Mode) {
  'status' { Get-Status | ConvertTo-Json -Compress }
  'start' {
    $s = Get-Status
    if (-not ($s.ready -and $s.automationReady)) {
      if (-not (Test-Path $Exe)) { @{ ok = $false; error = "找不到 Aziya.exe（$Exe）"; base = $Base } | ConvertTo-Json -Compress; exit 1 }
      # 经 explorer 代理起进程：等同用户双击 —— 既脱离调用方的 job object（宿主退出不会连带杀壳），
      # 又有完整桌面环境（2026-12-08 实测：Start-Process 起的壳随宿主 job 被杀；WMI 起的壳窗口全白但进程活着，两种都是 Agent 端「白屏」的根因）
      # 2026-12-14 实测补刀：工作区路径含非 ASCII（如 F:\临时\…）时，explorer 代理拉起 Aziya.exe **无声失败**（无进程、无端口，等满 60s 超时）—— 同一台机器同一代理，%LOCALAPPDATA% 纯英文路径秒起。这就是包作者「start 三分钟起不来」的根因。
      # 2026-12-14 非 ASCII 快判：本仓 exe 路径含非 ASCII 字符 ⇒ explorer 代理拉起**必**无声失败，不再白等 60s —— 直接走装机版；装机版缺失才按原路硬试（留诊断线索）
      $ExeAscii = $true
      foreach ($ch in $Exe.ToCharArray()) { if ([int]$ch -gt 127) { $ExeAscii = $false; break } }
      $InstalledExe = Join-Path $env:LOCALAPPDATA 'Programs\Aziya\Aziya.exe'
      if (-not $ExeAscii -and ($InstalledExe -ne $Exe) -and (Test-Path $InstalledExe)) {
        Start-Process -FilePath 'explorer.exe' -ArgumentList $InstalledExe | Out-Null
        $s = Wait-Ready
        if ($s.ready -and $s.automationReady) { $s.exe = $InstalledExe; $s.fallback = 'installed-nonascii' }
      } else {
        if ($DebugPort -gt 0) { Start-Process -FilePath 'explorer.exe' -ArgumentList ('"' + $Exe + '" --remote-debugging-port=' + $DebugPort) | Out-Null }
        else { Start-Process -FilePath 'explorer.exe' -ArgumentList $Exe | Out-Null }
        $s = Wait-Ready
      }
      # 2026-12-14 兜底：本仓 exe（开发目录，可能在非 ASCII 路径下）拉起失败且环境干净（无残留进程、端口空）⇒ 自动改拉**装机版**（%LOCALAPPDATA%\Programs\Aziya，纯英文路径）。作者在源码仓跑 start 也能拿到可用壳；开发形态专用的热改代码请先确认仓根路径纯 ASCII 或改用 npm run dev
      $staleQuick = @(Get-Process -Name Aziya -ErrorAction SilentlyContinue)
      $portQuick = $false
      try { $c = New-Object Net.Sockets.TcpClient('127.0.0.1', 8201); $c.Close(); $portQuick = $true } catch {}
      if (-not ($s.ready -and $s.automationReady) -and $staleQuick.Count -eq 0 -and -not $portQuick) {
        $InstalledExe = Join-Path $env:LOCALAPPDATA 'Programs\Aziya\Aziya.exe'
        if ($InstalledExe -ne $Exe -and (Test-Path $InstalledExe)) {
          Start-Process -FilePath 'explorer.exe' -ArgumentList $InstalledExe | Out-Null
          $s = Wait-Ready
          if ($s.ready -and $s.automationReady) { $s.exe = $InstalledExe; $s.fallback = 'installed' }
        }
      }
    }
    $s.ok = [bool]($s.ready -and $s.automationReady)
    if (-not $s.ok) {
      # 就绪失败时给 Agent 可行动的诊断（2026-12-10）：残留实例 / 后端没起 / 端口被占，按 hint 处理
      $stale = @(Get-Process -Name Aziya -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 -or $true })
      $portBusy = $false
      try { $c = New-Object Net.Sockets.TcpClient('127.0.0.1', 8201); $c.Close(); $portBusy = $true } catch {}
      $hint = if ($stale.Count -gt 0 -and -not $s.ready) { '检测到 ' + $stale.Count + ' 个残留 Aziya 进程但健康检查不通 —— 进程可能卡在退出或单实例锁未释放；先 taskkill /T /F /IM Aziya.exe 再 start' }
              elseif ($portBusy -and -not $s.ready) { '端口 8201 有监听但 /api/health 不回 aziya-shell —— 可能是别的程序占了端口，或后端还在初始化；再等 10 秒重试 status' }
              elseif ($stale.Count -gt 0) { '壳窗口在但 automation 桥未接上 —— 等几秒重试 status；超过 60 秒请重启壳' }
              else { '没有 Aziya 进程也没有端口监听 —— 拉起可能被环境拦截；请用户手动双击 Aziya.exe 确认壳本身能起' }
      $s.hint = $hint
      $s.staleProcesses = $stale.Count
      $s.portBusy = $portBusy
    }
    $s | ConvertTo-Json -Compress -Depth 4
    if (-not $s.ok) { exit 2 }
  }
  'invoke' {
    # -File 模式下参数都是字符串且引号会被剥掉：JSON 字符串就还原成对象，其余当空参；-Args 经 Alias 绑到 $InvokeArgs（原名撞自动变量 $args，永远收不到值，2026-12-09）
    $argObj = $InvokeArgs
    if ($argObj -isnot [string] -and $argObj -isnot [pscustomobject] -and $argObj -isnot [hashtable]) { $argObj = $null }
    if ($argObj -is [string] -and $argObj.Trim()) { try { $argObj = $argObj | ConvertFrom-Json } catch { $argObj = $null } }
    if ($ArgsB64.Trim()) { try { $argObj = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($ArgsB64)) | ConvertFrom-Json } catch { $argObj = $null } }
    if (-not $argObj) { $argObj = @{} }
    $body = @{ command = $Command; args = $argObj; by = 'agent-launcher' } | ConvertTo-Json -Depth 8
    try {
      $r = Invoke-RestMethod -Uri "$Base/api/automation/invoke" -Method Post -ContentType 'application/json' -Headers @{ Authorization = "Bearer $Token" } -Body $body -TimeoutSec 30
      $r | ConvertTo-Json -Depth 8 -Compress
    } catch { @{ ok = $false; error = $_.Exception.Message } | ConvertTo-Json -Compress; exit 3 }
  }
  default { @{ ok = $false; error = "未知模式：$Mode（status / start / invoke）" } | ConvertTo-Json -Compress; exit 1 }
}
