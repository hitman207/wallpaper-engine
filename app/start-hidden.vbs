' Wallpaper Studio - starts the server hidden in the background (no console window)
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = "E:\Wallpaper engine\app"
sh.Run "node server.js --hidden", 0, False
