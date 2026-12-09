param([bool]$Enable = $true)
$lnkPath = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup\Wallpaper Studio (background server).lnk'
if ($Enable) {
  $ws = New-Object -ComObject WScript.Shell
  $lnk = $ws.CreateShortcut($lnkPath)
  $lnk.TargetPath = "$env:SystemRoot\System32\wscript.exe"
  $lnk.Arguments = '"' + (Join-Path $PSScriptRoot 'start-hidden.vbs') + '"'
  $lnk.WorkingDirectory = $PSScriptRoot
  $lnk.Description = 'Starts the Wallpaper Studio background server at login'
  $lnk.Save()
  Write-Output 'CREATED'
} else {
  Remove-Item $lnkPath -ErrorAction SilentlyContinue
  Write-Output 'REMOVED'
}
