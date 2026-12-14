const { app, BrowserWindow, Menu, Tray, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const http = require('node:http');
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

function waitForServer(retries = 80) {
  return new Promise((resolve) => {
    const attempt = (left) => {
      const request = http.get(
        { host: '127.0.0.1', port: PORT, path: '/api/health', timeout: 1500 },
        (response) => {
          response.resume();
          if (response.statusCode === 200) {
            resolve(true);
          } else if (left <= 1) {
            resolve(false);
          } else {
            setTimeout(() => attempt(left - 1), 300);
          }
        },
      );
      request.on('timeout', () => request.destroy());
      request.on('error', () => {
        if (left <= 1) resolve(false);
        else setTimeout(() => attempt(left - 1), 300);
      });
    };
    attempt(retries);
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
    },
  });

  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

app.whenReady().then(async () => {
  startLocalServer();
  createWindow();

  const ready = await waitForServer();
  if (ready) {
    mainWindow.loadURL(`http://127.0.0.1:${PORT}`);
  } else {
    const message = encodeURIComponent(
      '<html><body style="font-family:sans-serif;padding:32px">' +
        '<h2>LocalCloud не запустился</h2>' +
        '<p>Сервер не ответил на 127.0.0.1:' + PORT + '.</p>' +
        '<p>Закройте приложение и запустите его снова. Если порт занят другой программой, ' +
        'освободите его или перезагрузите компьютер.</p></body></html>',
    );
    mainWindow.loadURL(`data:text/html;charset=utf-8,${message}`);
  }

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
