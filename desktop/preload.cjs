const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('localCloudDesktop', {
  getPreferences: () => ipcRenderer.invoke('localcloud:get-preferences'),
  setPreferences: (preferences) =>
    ipcRenderer.invoke('localcloud:set-preferences', preferences),
  pickDirectory: () => ipcRenderer.invoke('localcloud:pick-directory'),
});
