const { app, BrowserWindow, ipcMain, dialog, globalShortcut, protocol, net, shell, session } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { autoUpdater } = require('electron-updater');

// Custom protocol so the renderer can stream sounds from the user's data folder
protocol.registerSchemesAsPrivileged([
  { scheme: 'gbsound', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true, bypassCSP: true } }
]);
// Let hotkeys play sounds even when the window isn't focused
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const AUDIO_EXT = ['.mp3', '.wav', '.ogg', '.m4a', '.flac', '.aac', '.webm', '.opus'];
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

function importFiles(paths) {
  const added = [];
  for (const p of paths) {
    try {
      const ext = path.extname(p).toLowerCase();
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

  protocol.handle('gbsound', async (req) => {
    const name = decodeURIComponent(new URL(req.url).pathname.replace(/^\/+/, ''));
    const full = path.join(soundsDir, path.basename(name));
    const res = await net.fetch(pathToFileURL(full).toString(), { headers: req.headers });
    const headers = new Headers(res.headers);
    headers.set('Access-Control-Allow-Origin', '*');
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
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
        { name: 'Audio', extensions: AUDIO_EXT.map((e) => e.slice(1)) },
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
  ipcMain.handle('update:check', () => checkForUpdates(true));
  ipcMain.on('update:install', () => {
    updateReady = false;
    setImmediate(() => autoUpdater.quitAndInstall(true, true)); // silent install, relaunch
  });

  createWindow();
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
  return raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220);
}

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => app.quit());

// Only one copy at a time
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
}
