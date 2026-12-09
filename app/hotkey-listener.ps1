param(
  [int]$Modifiers = 0, [int]$Vk = 0,
  [int]$Modifiers2 = 0, [int]$Vk2 = 0,
  [string]$Url1 = 'http://localhost:4747/api/hotkey/random',
  [string]$Url2 = 'http://localhost:4747/api/hotkey/previous'
)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class HotkeyWin {
  [DllImport("user32.dll")] public static extern bool RegisterHotKey(IntPtr hWnd, int id, uint fsModifiers, uint vk);
  [StructLayout(LayoutKind.Sequential)]
  public struct MSG { public IntPtr hwnd; public uint message; public IntPtr wParam; public IntPtr lParam; public uint time; public int ptX; public int ptY; }
  [DllImport("user32.dll")] public static extern int GetMessage(out MSG msg, IntPtr hWnd, uint minFilter, uint maxFilter);
}
"@
$ok1 = [HotkeyWin]::RegisterHotKey([IntPtr]::Zero, 1, [uint32]$Modifiers, [uint32]$Vk)
$ok2 = $false
if ($Vk2 -ne 0 -and ($Modifiers2 -band 0x0007) -ne 0) {
  $ok2 = [HotkeyWin]::RegisterHotKey([IntPtr]::Zero, 2, [uint32]$Modifiers2, [uint32]$Vk2)
}
if (-not $ok1 -and -not $ok2) { Write-Output "FAILED"; exit 1 }
Write-Output "REGISTERED (1:$ok1 2:$ok2)"
$msg = New-Object "HotkeyWin+MSG"
while ([HotkeyWin]::GetMessage([ref]$msg, [IntPtr]::Zero, 0, 0) -gt 0) {
  if ($msg.message -eq 0x0312) {
    $url = if ([int]$msg.wParam -eq 2) { $Url2 } else { $Url1 }
    try { Invoke-WebRequest -Uri $url -UseBasicParsing -TimeoutSec 15 | Out-Null } catch {}
  }
}
