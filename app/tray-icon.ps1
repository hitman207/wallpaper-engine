# Wallpaper Studio - system tray icon (hidden icons area, next to the clock)
$ErrorActionPreference = 'Stop'
$logFile = Join-Path $PSScriptRoot 'tray.log'
function Log([string]$m) { Add-Content -Path $logFile -Value ("[{0}] {1}" -f (Get-Date -Format 'HH:mm:ss'), $m) }

try {
  Log '--- tray starting ---'
  Add-Type -AssemblyName System.Windows.Forms
  Add-Type -AssemblyName System.Drawing
  Log 'assemblies loaded'

  $BASE = 'http://localhost:4747'

  function Invoke-Api {
    param([string]$Path, [string]$Method = 'GET', [object]$Body = $null)
    try {
      if ($Method -eq 'GET') {
        return Invoke-RestMethod -Uri ($BASE + $Path) -TimeoutSec 15
      }
      $json = if ($Body) { $Body | ConvertTo-Json -Depth 5 -Compress } else { '{}' }
      return Invoke-RestMethod -Uri ($BASE + $Path) -Method Post -ContentType 'application/json' -Body $json -TimeoutSec 20
    } catch { return $null }
  }

  function Open-App {
    $exe = 'E:\Wallpaper engine\node_modules\electron\dist\electron.exe'
    if (Test-Path $exe) {
      Start-Process $exe -ArgumentList '"E:\Wallpaper engine\electron\main.js"' -WorkingDirectory 'E:\Wallpaper engine'
    } else {
      Start-Process 'http://localhost:4747'
    }
  }

  # --- load the app logo (falls back to a drawn circle if missing) ---
  $logoPath = Join-Path $PSScriptRoot 'public\logo.png'
  if (Test-Path $logoPath) {
    $src = [System.Drawing.Image]::FromFile($logoPath)
    $bmp = New-Object System.Drawing.Bitmap $src, 32, 32
    $src.Dispose()
    Log 'icon loaded from logo.png'
  } else {
    $bmp = New-Object System.Drawing.Bitmap 32, 32
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $fb = New-Object System.Drawing.Drawing2D.LinearGradientBrush (New-Object System.Drawing.Rectangle 0, 0, 32, 32), ([System.Drawing.Color]::FromArgb(91, 140, 255)), ([System.Drawing.Color]::FromArgb(124, 91, 255)), 45.0
    $g.FillEllipse($fb, 1, 1, 30, 30)
    $g.Dispose()
    Log 'icon drawn (logo.png not found)'
  }
  $icon = [System.Drawing.Icon]::FromHandle($bmp.GetHicon())
  Log 'icon built'

  # --- tray icon ---
  $notify = New-Object System.Windows.Forms.NotifyIcon
  $notify.Icon = $icon
  $notify.Text = 'Wallpaper Studio - right-click for options'
  $notify.Visible = $true
  $notify.add_DoubleClick({ Open-App })
  Log 'notify icon visible'

  # --- menu ---
  $menu = New-Object System.Windows.Forms.ContextMenuStrip

  $openItem = New-Object System.Windows.Forms.ToolStripMenuItem 'Open Wallpaper Studio'
  $openItem.add_Click({ Open-App })
  [void]$menu.Items.Add($openItem)
  [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
  Log 'menu: open item'

  $randItem = New-Object System.Windows.Forms.ToolStripMenuItem 'Random wallpaper'
  $randItem.add_Click({
    $r = Invoke-Api '/api/hotkey/random'
    if (-not $r) {
      $notify.ShowBalloonTip(2500, 'Wallpaper Studio', 'Could not change wallpaper. Save some wallpapers first, or the server is not running.', [System.Windows.Forms.ToolTipIcon]::Warning)
    }
  })
  [void]$menu.Items.Add($randItem)

  $prevItem = New-Object System.Windows.Forms.ToolStripMenuItem 'Previous wallpaper'
  $prevItem.add_Click({
    $r = Invoke-Api '/api/hotkey/previous'
    if (-not $r) {
      $notify.ShowBalloonTip(2500, 'Wallpaper Studio', 'Nothing to revert to yet. Change your wallpaper at least once first.', [System.Windows.Forms.ToolTipIcon]::Warning)
    }
  })
  [void]$menu.Items.Add($prevItem)
  Log 'menu: actions'

  $recentMenu = New-Object System.Windows.Forms.ToolStripMenuItem 'Recent wallpapers'
  $recentMenu.add_DropDownOpening({
    $recentMenu.DropDownItems.Clear()
    $data = Invoke-Api '/api/saved'
    $files = @($data.files) | Where-Object { $_ } | Select-Object -First 10
    if ($files.Count -gt 0) {
      foreach ($f in $files) {
        $n = $f.name
        $item = New-Object System.Windows.Forms.ToolStripMenuItem $n
        $item.add_Click({ $null = Invoke-Api '/api/set' 'POST' @{ name = $n } }.GetNewClosure())
        [void]$recentMenu.DropDownItems.Add($item)
      }
    } else {
      [void]$recentMenu.DropDownItems.Add((New-Object System.Windows.Forms.ToolStripMenuItem '(no saved wallpapers yet)'))
    }
  })
  [void]$menu.Items.Add($recentMenu)
  [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))
  Log 'menu: recent'

  $autoItem = New-Object System.Windows.Forms.ToolStripMenuItem 'Auto-change wallpaper'
  $autoItem.add_Click({
    $s = Invoke-Api '/api/settings'
    if ($s) {
      $s.autoChange.enabled = -not $s.autoChange.enabled
      $null = Invoke-Api '/api/settings' 'POST' $s
      $autoItem.Checked = [bool]$s.autoChange.enabled
    }
  })
  [void]$menu.Items.Add($autoItem)

  $folderItem = New-Object System.Windows.Forms.ToolStripMenuItem 'Open wallpapers folder'
  $folderItem.add_Click({ $null = Invoke-Api '/api/open-folder' 'POST' })
  [void]$menu.Items.Add($folderItem)
  Log 'menu: toggles'

  $menu.add_Opening({
    $s = Invoke-Api '/api/settings'
    if ($s) { $autoItem.Checked = [bool]$s.autoChange.enabled }
  })

  [void]$menu.Items.Add((New-Object System.Windows.Forms.ToolStripSeparator))

  $quitItem = New-Object System.Windows.Forms.ToolStripMenuItem 'Quit (stop background server)'
  $quitItem.add_Click({
    $null = Invoke-Api '/api/shutdown' 'POST'
    $notify.Visible = $false
    [System.Windows.Forms.Application]::Exit()
  })
  [void]$menu.Items.Add($quitItem)
  Log 'menu: quit'

  $notify.ContextMenuStrip = $menu

  # --- invisible form to host the message loop (reliable pattern) ---
  $form = New-Object System.Windows.Forms.Form
  $form.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
  $form.ShowInTaskbar = $false
  $form.StartPosition = [System.Windows.Forms.FormStartPosition]::Manual
  $form.Location = New-Object System.Drawing.Point(-32000, -32000)
  $form.Size = New-Object System.Drawing.Size(1, 1)
  Log 'host form ready - entering message loop'

  [System.Windows.Forms.Application]::Run($form)
  Log 'message loop exited'
} catch {
  Log ('ERROR: ' + $_.Exception.ToString())
}
