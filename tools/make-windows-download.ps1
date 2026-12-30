# Makes the zip people download.
# Makes "GuideThreader-Windows.zip": everything in the last commit plus node.exe, so nobody has to install anything.
#   powershell -ExecutionPolicy Bypass -File tools\make-windows-download.ps1 [-Node <path to node.exe>] [-To <folder>]
# Only what is committed goes in, so your own data folder never does.
param([string]$Node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source, [string]$To = (Split-Path $PSScriptRoot),
  [string]$Name = 'GuideThreader', [string]$Zip = 'GuideThreader-Windows.zip')
$ErrorActionPreference = 'Stop'
$repo = Split-Path $PSScriptRoot
if (-not $Node) { throw 'No node.exe found. Give its path with -Node.' }
$version = & $Node --version
if ([int]($version.TrimStart('v').Split('.')[0]) -lt 24) { throw "Node 24 or newer is needed, this is $version." }

$work = Join-Path ([IO.Path]::GetTempPath()) ('ggc-download-' + [guid]::NewGuid())
$zip = Join-Path $To $Zip
New-Item -ItemType Directory $work | Out-Null
try {
  git -C $repo archive --format=zip --prefix="$name/" -o (Join-Path $work 'code.zip') HEAD
  if ($LASTEXITCODE) { throw 'git could not pack the code.' }
  Expand-Archive (Join-Path $work 'code.zip') (Join-Path $work 'out')
  $folder = Join-Path $work "out\$name"
  Copy-Item $Node (Join-Path $folder 'node.exe')
  Invoke-WebRequest "https://raw.githubusercontent.com/nodejs/node/$version/LICENSE" -OutFile (Join-Path $folder 'node.exe license.txt') -UseBasicParsing
  if (Test-Path $zip) { Remove-Item $zip }
  Compress-Archive $folder $zip
  Write-Output ("{0} ({1:N0} MB)" -f $zip, ((Get-Item $zip).Length / 1MB))
} finally { Remove-Item $work -Recurse -Force }
