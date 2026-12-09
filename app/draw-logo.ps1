# Wallpaper Studio - generates the app logo (public\logo.png)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

function RoundRect([single]$x, [single]$y, [single]$w, [single]$h, [single]$r) {
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $d = $r * 2
  $p.AddArc($x, $y, $d, $d, 180, 90)
  $p.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
  $p.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90)
  $p.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
  $p.CloseFigure()
  return $p
}

$size = 256
$bmp = New-Object System.Drawing.Bitmap $size, $size
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias

$white = [System.Drawing.Brushes]::White
$blue = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(91, 140, 255))
$purple = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::FromArgb(124, 91, 255))

# --- background: rounded gradient square ---
$bg = RoundRect 8 8 240 240 56
$grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush (New-Object System.Drawing.Rectangle 0, 0, 256, 256), ([System.Drawing.Color]::FromArgb(91, 140, 255)), ([System.Drawing.Color]::FromArgb(124, 91, 255)), 45.0
$g.FillPath($grad, $bg)

# --- monitor: white screen ---
$screen = RoundRect 56 64 144 96 16
$g.FillPath($white, $screen)

# --- stand + base ---
$g.FillRectangle($white, 120, 160, 16, 18)
$base = RoundRect 96 178 64 12 6
$g.FillPath($white, $base)

# --- picture inside the screen: sun + mountains ---
$g.FillEllipse($purple, 148, 84, 22, 22)
$m1 = [System.Drawing.PointF[]]@(
  (New-Object System.Drawing.PointF 64, 152),
  (New-Object System.Drawing.PointF 106, 98),
  (New-Object System.Drawing.PointF 138, 152)
)
$g.FillPolygon($blue, $m1)
$m2 = [System.Drawing.PointF[]]@(
  (New-Object System.Drawing.PointF 114, 152),
  (New-Object System.Drawing.PointF 148, 110),
  (New-Object System.Drawing.PointF 192, 152)
)
$g.FillPolygon($blue, $m2)

# --- sparkle at top-right ---
$cx = 206; $cy = 44; $r1 = 15; $r2 = 5
$star = [System.Drawing.PointF[]]@(
  (New-Object System.Drawing.PointF $cx, ($cy - $r1)),
  (New-Object System.Drawing.PointF ($cx + $r2), ($cy - $r2)),
  (New-Object System.Drawing.PointF ($cx + $r1), $cy),
  (New-Object System.Drawing.PointF ($cx + $r2), ($cy + $r2)),
  (New-Object System.Drawing.PointF $cx, ($cy + $r1)),
  (New-Object System.Drawing.PointF ($cx - $r2), ($cy + $r2)),
  (New-Object System.Drawing.PointF ($cx - $r1), $cy),
  (New-Object System.Drawing.PointF ($cx - $r2), ($cy - $r2))
)
$g.FillPolygon($white, $star)

$g.Dispose()
$out = 'E:\Wallpaper engine\app\public\logo.png'
$bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output "logo saved: $out ($((Get-Item $out).Length) bytes)"
