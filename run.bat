@echo off
setlocal
cd /d "%~dp0"
set "viewer_dotnet=%~dp0.tools\dotnet-win-x64\dotnet.exe"
if not exist "%viewer_dotnet%" set "viewer_dotnet=dotnet"
if not exist "%~dp0app\StoryViewer.dll" (
    echo Run install.bat first to set up the viewer and import your game files.
    pause
    exit /b 1
)
"%viewer_dotnet%" "%~dp0app\StoryViewer.dll" %*
set "viewer_exit=%errorlevel%"
if not "%viewer_exit%"=="0" (
    echo.
    echo The viewer could not start. Run install.bat if dependencies are missing.
    pause
)
exit /b %viewer_exit%
