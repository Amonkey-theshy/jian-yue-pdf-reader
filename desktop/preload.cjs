'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('desktopReader', {
  chooseFile: () => ipcRenderer.invoke('reader:choose-file'),
  ready: () => ipcRenderer.send('reader:ready'),
  saved: () => ipcRenderer.send('reader:saved'),
  onFile: callback => ipcRenderer.on('reader:file', (_, file) => callback(file)),
  onCommand: callback => ipcRenderer.on('reader:command', (_, command) => callback(command)),
  onClose: callback => ipcRenderer.on('reader:save-before-close', () => callback())
});
