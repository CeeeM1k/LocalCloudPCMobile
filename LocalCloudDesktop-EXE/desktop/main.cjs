const { app, BrowserWindow, Menu, Tray, shell, dialog, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { Bonjour } = require('bonjour-service');

const PORT = 3000;
let mainWindow = null;
let serverProc = null;
let bonjour = null;
let tray = null;

function getVaultDataDir() {
  const dir = path.join(app.getPath('userData'), 'vault-data');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function startLocalServer() {
  const appRoot = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, '..');
  const bundledServer = path.join(__dirname, 'server.cjs');
  const env = {
    ...process.env,
    NODE_ENV: 'production',
    PORT: String(PORT),
    LOCALCLOUD_APP_ROOT: appRoot,
    LOCALCLOUD_DATA_DIR: getVaultDataDir(),
  };

  if (fs.existsSync(bundledServer)) {
    serverProc = spawn(process.execPath, [bundledServer], {
      cwd: appRoot,
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'inherit',
    });
  } else {
    const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    serverProc = spawn(cmd, ['tsx', path.join(appRoot, 'server.ts')], {
      cwd: appRoot,
      env,
      stdio: 'inherit',
    });
  }

  bonjour = new Bonjour();
  bonjour.publish({
    name: `LocalCloud-${require('node:os').hostname()}`,
    type: 'localcloud',
    port: PORT,
    txt: { protocol: 'wifi-sync-v2' },
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: 'LocalCloud PC Sync Host',
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  const waitForServer = async (attempt = 0) => {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/api/health`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      await mainWindow.loadURL(`http://127.0.0.1:${PORT}`);
    } catch {
      if (attempt >= 40) {
        mainWindow.loadURL(`data:text/html,<h2>LocalCloud server did not start</h2><p>Check the app logs and make sure port ${PORT} is available.</p>`);
        return;
      }
      setTimeout(() => waitForServer(attempt + 1), 250);
    }
  };
  waitForServer();

  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

app.whenReady().then(() => {
  ipcMain.handle('localcloud:choose-folder', async (_event, currentPath) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
      ...(typeof currentPath === 'string' && currentPath ? { defaultPath: currentPath } : {}),
    });
    return result.canceled ? null : result.filePaths[0];
  });
  startLocalServer();
  createWindow();

  const contextMenu = Menu.buildFromTemplate([
    { label: 'Open LocalCloud', click: () => mainWindow?.show() },
    { label: 'Open Vault Folder', click: () => shell.openPath(getVaultDataDir()) },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        app.isQuitting = true;
        app.quit();
      },
    },
  ]);

  try {
    tray = new Tray(path.join(__dirname, 'tray.png'));
    tray.setToolTip('LocalCloud Wi-Fi Sync Host');
    tray.setContextMenu(contextMenu);
  } catch {
    // Tray icon optional when running unpacked
  }
});

app.on('before-quit', () => {
  if (bonjour) bonjour.unpublishAll(() => bonjour.destroy());
  if (serverProc) serverProc.kill();
});
