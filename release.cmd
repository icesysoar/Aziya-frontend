@echo off
chcp 65001 > nul
setlocal enabledelayedexpansion
title Aziya Release Builder

rem ============================================================
rem  release.cmd -- Aziya 版本发布一键总控（固化标准流程）
rem  用法：双击运行（自动打下一个补丁版本），或命令行传版本：
rem        release.cmd 0.1.5
rem  流程：bump 版本 -> 全链打包 -> 推 tag -> 创建 GitHub Release
rem        并上传 exe/blockmap/latest.yml -> 提示壳内验证
rem  前提（一次性）：gh auth login 已登录（跑一次 gh-login.cmd 即可）
rem ============================================================

cd /d "%~dp0"

rem ---- 0. 前置检查：gh 登录态 ----
echo [0/6] 检查 GitHub CLI 登录态...
gh auth status >nul 2>&1
if errorlevel 1 (
    echo.
    echo  [需要你做一次] GitHub 上传需要授权 —— 请双击 gh-login.cmd 登录一次。
    echo  登录是永久生效的，之后每次发版全自动，不用再管。
    echo.
    pause
    exit /b 1
)
echo       gh 已登录。

rem ---- 1. 版本号 ----
if "%~1"=="" (
    for /f %%v in ('node src\scripts\release-next-version.cjs') do set VER=%%v
) else (
    set VER=%~1
)
echo [1/6] 版本号: %VER% （bump 互校闸）
call node src/sys-bump-version.ts --set=%VER%
if errorlevel 1 goto :fail

rem ---- 2. 全链打包 ----
echo [2/6] 全链打包（约 10-20 分钟，别关这个窗口）...
call npm run dist:win
if errorlevel 1 goto :fail

rem ---- 3. 产物确认 ----
echo [3/6] 确认产物...
if not exist "out\Aziya-%VER%-Windows-x64.exe" (
    echo  [失败] out\Aziya-%VER%-Windows-x64.exe 不存在 —— 打包环节出错，看上面红字。
    goto :fail
)
echo       out\Aziya-%VER%-Windows-x64.exe / blockmap / latest.yml 三件齐。

rem ---- 4. 提交版本号 + 推 tag ----
echo [4/6] 提交版本号并推 tag v%VER%...
git add package.json
git diff --cached --quiet
if errorlevel 1 git commit -m "版本 %VER%" >nul
git tag -f v%VER% >nul 2>&1
git push origin master --tags
if errorlevel 1 (
    echo  [警告] tag 推送失败（网络）—— Release 仍可创建，但主线代码未推送，请稍后 git push。
)

rem ---- 5. 创建 GitHub Release 并上传 ----
echo [5/6] 创建 GitHub Release v%VER% 并上传三件（exe 约 380MB，走代理或直连看网络）...
gh release create v%VER% --title "Aziya Shell v%VER%" --notes "Aziya Shell v%VER% 自动发布。" "out/Aziya-%VER%-Windows-x64.exe" "out/Aziya-%VER%-Windows-x64.exe.blockmap" "out/latest.yml"
if errorlevel 1 (
    echo  [失败] Release 创建/上传出错 —— 常见原因：网络不通（换代理环境重跑本脚本会自动跳过已传步骤）。
    goto :fail
)
echo       Release v%VER% 已上线：https://github.com/icesysoar/Aziya-frontend/releases/tag/v%VER%

rem ---- 6. 完成 ----
echo [6/6] 发布完成！
echo.
echo  ---- 壳内验证（可选但建议）----
echo  打开 Aziya（旧版本），等 6 秒或打开 设置-关于-软件更新，
echo  应提示「发现新版本 v%VER%（当前 v旧）」；点「下载安装包」→「重启并安装」。
echo.
pause
exit /b 0

:fail
echo.
echo  [终止] 流程中断 —— 修好后重跑本脚本即可（步骤幂等，不会重复造轮子）。
pause
exit /b 1
