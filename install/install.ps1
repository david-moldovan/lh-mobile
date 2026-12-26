<#
.SYNOPSIS
    Install mLearn on Windows (x64).
.DESCRIPTION
    By default, downloads and verifies the latest GitHub Release NSIS installer
    (falling back to building from source if no release has been published yet).
.PARAMETER FromSource
    Clone the repository and build mLearn locally.
.PARAMETER Version
    Install a specific release tag (e.g. v0.9.3).
.PARAMETER Branch
    Git branch, tag, or ref for -FromSource (default: main).
.PARAMETER Silent
    Run installer silently without interactive prompts.
.PARAMETER Help
    Show this help message and exit.
#>
[CmdletBinding()]
param(
    [switch]$FromSource,
    [string]$Version = "",
    [string]$Branch = "main",
    [switch]$Silent,
    [switch]$Help
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
if (Get-Variable -Name PSNativeCommandUseErrorActionPreference -ErrorAction SilentlyContinue) {
    $PSNativeCommandUseErrorActionPreference = $false
}
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
} catch {
    # Ignore on runtimes where SecurityProtocol is managed automatically.
}

$Repo = "david-moldovan/lh-mobile"
$AppName = "mLearn"
$MinNodeMajor = 24
$GitUrl = "https://github.com/$Repo.git"
$ApiBase = "https://api.github.com/repos/$Repo"
$RawBase = "https://raw.githubusercontent.com/$Repo"
$LocalInstallDir = Join-Path $env:LOCALAPPDATA $AppName
$SourceDir = Join-Path $LocalInstallDir "source"

if ($Help) {
    Write-Host @"
Install mLearn on Windows (x64).

Usage:
  install.ps1 [-FromSource] [-Version <tag>] [-Branch <ref>] [-Silent] [-Help]

Options:
  -FromSource       Clone the repository and build mLearn locally (requires git and Node.js >= $MinNodeMajor).
  -Version <tag>    Install a specific GitHub Release tag (e.g. v0.9.3).
  -Branch <ref>     Git branch, tag, or ref for -FromSource (default: main).
  -Silent           Run installer silently without interactive prompts.
  -Help             Show this help message and exit.
"@
    exit 0
}

function Invoke-Native {
    param(
        [string]$FilePath,
        [string[]]$Arguments = @()
    )
    $prevPref = $ErrorActionPreference
    $ErrorActionPreference = "Continue"
    try {
        & $FilePath @Arguments
        return $LASTEXITCODE
    } finally {
        $ErrorActionPreference = $prevPref
    }
}

function Write-Log {
    param([string]$Message)
    Write-Host "[mLearn] $Message"
}

function Get-Sha512Base64 {
    param([string]$FilePath)
    $sha512 = [System.Security.Cryptography.SHA512]::Create()
    $stream = [System.IO.File]::OpenRead($FilePath)
    try {
        $hashBytes = $sha512.ComputeHash($stream)
        return [Convert]::ToBase64String($hashBytes)
    } finally {
        $stream.Dispose()
        $sha512.Dispose()
    }
}

function Get-Sha512FromYml {
    param(
        [string]$YmlPath,
        [string]$ArtifactName
    )
    $lines = Get-Content -LiteralPath $YmlPath
    $currentUrl = ""
    $topPath = ""
    $topSha = ""

    foreach ($rawLine in $lines) {
        $line = $rawLine.TrimEnd("`r")
        if ($line -match '^path:\s*(.+)$') {
            $topPath = $Matches[1].Trim().Trim("'`"")
        } elseif ($line -match '^sha512:\s*(.+)$') {
            $topSha = $Matches[1].Trim().Trim("'`"")
        } elseif ($line -match '^\s*-\s*url:\s*(.+)$' -or $line -match '^\s+url:\s*(.+)$') {
            $currentUrl = $Matches[1].Trim().Trim("'`"")
        } elseif ($line -match '^\s+sha512:\s*(.+)$') {
            if ($currentUrl -eq $ArtifactName) {
                return $Matches[1].Trim().Trim("'`"")
            }
        }
    }

    if ($topPath -eq $ArtifactName -and -not [string]::IsNullOrEmpty($topSha)) {
        return $topSha
    }
    return ""
}

function Test-ArtifactChecksum {
    param(
        [string]$FilePath,
        [string]$YmlPath,
        [string]$ArtifactName
    )
    $expected = Get-Sha512FromYml -YmlPath $YmlPath -ArtifactName $ArtifactName
    if ([string]::IsNullOrEmpty($expected)) {
        throw "Could not find sha512 entry for '$ArtifactName' in $YmlPath."
    }
    $actual = Get-Sha512Base64 -FilePath $FilePath
    if ($actual -ne $expected) {
        throw "SHA-512 verification failed for $ArtifactName!`n  Expected: $expected`n  Actual:   $actual"
    }
    Write-Log "Verified Base64 SHA-512 for $ArtifactName."
}

function Get-HttpStatusCode {
    param($Exception)
    if ($null -ne $Exception.Response -and $null -ne $Exception.Response.StatusCode) {
        return [int]$Exception.Response.StatusCode
    }
    return 0
}

function Get-ReleaseTag {
    $url = if ($Version) {
        "$ApiBase/releases/tags/$Version"
    } else {
        "$ApiBase/releases/latest"
    }

    $headers = @{ Accept = "application/vnd.github+json" }
    try {
        $release = Invoke-RestMethod -Uri $url -Headers $headers -UseBasicParsing
        if (-not $release.tag_name) {
            throw "Could not parse tag_name from GitHub Releases API response."
        }
        return [string]$release.tag_name
    } catch {
        $statusCode = Get-HttpStatusCode -Exception $_.Exception
        if ($statusCode -eq 404) {
            return $null
        }
        throw
    }
}

function Save-Uninstaller {
    try {
        if (-not (Test-Path $LocalInstallDir)) {
            New-Item -ItemType Directory -Path $LocalInstallDir -Force | Out-Null
        }
        $dest = Join-Path $LocalInstallDir "uninstall.ps1"
        $localSibling = if ($PSScriptRoot) { Join-Path $PSScriptRoot "uninstall.ps1" } else { "" }
        if ($localSibling -and (Test-Path $localSibling)) {
            Copy-Item -LiteralPath $localSibling -Destination $dest -Force
        } else {
            Invoke-WebRequest -Uri "$RawBase/$Branch/install/uninstall.ps1" -OutFile $dest -UseBasicParsing
        }
    } catch {
        Write-Warning "Could not save uninstall.ps1 to ${LocalInstallDir}: $_"
    }
}

function Invoke-InstallerExe {
    param([string]$ExePath)
    $argsList = if ($Silent) { @("/S") } else { @() }
    Write-Log "Running installer: $ExePath $($argsList -join ' ')"
    if ($argsList.Count -gt 0) {
        $proc = Start-Process -FilePath $ExePath -ArgumentList $argsList -Wait -PassThru
    } else {
        $proc = Start-Process -FilePath $ExePath -Wait -PassThru
    }
    if ($proc.ExitCode -ne 0) {
        throw "Installer exited with code $($proc.ExitCode)."
    }
}

function New-AppShortcut {
    param(
        [string]$ShortcutPath,
        [string]$TargetPath,
        [string]$WorkingDirectory
    )
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut($ShortcutPath)
    $shortcut.TargetPath = $TargetPath
    $shortcut.WorkingDirectory = $WorkingDirectory
    $shortcut.Description = "mLearn"
    $shortcut.Save()
}

function Install-FromRelease {
    param([string]$Tag)
    $ver = $Tag.TrimStart("v")
    $releaseBase = "https://github.com/$Repo/releases/download/$Tag"
    $feedName = "latest.yml"
    $artifact = "$AppName-$ver-x64-setup.exe"

    $tempDir = Join-Path ([System.IO.Path]::GetTempPath()) ("mlearn-install-" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $tempDir -Force | Out-Null
    try {
        $feedPath = Join-Path $tempDir $feedName
        $artifactPath = Join-Path $tempDir $artifact

        Write-Log "Downloading $artifact and $feedName ($Tag)..."
        Invoke-WebRequest -Uri "$releaseBase/$feedName" -OutFile $feedPath -UseBasicParsing
        Invoke-WebRequest -Uri "$releaseBase/$artifact" -OutFile $artifactPath -UseBasicParsing
        Test-ArtifactChecksum -FilePath $artifactPath -YmlPath $feedPath -ArtifactName $artifact

        Invoke-InstallerExe -ExePath $artifactPath
        Save-Uninstaller
        Write-Log "$AppName $Tag installation complete!"
    } finally {
        if (Test-Path $tempDir) {
            Remove-Item -LiteralPath $tempDir -Recurse -Force -ErrorAction SilentlyContinue
        }
    }
}

function Assert-SourcePrereqs {
    if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
        throw @"
git is required for -FromSource.
Install it with winget:
  winget install Git.Git
"@
    }

    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        throw @"
Node.js >= $MinNodeMajor is required for -FromSource (for node:sqlite and module.registerHooks).
Install it with winget:
  winget install OpenJS.NodeJS.LTS
Or download from https://nodejs.org/
"@
    }

    $nodeMajor = [int](& node -p 'Number(process.versions.node.split(".")[0])')
    if ($nodeMajor -lt $MinNodeMajor) {
        $nodeVersion = (& node -v).Trim()
        throw @"
Node.js >= $MinNodeMajor is required for -FromSource (found $nodeVersion).
Upgrade with winget:
  winget install OpenJS.NodeJS.LTS
Or download from https://nodejs.org/
"@
    }

    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        throw "npm was not found on PATH. Ensure Node.js >= $MinNodeMajor is properly installed."
    }
}

function Install-FromSource {
    Assert-SourcePrereqs

    if (-not (Test-Path $LocalInstallDir)) {
        New-Item -ItemType Directory -Path $LocalInstallDir -Force | Out-Null
    }

    Write-Log "Preparing source checkout in $SourceDir (branch: $Branch)..."
    if (Test-Path (Join-Path $SourceDir ".git")) {
        if ((Invoke-Native -FilePath "git" -Arguments @("-C", $SourceDir, "fetch", "--depth", "1", "origin", $Branch)) -ne 0) { throw "git fetch failed." }
        if ((Invoke-Native -FilePath "git" -Arguments @("-C", $SourceDir, "checkout", "--force", "--detach", "FETCH_HEAD")) -ne 0) { throw "git checkout failed." }
    } else {
        if ((Invoke-Native -FilePath "git" -Arguments @("clone", "--depth", "1", "--branch", $Branch, $GitUrl, $SourceDir)) -ne 0) { throw "git clone failed." }
    }

    Push-Location $SourceDir
    try {
        foreach ($stale in @((Join-Path $SourceDir ".next\standalone"), (Join-Path $SourceDir "dist"))) {
            if (Test-Path $stale) {
                Remove-Item -LiteralPath $stale -Recurse -Force
            }
        }

        Write-Log "Installing dependencies (npm ci)..."
        if ((Invoke-Native -FilePath "npm" -Arguments @("ci")) -ne 0) { throw "npm ci failed." }

        Write-Log "Setting up plugins (npm run plugins:setup)..."
        if ((Invoke-Native -FilePath "npm" -Arguments @("run", "plugins:setup")) -ne 0) { throw "npm run plugins:setup failed." }

        Write-Log "Building web bundle (npm run build)..."
        $env:NODE_OPTIONS = "--max-old-space-size=4096"
        if ((Invoke-Native -FilePath "npm" -Arguments @("run", "build")) -ne 0) { throw "npm run build failed." }

        Write-Log "Building standalone server (node scripts/build-server.mjs)..."
        if ((Invoke-Native -FilePath "node" -Arguments @("scripts/build-server.mjs")) -ne 0) { throw "node scripts/build-server.mjs failed." }

        Write-Log "Packaging Windows NSIS installer..."
        if ((Invoke-Native -FilePath "npx" -Arguments @("electron-builder", "--win", "--x64", "--publish", "never")) -eq 0) {
            $setupExe = Get-ChildItem -Path (Join-Path $SourceDir "dist") -Filter "$AppName-*-setup.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1
            if ($null -ne $setupExe) {
                Invoke-InstallerExe -ExePath $setupExe.FullName
                Save-Uninstaller
                Write-Log "$AppName source build installation complete!"
                return
            }
        }

        Write-Warning "NSIS build did not produce a setup executable. Falling back to unpacked --dir build with shortcuts."
        if ((Invoke-Native -FilePath "npx" -Arguments @("electron-builder", "--win", "--x64", "--dir", "--publish", "never")) -ne 0) { throw "electron-builder --win --x64 --dir failed." }

        $unpackedDir = Join-Path $SourceDir "dist\win-unpacked"
        $appDir = Join-Path $LocalInstallDir "app"
        if (Test-Path $appDir) {
            Remove-Item -LiteralPath $appDir -Recurse -Force
        }
        Copy-Item -LiteralPath $unpackedDir -Destination $appDir -Recurse -Force

        $exePath = Join-Path $appDir "$AppName.exe"
        $startMenuDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
        New-AppShortcut -ShortcutPath (Join-Path $startMenuDir "$AppName.lnk") -TargetPath $exePath -WorkingDirectory $appDir
        $desktopDir = [Environment]::GetFolderPath("Desktop")
        if ($desktopDir) {
            New-AppShortcut -ShortcutPath (Join-Path $desktopDir "$AppName.lnk") -TargetPath $exePath -WorkingDirectory $appDir
        }

        Save-Uninstaller
        Write-Log "$AppName unpacked app installed to $appDir with Start Menu and Desktop shortcuts."
    } finally {
        Pop-Location
    }
}

if ($FromSource) {
    Install-FromSource
    exit 0
}

$tag = Get-ReleaseTag
if ($null -eq $tag) {
    if ($Version) {
        throw "Release '$Version' was not found on GitHub ($ApiBase/releases/tags/$Version)."
    }
    Write-Warning "No published GitHub Release found yet for $Repo. Falling back to -FromSource."
    Install-FromSource
    exit 0
}

Install-FromRelease -Tag $tag
