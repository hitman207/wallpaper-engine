param([string]$ImagePath, [int]$Style = 10)
Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
public class Wallpaper {
  [DllImport("user32.dll", CharSet=CharSet.Auto)]
  public static extern int SystemParametersInfo(int uAction, int uParam, string lpvParam, int fuWinIni);
}
"@
if ($Style -eq 0) {
  # 0 = Center / Tile
  Set-ItemProperty -Path 'HKCU:\Control Panel\Desktop' -Name TileWallpaper -Value 1
  Set-ItemProperty -Path 'HKCU:\Control Panel\Desktop' -Name WallpaperStyle -Value 0
} else {
  # 2 = Stretch, 6 = Fit, 10 = Fill, 22 = Span
  Set-ItemProperty -Path 'HKCU:\Control Panel\Desktop' -Name TileWallpaper -Value 0
  Set-ItemProperty -Path 'HKCU:\Control Panel\Desktop' -Name WallpaperStyle -Value $Style
}
[Wallpaper]::SystemParametersInfo(20, 0, $ImagePath, 3) | Out-Null
Write-Output "OK"
