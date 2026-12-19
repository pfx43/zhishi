# Sync or bump Zhishi app version across desktop, frontend, backend, and Android.
# Canonical source of truth: desktop/app/package.json ("version")
#
# Usage (from repo root):
#   powershell -ExecutionPolicy Bypass -File scripts/bump-version.ps1 -Bump patch
#   powershell -ExecutionPolicy Bypass -File scripts/bump-version.ps1 -Bump minor
#   powershell -ExecutionPolicy Bypass -File scripts/bump-version.ps1 -Version 0.5.0
#   powershell -ExecutionPolicy Bypass -File scripts/bump-version.ps1 -Bump sync
#   powershell -ExecutionPolicy Bypass -File scripts/bump-version.ps1 -Bump patch -DryRun

param(
  [ValidateSet("sync", "patch", "minor", "major")]
  [string]$Bump = "sync",
  [string]$Version = "",
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"
$Root = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Utf8NoBom = New-Object System.Text.UTF8Encoding($false)

function Read-Utf8([string]$Path) {
  return [System.IO.File]::ReadAllText($Path, $Utf8NoBom)
}

function Write-Utf8([string]$Path, [string]$Text) {
  if ($DryRun) {
    Write-Host "  [DryRun] would update $Path"
    return
  }
  [System.IO.File]::WriteAllText($Path, $Text, $Utf8NoBom)
}

$DesktopPkgPath = Join-Path $Root "desktop\app\package.json"
$FrontendPkgPath = Join-Path $Root "frontend\package.json"
$BackendVerPath = Join-Path $Root "backend\src\core\version.py"
$AndroidGradlePath = Join-Path $Root "android-probe\app\build.gradle"

$DesktopText = Read-Utf8 $DesktopPkgPath
$CurrentMatch = [regex]::Match($DesktopText, '"version"\s*:\s*"(\d+)\.(\d+)\.(\d+)"')
if (-not $CurrentMatch.Success) {
  throw "Could not parse SemVer version in $DesktopPkgPath"
}
$Maj = [int]$CurrentMatch.Groups[1].Value
$Min = [int]$CurrentMatch.Groups[2].Value
$Pat = [int]$CurrentMatch.Groups[3].Value
$OldVersion = "$Maj.$Min.$Pat"

if ($Version) {
  if ($Version -notmatch '^\d+\.\d+\.\d+$') {
    throw "Invalid -Version '$Version' (expected X.Y.Z)"
  }
  $NewVersion = $Version
} else {
  switch ($Bump) {
    "major" { $NewVersion = "$($Maj + 1).0.0" }
    "minor" { $NewVersion = "$Maj.$($Min + 1).0" }
    "patch" { $NewVersion = "$Maj.$Min.$($Pat + 1)" }
    default { $NewVersion = $OldVersion }
  }
}

$VersionChanged = ($NewVersion -ne $OldVersion)
$GitSha = ""
try {
  $sha = (& git -C $Root rev-parse --short HEAD 2>$null)
  if ($LASTEXITCODE -eq 0 -and $sha) { $GitSha = $sha.Trim() }
} catch {
  $GitSha = ""
}

Write-Host "==> Version: $OldVersion -> $NewVersion (git: $GitSha)"

# 1. desktop/app/package.json
$DesktopUpdated = [regex]::Replace(
  $DesktopText,
  '("version"\s*:\s*")\d+\.\d+\.\d+(")',
  ('${1}' + $NewVersion + '${2}'),
  1
)
if ($DesktopUpdated -ne $DesktopText) {
  Write-Utf8 $DesktopPkgPath $DesktopUpdated
  Write-Host "  updated desktop/app/package.json -> $NewVersion"
}

# 2. frontend/package.json
if (Test-Path $FrontendPkgPath) {
  $FrontendText = Read-Utf8 $FrontendPkgPath
  $FrontendUpdated = [regex]::Replace(
    $FrontendText,
    '("version"\s*:\s*")[^"]+(")',
    ('${1}' + $NewVersion + '${2}'),
    1
  )
  if ($FrontendUpdated -ne $FrontendText) {
    Write-Utf8 $FrontendPkgPath $FrontendUpdated
    Write-Host "  updated frontend/package.json -> $NewVersion"
  }
}

# 3. backend/src/core/version.py
$BackendContent = @"
"""应用版本号与构建元数据（由 scripts/bump-version.ps1 自动同步）。"""

from __future__ import annotations

APP_VERSION = "$NewVersion"
GIT_SHA = "$GitSha"
"@
$BackendContent = $BackendContent.Replace("`r`n", "`n") + "`n"
$BackendPrev = if (Test-Path $BackendVerPath) { Read-Utf8 $BackendVerPath } else { "" }
if ($BackendPrev -ne $BackendContent) {
  Write-Utf8 $BackendVerPath $BackendContent
  Write-Host "  updated backend/src/core/version.py -> $NewVersion ($GitSha)"
}

# 4. android-probe/app/build.gradle
if (Test-Path $AndroidGradlePath) {
  $GradleText = Read-Utf8 $AndroidGradlePath
  $GradleUpdated = [regex]::Replace(
    $GradleText,
    '(versionName\s+")[^"]+(")',
    ('${1}' + $NewVersion + '${2}'),
    1
  )
  if ($VersionChanged) {
    $CodeMatch = [regex]::Match($GradleUpdated, 'versionCode\s+(\d+)')
    if ($CodeMatch.Success) {
      $NextCode = [int]$CodeMatch.Groups[1].Value + 1
      $GradleUpdated = [regex]::Replace(
        $GradleUpdated,
        '(versionCode\s+)\d+',
        ('${1}' + $NextCode),
        1
      )
      Write-Host "  updated android-probe/app/build.gradle -> versionName $NewVersion, versionCode $NextCode"
    }
  } elseif ($GradleUpdated -ne $GradleText) {
    Write-Host "  updated android-probe/app/build.gradle -> versionName $NewVersion"
  }
  if ($GradleUpdated -ne $GradleText) {
    Write-Utf8 $AndroidGradlePath $GradleUpdated
  }
}

Write-Host "DONE: version=$NewVersion sha=$GitSha"
