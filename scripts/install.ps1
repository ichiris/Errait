param(
  [string]$Source = "",
  [switch]$NoPathUpdate
)

$ErrorActionPreference = "Stop"
$installDirectory = Join-Path $env:LOCALAPPDATA "Programs\Errait"
$executable = Join-Path $installDirectory "errait.exe"
$temporaryExecutable = Join-Path $installDirectory "errait.exe.download"
$backupExecutable = Join-Path $installDirectory "errait.exe.backup"
$downloadUrl = "https://github.com/ichiris/errait/releases/latest/download/errait-windows-x64.exe"

New-Item -ItemType Directory -Force -Path $installDirectory | Out-Null
$backupExists = Test-Path -LiteralPath $backupExecutable
if ($backupExists -and -not (Test-Path -LiteralPath $executable)) {
  Move-Item -LiteralPath $backupExecutable -Destination $executable
} elseif ($backupExists) {
  Remove-Item -LiteralPath $backupExecutable -Force
}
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
    Move-Item -LiteralPath $executable -Destination $backupExecutable
    try {
      Move-Item -LiteralPath $temporaryExecutable -Destination $executable
      Remove-Item -LiteralPath $backupExecutable -Force
    } catch {
      if (Test-Path -LiteralPath $backupExecutable) {
        Remove-Item -LiteralPath $executable -Force -ErrorAction SilentlyContinue
        Move-Item -LiteralPath $backupExecutable -Destination $executable
      }
      throw
    }
  } else {
    Move-Item -LiteralPath $temporaryExecutable -Destination $executable
  }
} finally {
  Remove-Item -LiteralPath $temporaryExecutable -Force -ErrorAction SilentlyContinue
}

if (-not $NoPathUpdate) {
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $pathEntries = @($userPath -split ";" | Where-Object { $_ })
  $alreadyPresent = $pathEntries | Where-Object { $_.TrimEnd("\") -ieq $installDirectory.TrimEnd("\") }
  if (-not $alreadyPresent) {
    $updatedPath = (@($pathEntries) + $installDirectory) -join ";"
    [Environment]::SetEnvironmentVariable("Path", $updatedPath, "User")
  }
}
$env:Path = "$installDirectory;$env:Path"

Write-Host "Errait $(if ($isUpdate) { 'updated' } else { 'installed' }) at $executable"
Write-Host "Run 'errait' now in this PowerShell session, or reopen other terminals to refresh PATH."
