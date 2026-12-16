@echo off
for %%F in (private\profile.json private\consent.json private\login-secret.dpapi node_modules\playwright\package.json) do if not exist "%~dp0%%F" goto setup
powershell.exe -NoLogo -NoProfile -STA -WindowStyle Hidden -ExecutionPolicy Bypass -File "%~dp0scripts\open-main.ps1"
exit /b %errorlevel%
:setup
call "%~dp0scripts\setup-neis.cmd"
exit /b %errorlevel%
