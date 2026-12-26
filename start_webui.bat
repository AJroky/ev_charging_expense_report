@echo off
setlocal
cd /d "%~dp0"

if "%PORT%"=="" set "PORT=5000"

set "NO_BROWSER_ARG="
if /I "%~1"=="--no-browser" set "NO_BROWSER_ARG=-NoBrowser"

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\webui_ctl.ps1" -Action start -Port %PORT% %NO_BROWSER_ARG%
set "EXIT_CODE=%ERRORLEVEL%"

if not "%EXIT_CODE%"=="0" (
    echo.
    pause
)

exit /b %EXIT_CODE%
