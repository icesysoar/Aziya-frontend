@echo off
chcp 65001 > nul
rem ASCII-only wrapper: main logic lives in scripts/release/release.mjs
setlocal
cd /d "%~dp0"
node scripts\release\release.mjs %*
endlocal
