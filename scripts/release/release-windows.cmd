@echo off
rem Aziya release helper: Windows target only (rebuild / partial release)
chcp 65001 > nul
setlocal
cd /d "%~dp0\..\.."
node scripts\release\release.mjs --target=windows %*
endlocal
