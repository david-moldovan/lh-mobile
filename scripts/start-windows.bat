@echo off
setlocal

set "SCRIPT_DIR=%~dp0"
for %%I in ("%SCRIPT_DIR%..") do set "REPO_DIR=%%~fI"

cd /d "%REPO_DIR%" || exit /b 1

where npm >nul 2>&1
if errorlevel 1 (
  echo Error: npm is not installed or not in PATH.
  pause
  exit /b 1
)

if not exist "%REPO_DIR%\node_modules" (
  echo Installing dependencies...
  call npm ci
  if errorlevel 1 (
    pause
    exit /b 1
  )
  call npm run plugins:setup
  if errorlevel 1 (
    pause
    exit /b 1
  )
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$desktop = [Environment]::GetFolderPath('Desktop');" ^
  "if (Test-Path $desktop) {" ^
  "  $ws = New-Object -ComObject WScript.Shell;" ^
  "  $sc = $ws.CreateShortcut((Join-Path $desktop 'LearnHarness.lnk'));" ^
  "  $sc.TargetPath = '%REPO_DIR%\scripts\start-windows.bat';" ^
  "  $sc.WorkingDirectory = '%REPO_DIR%';" ^
  "  $sc.IconLocation = '%REPO_DIR%\build\icon.ico';" ^
  "  $sc.Description = 'LearnHarness';" ^
  "  $sc.Save();" ^
  "}" >nul 2>&1

call npm run desktop:dev
