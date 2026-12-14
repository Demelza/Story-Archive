@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0setup\bootstrap.ps1" %*
set "viewer_exit=%errorlevel%"
if not "%viewer_exit%"=="0" (
    echo.
    echo Setup failed. The error above explains which step needs attention.
    pause
)
exit /b %viewer_exit%
