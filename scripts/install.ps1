param(
  [string]$Source = ""
)

$ErrorActionPreference = "Stop"
$installDirectory = Join-Path $env:LOCALAPPDATA "Programs\Errait"
$executable = Join-Path $installDirectory "errait.exe"
$temporaryExecutable = Join-Path $installDirectory "errait.exe.download"
$downloadUrl = "https://github.com/ichiris/errait/releases/latest/download/errait-windows-x64.exe"

New-Item -ItemType Directory -Force -Path $installDirectory | Out-Null
$isUpdate = Test-Path -LiteralPath $executable
Remove-Item -LiteralPath $temporaryExecutable -Force -ErrorAction SilentlyContinue
try {
  Write-Host $(if ($isUpdate) { "Updating Errait..." } else { "Installing Errait..." })
  if ($Source) {
    Copy-Item -LiteralPath (Resolve-Path -LiteralPath $Source) -Destination $temporaryExecutable -Force
  } else {
    Invoke-WebRequest -Uri $downloadUrl -OutFile $temporaryExecutable
  }
  if ($isUpdate) {
    [System.IO.File]::Replace($temporaryExecutable, $executable, $null)
  } else {
    Move-Item -LiteralPath $temporaryExecutable -Destination $executable
  }
} finally {
  Remove-Item -LiteralPath $temporaryExecutable -Force -ErrorAction SilentlyContinue
}

$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
$pathEntries = @($userPath -split ";" | Where-Object { $_ })
$alreadyPresent = $pathEntries | Where-Object { $_.TrimEnd("\") -ieq $installDirectory.TrimEnd("\") }
if (-not $alreadyPresent) {
  $updatedPath = (@($pathEntries) + $installDirectory) -join ";"
  [Environment]::SetEnvironmentVariable("Path", $updatedPath, "User")
}
$env:Path = "$installDirectory;$env:Path"

Write-Host "Errait $(if ($isUpdate) { 'updated' } else { 'installed' }) at $executable"
Write-Host "Run 'errait' now in this PowerShell session, or reopen other terminals to refresh PATH."
