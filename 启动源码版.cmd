@echo off
setlocal EnableExtensions
rem 启动环境可能被裁过 PATH：先补回系统目录，保证 chcp / robocopy / where 可用
set "PATH=%SystemRoot%\system32;%SystemRoot%;%SystemRoot%\System32\Wbem;%PATH%"
chcp 65001 >nul
title Aziya 源码版（最新源码效果）
cd /d "%~dp0"

echo ============================================================
echo   Aziya 源码版启动器
echo   先构建最新源码，再开一个独立窗口看效果；
echo   不会动已安装的 Aziya，也不会动 8201 上的后端。
echo ============================================================

rem 清掉宿主（WorkBuddy / CI 等）注入的变量，否则 Electron 会退化成纯 Node 秒退
set "ELECTRON_RUN_AS_NODE="
set "NODE_OPTIONS="
set "OPENAZIYA_DEV="
set "AZIYA_DEV="

rem 不依赖 PATH 找 node（双击启动时 PATH 里常常没有 node/npm）
set "NODE_EXE="
if exist "%ProgramFiles%\nodejs\node.exe" set "NODE_EXE=%ProgramFiles%\nodejs\node.exe"
if not defined NODE_EXE if exist "%LOCALAPPDATA%\Programs\nodejs\node.exe" set "NODE_EXE=%LOCALAPPDATA%\Programs\nodejs\node.exe"
if not defined NODE_EXE if exist "%APPDATA%\nvm" (
  for /d %%V in ("%APPDATA%\nvm\v*") do if not defined NODE_EXE if exist "%%~V\node.exe" set "NODE_EXE=%%~V\node.exe"
)
if not defined NODE_EXE if exist "%USERPROFILE%\.workbuddy\binaries\node\versions" (
  for /d %%V in ("%USERPROFILE%\.workbuddy\binaries\node\versions\*") do if not defined NODE_EXE if exist "%%~V\node.exe" set "NODE_EXE=%%~V\node.exe"
)
if not defined NODE_EXE for /f "delims=" %%N in ('where node 2^>nul') do if not defined NODE_EXE set "NODE_EXE=%%N"
if not defined NODE_EXE goto nonode
"%NODE_EXE%" -v >nul 2>&1 || goto nonode
echo   Node：%NODE_EXE%
rem vite / esbuild 的子进程会按 PATH 找 node，把 node 目录放进 PATH 最前面
for %%I in ("%NODE_EXE%") do set "PATH=%%~dpI;%PATH%"

rem 源码态默认只吃编译进壳里的几个节点；显式 external 才会加载仓库 node-packages 里的全部节点包
set "AZIYA_PACKAGES_MODE=external"
rem 后端另起一个端口（8211），不碰已装版在 8201 上的后端
set "MOCK_PORT=8211"
rem 源码后端读写"工作流快照"（复制自 ~\.aziya\workflows），不直接改你的真实数据目录
set "AZIYA_SRC_WS=%LOCALAPPDATA%\AziyaSourceView-ws"
if not exist "%AZIYA_SRC_WS%\data" mkdir "%AZIYA_SRC_WS%\data"
if exist "%USERPROFILE%\.aziya\workflows" (
  robocopy "%USERPROFILE%\.aziya\workflows" "%AZIYA_SRC_WS%\workflows" /E /NFL /NDL /NJH /NJS /NP >nul
  if errorlevel 8 goto fail
)
set "AZIYA_DATA_ROOT=%AZIYA_SRC_WS%\data"
set "AZIYA_PRIVATE_ROOT=%AZIYA_SRC_WS%"

echo.
echo [1/5] 构建前端界面（约 30 秒）...
"%NODE_EXE%" src\sys-build-frontend.mjs
if errorlevel 1 goto fail

echo.
echo [2/5] 准备 esbuild 并构建桌面主进程...
rem 工作区里的 esbuild.exe 可能被系统拒绝执行，复制到 TEMP 再指给构建脚本
set "ESBIN=%TEMP%\aziya-src-bin\esbuild.exe"
if not exist "%TEMP%\aziya-src-bin" mkdir "%TEMP%\aziya-src-bin"
copy /y "node_modules\@esbuild\win32-x64\esbuild.exe" "%ESBIN%" >nul
set "ESBUILD_BINARY_PATH=%ESBIN%"
"%NODE_EXE%" src\sys-build-electron.ts
if errorlevel 1 goto fail

echo.
echo [3/5] 准备 Electron 运行时（首次约 360 MB，只需一次）...
rem 工作区里 node_modules\electron 的 exe 可能被系统拒绝执行，复制到工作区外再跑
set "ELCACHE=%LOCALAPPDATA%\AziyaSourceView-electron"
if not exist "%ELCACHE%\electron.exe" (
  robocopy "node_modules\electron\dist" "%ELCACHE%" /E /NFL /NDL /NJH /NJS /NP >nul
  if errorlevel 8 goto fail
)
set "ELECTRON_OVERRIDE_DIST_PATH=%ELCACHE%"

echo.
echo [4/5] 隔离用户目录（不影响已装版本的窗口状态与缓存）...
set "AZIYA_USER_DATA_DIR=%LOCALAPPDATA%\AziyaSourceView"

echo [5/5] 启动窗口...
echo      关闭窗口即退出。日志都在本窗口里。
"%NODE_EXE%" dist-electron\launch.cjs
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" goto failrc
exit /b 0

:nonode
echo.
echo 启动失败：找不到可用的 node.exe。
echo 请确认已安装 Node.js（通常在 C:\Program Files\nodejs），或把 node 所在目录加进 PATH 后重试。
pause
exit /b 1

:fail
echo.
echo 启动失败：报错见上面输出。
pause
exit /b 1

:failrc
echo.
echo Aziya 异常退出（退出码 %RC%）。
pause
exit /b %RC%
