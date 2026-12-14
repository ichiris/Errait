param(
  [string]$Source = "",
  [switch]$NoPathUpdate,
  [switch]$Yes
)

$ErrorActionPreference = "Stop"
$installDirectory = Join-Path $env:LOCALAPPDATA "Programs\Errait"
$executable = Join-Path $installDirectory "errait.exe"
$temporaryExecutable = Join-Path $installDirectory ("errait-{0}.download" -f [Guid]::NewGuid().ToString('N'))
$backupExecutable = Join-Path $installDirectory "errait.exe.backup"
$releaseUrl = "https://github.com/ichiris/errait/releases"
$interactive = [Environment]::UserInteractive -and -not [Console]::IsInputRedirected -and -not [Console]::IsOutputRedirected
$confirm = $interactive -and -not $Yes -and $env:ERRAIT_INSTALL_YES -ne '1'
$isUpdate = (Test-Path -LiteralPath $executable) -or (Test-Path -LiteralPath $backupExecutable)
$action = if ($isUpdate) { 'Update' } else { 'Install' }
$activity = if ($isUpdate) { 'Updating' } else { 'Installing' }
$trueColor = $Host.UI.SupportsVirtualTerminal -and ($env:WT_SESSION -or $env:COLORTERM -match '^(truecolor|24bit)$')

function Write-ErraitAccent([string]$Text, [string]$Rgb, [ConsoleColor]$Fallback = 'Cyan', [switch]$NoNewline) {
  if ($trueColor) {
    $esc = [char]27
    Write-Host "${esc}[38;2;${Rgb}m${Text}${esc}[0m" -NoNewline:$NoNewline
  } else {
    Write-Host $Text -ForegroundColor $Fallback -NoNewline:$NoNewline
  }
}

function Show-ErraitBanner {
  $logo = @(
    '###|..|..|...|#|.#',
    '#..|##|##|##.|.|###',
    '##.|#.|#.|#.#|#|.#',
    '###|#.|#.|###|#|.##'
  )
  $pixel = [string][char]0x2588 * 2
  Write-Host ''
  foreach ($row in $logo) {
    $text = $row.Replace('.', '  ').Replace('|', ' ').Replace('#', $pixel)
    Write-ErraitAccent $text '180;190;254' -Fallback Gray
    Start-Sleep -Milliseconds 55
  }
  Write-Host ''
}

function Show-ErraitProgress([long]$Downloaded, [long]$Total, [switch]$Done) {
  if (-not $interactive) { return }
  if ($Total -le 0 -and -not $Done) {
    Write-Host ("`rDownloading Errait... {0:N1} MiB" -f ($Downloaded / 1MB)) -NoNewline
    return
  }
  $percent = if ($Done) { 100 } else { [Math]::Min(99, [Math]::Floor(100 * $Downloaded / $Total)) }
  try { $columns = [Console]::WindowWidth } catch { $columns = 80 }
  if ($columns -le 0) { $columns = 80 }
  $width = [Math]::Max(5, [Math]::Min(50, $columns - 8))
  $filled = [int][Math]::Floor($width * $percent / 100)
  $bar = ([string][char]0x25a0 * $filled) + ([string][char]0xff65 * ($width - $filled))
  Write-ErraitAccent ("`r{0} {1,3}%" -f $bar, $percent) '116;199;236' -NoNewline
}

function Save-ErraitDownload($Client, [string]$Url, [string]$Destination) {
  $cancellation = [System.Threading.CancellationTokenSource]::new([TimeSpan]::FromMinutes(10))
  $response = $null
  $output = $null
  try {
    $response = $Client.GetAsync($Url, [System.Net.Http.HttpCompletionOption]::ResponseHeadersRead, $cancellation.Token).GetAwaiter().GetResult()
    $null = $response.EnsureSuccessStatusCode()
    $total = [long]$response.Content.Headers.ContentLength
    $inputStream = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
    $output = [System.IO.File]::Open($Destination, [System.IO.FileMode]::CreateNew)
    $buffer = New-Object byte[] (64KB)
    $downloaded = 0L
    $timer = [System.Diagnostics.Stopwatch]::StartNew()
    Show-ErraitProgress 0 $total
    while (($count = $inputStream.ReadAsync($buffer, 0, $buffer.Length, $cancellation.Token).GetAwaiter().GetResult()) -gt 0) {
      $output.Write($buffer, 0, $count)
      $downloaded += $count
      if ($timer.ElapsedMilliseconds -ge 100) {
        Show-ErraitProgress $downloaded $total
        $timer.Restart()
      }
    }
    if ($downloaded -eq 0 -or ($total -gt 0 -and $downloaded -ne $total)) {
      throw 'Errait download was incomplete.'
    }
    $output.Flush()
    Show-ErraitProgress $downloaded $total -Done
  } finally {
    if ($output) { $output.Dispose() }
    if ($response) { $response.Dispose() }
    $cancellation.Dispose()
    if ($interactive) { Write-Host '' }
  }
}

if ($confirm) {
  Show-ErraitBanner
}

$client = $null
try {
  if ($Source) {
    Write-Host "$activity Errait from a local file"
  } else {
    Add-Type -AssemblyName System.Net.Http
    $client = [System.Net.Http.HttpClient]::new()
    $client.Timeout = [TimeSpan]::FromSeconds(30)
    $request = [System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Head, "$releaseUrl/latest")
    try {
      $release = $client.SendAsync($request).GetAwaiter().GetResult()
      try {
        $null = $release.EnsureSuccessStatusCode()
        $releasePath = $release.RequestMessage.RequestUri.AbsolutePath
        if ($releasePath -notmatch '^/ichiris/errait/releases/tag/(v?[0-9][A-Za-z0-9._-]*)$') {
          throw 'Could not determine the latest Errait release.'
        }
        $tag = $Matches[1]
        $version = $tag -creplace '^v', ''
      } finally {
        $release.Dispose()
      }
    } finally {
      $request.Dispose()
    }
    Write-Host "$activity Errait version $version"
  }

  if ($confirm -and (Read-Host "$action Errait? [y/N]").Trim() -notmatch '^(y|yes)$') {
    Write-Host 'Installation cancelled.'
    return
  }

  New-Item -ItemType Directory -Force -Path $installDirectory | Out-Null
  if (Test-Path -LiteralPath $backupExecutable) {
    if (Test-Path -LiteralPath $executable) {
      Remove-Item -LiteralPath $backupExecutable -Force
    } else {
      Move-Item -LiteralPath $backupExecutable -Destination $executable
    }
  }

  if ($Source) {
    Copy-Item -LiteralPath (Resolve-Path -LiteralPath $Source) -Destination $temporaryExecutable -Force
  } else {
    Save-ErraitDownload $client "$releaseUrl/download/$tag/errait-windows-x64.exe" $temporaryExecutable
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
  if ($client) { $client.Dispose() }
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
