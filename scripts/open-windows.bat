@echo off
setlocal

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "REPO_DIR=%%~fI"
set "APP_EXE=%REPO_DIR%\dist\win-unpacked\LearnHarness.exe"

if not exist "%APP_EXE%" (
  echo Error: built app not found at "%APP_EXE%"
  echo Run "npm run desktop:win" first.
  pause
  exit /b 1
)

start "" /d "%REPO_DIR%\dist\win-unpacked" "%APP_EXE%"
