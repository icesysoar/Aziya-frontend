@echo off
chcp 65001 > nul
title Aziya GitHub 登录（一次性）
rem ============================================================
rem  gh-login.cmd -- GitHub CLI 登录（只需要做一次，永久生效）
rem  登录后 release.cmd 就能自动创建 Release 并上传安装包。
rem ============================================================
echo.
echo ===== GitHub 授权（一次性）=====
echo 即将打开浏览器登录 GitHub —— 全程点确认即可。
echo 登录完成后凭据保存在本机（Windows 凭据管理器），以后发版全自动。
echo.
pause
gh auth login --hostname github.com --git-protocol ssh --web
if errorlevel 1 (
    echo.
    echo [失败] 登录未完成 —— 重跑本脚本再试一次。
    pause
    exit /b 1
)
echo.
gh auth status
echo.
echo [完成] 已登录 —— 现在可以双击 release.cmd 一键发版了。
pause
