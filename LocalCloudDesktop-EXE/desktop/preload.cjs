const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('localcloud', {
  chooseFolder: (currentPath) => ipcRenderer.invoke('localcloud:choose-folder', currentPath),
});
