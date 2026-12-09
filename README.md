# 🖼️ Wallpaper Studio

A native desktop app to **browse, save, and set wallpapers** on Windows.
The app window is a real standalone Electron app — no browser involved. It runs on
Node.js (already on your PC); `node_modules` contains everything else.

## How to run

- **Desktop shortcut:** double-click **`Wallpaper Studio`** on your desktop 🖥️ — opens the native app window
- The background server **starts automatically with Windows** (added to your Startup folder) — no `.bat` needed.
- From a terminal in this folder: `npm start` (opens the app), `npm run server` (background server only).
- `Start Wallpaper Studio.bat` still works as a manual fallback.

Wallpapers are saved to `E:\Wallpaper engine\Saved Wallpapers\`.

## Features

- 🔍 **Search** wallpapers by keyword — one query searches **all enabled sources** (Wallhaven + Unsplash + Pexels + Reddit + e621 + Danbooru) at once, SFW by default
- 🏷️ **Rich filters**: category (General / Anime / People), **color**, **aspect ratio** (16:9, 4:3, 21:9, 3:2), minimum resolution, sorting (relevance, latest, most viewed, top month, random), sketchy toggle
- 🏷️ **Quick-search chips**: Nature, Abstract, Space, Anime, City, Animals, Cars, Ocean, Mountains, Sunset, Minimal, Fantasy, Technology, Architecture — one click = instant search
- 👆 Click any wallpaper for a **full-size preview** with resolution, file size, dominant colors
- 💾 **Save** wallpapers to your local collection
- 🖥️ **Set as wallpaper** — one click applies it (Fill / Fit / Stretch / Center / Span, configurable)
- ➕ **Add from device** — import images from your PC (button in the left panel, click to pick files)
- ⚙️ **Settings** — wallpaper style, global hotkeys (random / revert), auto-change slideshow, start-with-Windows, **full UI customization**
- 🎨 **Zen UI themes**: Zen Light, Zen Dark, Forest, Ocean, Sand — live preview in Settings
- 🎨 **Accent color picker** — customize the highlight color or use the theme's default
- 📏 **Grid density**: Cozy / Compact / Spacious — control card size & spacing
- 📑 **Side panels**: toggle left (search/filters/quick actions) and right (current wallpaper, quick actions, recent history, stats) independently
- ⌨️ **Keybinds** — in-app: `R` random, `/` search, `S` save, `Enter` set, `Esc` close · system-wide: **Ctrl+Alt+R** random, **Ctrl+Alt+P** revert (configurable)
- 🔄 **Auto-change** — slideshow from your saved collection or fresh online wallpapers (every 5 min to 1 day)
- 📂 **Saved tab** — view your collection, re-apply, preview, or delete; open the folder anytime
- ✏️ **Built-in image editor** — edit any saved wallpaper: crop, resize, rotate/flip, censor (mosaic / blur / black / grayscale with adjustable strength, stamp mode, movable/resizable boxes), freehand brush, text overlay, brightness/contrast/saturation, undo/redo (Ctrl+Z / Ctrl+Shift+Z), then save as a new copy or overwrite the original

## 🌐 Wallpaper sources

One search box hits every enabled source and mixes the results. Enable/disable and configure each source in **Settings → Image Sources** (the left panel's Sources list mirrors their state):

| Source | What you need | Where to get it |
|---|---|---|
| 🧱 **Wallhaven** | Nothing — works out of the box | [wallhaven.cc](https://wallhaven.cc) |
| 📷 **Unsplash** | Free **Access Key** (optional) | [unsplash.com/developers](https://unsplash.com/developers) → your profile → Applications → New Application |
| 🏞️ **Pexels** | Free **API Key** (optional) | [pexels.com/api](https://www.pexels.com/api) |
| 👽 **Reddit** | Free **OAuth access token** | see below |
| 🐾 **e621** | Nothing — keyless JSON API | [e621.net](https://e621.net) |
| 🎴 **Danbooru** | Nothing — keyless JSON API | [danbooru.donmai.us](https://danbooru.donmai.us) |

Sources without their key/token simply return no results — everything else still works.

### Getting a free Reddit access token (~2 min, read-only)

Reddit blocks anonymous API access, so the source uses a personal OAuth token:

1. While logged in, open <https://www.reddit.com/settings/apps> → **Developers** → **Create new app**.
   - Name: anything (e.g. `wallpaper-studio`) · Type: **Desktop app** · Redirect URI: `https://example.com` · Email: yours.
2. Copy the app's **client ID** (starts with `client_id`).
3. In the same browser open:
   ```
   https://www.reddit.com/api/v1/authorize?client_id=PASTE_CLIENT_ID&response_type=token&duration=permanent&redirect_uri=https://example.com&scope=identity
   ```
4. Click **Authorize**. The redirect page will fail to load — that's fine. Copy the long string after `#access_token=` in the address bar.
5. Paste it into **Settings → Image Sources → Reddit → Access token** and save.

Reddit posts are filtered to image-only; the subreddits to browse are editable in the same settings section (`+`-separated, default: `wallpapers+earthporn+spaceporn+imaginarylandscapes+cityporn+waterporn`).

### Keyless art galleries (e621 + Danbooru)

e621 and Danbooru need **no API key** — the server calls their public JSON APIs directly. By default they only return **safe** material (e621 `rating:general`, Danbooru `rating:g,s`). Tick **"Include sketchy"** in the Discover panel to unlock all ratings, including NSFW.

- Extra tag filters (optional) live in **Settings → Image Sources → e621 / Danbooru → Extra tags** (`+`-separated), e.g. `landscape+widescreen`.
- Anonymous Danbooru queries allow at most 2 tags, so the rating filter and your search word are prioritized.
- e621 blocks generic browser User-Agents; the app sends a project-identifying one.

## Architecture (how it's standalone)

- **App window** — `electron\main.js` opens a native Electron window (`node_modules\electron`). It is not a browser; the shortcut points straight at the Electron binary. If the background server isn't running, the window starts it automatically.
- **Backend** — `app\server.js` (Node) on port 4747: search, save, set wallpaper, history, settings, auto-change, edit (`POST /api/edit` writes saved edits; jpeg/png/webp, 50 MB cap).
- **System tray** — `app\tray-icon.ps1`: quick actions (open, random, previous, recent, auto-change toggle, quit).
- **Global hotkeys** — a hidden PowerShell listener registered via Windows' `RegisterHotKey`, so Ctrl+Alt+R / Ctrl+Alt+P work anywhere.
- The same UI is also reachable in any browser at `http://localhost:4747` (useful for testing).

## Tips

- **System tray icon** (in the hidden icons area, next to the clock): right-click it for quick actions — open the app, random wallpaper, previous wallpaper, pick from your 10 most recent wallpapers, toggle auto-change, open the folder, or quit everything. Double-click opens the app.
- To close the app window, just click ✕ — the tiny background server and tray icon keep running.
- To fully stop everything: right-click the tray icon → **Quit**, or end `node.exe` in Task Manager.
- To remove autostart: delete `Wallpaper Studio (background server).lnk` from your Startup folder (`Win+R` → `shell:startup`).
- Wallpaper style (Fill/Fit/Stretch…) is chosen in the in-app Settings modal and stored in `app\settings.json`.
- UI preferences (theme, accent, density, panel visibility) are also stored in `app\settings.json` and applied instantly.