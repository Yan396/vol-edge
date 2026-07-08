# Run once: creates Desktop shortcut "期权 Vol Edge" -> open_vol_edge.bat
$ErrorActionPreference = "Stop"
$root = $PSScriptRoot
$bat = Join-Path $root "open_vol_edge.bat"
if (-not (Test-Path -LiteralPath $bat)) {
  Write-Error "Missing: $bat"
  exit 1
}

$desk = [Environment]::GetFolderPath("Desktop")
$lnkPath = Join-Path $desk "期权 Vol Edge.lnk"

$shell = New-Object -ComObject WScript.Shell
$sc = $shell.CreateShortcut($lnkPath)
$sc.TargetPath = $bat
$sc.WorkingDirectory = $root
$sc.Description = "启动本地 Vol Edge 期权波动率仪表盘 (API 8000 + Vite 5173)"
$sc.Save()

Write-Host "Created: $lnkPath"
