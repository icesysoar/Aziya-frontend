@echo off
rem Aziya agent launcher: run this .cmd directly (double-click or any shell). Do NOT execute the .ps1 directly - Windows file association would open it as a text document. (ASCII-only comment: cmd.exe reads batch files in the OEM codepage, UTF-8 Chinese here turns into garbage commands.)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0aziya-agent-launch.ps1" %*
exit /b %ERRORLEVEL%
