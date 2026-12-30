@echo off
chcp 65001 >nul
setlocal EnableExtensions
title Aziya 源码版（最新源码效果）
cd /d "%~dp0"

echo ============================================================
echo   Aziya 源码版启动器
echo   先构建最新源码，再开一个独立窗口看效果；
echo   不会动已安装的 Aziya，也不会动 8201 上的后端。
echo ============================================================

set "ELECTRON_RUN_AS_NODE="
set "NODE_OPTIONS="
set "OPENAZIYA_DEV="
set "AZIYA_DEV="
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
call npm run build
if errorlevel 1 goto fail

echo.
echo [2/5] 准备 esbuild 并构建桌面主进程...
rem 工作区里的 esbuild.exe 被系统拒绝执行，必须复制到 TEMP 再指给构建脚本
set "ESBIN=%TEMP%\aziya-src-bin\esbuild-0.28.2.exe"
if not exist "%ESBIN%" (
  if not exist "%TEMP%\aziya-src-bin" mkdir "%TEMP%\aziya-src-bin"
  copy /y "node_modules\@esbuild\win32-x64\esbuild.exe" "%ESBIN%" >nul
)
set "ESBUILD_BINARY_PATH=%ESBIN%"
call npm run build:electron
if errorlevel 1 goto fail

echo.
echo [3/5] 准备 Electron 运行时（首次约 360 MB，只需一次）...
rem 工作区里 node_modules\electron 的 exe 被系统拒绝执行，复制到工作区外再跑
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
node dist-electron\launch.cjs
set "RC=%ERRORLEVEL%"
if not "%RC%"=="0" goto failrc
exit /b 0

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
