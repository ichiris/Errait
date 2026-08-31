param(
  [string]$Source = ""
)

$ErrorActionPreference = "Stop"
$installDirectory = Join-Path $env:LOCALAPPDATA "Programs\Errait"
$executable = Join-Path $installDirectory "errait.exe"
$downloadUrl = "https://github.com/ichiris/errait/releases/latest/download/errait-windows-x64.exe"

New-Item -ItemType Directory -Force -Path $installDirectory | Out-Null
if ($Source) {
  Copy-Item -LiteralPath (Resolve-Path -LiteralPath $Source) -Destination $executable -Force
} else {
  Write-Host "Downloading Errait..."
  Invoke-WebRequest -Uri $downloadUrl -OutFile $executable
}

$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$pathEntries = @($userPath -split ";" | Where-Object { $_ })
$alreadyPresent = $pathEntries | Where-Object { $_.TrimEnd("\") -ieq $installDirectory.TrimEnd("\") }
if (-not $alreadyPresent) {
  $updatedPath = (@($pathEntries) + $installDirectory) -join ";"
  [Environment]::SetEnvironmentVariable("Path", $updatedPath, "User")
}
$env:Path = "$installDirectory;$env:Path"

Write-Host "Errait installed at $executable"
Write-Host "Run 'errait' now in this PowerShell session, or reopen other terminals to refresh PATH."
