@echo off
setlocal
cd /d "%~dp0"

if "%PORT%"=="" set "PORT=5000"

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\webui_ctl.ps1" -Action stop -Port %PORT%
set "EXIT_CODE=%ERRORLEVEL%"

if /I not "%~1"=="--quiet" (
    timeout /t 2 /nobreak >nul
)

exit /b %EXIT_CODE%
