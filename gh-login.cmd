@echo off
chcp 65001 > nul
rem ASCII-only wrapper. One-time GitHub auth for release uploads; credentials persist in Windows Credential Manager.
setlocal
where gh >nul 2>&1
if errorlevel 1 (
  echo [ERROR] gh CLI not found in PATH - install GitHub CLI first: https://cli.github.com/
  pause
  exit /b 1
)
gh auth login --hostname github.com --git-protocol ssh --web
if errorlevel 1 (
  echo [ERROR] login failed - run this script again.
  pause
  exit /b 1
)
gh auth status
echo.
echo [DONE] Logged in. Now double-click release.cmd to publish a new version.
pause
