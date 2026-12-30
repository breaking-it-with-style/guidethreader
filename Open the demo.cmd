@echo off
cd /d "%~dp0"
set "NODE=node"
if exist "%~dp0node.exe" set "NODE=%~dp0node.exe"
"%NODE%" -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>nul
if errorlevel 1 (
  echo This needs Node 24 or newer. Get it from https://nodejs.org, then open this again.
  pause
  exit /b 1
)
set "GGC_OPEN=1"
echo Close this window to stop the demo.
"%NODE%" phase4c/preview.mjs
pause
