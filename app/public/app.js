/* Wallpaper Studio — front-end logic (zen UI) */
const $ = (sel) => document.querySelector(sel);
const body = document.body;
const appEl = document.querySelector('.app');

/* ---------------- Filter presets ---------------- */
const QUICK_SEARCH = ['Nature', 'Abstract', 'Space', 'Anime', 'City', 'Animals',
  'Cars', 'Ocean', 'Mountains', 'Sunset', 'Minimal', 'Fantasy', 'Technology', 'Architecture'];

const WALL_COLORS = [
  { n: 'black', c: '#000000' }, { n: 'white', c: '#ffffff' }, { n: 'gray', c: '#808080' },
  { n: 'silver', c: '#c0c0c0' }, { n: 'beige', c: '#f5f5dc' }, { n: 'brown', c: '#a0522d' },
  { n: 'pink', c: '#ff84c0' }, { n: 'red', c: '#d6231c' }, { n: 'orange', c: '#ff7d00' },
  { n: 'yellow', c: '#fff600' }, { n: 'gold', c: '#ffd700' }, { n: 'green', c: '#28a745' },
  { n: 'olive', c: '#6b8e23' }, { n: 'teal', c: '#008080' }, { n: 'cyan', c: '#00e5e5' },
  { n: 'blue', c: '#2a6fd6' }, { n: 'purple', c: '#8e44ad' }, { n: 'magenta', c: '#ff00ff' },
  { n: 'maroon', c: '#800000' },
];

const THEME_ACCENT = {
  'zen-light': '#7d9b76', 'zen-dark': '#7fb0a3', forest: '#5fae83',
  ocean: '#3fa7d6', sand: '#c08552',
};

const SOURCE_ICONS = {
  wallhaven: '🏞',
  unsplash: '📷',
  pexels: '🎞',
  e621: '🐾',
  danbooru: '🎴',
  openverse: '🌐',
  wikimedia: '🏛',
  yandere: '🌺',
  safebooru: '🕊',
  picsum: '🎲',
  bing: '🖥',
};

/* ---------------- State ---------------- */
const state = {
  view: 'discover',
  query: '',
  categories: '111',
  sorting: 'relevance',
  atleast: 'any',
  ratios: 'any',
  colorFilter: '',       // comma-separated color names
  sketchy: false,
  safeSearch: true,
  page: 1,
  items: [],
  loading: false,
  hasMore: true,
  saved: [],
  current: null,        // modal item
  selectedTheme: 'zen-light',
};

const grid = $('#grid');
const sentinel = $('#sentinel');
const statusEl = $('#status');
const emptyEl = $('#empty');
const emptyText = $('#emptyText');
const toastEl = $('#toast');

/* ---------------- Toast ---------------- */
let toastTimer;
function toast(msg, isError = false) {
  toastEl.textContent = msg;
  toastEl.classList.toggle('error', isError);
  toastEl.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2600);
}

/* ---------------- API ---------------- */
async function api(path, opts) {
  const res = await fetch(path, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

/* ---------------- Theme / appearance ---------------- */
function applyTheme(t) { body.dataset.theme = t; }
function applyDensity(d) { body.dataset.density = d; }
function applyAccent(a) {
  if (a) body.style.setProperty('--accent', a);
  else body.style.removeProperty('--accent');
}
function applyPanels(left, right) {
  appEl.classList.toggle('no-left', !left);
  appEl.classList.toggle('no-right', !right);
}

function buildQuickChips() {
  const wrap = $('#quickChips');
  QUICK_SEARCH.forEach((q) => {
    const b = document.createElement('button');
    b.className = 'chip'; b.textContent = q;
    b.addEventListener('click', () => {
      state.query = q;
      $('#search').value = q;
      restartSearch();
    });
    wrap.appendChild(b);
  });
}

function buildSwatches() {
  const wrap = $('#colorSwatches');
  WALL_COLORS.forEach(({ n, c }) => {
    const s = document.createElement('button');
    s.className = 'swatch';
    s.style.background = c;
    s.title = n;
    s.dataset.color = n;
    s.addEventListener('click', () => toggleColor(n, s));
    wrap.appendChild(s);
  });
}

function toggleColor(name, el) {
  const set = new Set(state.colorFilter ? state.colorFilter.split(',') : []);
  set.has(name) ? set.delete(name) : set.add(name);
  el.classList.toggle('active', set.has(name));
  state.colorFilter = [...set].join(',');
  restartSearch();
}

function refreshSwatchState() {
  const set = new Set(state.colorFilter ? state.colorFilter.split(',') : []);
  document.querySelectorAll('#colorSwatches .swatch').forEach((s) =>
    s.classList.toggle('active', set.has(s.dataset.color)));
}

function clearColors() {
  state.colorFilter = '';
  document.querySelectorAll('#colorSwatches .swatch').forEach((s) => s.classList.remove('active'));
  restartSearch();
}

function buildSources() {
  const wrap = $('#sourceList');
  const sources = [
    { id: 'wallhaven', name: 'Wallhaven', desc: 'Community wallpapers' },
    { id: 'unsplash', name: 'Unsplash', desc: 'Curated photography' },
    { id: 'pexels', name: 'Pexels', desc: 'Free stock photos' },
    { id: 'e621', name: 'e621', desc: 'Huge art gallery — no API key needed' },
    { id: 'danbooru', name: 'Danbooru', desc: 'Art & anime gallery — no API key needed' },
    { id: 'openverse', name: 'Openverse', desc: 'CC-licensed photos & art — no API key needed' },
    { id: 'wikimedia', name: 'Wikimedia Commons', desc: 'High-res encyclopedia photos — no API key needed' },
    { id: 'yandere', name: 'yande.re', desc: 'Wallpaper-oriented anime art — no API key needed' },
    { id: 'safebooru', name: 'Safebooru', desc: 'SFW anime art — no API key needed' },
    { id: 'picsum', name: 'Picsum', desc: 'Random curated photos — no API key, no search (browse only)' },
    { id: 'bing', name: 'Bing Daily', desc: "Today's Bing background — no API key, no search (browse only)" },
  ];
  sources.forEach((src) => {
    const el = document.createElement('div');
    el.className = 'source-item';
    el.dataset.src = src.id;
    el.innerHTML = `
      <div class="src-ico" title="${src.desc}">${SOURCE_ICONS[src.id]}</div>
      <span class="src-name">${src.name}</span>
      <span class="src-dot"></span>
    `;
    el.addEventListener('click', () => toggleSource(src.id, el));
    wrap.appendChild(el);
  });
}

function updateSourcesUI(settings) {
  const srcSettings = settings.sources || { wallhaven: { enabled: true }, unsplash: { enabled: true }, pexels: { enabled: true }, e621: { enabled: true }, danbooru: { enabled: true }, openverse: { enabled: true }, wikimedia: { enabled: true }, yandere: { enabled: true }, safebooru: { enabled: true }, picsum: { enabled: true }, bing: { enabled: true } };
  ['wallhaven', 'unsplash', 'pexels', 'e621', 'danbooru', 'openverse', 'wikimedia', 'yandere', 'safebooru', 'picsum', 'bing'].forEach((id) => {
    const el = $(`.source-item[data-src="${id}"]`);
    if (el) el.classList.toggle('enabled', !!srcSettings[id]?.enabled);
  });
}

function toggleSource(id, el) {
  // Visual toggle only - actual enabling is in Settings
  el.classList.toggle('enabled');
}

/* ---------------- Discover: search + infinite scroll ---------------- */
async function loadPage(reset = false) {
  if (state.loading) return;
  if (!reset && !state.hasMore) return;
  state.loading = true;
  statusEl.textContent = reset ? 'Loading wallpapers…' : 'Loading more…';
  statusEl.classList.remove('hidden');
  emptyEl.classList.add('hidden');

  try {
    const params = new URLSearchParams({
      q: state.query,
      categories: state.categories,
      purity: state.sketchy ? '110' : '100',
      safeSearch: state.safeSearch ? 'true' : 'false',
      sorting: state.sorting,
      atleast: state.atleast,
      page: state.page,
    });
    if (state.colorFilter) params.set('colorFilter', state.colorFilter);
    if (state.ratios && state.ratios !== 'any') params.set('ratios', state.ratios);
    const data = await api(`/api/search?${params}`);
    const items = data.data || [];
    if (reset) { state.items = items; grid.innerHTML = ''; }
    else state.items.push(...items);
    state.hasMore = items.length > 0 && !!data.meta?.current_page;
    if (items.length) state.page += 1;

    items.forEach(addCard);
    updateResultCount();
    emptyText.textContent = state.query
      ? `No wallpapers found for "${state.query}" — try another search`
      : 'No wallpapers found — try adjusting the filters';
    emptyEl.classList.toggle('hidden', state.items.length > 0);
  } catch (err) {
    toast(err.message, true);
    state.hasMore = false;
  } finally {
    state.loading = false;
    statusEl.classList.add('hidden');
  }
}

function updateResultCount() {
  const el = $('#resultCount');
  if (state.view === 'discover') el.textContent = state.loading ? 'Searching…' : `${state.items.length} shown`;
}

function addCard(item) {
  const card = document.createElement('div');
  card.className = 'card';
  card.innerHTML = `
    <img loading="lazy" src="${item.thumbs?.small || item.thumbs?.large}" alt="wallpaper" />
    <div class="overlay">
      <span class="res">${item.resolution || ''}</span>
      <div class="card-actions">
        <button class="mini-btn" data-act="save">Save</button>
        <button class="mini-btn set" data-act="set">Set</button>
      </div>
    </div>`;
  card.addEventListener('click', () => openModal(item));
  card.querySelector('[data-act="save"]').addEventListener('click', (e) => { e.stopPropagation(); saveWallpaper(item); });
  card.querySelector('[data-act="set"]').addEventListener('click', (e) => { e.stopPropagation(); setWallpaper(item.path); });
  grid.appendChild(card);
}

/* ---------------- Saved view ---------------- */
async function loadSaved() {
  try {
    const data = await api('/api/saved');
    state.saved = data.files;
    $('#savedCount').textContent = state.saved.length;
    $('#viewTitle').textContent = 'Saved';
    $('#resultCount').textContent = `${state.saved.length} wallpaper${state.saved.length === 1 ? '' : 's'}`;
    grid.innerHTML = '';
    if (!state.saved.length) {
      emptyText.textContent = 'Nothing saved yet — browse Discover and hit “Save” or “Set”';
      emptyEl.classList.remove('hidden');
    } else {
      emptyEl.classList.add('hidden');
      state.saved.forEach((f) => addSavedCard(f));
    }
    loadStats();
  } catch (err) {
    toast(err.message, true);
  }
}

function addSavedCard(file) {
  const card = document.createElement('div');
  card.className = 'card';
  const src = `/files/${encodeURIComponent(file.name)}`;
  card.innerHTML = `
    <img loading="lazy" src="${src}" alt="${file.name}" title="${file.name}" />
    <div class="overlay">
      <span class="res" title="${file.name}">${file.name} · ${fmtSize(file.size)}</span>
      <div class="card-actions">
        <button class="mini-btn set" data-act="set">Set</button>
        <button class="mini-btn" data-act="preview">Preview</button>
        <button class="mini-btn" data-act="edit">Edit</button>
        <button class="mini-btn del" data-act="delete">Delete</button>
      </div>
    </div>`;
  card.addEventListener('click', () => {
    openModal({
      path: src, thumbs: { large: src }, resolution: fmtSize(file.size),
      isLocal: true, localName: file.name,
      url: `https://wallhaven.cc/search?q=${encodeURIComponent(file.name.replace(/\.[^.]+$/, ''))}`,
    });
  });
  card.querySelector('[data-act="set"]').addEventListener('click', (e) => { e.stopPropagation(); setWallpaper(null, file.name); });
  card.querySelector('[data-act="preview"]').addEventListener('click', (e) => { e.stopPropagation(); card.click(); });
  card.querySelector('[data-act="edit"]').addEventListener('click', (e) => { e.stopPropagation(); edOpen(file.name); });
  card.querySelector('[data-act="delete"]').addEventListener('click', async (e) => {
    e.stopPropagation();
    if (!confirm(`Delete "${file.name}"?`)) return;
    try {
      await api('/api/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: file.name }) });
      toast('Deleted');
      loadSaved(); loadRight();
    } catch (err) { toast(err.message, true); }
  });
  grid.appendChild(card);
}

function fmtSize(bytes) {
  if (bytes > 1e6) return (bytes / 1e6).toFixed(1) + ' MB';
  if (bytes > 1e3) return Math.round(bytes / 1e3) + ' KB';
  return bytes + ' B';
}

/* ---------------- Actions ---------------- */
async function saveWallpaper(item) {
  toast('Saving…');
  try {
    const data = await api('/api/save', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: item.path }) });
    toast(`Saved as “${data.name}”`);
    refreshSavedCount(); loadRight();
  } catch (err) { toast(err.message, true); }
}

async function setWallpaper(url, name) {
  toast('Applying wallpaper…');
  try {
    const data = await api('/api/set', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(url ? { url } : { name }) });
    toast(`Wallpaper set: ${data.name}`);
    refreshSavedCount(); loadRight();
  } catch (err) { toast(err.message, true); }
}

async function refreshSavedCount() {
  try {
    const data = await api('/api/saved');
    state.saved = data.files;
    $('#savedCount').textContent = state.saved.length;
    loadStats();
  } catch { /* ignore */ }
}

/* ---------------- Right panel: current, history, stats ---------------- */
async function loadRight() {
  // current + recent
  try {
    const h = await api('/api/history');
    renderCurrent(h.current);
    renderHistory(h.previous);
  } catch { /* ignore */ }
  loadStats();
}

function renderCurrent(name) {
  const img = $('#currentImg'), nameEl = $('#currentName'), metaEl = $('#currentMeta');
  if (name) {
    img.src = `/files/${encodeURIComponent(name)}`;
    nameEl.textContent = name;
    metaEl.textContent = 'active wallpaper';
  } else {
    img.removeAttribute('src');
    nameEl.textContent = '—';
    metaEl.textContent = 'no wallpaper set yet';
  }
}

function renderHistory(list) {
  const wrap = $('#historyList');
  wrap.innerHTML = '';
  if (!list.length) {
    wrap.innerHTML = '<div class="histo-empty">Recent wallpapers will appear here</div>';
    return;
  }
  list.slice(0, 8).forEach((name) => {
    const row = document.createElement('div');
    row.className = 'histo-item';
    row.innerHTML = `<img src="/files/${encodeURIComponent(name)}" alt="" /><span class="h-name">${name}</span>`;
    row.addEventListener('click', () => setWallpaper(null, name));
    wrap.appendChild(row);
  });
}

async function loadStats() {
  try {
    const data = await api('/api/saved');
    const files = data.files || [];
    $('#statCount').textContent = files.length;
    $('#statSize').textContent = fmtSize(files.reduce((a, f) => a + f.size, 0));
    $('#statUpdated').textContent = files.length
      ? new Date(Math.max(...files.map((f) => f.modified))).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      : '—';
  } catch { /* ignore */ }
}

/* ---------------- Modal ---------------- */
const modal = $('#modal');
const modalImg = $('#modalImg');
const modalLoader = $('#modalLoader');

function openModal(item) {
  state.current = item;
  modalLoader.classList.remove('hidden');
  modalImg.onload = () => modalLoader.classList.add('hidden');
  modalImg.onerror = () => { modalLoader.textContent = 'Could not load image'; };
  modalImg.src = item.path;
  $('#modalRes').textContent = item.resolution || '';
  $('#modalSize').textContent = '';
  const colors = $('#modalColors');
  colors.innerHTML = (item.colors || []).map((c) => `<i style="background:${c}" title="${c}"></i>`).join('');
  $('#btnSave').classList.toggle('hidden', !!item.isLocal);
  $('#btnDelete').classList.toggle('hidden', !item.isLocal);
  $('#btnEdit').classList.toggle('hidden', !item.isLocal);
  $('#btnOpenWeb').classList.toggle('hidden', !!item.isLocal);
  modal.classList.remove('hidden');
}

function closeModal() {
  modal.classList.add('hidden');
  modalImg.src = '';
  state.current = null;
}

$('#modalClose').addEventListener('click', closeModal);
$('.modal-backdrop').addEventListener('click', closeModal);
$('#btnSave').addEventListener('click', () => state.current && saveWallpaper(state.current));
$('#btnSet').addEventListener('click', () => {
  if (!state.current) return;
  state.current.isLocal ? setWallpaper(null, state.current.localName) : setWallpaper(state.current.path);
});
$('#btnDelete').addEventListener('click', async () => {
  if (!state.current) return;
  if (!confirm(`Delete "${state.current.localName}"?`)) return;
  try {
    await api('/api/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: state.current.localName }) });
    toast('Deleted'); closeModal(); loadSaved(); loadRight();
  } catch (err) { toast(err.message, true); }
});
$('#btnOpenWeb').addEventListener('click', () => {
  if (state.current?.id) window.open(`https://wallhaven.cc/w/${state.current.id}`, '_blank');
});
$('#btnEdit').addEventListener('click', () => {
  if (!state.current?.isLocal) return;
  const name = state.current.localName;
  closeModal();
  edOpen(name);
});

/* ---------------- View switching ---------------- */
document.querySelectorAll('.view').forEach((v) => {
  v.addEventListener('click', () => switchView(v.dataset.view));
});

function switchView(view) {
  document.querySelectorAll('.view').forEach((t) => t.classList.toggle('active', t.dataset.view === view));
  state.view = view;
  state.page = 1;
  state.hasMore = true;
  grid.innerHTML = '';
  const discover = view === 'discover';
  $('#viewTitle').textContent = discover ? 'Discover' : 'Saved';
  document.querySelectorAll('.disc-only').forEach((b) => b.style.display = discover ? '' : 'none');
  emptyEl.classList.add('hidden');
  if (discover) { loadPage(true); updateResultCount(); }
  else loadSaved();
}

/* ---------------- Filters ---------------- */
function currentCategories() {
  const active = [...document.querySelectorAll('#categories .chip.active')];
  return active.map((c) => c.dataset.cat).join('') || '100';
}

document.querySelectorAll('#categories .chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    chip.classList.toggle('active');
    state.categories = currentCategories();
    restartSearch();
  });
});
$('#sorting').addEventListener('change', (e) => { state.sorting = e.target.value; restartSearch(); });
$('#atleast').addEventListener('change', (e) => { state.atleast = e.target.value; restartSearch(); });
$('#ratio').addEventListener('change', (e) => { state.ratios = e.target.value; restartSearch(); });
$('#safeSearch').addEventListener('change', (e) => { state.safeSearch = e.target.checked; restartSearch(); });
$('#sketchy').addEventListener('change', (e) => { state.sketchy = e.target.checked; restartSearch(); });
$('#clearColors').addEventListener('click', clearColors);

function restartSearch() {
  if (state.view !== 'discover') return;
  state.page = 1;
  state.hasMore = true;
  grid.innerHTML = '';
  emptyEl.classList.add('hidden');
  loadPage(true);
}

/* ---------------- Search ---------------- */
function doSearch() {
  state.query = $('#search').value.trim();
  if (state.view !== 'discover') {
    switchView('discover');
    state.query = $('#search').value.trim();
    restartSearch();
    return;
  }
  restartSearch();
}
$('#search').addEventListener('keydown', (e) => { if (e.key === 'Enter') doSearch(); });

/* ---------------- Infinite scroll ---------------- */
new IntersectionObserver((entries) => {
  if (entries[0].isIntersecting && state.view === 'discover') loadPage();
}, { rootMargin: '600px' }).observe(sentinel);

/* ---------------- Quick actions ---------------- */
async function randomFromSaved() {
  if (!state.saved.length) await refreshSavedCount();
  if (!state.saved.length) { toast('No saved wallpapers yet', true); return; }
  const pick = state.saved[Math.floor(Math.random() * state.saved.length)];
  setWallpaper(null, pick.name);
}
async function previousWallpaper() {
  try {
    const data = await api('/api/hotkey/previous');
    toast(`Reverted to ${data.name}`);
    loadRight();
  } catch { toast('Nothing to revert to yet', true); }
}
function openFolder() { api('/api/open-folder', { method: 'POST' }).catch(() => {}); }

$('#actRandom').addEventListener('click', randomFromSaved);
$('#actPrev').addEventListener('click', previousWallpaper);
$('#qaRandom').addEventListener('click', randomFromSaved);
$('#qaPrev').addEventListener('click', previousWallpaper);
$('#qaFolder').addEventListener('click', openFolder);
$('#toggleLeft').addEventListener('click', () => appEl.classList.toggle('no-left'));
$('#toggleRight').addEventListener('click', () => appEl.classList.toggle('no-right'));

/* ---------------- Import from device ---------------- */
$('#importBtn').addEventListener('click', () => $('#importInput').click());
$('#importInput').addEventListener('change', (e) => { importFiles([...e.target.files]); e.target.value = ''; });

async function importFiles(files) {
  const images = files.filter((f) => /\.(jpe?g|png|webp|bmp|gif)$/i.test(f.name));
  if (!images.length) { toast('Only image files are supported', true); return; }
  let ok = 0;
  for (const file of images) {
    try {
      await fetch('/api/import', {
        method: 'POST',
        headers: { 'X-Filename': encodeURIComponent(file.name), 'Content-Type': 'application/octet-stream' },
        body: file,
      });
      ok++;
    } catch { /* failed */ }
  }
  const failed = images.length - ok;
  toast(`Imported ${ok} wallpaper${ok === 1 ? '' : 's'}${failed ? ` — ${failed} failed` : ''}`, !!failed && !ok);
  refreshSavedCount();
  if (state.view === 'saved') loadSaved();
  else {
    const savedTab = document.querySelector('.view[data-view="saved"]');
    savedTab.classList.add('flash');
    setTimeout(() => savedTab.classList.remove('flash'), 900);
  }
  loadRight();
}

/* ---------------- Settings ---------------- */
const settingsModal = $('#settingsModal');
const hkKeySelect = $('#setHkKey');
const hk2KeySelect = $('#setHk2Key');

for (const sel of [hkKeySelect, hk2KeySelect]) {
  for (let i = 65; i <= 90; i++) sel.add(new Option(String.fromCharCode(i), String.fromCharCode(i)));
  for (let i = 0; i <= 9; i++) sel.add(new Option(String(i), String(i)));
  for (let i = 1; i <= 12; i++) sel.add(new Option(`F${i}`, `F${i}`));
}

// appearance controls (live preview while in settings)
document.querySelectorAll('#themeSwatches .theme').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#themeSwatches .theme').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.selectedTheme = btn.dataset.theme;
    applyTheme(state.selectedTheme);
    $('#setAccent').value = THEME_ACCENT[state.selectedTheme] || '#5b8cff';
    applyAccent($('#setAccent').value);
  });
});
$('#setAccent').addEventListener('input', (e) => applyAccent(e.target.value));
$('#setDensity').addEventListener('change', (e) => applyDensity(e.target.value));

function markActiveTheme(t) {
  document.querySelectorAll('#themeSwatches .theme').forEach((b) => b.classList.toggle('active', b.dataset.theme === t));
}

async function openSettings() {
  try {
    const s = await api('/api/settings');
    $('#setStyle').value = s.wallpaperStyle;
    $('#setAutostart').checked = s.autostart;
    $('#setAutoEnabled').checked = s.autoChange.enabled;
    $('#setAutoInterval').value = String(s.autoChange.intervalMinutes);
    $('#setAutoSource').value = s.autoChange.source;
    $('#setHotkeyEnabled').checked = s.hotkey.enabled;
    $('#setHkCtrl').checked = s.hotkey.ctrl;
    $('#setHkAlt').checked = s.hotkey.alt;
    $('#setHkShift').checked = s.hotkey.shift;
    hkKeySelect.value = s.hotkey.key;
    const hp = s.hotkeyPrev || { enabled: false, ctrl: true, alt: true, shift: false, key: 'P' };
    $('#setHk2Enabled').checked = hp.enabled;
    $('#setHk2Ctrl').checked = hp.ctrl;
    $('#setHk2Alt').checked = hp.alt;
    $('#setHk2Shift').checked = hp.shift;
    hk2KeySelect.value = hp.key;

    // appearance
    const ui = s.ui || { theme: 'zen-light', accent: '', density: 'cozy', showLeftPanel: true, showRightPanel: true };
    state.selectedTheme = ui.theme;
    markActiveTheme(ui.theme);
    $('#setAccent').value = ui.accent || THEME_ACCENT[ui.theme] || '#5b8cff';
    $('#setDensity').value = ui.density;
    $('#setShowLeft').checked = ui.showLeftPanel;
    $('#setShowRight').checked = ui.showRightPanel;
    applyPanels(ui.showLeftPanel, ui.showRightPanel);

    // sources
    buildSourceSettings(s);
  } catch (err) { toast(err.message, true); }
  settingsModal.classList.remove('hidden');
}

function closeSettings() { settingsModal.classList.add('hidden'); }

function panelStateFromControls() {
  return { left: $('#setShowLeft').checked, right: $('#setShowRight').checked };
}

function buildSourceSettings(settings) {
  const wrap = $('#sourceSettings');
  const sources = [
    { id: 'wallhaven', name: 'Wallhaven', desc: 'Community-driven wallpapers, great for anime & art', key: '' },
    { id: 'unsplash', name: 'Unsplash', desc: 'Curated high-quality photography', key: 'accessKey' },
    { id: 'pexels', name: 'Pexels', desc: 'Free stock photos & videos', key: 'apiKey' },
    { id: 'e621', name: 'e621', desc: 'Huge art gallery — no API key, works out of the box. Tick "Include sketchy" in the Discover panel for NSFW', key: '', tags: true },
    { id: 'danbooru', name: 'Danbooru', desc: 'Art & anime gallery — no API key, works out of the box. Tick "Include sketchy" in the Discover panel for NSFW', key: '', tags: true },
    { id: 'openverse', name: 'Openverse', desc: 'CC-licensed photos & art — no API key, works out of the box', key: '' },
    { id: 'wikimedia', name: 'Wikimedia Commons', desc: 'High-res encyclopedia photos — no API key, search only', key: '' },
    { id: 'yandere', name: 'yande.re', desc: 'Wallpaper-oriented art — no API key, works out of the box. Tick "Include sketchy" in the Discover panel for NSFW', key: '', tags: true },
    { id: 'safebooru', name: 'Safebooru', desc: 'SFW anime art — no API key, works out of the box', key: '', tags: true },
    { id: 'picsum', name: 'Picsum', desc: 'Random curated photos — no API key, browse-only (query is ignored)', key: '' },
    { id: 'bing', name: 'Bing Daily', desc: "Today's Bing background — no API key, browse-only (query is ignored)", key: '' },
  ];
  const srcSettings = settings.sources || { wallhaven: { enabled: true }, unsplash: { enabled: true }, pexels: { enabled: true }, e621: { enabled: true }, danbooru: { enabled: true }, openverse: { enabled: true }, wikimedia: { enabled: true }, yandere: { enabled: true }, safebooru: { enabled: true }, picsum: { enabled: true }, bing: { enabled: true } };
  sources.forEach((src) => {
    const s = srcSettings[src.id] || { enabled: true };
    const row = document.createElement('div');
    row.className = 'src-set-row';
    row.innerHTML = `
      <div class="src-ico">${SOURCE_ICONS[src.id]}</div>
      <div class="src-info">
        <div class="src-name">${src.name}</div>
        <div class="src-desc">${src.desc}</div>
        ${src.key ? `<div class="src-key">${src.key === 'accessKey' ? 'Access key' : 'API key'}: <input type="password" id="src-${src.id}-key" value="${s[src.key] || ''}" placeholder="${s[src.key] ? 'saved' : 'Paste your ' + src.name + ' key'}" style="width:100%;font-family:Consolas,monospace;font-size:11px;padding:4px 8px;border-radius:6px;border:1px solid var(--border);background:var(--panel);color:var(--text);" /></div>` : ''}
        ${src.tags ? `<div class="src-key">Extra tags (optional, + separated): <input type="text" id="src-${src.id}-tags" value="${s.tags || ''}" placeholder="e.g. landscape+widescreen" style="width:100%;font-family:Consolas,monospace;font-size:11px;padding:4px 8px;border-radius:6px;border:1px solid var(--border);background:var(--panel);color:var(--text);" /></div>` : ''}
      </div>
      <label class="settings-check">
        <input type="checkbox" id="src-${src.id}" ${s.enabled ? 'checked' : ''} />
        <span>Enabled</span>
      </label>
    `;
    wrap.appendChild(row);
  });
}

function collectSourceSettings() {
  const defs = [
    { id: 'wallhaven', key: '' },
    { id: 'unsplash', key: 'accessKey' },
    { id: 'pexels', key: 'apiKey' },
    { id: 'e621', key: '' },
    { id: 'danbooru', key: '' },
    { id: 'openverse', key: '' },
    { id: 'wikimedia', key: '' },
    { id: 'yandere', key: '' },
    { id: 'safebooru', key: '' },
    { id: 'picsum', key: '' },
    { id: 'bing', key: '' },
  ];
  const result = {};
  defs.forEach(({ id, key }) => {
    const cb = $(`#src-${id}`);
    if (!cb) return;
    const entry = { enabled: cb.checked };
    if (key) {
      const inp = $(`#src-${id}-key`);
      if (inp) entry[key] = inp.value.trim();
    }
    if (id === 'e621' || id === 'danbooru' || id === 'yandere' || id === 'safebooru') {
      const tags = $(`#src-${id}-tags`);
      if (tags) entry.tags = tags.value.trim();
    }
    result[id] = entry;
  });
  return result;
}

$('#settingsBtn').addEventListener('click', openSettings);
$('#settingsClose').addEventListener('click', closeSettings);
$('[data-close-settings]').addEventListener('click', closeSettings);

$('#settingsSave').addEventListener('click', async () => {
  const p = panelStateFromControls();
  applyPanels(p.left, p.right);
  const payload = {
    wallpaperStyle: $('#setStyle').value,
    autostart: $('#setAutostart').checked,
    autoChange: {
      enabled: $('#setAutoEnabled').checked,
      intervalMinutes: Number($('#setAutoInterval').value),
      source: $('#setAutoSource').value,
    },
    hotkey: {
      enabled: $('#setHotkeyEnabled').checked,
      ctrl: $('#setHkCtrl').checked,
      alt: $('#setHkAlt').checked,
      shift: $('#setHkShift').checked,
      key: hkKeySelect.value,
    },
    hotkeyPrev: {
      enabled: $('#setHk2Enabled').checked,
      ctrl: $('#setHk2Ctrl').checked,
      alt: $('#setHk2Alt').checked,
      shift: $('#setHk2Shift').checked,
      key: hk2KeySelect.value,
    },
    ui: {
      theme: state.selectedTheme,
      accent: $('#setAccent').value,
      density: $('#setDensity').value,
      showLeftPanel: p.left,
      showRightPanel: p.right,
    },
    sources: collectSourceSettings(),
  };
  try {
    await api('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    toast('Settings saved');
    closeSettings();
  } catch (err) { toast(err.message, true); }
});

/* ---------------- Image editor ---------------- */
const ED_TOOLS = [
  ['move', '✋', 'Move'],
  ['crop', '✂️', 'Crop'],
  ['resize', '📐', 'Resize'],
  ['rotate', '🔄', 'Rotate'],
  ['censor', '🔒', 'Censor'],
  ['brush', '🖌️', 'Brush'],
  ['text', '🔤', 'Text'],
  ['adjust', '🎚️', 'Adjust'],
];
const edCanvas = $('#edCanvas');
const edOverlay = $('#edOverlay');
const edCtx = edCanvas.getContext('2d');
const edOvCtx = edOverlay.getContext('2d');
const ed = {
  open: false, name: '', mime: 'image/jpeg',
  tool: 'move', scale: 1,
  undoStack: [], redoStack: [],
  crop: null, cropStart: null,
  censorBoxes: [], selectedBox: -1, drag: null,
  censorStyle: { style: 'mosaic', strength: 50, stamp: false },
  brush: { color: '#ff3355', size: 12, drawing: false, lx: 0, ly: 0 },
  text: { value: '', size: 48, color: '#ffffff' },
  adjust: { brightness: 100, contrast: 100, saturation: 100 },
  pan: null,
};

function edMimeFromName(name) {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
}

function edImgPoint(e) {
  const r = edCanvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) / ed.scale, y: (e.clientY - r.top) / ed.scale };
}

function edFit() {
  if (!ed.open) return;
  const wrap = $('#edCanvasWrap');
  const availW = wrap.clientWidth - 40, availH = wrap.clientHeight - 40;
  const s = Math.min(availW / edCanvas.width, availH / edCanvas.height, 1);
  ed.scale = s;
  edApplyViewSize();
}

function edApplyViewSize() {
  const inner = $('#edInner');
  inner.style.width = edCanvas.width * ed.scale + 'px';
  inner.style.height = edCanvas.height * ed.scale + 'px';
}

function edSyncOverlaySize() {
  edOverlay.width = edCanvas.width;
  edOverlay.height = edCanvas.height;
}

function edSnapshot() {
  const snap = edCanvas.toDataURL(ed.mime);
  ed.undoStack.push(snap);
  if (ed.undoStack.length > 20) ed.undoStack.shift();
  ed.redoStack.length = 0;
  edUpdateHistoryButtons();
}

function edRestoreSnapshot(dataUrl) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      edCanvas.width = img.width; edCanvas.height = img.height;
      edCtx.drawImage(img, 0, 0);
      edSyncOverlaySize();
      edFit(); edRenderOverlay();
      resolve();
    };
    img.src = dataUrl;
  });
}

async function edUndo() {
  if (!ed.undoStack.length) return;
  ed.redoStack.push(edCanvas.toDataURL(ed.mime));
  await edRestoreSnapshot(ed.undoStack.pop());
  edUpdateHistoryButtons();
}
async function edRedo() {
  if (!ed.redoStack.length) return;
  ed.undoStack.push(edCanvas.toDataURL(ed.mime));
  await edRestoreSnapshot(ed.redoStack.pop());
  edUpdateHistoryButtons();
}
function edUpdateHistoryButtons() {
  $('#edUndo').disabled = !ed.undoStack.length;
  $('#edRedo').disabled = !ed.redoStack.length;
}

function edCommitCanvas(newCanvas) {
  edCanvas.width = newCanvas.width;
  edCanvas.height = newCanvas.height;
  edCtx.drawImage(newCanvas, 0, 0);
  edSyncOverlaySize();
  edFit();
  edRenderOverlay();
}

async function edOpen(fileName) {
  ed.name = fileName;
  ed.mime = edMimeFromName(fileName);
  ed.undoStack.length = 0; ed.redoStack.length = 0;
  ed.crop = null; ed.censorBoxes = []; ed.selectedBox = -1;
  ed.censorStyle = { style: 'mosaic', strength: 50, stamp: false };
  ed.adjust = { brightness: 100, contrast: 100, saturation: 100 };
  edCanvas.style.filter = '';
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.src = `/files/${encodeURIComponent(fileName)}?t=${Date.now()}`;
  await new Promise((res, rej) => { img.onload = res; img.onerror = () => rej(new Error('Could not load ' + fileName)); });
  edCanvas.width = img.width; edCanvas.height = img.height;
  edCtx.drawImage(img, 0, 0);
  edSyncOverlaySize();
  edOpenModal();
  edBuildTools();
  edSetTool('move');
  edFit();
  $('#edTitle').textContent = `Editing ${fileName}`;
  edUpdateHistoryButtons();
}

function edOpenModal() {
  ed.open = true;
  $('#editorModal').classList.remove('hidden');
}
function edClose() {
  const dirty = ed.undoStack.length > 0 || ed.censorBoxes.length > 0 ||
    ed.adjust.brightness !== 100 || ed.adjust.contrast !== 100 || ed.adjust.saturation !== 100;
  if (dirty && !confirm('Discard unsaved edits?')) return;
  ed.open = false;
  edUndoStackReset();
  $('#editorModal').classList.add('hidden');
  edCanvas.style.filter = '';
}
function edUndoStackReset() { ed.undoStack.length = 0; ed.redoStack.length = 0; }

function edBuildTools() {
  const wrap = $('#edTools');
  wrap.innerHTML = '';
  ED_TOOLS.forEach(([id, ico, label]) => {
    const b = document.createElement('button');
    b.className = 'editor-tool';
    b.dataset.tool = id;
    b.innerHTML = `${ico}<span>${label}</span>`;
    b.addEventListener('click', () => edSetTool(id));
    wrap.appendChild(b);
  });
}

function edSetTool(t) {
  ed.tool = t;
  ed.crop = null; ed.drag = null;
  document.querySelectorAll('.editor-tool').forEach((el) => el.classList.toggle('active', el.dataset.tool === t));
  edRenderOptions();
  edRenderOverlay();
}

function edRenderOptions() {
  const box = $('#edOptions');
  box.innerHTML = '';
  const t = ed.tool;
  const label = (txt) => { const el = document.createElement('label'); el.className = 'opt-label'; el.textContent = txt; box.appendChild(el); return el; };
  const row = () => { const el = document.createElement('div'); el.className = 'opt-row'; box.appendChild(el); return el; };
  const hint = (txt) => { const el = document.createElement('div'); el.className = 'opt-hint'; el.textContent = txt; box.appendChild(el); };

  if (t === 'move') {
    hint('Drag to pan · scroll to zoom.\nUse the other tools to actually edit the image.');
  } else if (t === 'crop') {
    label('Crop region');
    hint('Drag a rectangle on the image, then Apply.');
    const r = row();
    const apply = document.createElement('button'); apply.className = 'opt-btn primary'; apply.textContent = 'Apply crop';
    apply.addEventListener('click', edApplyCrop);
    r.appendChild(apply);
    const cancel = document.createElement('button'); cancel.className = 'opt-btn'; cancel.textContent = 'Clear';
    cancel.style.marginTop = '8px';
    cancel.addEventListener('click', () => { ed.crop = null; edRenderOverlay(); });
    box.appendChild(cancel);
  } else if (t === 'resize') {
    label('Resize');
    const r = row();
    const w = document.createElement('input'); w.type = 'number'; w.value = edCanvas.width; w.id = 'edResizeW';
    const h = document.createElement('input'); h.type = 'number'; h.value = edCanvas.height; h.id = 'edResizeH';
    const ratio = w.value / h.value;
    w.addEventListener('input', () => { h.value = Math.round(+w.value / ratio); });
    h.addEventListener('input', () => { w.value = Math.round(+h.value * ratio); });
    r.append(w, h);
    const lr = row();
    const lock = document.createElement('label'); lock.className = 'opt-check';
    lock.innerHTML = `<input type="checkbox" checked id="edResizeLock"> Lock aspect ratio`;
    lock.querySelector('input').addEventListener('change', (e) => {
      if (e.target.checked) h.value = Math.round(+w.value / ratio);
    });
    lr.appendChild(lock);
    const apply = document.createElement('button'); apply.className = 'opt-btn primary'; apply.textContent = 'Apply resize';
    apply.style.marginTop = '8px';
    apply.addEventListener('click', () => edApplyResize(w.value, h.value));
    box.appendChild(apply);
  } else if (t === 'rotate') {
    label('Rotate / flip');
    ['↻ 90°', '↺ 90°', '180°', 'Flip H', 'Flip V'].forEach((txt) => {
      const b = document.createElement('button'); b.className = 'opt-btn'; b.textContent = txt;
      b.style.marginBottom = '6px';
      b.addEventListener('click', () => edApplyRotateFlip(txt));
      box.appendChild(b);
    });
  } else if (t === 'censor') {
    edRenderCensorOptions();
  } else if (t === 'brush') {
    label('Brush color');
    const r = row();
    const c = document.createElement('input'); c.type = 'color'; c.value = ed.brush.color;
    c.addEventListener('input', () => ed.brush.color = c.value);
    r.appendChild(c);
    label('Thickness');
    const s = document.createElement('input'); s.type = 'range'; s.min = 2; s.max = 60; s.value = ed.brush.size;
    s.addEventListener('input', () => ed.brush.size = +s.value);
    box.appendChild(s);
    hint('Drag on the image to draw freehand.');
  } else if (t === 'text') {
    label('Text');
    const inp = document.createElement('input'); inp.type = 'text'; inp.value = ed.text.value; inp.placeholder = 'Your text';
    inp.addEventListener('input', () => ed.text.value = inp.value);
    box.appendChild(inp);
    label('Size');
    const s = document.createElement('input'); s.type = 'range'; s.min = 12; s.max = 200; s.value = ed.text.size;
    s.addEventListener('input', () => ed.text.size = +s.value);
    box.appendChild(s);
    label('Color');
    const r = row();
    const c = document.createElement('input'); c.type = 'color'; c.value = ed.text.color;
    c.addEventListener('input', () => ed.text.color = c.value);
    r.appendChild(c);
    const add = document.createElement('button'); add.className = 'opt-btn primary'; add.textContent = 'Add text';
    add.style.marginTop = '10px';
    add.addEventListener('click', edAddText);
    box.appendChild(add);
  } else if (t === 'adjust') {
    edRenderAdjustOptions();
  }
}

function edRenderCensorOptions() {
  const box = $('#edOptions');
  box.innerHTML = '';
  const label = (txt) => { const el = document.createElement('label'); el.className = 'opt-label'; el.textContent = txt; box.appendChild(el); };
  const row = () => { const el = document.createElement('div'); el.className = 'opt-row'; box.appendChild(el); return el; };
  const hint = (txt) => { const el = document.createElement('div'); el.className = 'opt-hint'; el.textContent = txt; box.appendChild(el); };

  label('Censor style');
  const sel = document.createElement('select');
  ['mosaic', 'blur', 'black', 'gray'].forEach((v) => {
    const o = document.createElement('option'); o.value = v; o.textContent = v[0].toUpperCase() + v.slice(1);
    if (v === ed.censorStyle.style) o.selected = true;
    sel.appendChild(o);
  });
  sel.addEventListener('change', () => ed.censorStyle.style = sel.value);
  box.appendChild(sel);

  label('Strength');
  const s = document.createElement('input'); s.type = 'range'; s.min = 1; s.max = 100; s.value = ed.censorStyle.strength;
  s.addEventListener('input', () => ed.censorStyle.strength = +s.value);
  box.appendChild(s);

  const lr = row();
  const stamp = document.createElement('label'); stamp.className = 'opt-check';
  stamp.innerHTML = `<input type="checkbox" ${ed.censorStyle.stamp ? 'checked' : ''}> Stamp mode`;
  stamp.querySelector('input').addEventListener('change', (e) => ed.censorStyle.stamp = e.target.checked);
  lr.appendChild(stamp);
  hint('Stamp mode: each new box copies the last box size/style.');

  const apply = document.createElement('button'); apply.className = 'opt-btn primary'; apply.textContent = 'Apply censor';
  apply.style.marginTop = '10px';
  apply.addEventListener('click', edApplyCensor);
  box.appendChild(apply);

  hint('Drag to add a box · drag a corner to resize · click a box + Delete to remove.');
}

function edRenderAdjustOptions() {
  const box = $('#edOptions');
  box.innerHTML = '';
  const label = (txt) => { const el = document.createElement('label'); el.className = 'opt-label'; el.textContent = txt; box.appendChild(el); };
  const mk = (name, min, max, val) => {
    label(name);
    const s = document.createElement('input'); s.type = 'range'; s.min = min; s.max = max; s.value = val;
    s.addEventListener('input', () => { ed.adjust[name] = +s.value; edCanvas.style.filter = edAdjustFilter(); });
    box.appendChild(s);
  };
  mk('brightness', 0, 200, ed.adjust.brightness);
  mk('contrast', 0, 200, ed.adjust.contrast);
  mk('saturation', 0, 200, ed.adjust.saturation);
  const reset = document.createElement('button'); reset.className = 'opt-btn'; reset.textContent = 'Reset';
  reset.addEventListener('click', () => { ed.adjust = { brightness: 100, contrast: 100, saturation: 100 }; edCanvas.style.filter = ''; edRenderOptions(); });
  box.appendChild(reset);
  const bake = document.createElement('button'); bake.className = 'opt-btn primary'; bake.textContent = 'Bake into image';
  bake.style.marginTop = '8px';
  bake.addEventListener('click', edBakeAdjust);
  box.appendChild(bake);
}
function edAdjustFilter() {
  const a = ed.adjust;
  return `brightness(${a.brightness}%) contrast(${a.contrast}%) saturate(${a.saturation}%)`;
}

/* --- Geometry ops --- */
function edApplyCrop() {
  if (!ed.crop) return;
  edSnapshot();
  const c = ed.crop;
  const off = document.createElement('canvas');
  off.width = Math.max(1, c.w | 0); off.height = Math.max(1, c.h | 0);
  off.getContext('2d').drawImage(edCanvas, c.x, c.y, c.w, c.h, 0, 0, c.w, c.h);
  edCommitCanvas(off);
  ed.crop = null;
  edRenderOverlay();
}

function edApplyResize(w, h) {
  w = Math.max(1, +w | 0); h = Math.max(1, +h | 0);
  edSnapshot();
  const off = document.createElement('canvas');
  off.width = w; off.height = h;
  const ctx = off.getContext('2d');
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(edCanvas, 0, 0, w, h);
  edCommitCanvas(off);
}

function edApplyRotateFlip(cmd) {
  edSnapshot();
  const off = document.createElement('canvas');
  const ctx = off.getContext('2d');
  const W = edCanvas.width, H = edCanvas.height;
  if (cmd === '↻ 90°' || cmd === '↺ 90°') { off.width = H; off.height = W; }
  else { off.width = W; off.height = H; }
  ctx.translate(off.width / 2, off.height / 2);
  if (cmd === '↻ 90°') ctx.rotate(Math.PI / 2);
  else if (cmd === '↺ 90°') ctx.rotate(-Math.PI / 2);
  else if (cmd === '180°') ctx.rotate(Math.PI);
  else if (cmd === 'Flip H') ctx.scale(-1, 1);
  else if (cmd === 'Flip V') ctx.scale(1, -1);
  ctx.drawImage(edCanvas, -W / 2, -H / 2);
  edCommitCanvas(off);
}

/* --- Censor --- */
function edCensorParams(box) {
  const strength = box.strength / 100;
  switch (box.style) {
    case 'mosaic': return { block: 4 + strength * 28 };
    case 'blur': return { radius: 2 + strength * 18 };
    case 'black': return { alpha: 0.5 + strength * 0.5 };
    case 'gray': return { alpha: 0.5 + strength * 0.5 };
  }
}
function edDrawCensorBox(ctx, box, srcCanvas, isLive) {
  const p = edCensorParams(box);
  ctx.save();
  if (box.style === 'mosaic') {
    const bw = Math.max(1, Math.floor(box.w / p.block)), bh = Math.max(1, Math.floor(box.h / p.block));
    const off = document.createElement('canvas');
    off.width = bw; off.height = bh;
    off.getContext('2d').drawImage(srcCanvas, box.x, box.y, box.w, box.h, 0, 0, bw, bh);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, box.x, box.y, box.w, box.h);
  } else if (box.style === 'blur') {
    ctx.filter = `blur(${p.radius}px)`;
    ctx.drawImage(srcCanvas, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h);
    ctx.filter = 'none';
  } else if (box.style === 'black') {
    ctx.fillStyle = `rgba(0,0,0,${p.alpha})`;
    ctx.fillRect(box.x, box.y, box.w, box.h);
  } else if (box.style === 'gray') {
    ctx.filter = 'grayscale(1)';
    ctx.drawImage(srcCanvas, box.x, box.y, box.w, box.h, box.x, box.y, box.w, box.h);
    ctx.filter = 'none';
    ctx.fillStyle = `rgba(120,120,120,${p.alpha * 0.5})`;
    ctx.fillRect(box.x, box.y, box.w, box.h);
  }
  ctx.restore();
  if (isLive) {
    ctx.save();
    ctx.strokeStyle = ed.selectedBox === ed.censorBoxes.indexOf(box) ? 'var(--accent)' : '#fff';
    ctx.lineWidth = 2 / ed.scale;
    ctx.setLineDash([6 / ed.scale, 4 / ed.scale]);
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.restore();
  }
}
function edApplyCensor() {
  if (!ed.censorBoxes.length) return;
  edSnapshot();
  const off = document.createElement('canvas');
  off.width = edCanvas.width; off.height = edCanvas.height;
  const ctx = off.getContext('2d');
  ctx.drawImage(edCanvas, 0, 0);
  for (const box of ed.censorBoxes) edDrawCensorBox(ctx, box, edCanvas, false);
  edCommitCanvas(off);
  ed.censorBoxes = [];
  ed.selectedBox = -1;
  edRenderOverlay();
}

/* --- Brush --- */
function edBrushDown(pt) {
  edSnapshot();
  ed.brush.drawing = true;
  ed.brush.lx = pt.x; ed.brush.ly = pt.y;
  edCtx.strokeStyle = ed.brush.color;
  edCtx.lineWidth = ed.brush.size;
  edCtx.lineCap = 'round'; edCtx.lineJoin = 'round';
  edCtx.beginPath();
  edCtx.moveTo(pt.x, pt.y);
  edCtx.lineTo(pt.x + 0.01, pt.y);
  edCtx.stroke();
}
function edBrushMove(pt) {
  if (!ed.brush.drawing) return;
  edCtx.strokeStyle = ed.brush.color;
  edCtx.lineWidth = ed.brush.size;
  edCtx.beginPath();
  edCtx.moveTo(ed.brush.lx, ed.brush.ly);
  edCtx.lineTo(pt.x, pt.y);
  edCtx.stroke();
  ed.brush.lx = pt.x; ed.brush.ly = pt.y;
}

/* --- Text --- */
function edAddText() {
  const txt = ed.text.value;
  if (!txt) return;
  edSnapshot();
  edCtx.font = `${ed.text.size}px "Segoe UI", sans-serif`;
  edCtx.fillStyle = ed.text.color;
  edCtx.textAlign = 'center'; edCtx.textBaseline = 'middle';
  edCtx.fillText(txt, edCanvas.width / 2, edCanvas.height / 2);
}

/* --- Adjust bake --- */
function edBakeAdjust() {
  edSnapshot();
  const off = document.createElement('canvas');
  off.width = edCanvas.width; off.height = edCanvas.height;
  const ctx = off.getContext('2d');
  ctx.filter = edAdjustFilter();
  ctx.drawImage(edCanvas, 0, 0);
  ctx.filter = 'none';
  edCommitCanvas(off);
  ed.adjust = { brightness: 100, contrast: 100, saturation: 100 };
  edCanvas.style.filter = '';
}

/* --- Overlay render --- */
function edRenderOverlay() {
  edOvCtx.clearRect(0, 0, edOverlay.width, edOverlay.height);
  if (!ed.open) return;
  if (ed.tool === 'censor') {
    for (const box of ed.censorBoxes) edDrawCensorBox(edOvCtx, box, edCanvas, true);
  }
  if (ed.tool === 'crop' && ed.crop) {
    edOvCtx.save();
    edOvCtx.fillStyle = 'rgba(0,0,0,0.45)';
    edOvCtx.rect(0, 0, edCanvas.width, edCanvas.height);
    edOvCtx.rect(ed.crop.x, ed.crop.y, ed.crop.w, ed.crop.h);
    edOvCtx.fill('evenodd');
    edOvCtx.strokeStyle = '#fff';
    edOvCtx.lineWidth = 2 / ed.scale;
    edOvCtx.strokeRect(ed.crop.x, ed.crop.y, ed.crop.w, ed.crop.h);
    edOvCtx.restore();
  }
}

/* --- Pointer handling --- */
function edCensorHit(pt) {
  for (let i = ed.censorBoxes.length - 1; i >= 0; i--) {
    const b = ed.censorBoxes[i];
    if (pt.x >= b.x && pt.x <= b.x + b.w && pt.y >= b.y && pt.y <= b.y + b.h) {
      const near = 8 / ed.scale;
      const corners = {
        tl: Math.abs(pt.x - b.x) < near && Math.abs(pt.y - b.y) < near,
        br: Math.abs(pt.x - (b.x + b.w)) < near && Math.abs(pt.y - (b.y + b.h)) < near,
      };
      if (corners.tl) return { i, mode: 'resize-tl' };
      if (corners.br) return { i, mode: 'resize-br' };
      return { i, mode: 'move' };
    }
  }
  return null;
}

edCanvas.addEventListener('mousedown', (e) => {
  if (!ed.open) return;
  const pt = edImgPoint(e);
  if (ed.tool === 'crop') {
    ed.cropStart = pt;
    ed.crop = { x: pt.x, y: pt.y, w: 0, h: 0 };
  } else if (ed.tool === 'censor') {
    const hit = edCensorHit(pt);
    if (hit) {
      ed.selectedBox = hit.i;
      ed.drag = { mode: hit.mode, box: ed.censorBoxes[hit.i], start: pt, orig: { ...ed.censorBoxes[hit.i] } };
    } else {
      const lastBox = ed.censorBoxes[ed.censorBoxes.length - 1];
      const base = (ed.censorStyle.stamp && lastBox)
        ? { x: pt.x, y: pt.y, w: lastBox.w, h: lastBox.h, style: lastBox.style, strength: lastBox.strength }
        : { x: pt.x, y: pt.y, w: 0, h: 0, style: ed.censorStyle.style, strength: ed.censorStyle.strength };
      const nb = { ...base, x: pt.x, y: pt.y };
      ed.censorBoxes.push(nb);
      ed.selectedBox = ed.censorBoxes.length - 1;
      ed.drag = { mode: base.w && base.h ? 'move' : 'new', box: nb, start: pt, orig: { ...nb } };
      edRenderOverlay();
    }
  } else if (ed.tool === 'brush') {
    edBrushDown(pt);
  } else if (ed.tool === 'move') {
    const wrap = $('#edCanvasWrap');
    ed.pan = { sx: e.clientX, sy: e.clientY, sl: wrap.scrollLeft, st: wrap.scrollTop };
  }
  e.preventDefault();
});

window.addEventListener('mousemove', (e) => {
  if (!ed.open || e.buttons !== 1) return;
  const pt = edImgPoint(e);
  if (ed.tool === 'crop' && ed.cropStart) {
    const x0 = ed.cropStart.x, y0 = ed.cropStart.y;
    ed.crop = {
      x: Math.min(x0, pt.x), y: Math.min(y0, pt.y),
      w: Math.abs(pt.x - x0), h: Math.abs(pt.y - y0),
    };
    edRenderOverlay();
  } else if (ed.tool === 'censor' && ed.drag) {
    const d = ed.drag;
    if (d.mode === 'new') {
      d.box.w = Math.max(4, Math.abs(pt.x - d.start.x));
      d.box.h = Math.max(4, Math.abs(pt.y - d.start.y));
      d.box.x = Math.min(d.start.x, pt.x);
      d.box.y = Math.min(d.start.y, pt.y);
    } else if (d.mode === 'move') {
      d.box.x = d.orig.x + (pt.x - d.start.x);
      d.box.y = d.orig.y + (pt.y - d.start.y);
    } else if (d.mode === 'resize-br') {
      d.box.w = Math.max(4, pt.x - d.orig.x);
      d.box.h = Math.max(4, pt.y - d.orig.y);
    } else if (d.mode === 'resize-tl') {
      d.box.x = Math.min(d.orig.x + d.orig.w - 4, pt.x);
      d.box.y = Math.min(d.orig.y + d.orig.h - 4, pt.y);
      d.box.w = Math.max(4, (d.orig.x + d.orig.w) - d.box.x);
      d.box.h = Math.max(4, (d.orig.y + d.orig.h) - d.box.y);
    }
    edRenderOverlay();
  } else if (ed.tool === 'brush') {
    edBrushMove(pt);
  } else if (ed.tool === 'move' && ed.pan) {
    const wrap = $('#edCanvasWrap');
    wrap.scrollLeft = ed.pan.sl - (e.clientX - ed.pan.sx);
    wrap.scrollTop = ed.pan.st - (e.clientY - ed.pan.sy);
  }
});

window.addEventListener('mouseup', () => {
  if (!ed.open) return;
  ed.drag = null; ed.cropStart = null;
  ed.brush.drawing = false;
  ed.pan = null;
});

$('#edCanvasWrap').addEventListener('wheel', (e) => {
  if (!ed.open) return;
  e.preventDefault();
  ed.scale = Math.min(5, Math.max(0.05, ed.scale * (e.deltaY < 0 ? 1.12 : 0.89)));
  edApplyViewSize();
}, { passive: false });

function edRemoveSelectedBox() {
  if (ed.selectedBox >= 0 && ed.censorBoxes[ed.selectedBox]) {
    ed.censorBoxes.splice(ed.selectedBox, 1);
    ed.selectedBox = -1;
    edRenderOverlay();
  }
}

/* --- Save --- */
function edPrepareCanvasForSave() {
  const out = document.createElement('canvas');
  out.width = edCanvas.width; out.height = edCanvas.height;
  const ctx = out.getContext('2d');
  const f = ed.adjust;
  if (f.brightness !== 100 || f.contrast !== 100 || f.saturation !== 100) {
    ctx.filter = edAdjustFilter();
  }
  ctx.drawImage(edCanvas, 0, 0);
  ctx.filter = 'none';
  for (const box of ed.censorBoxes) edDrawCensorBox(ctx, box, edCanvas, false);
  ed.censorBoxes = [];
  ed.adjust = { brightness: 100, contrast: 100, saturation: 100 };
  edCanvas.style.filter = '';
  return out;
}

async function edSave(overwrite) {
  const finalCanvas = edPrepareCanvasForSave();
  const dataUrl = finalCanvas.toDataURL(ed.mime, 0.92);
  try {
    const res = await fetch('/api/edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: ed.name, data: dataUrl, overwrite }),
    });
    if (!res.ok) throw new Error((await res.json()).error || 'Save failed');
    toast(overwrite ? `Overwrote ${ed.name}` : 'Saved edited copy');
    edClose();
    loadSaved(); loadRight();
  } catch (err) {
    toast(err.message, true);
  }
}

function edWireTopbar() {
  $('#edUndo').addEventListener('click', edUndo);
  $('#edRedo').addEventListener('click', edRedo);
  $('#edCancel').addEventListener('click', edClose);
  $('#edClose').addEventListener('click', edClose);
  $('#edSaveNew').addEventListener('click', () => edSave(false));
  $('#edOverwrite').addEventListener('click', () => {
    if (confirm(`Overwrite "${ed.name}"? This cannot be undone.`)) edSave(true);
  });
  document.querySelector('[data-close-editor]').addEventListener('click', edClose);
}
edWireTopbar();

/* ---------------- In-app keybinds ---------------- */
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#editorModal').classList.contains('hidden')) { edClose(); return; }
    if (!settingsModal.classList.contains('hidden')) closeSettings();
    else if (!modal.classList.contains('hidden')) closeModal();
    return;
  }
  if (e.key === 'Delete' && ed.open && ed.tool === 'censor') { edRemoveSelectedBox(); return; }
  const inField = tag === 'INPUT' || tag === 'TEXTAREA';
  if (ed.open && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inField) {
    e.preventDefault();
    e.shiftKey ? edRedo() : edUndo();
    return;
  }
  const tag = e.target.tagName;
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
  if (e.ctrlKey || e.altKey || e.metaKey) return;

  if (!modal.classList.contains('hidden') && state.current) {
    if (e.key === 'Enter') {
      e.preventDefault();
      state.current.isLocal ? setWallpaper(null, state.current.localName) : setWallpaper(state.current.path);
    } else if (e.key.toLowerCase() === 's' && !state.current.isLocal) {
      saveWallpaper(state.current);
    }
    return;
  }

  if (e.key === '/') { e.preventDefault(); $('#search').focus(); }
  else if (e.key.toLowerCase() === 'r') randomFromSaved();
});

/* ---------------- Boot ---------------- */
buildQuickChips();
buildSwatches();
buildSources();
(async () => {
  try {
    const s = await api('/api/settings');
    const ui = s.ui || {};
    applyTheme(ui.theme || 'zen-light');
    applyDensity(ui.density || 'cozy');
    applyAccent(ui.accent || '');
    applyPanels(ui.showLeftPanel !== false, ui.showRightPanel !== false);
    state.selectedTheme = ui.theme || 'zen-light';
    updateSourcesUI(s);
  } catch { /* defaults already on body */ }
  switchView('discover');
  refreshSavedCount();
  loadRight();
})();
