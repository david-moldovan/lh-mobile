<#
.SYNOPSIS
    Uninstall mLearn from Windows.
.DESCRIPTION
    Runs the NSIS uninstaller if present, removes shortcuts and %LOCALAPPDATA%\mLearn,
    and preserves %APPDATA%\mLearn unless -PurgeData is passed.
.PARAMETER PurgeData
    Also delete user data in %APPDATA%\mLearn.
.PARAMETER Silent
    Run without interactive confirmation prompts.
.PARAMETER Help
    Show this help message and exit.
#>
[CmdletBinding()]
param(
    [switch]$PurgeData,
    [switch]$Silent,
    [switch]$Help
)

$ErrorActionPreference = "Stop"

$AppName = "mLearn"
$LocalInstallDir = Join-Path $env:LOCALAPPDATA $AppName
$UserDataDir = Join-Path $env:APPDATA $AppName

if ($Help) {
    Write-Host @"
Uninstall mLearn from Windows.

Usage:
  uninstall.ps1 [-PurgeData] [-Silent] [-Help]

Options:
  -PurgeData    Also delete user data in %APPDATA%\mLearn (preserved by default).
  -Silent       Run without interactive confirmation prompts.
  -Help         Show this help message and exit.
"@
    exit 0
}

function Write-Log {
    param([string]$Message)
    Write-Host "[mLearn] $Message"
}

function Find-NsisUninstaller {
    $candidates = @(
        (Join-Path $env:LOCALAPPDATA "Programs\$AppName\Uninstall $AppName.exe"),
        (Join-Path $env:ProgramFiles "$AppName\Uninstall $AppName.exe")
    )
    foreach ($candidate in $candidates) {
        if ($candidate -and (Test-Path $candidate)) {
            return $candidate
        }
    }

    $regPaths = @(
        "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
        "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
        "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
    )
    foreach ($regPath in $regPaths) {
        $entry = Get-ItemProperty -Path $regPath -ErrorAction SilentlyContinue |
            Where-Object { ($_.DisplayName -eq $AppName -or $_.DisplayName -like "$AppName *") -and $_.UninstallString } |
            Select-Object -First 1
        if ($entry) {
            $raw = [string]$entry.UninstallString
            $exe = $raw.Trim().Trim('"')
            if ($exe -match '^([^"]+\.exe)') {
                $exe = $Matches[1]
            }
            if (Test-Path $exe) {
                return $exe
            }
        }
    }
    return $null
}

$uninstaller = Find-NsisUninstaller
if ($uninstaller) {
    Write-Log "Running NSIS uninstaller: $uninstaller"
    $argsList = if ($Silent) { @("/S") } else { @() }
    if ($argsList.Count -gt 0) {
        Start-Process -FilePath $uninstaller -ArgumentList $argsList -Wait | Out-Null
    } else {
        Start-Process -FilePath $uninstaller -Wait | Out-Null
    }
}

$startMenuShortcut = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs\$AppName.lnk"
if (Test-Path $startMenuShortcut) {
    Remove-Item -LiteralPath $startMenuShortcut -Force
    Write-Log "Removed Start Menu shortcut: $startMenuShortcut"
}

$desktopDir = [Environment]::GetFolderPath("Desktop")
if ($desktopDir) {
    $desktopShortcut = Join-Path $desktopDir "$AppName.lnk"
    if (Test-Path $desktopShortcut) {
        Remove-Item -LiteralPath $desktopShortcut -Force
        Write-Log "Removed Desktop shortcut: $desktopShortcut"
    }
}

if (Test-Path $LocalInstallDir) {
    Remove-Item -LiteralPath $LocalInstallDir -Recurse -Force
    Write-Log "Removed $LocalInstallDir"
}

if ($PurgeData -and (Test-Path $UserDataDir)) {
    $shouldDelete = $Silent
    if (-not $shouldDelete) {
        $reply = Read-Host "[mLearn] Delete all user data in $UserDataDir? [y/N]"
        $shouldDelete = ($reply -match '^[Yy]([Ee][Ss])?$')
    }
    if ($shouldDelete) {
        Remove-Item -LiteralPath $UserDataDir -Recurse -Force
        Write-Log "Deleted user data: $UserDataDir"
    } else {
        Write-Log "Preserved user data: $UserDataDir"
    }
} elseif (Test-Path $UserDataDir) {
    Write-Log "Preserved user data: $UserDataDir (pass -PurgeData to remove it)"
}

Write-Log "$AppName uninstall complete."
