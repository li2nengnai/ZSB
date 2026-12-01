<#
.SYNOPSIS
    本机一键构建 ZSB Studio Windows 桌面安装包（NSIS）。

.DESCRIPTION
    依次检查 node / npm / cargo，构建前端生产包，调用 Tauri 产出 NSIS 安装包，
    规范化复制为 dist/ZSB-Studio-windows-setup.exe，生成 SHA-256 校验文件，
    并默认复制一份到当前用户桌面且校验两端哈希一致。

.PARAMETER SkipDesktopCopy
    跳过复制到桌面这一步（仍会生成 dist 安装包与 .sha256 校验文件）。

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\build_windows_desktop.ps1

.EXAMPLE
    powershell -ExecutionPolicy Bypass -File scripts\build_windows_desktop.ps1 -SkipDesktopCopy
#>

[CmdletBinding()]
param(
    [switch]$SkipDesktopCopy
)

$ErrorActionPreference = "Stop"

$RepoRoot = Split-Path -Parent $PSScriptRoot
$InstallerName = "ZSB-Studio-windows-setup.exe"
$DistDir = Join-Path $RepoRoot "dist"
$TargetPath = Join-Path $DistDir $InstallerName
$ChecksumPath = "$TargetPath.sha256"
$BundleDir = Join-Path $RepoRoot "frontend/src-tauri/target/release/bundle/nsis"

function Assert-CommandExists {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][string]$InstallHint
    )

    $command = Get-Command -Name $Name -ErrorAction SilentlyContinue
    if ($null -eq $command) {
        throw "未找到 $Name，无法继续。$InstallHint"
    }
    Write-Host "[OK] 已检测到 $Name：$($command.Source)"
}

function Invoke-NativeStep {
    param(
        [Parameter(Mandatory = $true)][string]$Command,
        [Parameter(Mandatory = $true)][string[]]$Arguments,
        [Parameter(Mandatory = $true)][string]$Label
    )

    Write-Host ""
    Write-Host "[RUN] $Label"
    Write-Host "      $Command $($Arguments -join ' ')"
    & $Command @Arguments
    if ($LASTEXITCODE -ne 0) {
        throw "$Label 失败（退出码 $LASTEXITCODE）。"
    }
}

Write-Host "============================================================"
Write-Host " ZSB Studio Windows 桌面安装包构建"
Write-Host " 仓库目录：$RepoRoot"
Write-Host "============================================================"

Push-Location -LiteralPath $RepoRoot
try {
    Assert-CommandExists -Name "node" -InstallHint "请安装 Node.js 20 或更高版本，并确保 node 在 PATH 中。"
    Assert-CommandExists -Name "npm" -InstallHint "请安装 Node.js（自带 npm），并确保 npm 在 PATH 中。"
    Assert-CommandExists -Name "cargo" -InstallHint "请安装 Rust stable（https://rustup.rs），并确保 cargo 在 PATH 中。"

    $nodeVersion = (& node --version).Trim()
    if ($LASTEXITCODE -ne 0) { throw "node --version 执行失败。" }
    $npmVersion = (& npm --version).Trim()
    if ($LASTEXITCODE -ne 0) { throw "npm --version 执行失败。" }
    $cargoVersion = (& cargo --version).Trim()
    if ($LASTEXITCODE -ne 0) { throw "cargo --version 执行失败。" }
    Write-Host "[INFO] Node.js $nodeVersion / npm $npmVersion / $cargoVersion"

    if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot "frontend/package.json") -PathType Leaf)) {
        throw "未找到 frontend/package.json，请确认脚本位于仓库 scripts/ 目录下。"
    }
    if (-not (Test-Path -LiteralPath (Join-Path $RepoRoot "frontend/src-tauri/tauri.conf.json") -PathType Leaf)) {
        throw "未找到 frontend/src-tauri/tauri.conf.json。"
    }

    Invoke-NativeStep -Command "npm" -Arguments @("--prefix", "frontend", "run", "build") -Label "构建前端生产包（npm --prefix frontend run build）"

    Invoke-NativeStep -Command "npm" -Arguments @("--prefix", "frontend", "run", "tauri", "build", "--", "--bundles", "nsis") -Label "构建 Tauri NSIS 安装包（npm --prefix frontend run tauri build -- --bundles nsis）"

    if (-not (Test-Path -LiteralPath $BundleDir -PathType Container)) {
        throw "未找到 NSIS 产物目录：$BundleDir"
    }

    $candidates = @(
        Get-ChildItem -LiteralPath $BundleDir -Filter "*-setup.exe" -File |
            Sort-Object -Property LastWriteTime -Descending
    )
    if ($candidates.Count -eq 0) {
        throw "在 $BundleDir 下未找到任何 *-setup.exe 安装包。"
    }

    Write-Host ""
    Write-Host "[INFO] 找到 $($candidates.Count) 个 NSIS 安装包："
    foreach ($candidate in $candidates) {
        Write-Host ("       - {0} ({1:N0} 字节, {2:yyyy-MM-dd HH:mm:ss})" -f $candidate.FullName, $candidate.Length, $candidate.LastWriteTime)
    }

    $installer = $candidates[0]
    Write-Host "[INFO] 选用最新产物：$($installer.FullName)"

    New-Item -ItemType Directory -Force -Path $DistDir | Out-Null
    Copy-Item -LiteralPath $installer.FullName -Destination $TargetPath -Force

    $targetItem = Get-Item -LiteralPath $TargetPath
    $size = [int64]$targetItem.Length
    if ($size -le 0) {
        throw "复制后的安装包为空：$TargetPath"
    }

    $hash = (Get-FileHash -LiteralPath $TargetPath -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -notmatch "^[0-9a-f]{64}$") {
        throw "计算出的 SHA-256 格式异常：$hash"
    }

    $checksumLine = "$hash  $InstallerName"
    Set-Content -LiteralPath $ChecksumPath -Value $checksumLine -Encoding ascii

    Write-Host ""
    Write-Host "============================================================"
    Write-Host "[OK] 安装包：$TargetPath"
    Write-Host ("[OK] 文件大小：{0:N0} 字节（{1:N2} MiB）" -f $size, ($size / 1MB))
    Write-Host "[OK] SHA-256：$hash"
    Write-Host "[OK] 校验文件：$ChecksumPath"
    Write-Host "============================================================"

    if ($SkipDesktopCopy) {
        Write-Host "[SKIP] 已指定 -SkipDesktopCopy，跳过复制到桌面。"
    }
    else {
        $desktopDir = [Environment]::GetFolderPath('Desktop')
        if ([string]::IsNullOrWhiteSpace($desktopDir)) {
            throw "无法定位当前用户桌面目录（[Environment]::GetFolderPath('Desktop') 返回空值）。"
        }

        $desktopTarget = Join-Path $desktopDir $InstallerName
        Copy-Item -LiteralPath $TargetPath -Destination $desktopTarget -Force

        $desktopItem = Get-Item -LiteralPath $desktopTarget
        $desktopHash = (Get-FileHash -LiteralPath $desktopTarget -Algorithm SHA256).Hash.ToLowerInvariant()
        if ($desktopHash -ne $hash) {
            throw "桌面副本 SHA-256 与原产物不一致：$desktopHash != $hash"
        }
        if ([int64]$desktopItem.Length -ne $size) {
            throw "桌面副本大小与原产物不一致：$($desktopItem.Length) != $size"
        }

        Write-Host "[OK] 已复制到桌面并校验通过：$desktopTarget"
    }

    Write-Host ""
    Write-Host "构建完成。"
}
finally {
    Pop-Location
}
