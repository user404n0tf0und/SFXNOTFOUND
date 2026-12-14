const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('gb', {
  getLibrary: () => ipcRenderer.invoke('lib:get'),
  saveLibrary: (lib) => ipcRenderer.invoke('lib:save', lib),
  pickSounds: () => ipcRenderer.invoke('sounds:pick'),
  importFiles: (files) => ipcRenderer.invoke('sounds:import', files.map((f) => webUtils.getPathForFile(f))),
  saveConverted: (id, srcFile, bytes) => ipcRenderer.invoke('sounds:saveConverted', id, srcFile, bytes),
  discardFile: (file) => ipcRenderer.invoke('sounds:discard', file),
  fromUrl: (url) => ipcRenderer.invoke('sounds:fromUrl', url),
  exportPack: (sounds, name) => ipcRenderer.invoke('pack:export', sounds, name),
  importPack: () => ipcRenderer.invoke('pack:import'),
  deleteSound: (file) => ipcRenderer.invoke('sounds:delete', file),
  openFolder: () => ipcRenderer.invoke('sounds:folder'),
  setHotkeys: (map) => ipcRenderer.invoke('hotkeys:set', map),
  onHotkey: (cb) => ipcRenderer.on('hotkey', (_e, id) => cb(id)),
  version: () => ipcRenderer.invoke('app:version'),
  changelog: () => ipcRenderer.invoke('app:changelog'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  installUpdate: () => ipcRenderer.send('update:install'),
  onUpdate: (cb) => ipcRenderer.on('update', (_e, u) => cb(u)),
  onImported: (cb) => ipcRenderer.on('imported', (_e, r) => cb(r)),
  onWinState: (cb) => ipcRenderer.on('win-state', (_e, max) => cb(max)),
  win: {
    min: () => ipcRenderer.send('win:min'),
    max: () => ipcRenderer.send('win:max'),
    close: () => ipcRenderer.send('win:close'),
    top: (on) => ipcRenderer.send('win:top', on)
  }
});
