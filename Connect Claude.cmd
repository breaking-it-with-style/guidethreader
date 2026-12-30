@echo off
rem Signs the app in to your own Claude plan. Only for this app, nothing else on your PC changes.
cd /d "%~dp0"
set "CLAUDE=%GGC_CLAUDE_PROGRAM%"
if not defined CLAUDE for /f "delims=" %%P in ('where claude.exe 2^>nul') do if not defined CLAUDE set "CLAUDE=%%P"
if not defined CLAUDE if exist "%USERPROFILE%\.local\bin\claude.exe" set "CLAUDE=%USERPROFILE%\.local\bin\claude.exe"
if not defined CLAUDE (
  echo Claude Code isn't on this PC yet. Get it from https://claude.com/claude-code, then open this again.
  pause
  exit /b 1
)
set "CLAUDE_CONFIG_DIR=%~dp0data\my-guides\claude\config"
if not exist "%CLAUDE_CONFIG_DIR%" mkdir "%CLAUDE_CONFIG_DIR%"
echo This signs the app in to your own Claude account. The pages it writes use your plan.
"%CLAUDE%" auth login
if errorlevel 1 (echo That didn't work. Open this again to retry.) else (echo Connected. Start the app and turn Claude on under Settings.)
pause
