@echo off
setlocal
set "NODE_USE_SYSTEM_CA=1"
powershell.exe -NoLogo -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0install-gwork.ps1"
exit /b %errorlevel%
