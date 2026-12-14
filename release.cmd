@echo off
chcp 65001 > nul
rem ASCII-only wrapper: main logic lives in release.cjs (Node handles UTF-8 safely; batch + Chinese = mojibake on GBK console)
setlocal
cd /d "%~dp0"
node release.cjs %*
endlocal
