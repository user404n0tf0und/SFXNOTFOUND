const { app, BrowserWindow, ipcMain, dialog, globalShortcut, protocol, shell, session, net } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { Readable } = require('stream');
const { autoUpdater } = require('electron-updater');
const AdmZip = require('adm-zip');

// Custom protocol so the renderer can stream sounds from the user's data folder
protocol.registerSchemesAsPrivileged([
  { scheme: 'gbsound', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } }
]);
// Let hotkeys play sounds even when the window isn't focused
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const AUDIO_EXT = ['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.webm', '.opus'];
// Anything here gets its audio pulled out and converted to MP3 in the app (video clips, odd formats)
const CONVERT_EXT = ['.mp4', '.m4v', '.mov', '.mkv', '.avi', '.wmv', '.flv', '.3gp', '.mpg', '.mpeg', '.ts', '.wma', '.aif', '.aiff', '.caf', '.amr', '.oga', '.weba'];
const MAX_CONVERT_BYTES = 1.5 * 1024 * 1024 * 1024;
let win;
let dataDir, soundsDir, libFile;

function ensureDirs() {
  dataDir = app.getPath('userData');
  soundsDir = path.join(dataDir, 'sounds');
  libFile = path.join(dataDir, 'library.json');
  // App used to be called "GlassBoard": bring its sounds + settings over once
  const oldDir = path.join(app.getPath('appData'), 'GlassBoard');
  if (!fs.existsSync(libFile) && fs.existsSync(path.join(oldDir, 'library.json'))) {
    try {
      fs.mkdirSync(dataDir, { recursive: true });
      if (fs.existsSync(path.join(oldDir, 'sounds'))) fs.cpSync(path.join(oldDir, 'sounds'), soundsDir, { recursive: true });
      fs.copyFileSync(path.join(oldDir, 'library.json'), libFile);
    } catch (e) { console.error('migration failed', e); }
  }
  fs.mkdirSync(soundsDir, { recursive: true });
}

function readLibrary() {
  try {
    return JSON.parse(fs.readFileSync(libFile, 'utf8'));
  } catch {
    return { sounds: [], settings: {} };
  }
}

function writeLibrary(lib) {
  const tmp = libFile + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(lib, null, 2));
  fs.renameSync(tmp, libFile);
}

/* ---------------- sound packs (.sfxpack = zip with manifest.json + sounds/) ---------------- */
const PACK_EXT = '.sfxpack';
const MAX_SOUND_BYTES = 60 * 1024 * 1024;
const MAX_PACK_BYTES = 800 * 1024 * 1024;

function exportPack(sounds, outPath) {
  const zip = new AdmZip();
  const manifest = { format: 'sfxnotfound-pack', version: 1, created: new Date().toISOString(), sounds: [] };
  sounds.forEach((s, i) => {
    const src = path.join(soundsDir, path.basename(String(s.file || '')));
    if (!fs.existsSync(src)) return;
    const entry = `sounds/${i}${path.extname(src).toLowerCase()}`;
    zip.addLocalFile(src, 'sounds', path.basename(entry));
    manifest.sounds.push({
      file: entry, name: String(s.name || 'Sound').slice(0, 120), emoji: String(s.emoji || '').slice(0, 8),
      color: s.color, volume: s.volume, category: String(s.category || '').slice(0, 60),
      loop: !!s.loop, start: +s.start || 0, end: +s.end || 0
    });
  });
  zip.addFile('manifest.json', Buffer.from(JSON.stringify(manifest, null, 2)));
  zip.writeZip(outPath);
  return manifest.sounds.length;
}

function importPack(packPath) {
  const zip = new AdmZip(packPath);
  const mEntry = zip.getEntry('manifest.json');
  if (!mEntry) throw new Error('Not a SFXNOTFOUND pack');
  const manifest = JSON.parse(mEntry.getData().toString('utf8'));
  if (manifest.format !== 'sfxnotfound-pack' || !Array.isArray(manifest.sounds)) throw new Error('Not a SFXNOTFOUND pack');
  const items = [];
  let total = 0;
  for (const m of manifest.sounds.slice(0, 1000)) {
    const name = String(m.file || '');
    // only flat files inside sounds/, with an audio extension. Never trust paths from the zip.
    if (!/^sounds\/[\w.-]+$/.test(name)) continue;
    const ext = path.extname(name).toLowerCase();
    if (!AUDIO_EXT.includes(ext)) continue;
    const entry = zip.getEntry(name);
    if (!entry || entry.isDirectory || entry.header.size > MAX_SOUND_BYTES) continue;
    total += entry.header.size;
    if (total > MAX_PACK_BYTES) break;
    const data = entry.getData();
    const id = crypto.randomUUID();
    const file = id + ext;
    fs.writeFileSync(path.join(soundsDir, file), data);
    items.push({
      id, file, name: String(m.name || 'Sound').slice(0, 120),
      meta: {
        name: String(m.name || 'Sound').slice(0, 120), emoji: String(m.emoji || '').slice(0, 8),
        color: typeof m.color === 'string' ? m.color : '', volume: +m.volume,
        category: String(m.category || '').slice(0, 60), loop: !!m.loop, start: +m.start || 0, end: +m.end || 0
      }
    });
  }
  return items;
}

/* ---------------- add from link ---------------- */
const PAGE_SITES = [
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'YouTube'], [/(^|\.)medal\.tv$/, 'Medal'], [/(^|\.)tiktok\.com$/, 'TikTok'],
  [/(^|\.)spotify\.com$/, 'Spotify'], [/(^|\.)soundcloud\.com$/, 'SoundCloud'], [/(^|\.)instagram\.com$/, 'Instagram'],
  [/(^|\.)(twitch\.tv|x\.com|twitter\.com)$/, 'that site']
];
const TYPE_EXT = { 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/wave': '.wav', 'audio/ogg': '.ogg', 'audio/opus': '.opus',
  'audio/flac': '.flac', 'audio/x-flac': '.flac', 'audio/aac': '.aac', 'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/webm': '.webm', 'video/webm': '.webm',
  'video/mp4': '.mp4', 'video/quicktime': '.mov', 'video/x-matroska': '.mkv' };
const MAX_DOWNLOAD = 300 * 1024 * 1024;

async function downloadFromUrl(raw) {
  let u;
  try { u = new URL(String(raw).trim()); } catch { return { error: "That doesn't look like a link" }; }
  if (!/^https?:$/.test(u.protocol)) return { error: 'Only http(s) links work' };
  const site = PAGE_SITES.find(([re]) => re.test(u.hostname.toLowerCase()));
  if (site) return { error: 'page', site: site[1] };

  let res;
  try { res = await net.fetch(u.toString(), { redirect: 'follow' }); } catch (e) { return { error: "Couldn't reach that link" }; }
  if (!res.ok) return { error: `The link answered with error ${res.status}` };
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  if (type.startsWith('text/html')) return { error: 'page', site: 'that site' };
  const len = +res.headers.get('content-length') || 0;
  if (len > MAX_DOWNLOAD) return { error: 'That file is too big (max 300 MB)' };

  // figure out a name + extension
  let fname = '';
  const cd = res.headers.get('content-disposition') || '';
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(cd);
  if (m) fname = decodeURIComponent(m[1]);
  if (!fname) fname = decodeURIComponent(path.basename(u.pathname)) || 'sound';
  let ext = path.extname(fname).toLowerCase();
  if (!AUDIO_EXT.includes(ext) && !CONVERT_EXT.includes(ext)) ext = TYPE_EXT[type] || '';
  if (!ext) return { error: "That link isn't an audio or video file" };

  const id = crypto.randomUUID();
  const convert = !AUDIO_EXT.includes(ext);
  const file = convert ? `${id}.src${ext}` : id + ext;
  const out = path.join(soundsDir, file);
  try {
    const ws = fs.createWriteStream(out);
    let got = 0;
    for await (const chunk of res.body) {
      got += chunk.length;
      if (got > MAX_DOWNLOAD) { ws.destroy(); fs.rmSync(out, { force: true }); return { error: 'That file is too big (max 300 MB)' }; }
      if (!ws.write(Buffer.from(chunk))) await new Promise((r) => ws.once('drain', r));
    }
    await new Promise((r, j) => ws.end((e) => (e ? j(e) : r())));
  } catch (e) { fs.rmSync(out, { force: true }); return { error: 'Download failed' }; }
  const name = path.basename(fname, path.extname(fname)).replace(/[_-]+/g, ' ').trim().slice(0, 120) || 'sound';
  return { items: [{ id, file, name, convert }] };
}

function importFiles(paths) {
  const added = [];
  for (const p of paths) {
    try {
      const ext = path.extname(p).toLowerCase();
      if (ext === PACK_EXT) { added.push(...importPack(p)); continue; }
      if (CONVERT_EXT.includes(ext)) {
        if (fs.statSync(p).size > MAX_CONVERT_BYTES) { added.push({ error: `${path.basename(p)} is too big to convert` }); continue; }
        const id = crypto.randomUUID(); const file = `${id}.src${ext}`;
        fs.copyFileSync(p, path.join(soundsDir, file));
        added.push({ id, file, name: path.basename(p, path.extname(p)).replace(/[_-]+/g, ' ').trim(), convert: true });
        continue;
      }
      if (!AUDIO_EXT.includes(ext)) continue;
      if (!fs.statSync(p).isFile()) continue;
      const id = crypto.randomUUID();
      const file = id + ext;
      fs.copyFileSync(p, path.join(soundsDir, file));
      const name = path.basename(p, path.extname(p)).replace(/[_-]+/g, ' ').trim();
      added.push({ id, file, name });
    } catch (e) {
      console.error('import failed', p, e);
    }
  }
  return added;
}

const packArgs = (argv) => argv.filter((a) => typeof a === 'string' && a.toLowerCase().endsWith(PACK_EXT) && fs.existsSync(a));
function openPacks(paths) {
  if (!paths.length || !win) return;
  const send = () => {
    let items = [], failed = 0;
    for (const p of paths) { try { items.push(...importPack(p)); } catch { failed++; } }
    win.webContents.send('imported', { items, failed });
  };
  if (win.webContents.isLoading()) win.webContents.once('did-finish-load', send); else send();
}

function createWindow() {
  win = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 760,
    minHeight: 520,
    frame: false,
    backgroundColor: '#0b0b14',
    title: 'SFXNOTFOUND',
    icon: path.join(__dirname, 'build', 'icon.png'),
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('maximize', () => win.webContents.send('win-state', true));
  win.on('unmaximize', () => win.webContents.send('win-state', false));
}

const gotLock = app.requestSingleInstanceLock();

app.whenReady().then(() => {
  if (!gotLock) return;
  ensureDirs();

  // Serves sound files with Range support so the player can seek (needed for trimming)
  const MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.webm': 'audio/webm', '.opus': 'audio/ogg' };
  protocol.handle('gbsound', async (req) => {
    const name = decodeURIComponent(new URL(req.url).pathname.replace(/^\/+/, ''));
    const full = path.join(soundsDir, path.basename(name));
    let size;
    try { size = fs.statSync(full).size; } catch { return new Response('Not found', { status: 404 }); }
    const headers = {
      'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream',
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*'
    };
    const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '');
    if (m && size > 0) {
      let start = m[1] ? parseInt(m[1], 10) : size - parseInt(m[2], 10);
      let end = m[1] && m[2] ? parseInt(m[2], 10) : size - 1;
      start = Math.max(0, start); end = Math.min(size - 1, end);
      if (start > end) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
      const body = Readable.toWeb(fs.createReadStream(full, { start, end }));
      return new Response(body, { status: 206, headers: { ...headers, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` } });
    }
    return new Response(Readable.toWeb(fs.createReadStream(full)), { status: 200, headers: { ...headers, 'Content-Length': String(size) } });
  });

  // Allow listing audio output devices with their names (for the output picker)
  session.defaultSession.setPermissionCheckHandler(() => true);

  ipcMain.handle('lib:get', () => readLibrary());
  ipcMain.handle('lib:save', (_e, lib) => { writeLibrary(lib); return true; });

  ipcMain.handle('sounds:pick', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Add sounds',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Audio, video clips or sound packs', extensions: [...AUDIO_EXT, ...CONVERT_EXT].map((e) => e.slice(1)).concat('sfxpack') },
        { name: 'All files', extensions: ['*'] }
      ]
    });
    if (r.canceled) return [];
    return importFiles(r.filePaths);
  });
  ipcMain.handle('sounds:import', (_e, paths) => importFiles(paths || []));
  ipcMain.handle('sounds:delete', (_e, file) => {
    try { fs.unlinkSync(path.join(soundsDir, path.basename(file))); } catch {}
    return true;
  });
  ipcMain.handle('sounds:saveConverted', (_e, id, srcFile, bytes) => {
    const file = `${String(id).replace(/[^\w-]/g, '')}.mp3`;
    fs.writeFileSync(path.join(soundsDir, file), Buffer.from(bytes));
    try { fs.unlinkSync(path.join(soundsDir, path.basename(srcFile))); } catch {}
    return file;
  });
  ipcMain.handle('sounds:discard', (_e, file) => { try { fs.unlinkSync(path.join(soundsDir, path.basename(file))); } catch {} return true; });
  ipcMain.handle('sounds:fromUrl', (_e, url) => downloadFromUrl(url));

  ipcMain.handle('pack:export', async (_e, sounds, label) => {
    const safe = String(label || 'SFXNOTFOUND pack').replace(/[^\w\- ]+/g, '').trim() || 'SFXNOTFOUND pack';
    const r = await dialog.showSaveDialog(win, {
      title: 'Export sound pack',
      defaultPath: path.join(app.getPath('documents'), safe + PACK_EXT),
      filters: [{ name: 'SFXNOTFOUND pack', extensions: ['sfxpack'] }]
    });
    if (r.canceled || !r.filePath) return null;
    try { return { count: exportPack(sounds || [], r.filePath), name: path.basename(r.filePath) }; }
    catch (e) { return { error: 'Export failed: ' + e.message }; }
  });
  ipcMain.handle('pack:import', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Import sound pack', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'SFXNOTFOUND pack', extensions: ['sfxpack'] }]
    });
    if (r.canceled) return null;
    try { return { items: r.filePaths.flatMap(importPack) }; }
    catch (e) { return { error: e.message === 'Not a SFXNOTFOUND pack' ? "That file isn't a SFXNOTFOUND pack" : 'Import failed: ' + e.message }; }
  });
  ipcMain.handle('sounds:folder', () => shell.openPath(soundsDir));

  // Global hotkeys: { accelerator: id }
  ipcMain.handle('hotkeys:set', (_e, map) => {
    globalShortcut.unregisterAll();
    const failed = [];
    for (const [acc, id] of Object.entries(map || {})) {
      try {
        const ok = globalShortcut.register(acc, () => win && win.webContents.send('hotkey', id));
        if (!ok) failed.push(acc);
      } catch {
        failed.push(acc);
      }
    }
    return failed;
  });

  ipcMain.on('win:min', () => win.minimize());
  ipcMain.on('win:max', () => (win.isMaximized() ? win.unmaximize() : win.maximize()));
  ipcMain.on('win:close', () => win.close());
  ipcMain.on('win:top', (_e, on) => win.setAlwaysOnTop(!!on));

  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.handle('app:changelog', () => { try { return fs.readFileSync(path.join(__dirname, 'CHANGELOG.md'), 'utf8'); } catch { return ''; } });
  ipcMain.handle('update:check', () => checkForUpdates(true));
  ipcMain.on('update:install', () => {
    updateReady = false;
    setImmediate(() => autoUpdater.quitAndInstall(true, true)); // silent install, relaunch
  });

  createWindow();
  openPacks(packArgs(process.argv));
  setupUpdater();
});

/* ---------------- auto-update (GitHub Releases) ---------------- */
let updateReady = false;
const sendUpdate = (payload) => win && !win.isDestroyed() && win.webContents.send('update', payload);

function setupUpdater() {
  if (!app.isPackaged) return; // only real installs update themselves
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true; // if they ignore the banner, it installs next time they close the app
  autoUpdater.on('checking-for-update', () => sendUpdate({ state: 'checking' }));
  autoUpdater.on('update-available', (i) => sendUpdate({ state: 'downloading', version: i.version, percent: 0, notes: notesText(i.releaseNotes) }));
  autoUpdater.on('update-not-available', () => sendUpdate({ state: 'none' }));
  autoUpdater.on('download-progress', (p) => sendUpdate({ state: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (i) => { updateReady = true; sendUpdate({ state: 'ready', version: i.version, notes: notesText(i.releaseNotes) }); });
  autoUpdater.on('error', (e) => sendUpdate({ state: 'error', message: String(e && e.message || e).split('\n')[0] }));
  setTimeout(() => checkForUpdates(false), 4000);
  setInterval(() => checkForUpdates(false), 3 * 60 * 60 * 1000); // every 3 hours
}

async function checkForUpdates(manual) {
  if (!app.isPackaged) return { state: 'dev' };
  if (updateReady) return { state: 'ready' };
  try { await autoUpdater.checkForUpdates(); return { state: 'ok' }; }
  catch (e) { return { state: 'error', message: String(e && e.message || e).split('\n')[0] }; }
}

function notesText(n) {
  if (!n) return '';
  const raw = Array.isArray(n) ? n.map((x) => x.note || '').join('\n') : String(n);
  const li = /<li>([\s\S]*?)<\/li>/i.exec(raw) || /^\s*[-*]\s+(.+)$/m.exec(raw);
  if (li) return li[1].replace(/<[^>]+>/g, '').replace(/\*\*/g, '').replace(/\s+/g, ' ').trim().slice(0, 220);
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220);
}

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());

// Only one copy at a time
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', (_e, argv) => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
    openPacks(packArgs(argv));
  });
}
