# Prints the path of the newest Node.js (>= 20) installed on this machine.
# Used by start.cmd when `node` isn't on the Windows PATH, e.g. when nvm is set
# up only in a Git Bash / shell profile, which a double-clicked .cmd never loads.
$ErrorActionPreference = 'SilentlyContinue'

$candidates = New-Object System.Collections.Generic.List[string]
function Add-Candidate($path) { if ($path -and (Test-Path -LiteralPath $path)) { $candidates.Add($path) } }

# Single-install locations (official installer, nvm-windows symlink).
foreach ($dir in @($env:NVM_SYMLINK, "$env:ProgramFiles\nodejs", "${env:ProgramFiles(x86)}\nodejs", "$env:LOCALAPPDATA\Programs\nodejs")) {
  if ($dir) { Add-Candidate (Join-Path $dir 'node.exe') }
}

# Version managers that keep one folder per version.
$roots = @(
  "$env:USERPROFILE\.nvm\versions\node",   # nvm (Git Bash / nvm.sh layout)
  $env:NVM_HOME, "$env:APPDATA\nvm",       # nvm-windows
  "$env:LOCALAPPDATA\fnm\node-versions",   # fnm
  "$env:APPDATA\fnm\node-versions",
  "$env:LOCALAPPDATA\Volta\tools\image\node" # Volta
)
foreach ($root in $roots) {
  if (-not $root -or -not (Test-Path -LiteralPath $root)) { continue }
  foreach ($d in Get-ChildItem -LiteralPath $root -Directory) {
    foreach ($rel in @('bin\node.exe', 'node.exe', 'installation\node.exe')) { Add-Candidate (Join-Path $d.FullName $rel) }
  }
}

# Pick the newest by the executable's own version, not by folder name
# (alphabetically "v7" sorts after "v24").
$best = $candidates | Select-Object -Unique | ForEach-Object {
  $raw = (Get-Item -LiteralPath $_).VersionInfo.ProductVersion
  $v = $null
  if ([version]::TryParse(($raw -replace '[^\d\.]', ''), [ref]$v) -and $v.Major -ge 20) {
    [pscustomobject]@{ Path = $_; Version = $v }
  }
} | Sort-Object Version -Descending | Select-Object -First 1

if ($best) { $best.Path }
