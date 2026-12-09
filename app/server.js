/*
 * Wallpaper Studio - local server
 * Zero dependencies (Node 18+). Serves the UI, proxies the Wallhaven API,
 * saves wallpapers to disk and sets the Windows desktop wallpaper.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

// True when the file is run directly (`node app/server.js`); false when it is
// required as a library (e.g. by the electron shell). Library mode never
// spawns PowerShell daemons, never opens windows and never exits the process.
const STANDALONE = require.main === module;

// Options of the most recent startServer() call (onShutdown / onSettingsChange).
let serverOpts = {};
// Current 'error' listener on the module-level server singleton, so repeat
// startServer() calls don't stack handlers.
let serverErrorHandler = null;

// WPSTUDIO_PORT lets tests (and the future electron shell) pick a different
// port; standalone runs keep the default 4747.
const PORT = Number(process.env.WPSTUDIO_PORT) || 4747;
// When running from the electron-builder portable exe, the app dir is a temp
// extraction; keep all writable data next to the exe instead.
const { PACKAGED, DATA_DIR, SAVE_DIR, SETTINGS_FILE, HISTORY_FILE } = require('./paths').resolvePaths({ env: process.env, dirname: __dirname });
const PUBLIC_DIR = path.join(__dirname, 'public');

/* ------------------------------------------------------------------ */
/* PowerShell script that applies the wallpaper                        */
/* ------------------------------------------------------------------ */
const PS_SCRIPT = path.join(PACKAGED ? DATA_DIR : __dirname, 'set-wallpaper.ps1');
const HOTKEY_SCRIPT = path.join(PACKAGED ? DATA_DIR : __dirname, 'hotkey-listener.ps1');
const PS_CONTENT = `param([string]$ImagePath, [int]$Style = 10)
Add-Type -TypeDefinition @"
using System.Runtime.InteropServices;
public class Wallpaper {
  [DllImport("user32.dll", CharSet=CharSet.Auto)]
  public static extern int SystemParametersInfo(int uAction, int uParam, string lpvParam, int fuWinIni);
}
"@
if ($Style -eq 0) {
  # 0 = Center / Tile
  Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name TileWallpaper -Value 1
  Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name WallpaperStyle -Value 0
} else {
  # 2 = Stretch, 6 = Fit, 10 = Fill, 22 = Span
  Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name TileWallpaper -Value 0
  Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name WallpaperStyle -Value $Style
}
[Wallpaper]::SystemParametersInfo(20, 0, $ImagePath, 3) | Out-Null
Write-Output "OK"
`;

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */
const AUTOSTART_SCRIPT = path.join(__dirname, 'manage-autostart.ps1');
const DEFAULT_SETTINGS = {
  wallpaperStyle: '10',                 // 10 Fill, 6 Fit, 2 Stretch, 0 Center/Tile, 22 Span
  autostart: true,
  autoChange: { enabled: false, intervalMinutes: 30, source: 'saved' }, // source: saved | online
  hotkey: { enabled: true, ctrl: true, alt: true, shift: false, key: 'R' },
  hotkeyPrev: { enabled: true, ctrl: true, alt: true, shift: false, key: 'P' },
  ui: {
    theme: 'zen-light',                 // zen-light | zen-dark | forest | ocean | sand
    accent: '',                         // '' = use the theme's default accent
    showLeftPanel: true,
    showRightPanel: true,
    density: 'cozy',                   // cozy | compact | spacious
  },
  sources: {
    wallhaven: { enabled: true },
    unsplash: { enabled: true, accessKey: '' }, // optional: register at unsplash.com/developers
    pexels: { enabled: true, apiKey: '' },      // optional: register at pexels.com/api
    e621: { enabled: true, tags: '' },      // keyless booru API; NSFW when "Include sketchy" is on
    danbooru: { enabled: true, tags: '' },  // keyless booru API; NSFW when "Include sketchy" is on
    openverse: { enabled: true },           // keyless, CC-licensed photos & art (rate-limited anonymous)
    wikimedia: { enabled: true },           // keyless MediaWiki API, high-res photos
    yandere: { enabled: true, tags: '' },  // keyless moebooru API, wallpaper-oriented
    safebooru: { enabled: true, tags: '' },// keyless gelbooru XML API, SFW-only
    picsum: { enabled: true },              // keyless random photos, no search (browse/surprise only)
    bing: { enabled: true },                // keyless daily wallpaper, no search (browse/surprise only)
  },
  safeSearch: true,
};
let settings = loadSettings();

function loadSettings() {
  try {
    return normalizeSettings({ ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) });
  } catch { return structuredClone(DEFAULT_SETTINGS); }
}

function vkFromKey(key) {
  key = String(key || '').toUpperCase();
  if (/^[A-Z0-9]$/.test(key)) return key.charCodeAt(0);
  const f = key.match(/^F([1-9]|1[0-2])$/);
  if (f) return 0x70 + Number(f[1]) - 1;
  return 0;
}

function normalizeSettings(s) {
  const d = structuredClone(DEFAULT_SETTINGS);
  if (['0', '2', '6', '10', '22'].includes(String(s.wallpaperStyle))) d.wallpaperStyle = String(s.wallpaperStyle);
  if (typeof s.autostart === 'boolean') d.autostart = s.autostart;
  if (s.autoChange && typeof s.autoChange === 'object') {
    if (typeof s.autoChange.enabled === 'boolean') d.autoChange.enabled = s.autoChange.enabled;
    if ([5, 15, 30, 60, 120, 1440].includes(s.autoChange.intervalMinutes)) d.autoChange.intervalMinutes = s.autoChange.intervalMinutes;
    if (['saved', 'online'].includes(s.autoChange.source)) d.autoChange.source = s.autoChange.source;
  }
  if (s.hotkey && typeof s.hotkey === 'object') {
    for (const k of ['enabled', 'ctrl', 'alt', 'shift']) {
      if (typeof s.hotkey[k] === 'boolean') d.hotkey[k] = s.hotkey[k];
    }
    if (vkFromKey(s.hotkey.key)) d.hotkey.key = String(s.hotkey.key).toUpperCase();
  }
  if (s.hotkeyPrev && typeof s.hotkeyPrev === 'object') {
    for (const k of ['enabled', 'ctrl', 'alt', 'shift']) {
      if (typeof s.hotkeyPrev[k] === 'boolean') d.hotkeyPrev[k] = s.hotkeyPrev[k];
    }
    if (vkFromKey(s.hotkeyPrev.key)) d.hotkeyPrev.key = String(s.hotkeyPrev.key).toUpperCase();
  }
  if (s.ui && typeof s.ui === 'object') {
    if (['zen-light', 'zen-dark', 'forest', 'ocean', 'sand'].includes(s.ui.theme)) d.ui.theme = s.ui.theme;
    if (typeof s.ui.accent === 'string') d.ui.accent = s.ui.accent.slice(0, 7);
    if (typeof s.ui.showLeftPanel === 'boolean') d.ui.showLeftPanel = s.ui.showLeftPanel;
    if (typeof s.ui.showRightPanel === 'boolean') d.ui.showRightPanel = s.ui.showRightPanel;
    if (['cozy', 'compact', 'spacious'].includes(s.ui.density)) d.ui.density = s.ui.density;
  }
  if (typeof s.safeSearch === 'boolean') d.safeSearch = s.safeSearch;
  if (s.sources && typeof s.sources === 'object') {
    for (const key of ['wallhaven', 'unsplash', 'pexels', 'e621', 'danbooru', 'openverse', 'wikimedia', 'yandere', 'safebooru', 'picsum', 'bing']) {
      if (s.sources[key] && typeof s.sources[key] === 'object') {
        if (typeof s.sources[key].enabled === 'boolean') d.sources[key].enabled = s.sources[key].enabled;
        if (typeof s.sources[key].accessKey === 'string') d.sources[key].accessKey = s.sources[key].accessKey;
        if (typeof s.sources[key].apiKey === 'string') d.sources[key].apiKey = s.sources[key].apiKey;
        if (typeof s.sources[key].tags === 'string') d.sources[key].tags = s.sources[key].tags;
      }
    }
  }
  return d;
}

function saveSettings(next) {
  // Merge per-source so a partial POST can't drop keys of other sources.
  const merged = { ...settings, ...next };
  if (next.sources && typeof next.sources === 'object') merged.sources = { ...settings.sources, ...next.sources };
  settings = normalizeSettings(merged);
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2));
  applySettingsSideEffects();
  // Library-mode hook (electron shell) - no-op when standalone passes no callback.
  serverOpts.onSettingsChange?.(settings);
  return settings;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
const MIME = {
  '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

function sendJSON(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readJSONBody(req, limit = 5e6) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => { 
      data += c; 
      if (data.length > limit) { req.destroy(); reject(new Error('Payload too large')); }
    });
    req.on('end', () => {
      try { resolve(data ? JSON.parse(data) : {}); }
      catch { reject(new Error('Invalid JSON body')); }
    });
    req.on('error', reject);
  });
}

function readBody(req) {
  return readJSONBody(req, 5e6);
}

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let len = 0;
    req.on('data', (c) => {
      chunks.push(c);
      len += c.length;
      if (len > 100e6) { req.destroy(); reject(new Error('File too large')); }
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function safeName(name) {
  name = path.basename(String(name || ''));
  if (!/^[\w\-(). ]+\.(jpe?g|png|webp|bmp|gif)$/i.test(name)) return null;
  return name;
}

function uniqueName(dir, name) {
  let candidate = name;
  const ext = path.extname(name);
  const base = path.basename(name, ext);
  let i = 1;
  while (fs.existsSync(path.join(dir, candidate))) {
    candidate = `${base} (${i++})${ext}`;
  }
  return candidate;
}

async function downloadImage(url, destName) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  const finalName = uniqueName(SAVE_DIR, destName);
  fs.writeFileSync(path.join(SAVE_DIR, finalName), buf);
  return { name: finalName, size: buf.length };
}

function setWallpaper(absPath, cb) {
  exec(
    `powershell -NoProfile -ExecutionPolicy Bypass -File "${PS_SCRIPT}" -ImagePath "${absPath}" -Style ${settings.wallpaperStyle}`,
    { windowsHide: true },
    (err) => cb(err)
  );
}

function setWallpaperAsync(absPath) {
  return new Promise((resolve, reject) => setWallpaper(absPath, (err) => (err ? reject(err) : resolve())));
}

/* ------------------------------------------------------------------ */
/* Wallpaper history (for "revert to previous" hotkey)                 */
/* ------------------------------------------------------------------ */

function loadHistory() {
  try {
    const h = JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8'));
    return { current: h.current || null, previous: Array.isArray(h.previous) ? h.previous : [] };
  } catch { return { current: null, previous: [] }; }
}

function saveHistory(h) {
  fs.writeFileSync(HISTORY_FILE, JSON.stringify(h, null, 2));
}

// Applies a wallpaper and records it in the history (so it can be reverted).
function applyWallpaper(absPath, name) {
  const h = loadHistory();
  if (h.current && h.current !== name) {
    h.previous = [h.current, ...h.previous.filter((f) => f !== name)].slice(0, 20);
  }
  h.current = name;
  saveHistory(h);
  return setWallpaperAsync(absPath);
}

// Reverts to the most recent previous wallpaper (toggles back and forth).
async function revertWallpaper() {
  const h = loadHistory();
  let target = null;
  while (h.previous.length) {
    const cand = h.previous.shift();
    if (fs.existsSync(path.join(SAVE_DIR, cand))) { target = cand; break; }
  }
  saveHistory(h);
  if (!target) return null;
  await applyWallpaper(path.join(SAVE_DIR, target), target);
  return target;
}

/* ------------------------------------------------------------------ */
/* Global hotkey (works anywhere in Windows, via RegisterHotKey)       */
/* ------------------------------------------------------------------ */
const HOTKEY_LISTENER_PS = `param(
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
`;

const AUTOSTART_MANAGER_PS = `param([bool]$Enable = $true)
$lnkPath = Join-Path $env:APPDATA 'Microsoft\\Windows\\Start Menu\\Programs\\Startup\\Wallpaper Studio (background server).lnk'
if ($Enable) {
  $ws = New-Object -ComObject WScript.Shell
  $lnk = $ws.CreateShortcut($lnkPath)
  $lnk.TargetPath = "$env:SystemRoot\\System32\\wscript.exe"
  $lnk.Arguments = '"' + (Join-Path $PSScriptRoot 'start-hidden.vbs') + '"'
  $lnk.WorkingDirectory = $PSScriptRoot
  $lnk.Description = 'Starts the Wallpaper Studio background server at login'
  $lnk.Save()
  Write-Output 'CREATED'
} else {
  Remove-Item $lnkPath -ErrorAction SilentlyContinue
  Write-Output 'REMOVED'
}
`;

let hotkeyProc = null;

function restartHotkeyListener() {
  if (hotkeyProc) { try { hotkeyProc.kill(); } catch {} hotkeyProc = null; }
  const hk = settings.hotkey;
  const hp = settings.hotkeyPrev || { enabled: false };
  if (!hk.enabled && !hp.enabled) return;

  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', HOTKEY_SCRIPT];
  if (hk.enabled) {
    const mods = (hk.ctrl ? 2 : 0) | (hk.alt ? 1 : 0) | (hk.shift ? 4 : 0) | 0x4000; // 0x4000 = MOD_NOREPEAT
    const vk = vkFromKey(hk.key);
    if (vk && (mods & 0x0007)) args.push('-Modifiers', String(mods), '-Vk', String(vk));
  }
  if (hp.enabled) {
    const mods = (hp.ctrl ? 2 : 0) | (hp.alt ? 1 : 0) | (hp.shift ? 4 : 0) | 0x4000;
    const vk = vkFromKey(hp.key);
    if (vk && (mods & 0x0007)) args.push('-Modifiers2', String(mods), '-Vk2', String(vk));
  }
  if (args.length <= 4) return; // nothing valid registered

  const { spawn } = require('child_process');
  hotkeyProc = spawn('powershell', args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  hotkeyProc.stdout.on('data', (d) => console.log('[hotkey]', d.toString().trim()));
  hotkeyProc.on('exit', () => { hotkeyProc = null; });
}

function applyAutostart(enabled) {
  // The packaged exe keeps working without a Startup shortcut; registering
  // one would point into the portable exe's temp extraction dir.
  if (PACKAGED) {
    console.log('[autostart] skipped (packaged exe)');
    return;
  }
  const { spawn } = require('child_process');
  spawn('powershell', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', AUTOSTART_SCRIPT,
    '-Enable', enabled ? 'true' : 'false',
  ], { windowsHide: true }).on('exit', (code) => {
    console.log(`[autostart] ${enabled ? 'enabled' : 'disabled'} (exit ${code})`);
  });
}

/* ------------------------------------------------------------------ */
/* Auto-change wallpaper (slideshow)                                   */
/* ------------------------------------------------------------------ */
let autoTimer = null;

function restartAutoTimer() {
  if (autoTimer) { clearInterval(autoTimer); autoTimer = null; }
  if (!settings.autoChange.enabled) return;
  autoTimer = setInterval(autoChangeTick, settings.autoChange.intervalMinutes * 60000);
}

function randomSavedFile() {
  const files = fs.readdirSync(SAVE_DIR).filter((f) => /\.(jpe?g|png|webp|bmp|gif)$/i.test(f));
  if (!files.length) return null;
  return files[Math.floor(Math.random() * files.length)];
}

async function autoChangeTick() {
  try {
    if (settings.autoChange.source === 'online') {
      const res = await fetch(`https://wallhaven.cc/api/v1/search?sorting=random&categories=111&purity=100&seed=${Math.floor(Math.random() * 1e9)}`);
      const data = await res.json();
      const imgUrl = data.data?.[0]?.path;
      if (!imgUrl) return;
      const base = path.basename(new URL(imgUrl).pathname) || 'wallpaper.jpg';
      const safe = safeName(base) || 'wallpaper.jpg';
      const dl = await downloadImage(imgUrl, safe);
      await applyWallpaper(path.join(SAVE_DIR, dl.name), dl.name);
      console.log(`[auto] wallpaper changed (online): ${dl.name}`);
    } else {
      const file = randomSavedFile();
      if (!file) return;
      await applyWallpaper(path.join(SAVE_DIR, file), file);
      console.log(`[auto] wallpaper changed (saved): ${file}`);
    }
  } catch (err) {
    console.log('[auto] failed:', err.message);
  }
}

function applySettingsSideEffects() {
  // The hotkey daemon is a PowerShell process - standalone only. In library
  // mode the electron shell implements its own hotkey handling.
  if (STANDALONE) restartHotkeyListener();
  restartAutoTimer();
}

/* ---------- Multi-source search helpers ----------------------------- */
async function searchWallhaven(params) {
  const whParams = new URLSearchParams(params);
  whParams.set('categories', whParams.get('categories') || '111');
  whParams.set('purity', whParams.get('purity') || '100');
  if (whParams.get('sorting') === 'random') whParams.set('seed', String(Math.floor(Math.random() * 1e9)));
  if (whParams.get('sorting') === 'toprange') whParams.set('topRange', '1M');
  const res = await fetch(`https://wallhaven.cc/api/v1/search?${whParams}`);
  const data = await res.json();
  return (data.data || []).map((item) => ({
    id: item.id,
    url: item.url,
    path: item.path,
    thumbs: { small: item.thumbs?.small, large: item.thumbs?.large },
    resolution: item.resolution,
    ratio: item.ratio,
    file_size: item.file_size,
    file_type: item.file_type,
    colors: item.colors,
    source: 'wallhaven',
  }));
}

async function searchUnsplash(params, accessKey) {
  if (!accessKey) return [];
  const q = params.get('q') || '';
  const page = params.get('page') || '1';
  const perPage = 24;
  const orientation = params.get('ratios') === '16:9' ? 'landscape' :
                      params.get('ratios') === '4:3' ? 'landscape' :
                      params.get('ratios') === '21:9' ? 'landscape' :
                      params.get('ratios') === '3:2' ? 'landscape' : '';
  const color = params.get('colorFilter') || '';
  const uParams = new URLSearchParams({
    query: q,
    page,
    per_page: perPage,
    orientation,
    color,
    order_by: params.get('sorting') === 'latest' ? 'latest' : 'relevant',
  });
  const res = await fetch(`https://api.unsplash.com/search/photos?${uParams}`, {
    headers: { Authorization: `Client-ID ${accessKey}` },
  });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.results || []).map((item) => ({
    id: item.id,
    url: item.links.html,
    path: item.urls.full,
    thumbs: { small: item.urls.small, large: item.urls.regular },
    resolution: `${item.width}x${item.height}`,
    ratio: (item.width / item.height).toFixed(2),
    file_size: 0,
    file_type: 'image/jpeg',
    colors: [],
    source: 'unsplash',
  }));
}

async function searchPexels(params, apiKey) {
  if (!apiKey) return [];
  const q = params.get('q') || '';
  const page = params.get('page') || '1';
  const perPage = 24;
  const orientation = params.get('ratios') === '16:9' ? 'landscape' :
                      params.get('ratios') === '4:3' ? 'landscape' :
                      params.get('ratios') === '21:9' ? 'landscape' :
                      params.get('ratios') === '3:2' ? 'landscape' : '';
  const pParams = new URLSearchParams({
    query: q,
    page,
    per_page: perPage,
    orientation,
  });
  const res = await fetch(`https://api.pexels.com/v1/search?${pParams}`, {
    headers: { Authorization: apiKey },
  });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.photos || []).map((item) => ({
    id: item.id.toString(),
    url: item.url,
    path: item.src.original,
    thumbs: { small: item.src.small, large: item.src.large2x || item.src.large },
    resolution: `${item.width}x${item.height}`,
    ratio: (item.width / item.height).toFixed(2),
    file_size: 0,
    file_type: 'image/jpeg',
    colors: item.avg_color ? [item.avg_color] : [],
    source: 'pexels',
  }));
}


/* e621 — keyless JSON API, huge art DB, NSFW-capable (rating tags).
   Sketchy toggle maps to purity: anything but '100' = include explicit. */
async function searchE621(params, extraTags) {
  const q = (params.get('q') || '').trim();
  const page = params.get('page') || '1';
  const limit = 24;
  const sketchy = (params.get('purity') || '100') !== '100';
  const sortParam = params.get('sorting') || 'relevance';
  const tagParts = [];
  if (!sketchy) tagParts.push('rating:general');
  if (q) tagParts.push(q);
  if (extraTags) tagParts.push(...extraTags.split('+').filter(Boolean));
  if (sortParam === 'random') tagParts.push('order:random');
  else if (sortParam === 'views' || sortParam === 'toprange') tagParts.push('order:score');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(`https://e621.net/posts.json?limit=${limit}&page=${page}&tags=${encodeURIComponent(tagParts.join(' '))}`, {
      headers: { 'User-Agent': 'WallpaperStudio/1.0 (krush)' },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    const posts = Array.isArray(data) ? data : (data.posts || []);
    return posts.map((p) => {
      const f = p.files || {};
      const w = f.original?.width || 0;
      const h = f.original?.height || 0;
      return {
        id: `e621_${p.id}`,
        url: `https://e621.net/posts/${p.id}`,
        path: f.original?.url || '',
        thumbs: { small: f.preview?.url, large: f.sample?.has ? f.sample.url : (f.original?.url || f.preview?.url) },
        resolution: `${w}x${h}`,
        ratio: w && h ? (w / h).toFixed(2) : '0',
        file_size: f.meta?.size || 0,
        file_type: `image/${f.meta?.ext || 'jpeg'}`,
        colors: [],
        source: 'e621',
        title: (p.tags?.artist || []).join(', ') || `e621 post #${p.id}`,
      };
    }).filter((item) => item.path);
  } catch { return []; }
  finally { clearTimeout(timer); }
}

/* Danbooru — keyless JSON API, art/anime DB, NSFW-capable.
   Anonymous queries allow at most 2 tags; rating metatag counts as one. */
async function searchDanbooru(params, extraTags) {
  const q = (params.get('q') || '').trim().replace(/\s+/g, '_');
  const page = params.get('page') || '1';
  const limit = 24;
  const sketchy = (params.get('purity') || '100') !== '100';
  const sortParam = params.get('sorting') || 'relevance';
  const tags = [];
  if (!sketchy) tags.push('rating:g,s');
  if (q) tags.push(q);
  if (extraTags) tags.push(...extraTags.split('+').filter(Boolean));
  if (sortParam === 'random') tags.push('order:random');
  else if (sortParam === 'views' || sortParam === 'toprange') tags.push('order:score');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const urlParams = new URLSearchParams({ limit: String(limit), page, tags: tags.slice(0, 2).join(' ') });
    const res = await fetch(`https://danbooru.donmai.us/posts.json?${urlParams}`, {
      headers: { 'User-Agent': 'WallpaperStudio/1.0 (personal desktop wallpaper app)' },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const posts = await res.json();
    return (Array.isArray(posts) ? posts : []).filter((p) =>
      p.file_url && /\.(jpe?g|png|webp)$/i.test(p.file_url)
    ).map((p) => ({
      id: `danbooru_${p.id}`,
      url: `https://danbooru.donmai.us/posts/${p.id}`,
      path: p.file_url,
      thumbs: { small: p.preview_file_url, large: p.large_file_url || p.file_url },
      resolution: `${p.image_width || 0}x${p.image_height || 0}`,
      ratio: p.image_width && p.image_height ? (p.image_width / p.image_height).toFixed(2) : '0',
      file_size: p.file_size || 0,
      file_type: 'image/jpeg',
      colors: [],
      source: 'danbooru',
      title: (p.tag_string || '').split(' ').slice(0, 5).join(', ') || `danbooru post #${p.id}`,
    }));
  } catch { return []; }
  finally { clearTimeout(timer); }
}

/* Openverse — keyless (anonymous, rate-limited), CC-licensed photos & art.
   No NSFW filter param is exposed; results are curated from open-licensed sources. */
async function searchOpenverse(params) {
  const q = (params.get('q') || '').trim();
  const page = params.get('page') || '1';
  const limit = 24;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const uParams = new URLSearchParams({ q, page, page_size: String(limit) });
    const res = await fetch(`https://api.openverse.org/v1/images/?${uParams}`, {
      headers: { 'User-Agent': 'WallpaperStudio/1.0 (personal desktop wallpaper app)' },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    const items = data.results || data.data || [];
    return items.map((item) => ({
      id: `openverse_${item.identifier || item.id}`,
      url: item.source_url || (item.id ? `https://openverse.org/id/${item.id}` : ''),
      path: item.url,
      thumbs: { small: item.thumb || item.thumbnail || item.url, large: item.for_large || item.url },
      resolution: `${item.width || 0}x${item.height || 0}`,
      ratio: item.width && item.height ? (item.width / item.height).toFixed(2) : '0',
      file_size: 0,
      file_type: 'image/jpeg',
      colors: [],
      source: 'openverse',
      title: item.creator ? `by ${item.creator}` : (item.title || `Openverse image ${item.id}`),
    })).filter((it) => it.path);
  } catch { return []; }
  finally { clearTimeout(timer); }
}

/* Wikimedia Commons — keyless MediaWiki API, high-res photos (File namespace).
   Search-only: an empty query returns nothing to browse. */
async function searchWikimedia(params) {
  const q = (params.get('q') || '').trim();
  if (!q) return [];
  const page = Number(params.get('page') || '1');
  const limit = 24;
  const offset = (page - 1) * limit;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const uParams = new URLSearchParams({
      action: 'query',
      generator: 'search',
      gsrsearch: q,
      gsrnamespace: '6',
      gsrlimit: String(limit),
      gsroffset: String(offset),
      prop: 'imageinfo',
      iiprop: 'url|size|mime',
      iiurlwidth: '1280',
      format: 'json',
      formatversion: '2',
    });
    const res = await fetch(`https://commons.wikimedia.org/w/api.php?${uParams}`, {
      headers: { 'User-Agent': 'WallpaperStudio/1.0 (personal desktop wallpaper app)' },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    const pages = data.query?.pages || [];
    return pages.map((p) => {
      const ii = p.imageinfo ? p.imageinfo[0] : null;
      if (!ii || !ii.url) return null;
      const w = ii.width || 0;
      const h = ii.height || 0;
      return {
        id: `wikimedia_${p.pageindex}`,
        url: ii.descriptionurl || (p.title ? `https://commons.wikimedia.org/wiki/${encodeURIComponent(p.title)}` : ''),
        path: ii.url,
        thumbs: { small: ii.thumburl || ii.url, large: ii.url },
        resolution: `${w}x${h}`,
        ratio: w && h ? (w / h).toFixed(2) : '0',
        file_size: ii.size || 0,
        file_type: ii.mime || 'image/jpeg',
        colors: [],
        source: 'wikimedia',
        title: p.title ? p.title.replace(/^File:\s*/, '') : `Wikimedia image ${p.pageindex}`,
      };
    }).filter(Boolean);
  } catch { return []; }
  finally { clearTimeout(timer); }
}

/* Picsum — keyless random photos (Unsplash mirror). No search; "surprise me" browse only. */
async function searchPicsum(params) {
  const page = params.get('page') || '1';
  const limit = 20;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(`https://picsum.photos/v2/list?page=${page}&limit=${limit}`, {
      headers: { 'User-Agent': 'WallpaperStudio/1.0 (personal desktop wallpaper app)' },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const data = await res.json();
    const items = Array.isArray(data) ? data : (data.data || []);
    return items.map((p) => ({
      id: `picsum_${p.id}`,
      url: `https://picsum.photos/id/${p.id}`,
      path: `https://picsum.photos/id/${p.id}/${p.width || 1920}/${p.height || 1080}`,
      thumbs: {
        small: `https://picsum.photos/id/${p.id}/400/300`,
        large: `https://picsum.photos/id/${p.id}/1600/900`,
      },
      resolution: `${p.width || 0}x${p.height || 0}`,
      ratio: p.width && p.height ? (p.width / p.height).toFixed(2) : '0',
      file_size: 0,
      file_type: 'image/jpeg',
      colors: [],
      source: 'picsum',
      title: p.author ? `by ${p.author}` : `Picsum photo #${p.id}`,
    }));
  } catch { return []; }
  finally { clearTimeout(timer); }
}

/* yande.re — keyless moebooru API, wallpaper-oriented anime/scenic art.
   Sketchy toggle maps to rating: safe-only when "Include sketchy" is off. */
async function searchYandere(params, extraTags) {
  const q = (params.get('q') || '').trim();
  const page = params.get('page') || '1';
  const limit = 24;
  const sketchy = (params.get('purity') || '100') !== '100';
  const sortParam = params.get('sorting') || 'relevance';
  const tags = [];
  if (!sketchy) tags.push('rating:safe');
  if (q) tags.push(q);
  if (extraTags) tags.push(...extraTags.split('+').filter(Boolean));
  if (sortParam === 'random') tags.push('order:random');
  else if (sortParam === 'views' || sortParam === 'toprange') tags.push('order:score');
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(`https://yande.re/post.json?limit=${limit}&page=${page}&tags=${encodeURIComponent(tags.join('+'))}`, {
      headers: { 'User-Agent': 'WallpaperStudio/1.0 (personal desktop wallpaper app)' },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const posts = await res.json();
    return (Array.isArray(posts) ? posts : []).filter((p) => p.file_url).map((p) => {
      const m = (p.file_url || '').match(/\.(png|webp)$/i);
      return {
        id: `yandere_${p.id}`,
        url: `https://yande.re/post/show/${p.id}`,
        path: p.file_url,
        thumbs: { small: p.preview_url, large: p.sample_url || p.jpeg_url || p.file_url },
        resolution: `${p.width || 0}x${p.height || 0}`,
        ratio: p.width && p.height ? (p.width / p.height).toFixed(2) : '0',
        file_size: p.file_size || 0,
        file_type: m ? `image/${m[1]}` : 'image/jpeg',
        colors: [],
        source: 'yandere',
        title: (p.tags || '').split(' ').slice(0, 5).join(', ') || `yande.re post #${p.id}`,
      };
    });
  } catch { return []; }
  finally { clearTimeout(timer); }
}

/* Safebooru — keyless Gelbooru-style XML API (dapi), SFW-only anime art. */
async function searchSafebooru(params, extraTags) {
  const q = (params.get('q') || '').trim();
  const page = Number(params.get('page') || '1');
  const limit = 24;
  const sortParam = params.get('sorting') || 'relevance';
  const tags = [];
  if (q) tags.push(q);
  if (extraTags) tags.push(...extraTags.split('+').filter(Boolean));
  let u = `https://safebooru.org/index.php?page=dapi&s=post&q=index&limit=${limit}&pid=${page - 1}`;
  if (sortParam === 'random') u += `&random=true`;
  else if (sortParam === 'views' || sortParam === 'toprange') u += `&tags=${encodeURIComponent([...tags, 'sort:score'].join('+'))}`;
  else if (tags.length) u += `&tags=${encodeURIComponent(tags.join('+'))}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(u, {
      headers: { 'User-Agent': 'WallpaperStudio/1.0 (personal desktop wallpaper app)' },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const xml = await res.text();
    const posts = [...xml.matchAll(/<post\s+([^>]+)\/>/g)].map((mm) => {
      const attrs = {};
      for (const a of mm[1].matchAll(/([a-zA-Z_]+)="([^"]*)"/g)) attrs[a[1]] = a[2];
      return attrs;
    });
    return posts.filter((p) => p.file_url).map((p) => {
      const m = (p.file_url || '').match(/\.(png|webp)$/i);
      return {
        id: `safebooru_${p.id}`,
        url: `https://safebooru.org/index.php?page=post&s=view&id=${p.id}`,
        path: p.file_url,
        thumbs: { small: p.preview_url, large: p.sample_url || p.file_url },
        resolution: `${p.width || 0}x${p.height || 0}`,
        ratio: p.width && p.height ? (p.width / p.height).toFixed(2) : '0',
        file_size: Number(p.file_size || 0),
        file_type: m ? `image/${m[1]}` : 'image/jpeg',
        colors: [],
        source: 'safebooru',
        title: (p.tags || '').split(' ').slice(0, 5).join(', ') || `Safebooru post #${p.id}`,
      };
    });
  } catch { return []; }
  finally { clearTimeout(timer); }
}

/* Bing daily wallpaper — keyless, one new background per day. No search; "surprise me" browse only. */
async function searchBingDaily() {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch('https://www.bing.com/', {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const html = await res.text();
    // The homepage embeds the current daily background in its og:image meta tag:
    //   <meta property="og:image" content="https://www.bing.com/th?id=OHR.<Name>_tmb.jpg&rf=" />
    // The exact id (including the _tmb.jpg suffix) works as-is; appending
    // &w=1920&h=1080 requests a higher-resolution render of the same image.
    const m = html.match(/og:image"\s+content="(https:\/\/www\.bing\.com\/th\?id=OHR[^"&]+)/i);
    if (!m) return [];
    const base = m[1];
    const url = `${base}&w=1920&h=1080`;
    const nameMatch = html.match(/og:title"\s+content="([^"]+)"/i);
    return [{
      id: `bing_${base.match(/id=(OHR[^&]+)/)?.[1] || 'daily'}`,
      url: base,
      path: url,
      thumbs: { small: base, large: url },
      resolution: '1920x1080',
      ratio: (1920 / 1080).toFixed(2),
      file_size: 0,
      file_type: 'image/jpeg',
      colors: [],
      source: 'bing',
      title: nameMatch ? nameMatch[1] : 'Bing daily wallpaper',
    }];
  } catch { return []; }
  finally { clearTimeout(timer); }
}

/* ------------------------------------------------------------------ */
/* System tray icon (hidden icons area, next to the clock)             */
/* ------------------------------------------------------------------ */
let trayProc = null;

function startTray() {
  if (trayProc) return;
  const { spawn } = require('child_process');
  // kill any orphaned tray instance left over from a previous run
  // ($PID = this helper's own process, must be excluded so it doesn't kill itself)
  spawn('powershell', ['-NoProfile', '-Command',
    `Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -match 'tray-icon.ps1' } | ForEach-Object { Stop-Process -Id $_.Id -Force }`,
  ], { windowsHide: true }).on('exit', () => {
    trayProc = spawn('powershell', [
      '-STA', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-File', path.join(__dirname, 'tray-icon.ps1'),
    ], { windowsHide: true, stdio: 'ignore' });
    trayProc.on('exit', () => { trayProc = null; });
  });
}

/* ------------------------------------------------------------------ */
/* Server                                                              */
/* ------------------------------------------------------------------ */
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const p = url.pathname;

  try {
    /* ---------- API: search wallpapers (proxy, avoids CORS) -------- */
    if (p === '/api/search' && req.method === 'GET') {
      const params = new URLSearchParams();
      const q = url.searchParams.get('q') || '';
      if (q) params.set('q', q);
      params.set('categories', url.searchParams.get('categories') || '111');
      params.set('purity', url.searchParams.get('purity') || '100');
      const safeSearchParam = url.searchParams.get('safeSearch');
      const safeSearch = safeSearchParam !== null ? safeSearchParam === 'true' : (settings.safeSearch !== false);
      if (safeSearch) {
        params.set('purity', '100');
      }
      // Wallhaven only accepts date_added/top_today/top_last_week/top_all_time/
      // relevance/random. The UI's custom sorts map to those, and any sort that
      // needs a query falls back to 'date_added' for an empty browse.
      let sorting = url.searchParams.get('sorting') || 'relevance';
      if (sorting === 'toprange') sorting = 'top_last_week';
      else if (sorting === 'views') sorting = 'top_all_time';
      if (!q && ['relevance', 'top_last_week', 'top_all_time'].includes(sorting)) sorting = 'date_added';
      params.set('sorting', sorting);
      if (sorting === 'random') params.set('seed', String(Math.floor(Math.random() * 1e9)));
      if (url.searchParams.get('sorting') === 'toprange') params.set('topRange', '1M');
      const atleast = url.searchParams.get('atleast');
      if (atleast && atleast !== 'any') params.set('atleast', atleast);
      const color = url.searchParams.get('colorFilter');
      if (color) params.set('colorFilter', color);
      const ratios = url.searchParams.get('ratios');
      if (ratios) params.set('ratios', ratios);
      params.set('page', url.searchParams.get('page') || '1');

      // Multi-source search
      const sources = settings.sources || { wallhaven: { enabled: true }, unsplash: { enabled: true }, pexels: { enabled: true }, e621: { enabled: true }, danbooru: { enabled: true }, openverse: { enabled: true }, wikimedia: { enabled: true }, yandere: { enabled: true }, safebooru: { enabled: true }, picsum: { enabled: true }, bing: { enabled: true } };
      const promises = [];
      if (sources.wallhaven?.enabled) promises.push(searchWallhaven(params).catch(() => []));
      if (sources.unsplash?.enabled) promises.push(searchUnsplash(params, sources.unsplash.accessKey).catch(() => []));
      if (sources.pexels?.enabled) promises.push(searchPexels(params, sources.pexels.apiKey).catch(() => []));
      if (sources.e621?.enabled) promises.push(searchE621(params, sources.e621.tags).catch(() => []));
      if (sources.danbooru?.enabled) promises.push(searchDanbooru(params, sources.danbooru.tags).catch(() => []));
      if (sources.openverse?.enabled) promises.push(searchOpenverse(params).catch(() => []));
      if (sources.wikimedia?.enabled) promises.push(searchWikimedia(params).catch(() => []));
      if (sources.yandere?.enabled) promises.push(searchYandere(params, sources.yandere?.tags).catch(() => []));
      if (sources.safebooru?.enabled) promises.push(searchSafebooru(params, sources.safebooru?.tags).catch(() => []));
      if (sources.picsum?.enabled) promises.push(searchPicsum(params).catch(() => []));
      if (sources.bing?.enabled) promises.push(searchBingDaily().catch(() => []));

      const results = await Promise.all(promises);
      const merged = results.flat();
      // Shuffle slightly to mix sources, but keep some ordering
      for (let i = merged.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [merged[i], merged[j]] = [merged[j], merged[i]];
      }
      return sendJSON(res, 200, { data: merged, meta: { current_page: 1 } });
    }

    /* ---------- API: save wallpaper to disk ------------------------ */
    if (p === '/api/save' && req.method === 'POST') {
      const { url: imgUrl, name } = await readBody(req);
      if (!imgUrl) return sendJSON(res, 400, { error: 'Missing url' });
      const base = path.basename(new URL(imgUrl).pathname) || 'wallpaper.jpg';
      const safe = safeName(name || base) || 'wallpaper.jpg';
      const result = await downloadImage(imgUrl, safe);
      return sendJSON(res, 200, { ok: true, ...result });
    }

    /* ---------- API: import wallpapers from the device ------------- */
    if (p === '/api/import' && req.method === 'POST') {
      const rawName = decodeURIComponent(req.headers['x-filename'] || '');
      const safe = safeName(rawName);
      if (!safe) return sendJSON(res, 400, { error: 'Only image files are supported (jpg, png, webp, bmp, gif)' });
      const buf = await readRawBody(req);
      if (!buf.length) return sendJSON(res, 400, { error: 'Empty file' });
      const finalName = uniqueName(SAVE_DIR, safe);
      fs.writeFileSync(path.join(SAVE_DIR, finalName), buf);
      return sendJSON(res, 200, { ok: true, name: finalName, size: buf.length });
    }

    /* ---------- API: set as desktop wallpaper ---------------------- */
    if (p === '/api/set' && req.method === 'POST') {
      const body = await readBody(req);
      let file = body.name;
      if (!file && body.url) {
        const base = path.basename(new URL(body.url).pathname) || 'wallpaper.jpg';
        const safe = safeName(base) || 'wallpaper.jpg';
        const dl = await downloadImage(body.url, safe);
        file = dl.name;
      }
      file = safeName(file);
      if (!file) return sendJSON(res, 400, { error: 'Invalid file name' });
      const abs = path.join(SAVE_DIR, file);
      if (!fs.existsSync(abs)) return sendJSON(res, 404, { error: 'File not found' });
      applyWallpaper(abs, file)
        .then(() => sendJSON(res, 200, { ok: true, name: file }))
        .catch((err) => sendJSON(res, 500, { error: 'Failed to set wallpaper: ' + err.message }));
      return;
    }

    /* ---------- API: list saved wallpapers ------------------------- */
    if (p === '/api/saved' && req.method === 'GET') {
      const files = fs.readdirSync(SAVE_DIR)
        .filter((f) => /\.(jpe?g|png|webp|bmp|gif)$/i.test(f))
        .map((f) => {
          const st = fs.statSync(path.join(SAVE_DIR, f));
          return { name: f, size: st.size, modified: st.mtimeMs };
        })
        .sort((a, b) => b.modified - a.modified);
      return sendJSON(res, 200, { files });
    }

    /* ---------- API: delete saved wallpaper ------------------------ */
    if (p === '/api/delete' && req.method === 'POST') {
      const { name } = await readBody(req);
      const safe = safeName(name);
      if (!safe) return sendJSON(res, 400, { error: 'Invalid file name' });
      const abs = path.join(SAVE_DIR, safe);
      if (fs.existsSync(abs)) fs.unlinkSync(abs);
      return sendJSON(res, 200, { ok: true });
    }

    /* ---------- API: save an edited saved wallpaper ---------------- */
    if (p === '/api/edit' && req.method === 'POST') {
      const { name, data, overwrite } = await readJSONBody(req, 60e6);
      const safe = safeName(name);
      if (!safe) return sendJSON(res, 400, { error: 'Invalid file name' });
      const m = String(data || '').match(/^data:image\/(jpeg|png|webp);base64,(.+)$/s);
      if (!m) return sendJSON(res, 400, { error: 'Unsupported or missing image data (jpeg/png/webp only)' });
      const ext = { jpeg: 'jpg', png: 'png', webp: 'webp' }[m[1]];
      const buf = Buffer.from(m[2], 'base64');
      if (!buf.length) return sendJSON(res, 400, { error: 'Empty image data' });
      if (buf.length > 50 * 1024 * 1024) return sendJSON(res, 413, { error: 'Image too large (max 50 MB)' });

      const baseName = path.basename(safe, path.extname(safe));
      let finalName;
      if (overwrite) {
        const abs = path.join(SAVE_DIR, safe);
        if (!fs.existsSync(abs)) return sendJSON(res, 404, { error: 'File not found' });
        finalName = `${baseName}.${ext}`;
        fs.writeFileSync(path.join(SAVE_DIR, finalName), buf);
        if (finalName !== safe) fs.unlinkSync(abs);
      } else {
        finalName = uniqueName(SAVE_DIR, `${baseName}-edited.${ext}`);
        fs.writeFileSync(path.join(SAVE_DIR, finalName), buf);
      }
      return sendJSON(res, 200, { ok: true, name: finalName });
    }

    /* ---------- API: rename saved wallpaper ------------------------ */
    if (p === '/api/rename' && req.method === 'POST') {
      const { name, newName } = await readBody(req);
      const from = safeName(name);
      const to = safeName(newName);
      if (!from || !to) return sendJSON(res, 400, { error: 'Invalid file name' });
      const fromAbs = path.join(SAVE_DIR, from);
      if (!fs.existsSync(fromAbs)) return sendJSON(res, 404, { error: 'File not found' });
      fs.renameSync(fromAbs, uniqueName(SAVE_DIR, to));
      return sendJSON(res, 200, { ok: true });
    }

    /* ---------- API: settings -------------------------------------- */
    if (p === '/api/settings' && req.method === 'GET') {
      return sendJSON(res, 200, settings);
    }
    if (p === '/api/settings' && req.method === 'POST') {
      const prev = settings;
      const next = saveSettings(await readBody(req));
      // Registering the Startup shortcut spawns PowerShell - standalone only;
      // the electron shell manages its own autostart registration.
      if (STANDALONE && next.autostart !== prev.autostart) applyAutostart(next.autostart);
      return sendJSON(res, 200, { ok: true, settings: next });
    }

    /* ---------- API: apply a random saved wallpaper (hotkey/auto) --- */
    if (p === '/api/hotkey/random' && req.method === 'GET') {
      const file = randomSavedFile();
      if (!file) return sendJSON(res, 404, { error: 'No saved wallpapers yet' });
      await applyWallpaper(path.join(SAVE_DIR, file), file);
      return sendJSON(res, 200, { ok: true, name: file });
    }

    /* ---------- API: revert to the previous wallpaper (hotkey) ------ */
    if (p === '/api/hotkey/previous' && req.method === 'GET') {
      const name = await revertWallpaper();
      if (!name) return sendJSON(res, 404, { error: 'No previous wallpaper to revert to' });
      return sendJSON(res, 200, { ok: true, name });
    }

    /* ---------- API: open the saved wallpapers folder -------------- */
    if (p === '/api/open-folder' && req.method === 'POST') {
      const { spawn } = require('child_process');
      spawn('explorer.exe', [SAVE_DIR], { detached: true, stdio: 'ignore' }).unref();
      return sendJSON(res, 200, { ok: true });
    }

    /* ---------- API: wallpaper history (current + recent, for the side panel) */
    if (p === '/api/history' && req.method === 'GET') {
      const h = loadHistory();
      const exists = (n) => !!n && fs.existsSync(path.join(SAVE_DIR, n));
      const current = exists(h.current) ? h.current : null;
      const previous = (h.previous || []).filter(exists).slice(0, 12);
      return sendJSON(res, 200, { current, previous });
    }

    /* ---------- API: stop everything (used by tray Quit) ----------- */
    if (p === '/api/shutdown' && req.method === 'POST') {
      sendJSON(res, 200, { ok: true });
      setTimeout(() => {
        console.log('Shutdown requested from tray.');
        // Standalone owns the process: exit. Library mode only notifies the
        // host (electron) so it can close the server/window itself.
        if (STANDALONE) process.exit(0);
        else serverOpts.onShutdown?.();
      }, 300);
      return;
    }

    /* ---------- Serve saved wallpaper files ------------------------ */
    if (p.startsWith('/files/')) {
      const safe = safeName(decodeURIComponent(p.slice('/files/'.length)));
      if (!safe) { res.writeHead(400); return res.end('Bad request'); }
      const abs = path.join(SAVE_DIR, safe);
      if (!fs.existsSync(abs)) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream',
        'Cache-Control': 'public, max-age=86400',
      });
      return fs.createReadStream(abs).pipe(res);
    }

    /* ---------- Serve static UI files ------------------------------ */
    let file = p === '/' ? '/index.html' : p;
    const abs = path.join(PUBLIC_DIR, path.normalize(file).replace(/^([.][.][/\\])+/, ''));
    if (!abs.startsWith(PUBLIC_DIR) || !fs.existsSync(abs) || fs.statSync(abs).isDirectory()) {
      res.writeHead(404); return res.end('Not found');
    }
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(abs).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(abs).pipe(res);
  } catch (err) {
    sendJSON(res, 500, { error: err.message || 'Server error' });
  }
});

function openWindow(port = PORT) {
  const edgePaths = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  ];
  const edge = edgePaths.find((p) => fs.existsSync(p));
  const url = `http://localhost:${port}`;
  const { spawn } = require('child_process');
  if (edge) {
    spawn(edge, [`--app=${url}`, '--window-size=1280,860'], { detached: true, stdio: 'ignore' }).unref();
  } else {
    spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref();
  }
}

async function startServer(opts = {}) {
  try {
    fs.mkdirSync(SAVE_DIR, { recursive: true });
  } catch (err) {
    if (opts.onFatal) {
      opts.onFatal(err);
      // Non-exiting onFatal: abort startup rather than continue with a
      // broken SAVE_DIR.
      return null;
    }
    if (STANDALONE) {
      console.error(`[fatal] Cannot create data folder "${SAVE_DIR}" (${err.code || err.message}).`);
      process.exit(1);
    }
    // Library mode: no onFatal - hand the error to the caller as a rejected
    // promise instead of killing the host (electron) process.
    throw err;
  }

  fs.writeFileSync(PS_SCRIPT, PS_CONTENT);
  if (STANDALONE) {
      fs.writeFileSync(HOTKEY_SCRIPT, HOTKEY_LISTENER_PS);
      fs.writeFileSync(AUTOSTART_SCRIPT, AUTOSTART_MANAGER_PS);
  }

  serverOpts = opts;
  const port = opts.port || PORT;

  return new Promise((resolve, reject) => {
    // Replace the previous listener instead of stacking a new one on every
    // startServer() call (module-level server singleton).
    if (serverErrorHandler) server.removeListener('error', serverErrorHandler);
    serverErrorHandler = onError;
    server.on('error', onError);

    const onListening = () => {
      console.log(`Wallpaper Studio running at http://localhost:${port}`);
      console.log(`Wallpapers are saved to: ${SAVE_DIR}`);
      // Standalone only: library mode (electron) manages its own windows.
      if (STANDALONE && !opts.HIDDEN) openWindow(port);
      // Hotkey daemon / tray / slideshow are standalone-only side effects;
      // the electron shell starts its own equivalents.
      if (STANDALONE) applySettingsSideEffects();
      if (STANDALONE && settings.autostart) applyAutostart(true);
      if (STANDALONE) startTray();
      resolve({ server, port });
    };

    // Register the 'listening' handler ourselves (not via listen(port, cb))
    // so a failed listen can be cleaned up: node keeps a listen-cb as a
    // pending once('listening') even after EADDRINUSE, and it would fire on
    // the NEXT successful startServer() with a stale port/opts closure.
    server.once('listening', onListening);
    server.listen(port);

    function onError(err) {
      // A failed listen never emits 'listening' - drop the pending handler.
      server.removeListener('listening', onListening);
      if (STANDALONE) {
        if (err.code === 'EADDRINUSE') {
          if (!opts.HIDDEN) {
            console.log('Server already running - opening window.');
            openWindow(port);
          }
          process.exit(0);
        }
        if (opts.onFatal) opts.onFatal(err);
        else throw err;
      } else {
        // Library mode: hand the error to the caller. No window, no exit,
        // no onFatal - the host decides what to do.
        reject(err);
      }
    }
  });
}

module.exports = { startServer };

if (require.main === module) {
    const HIDDEN = process.argv.includes('--hidden') || process.env.WPSTUDIO_HIDDEN === '1';
    
    startServer({
        HIDDEN,
        onShutdown: () => process.exit(0),
        onFatal: (err) => { console.error(err); process.exit(1); }
    });

    process.on('exit', () => {
      if (hotkeyProc) { try { hotkeyProc.kill(); } catch {} }
      if (trayProc) { try { trayProc.kill(); } catch {} }
    });
}
