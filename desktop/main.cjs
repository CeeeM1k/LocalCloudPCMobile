const { app, BrowserWindow, Menu, Tray, shell, ipcMain, dialog, nativeImage } = require('electron');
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
let shutdownStarted = false;
let preferences = { minimizeToTray: true, launchAtStartup: false };

// --- Single instance --------------------------------------------------------
// A second launch must not start a second server on the same port: focus the
// existing window instead.
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) createWindow();
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  });
}

// --- Crash safety -----------------------------------------------------------
// Log unexpected failures to userData instead of dying silently.
function logDesktopCrash(kind, error) {
  try {
    const logDir = path.join(app.getPath('userData'), 'logs');
    fs.mkdirSync(logDir, { recursive: true });
    const detail = error instanceof Error ? error.stack || error.message : String(error);
    fs.appendFileSync(
      path.join(logDir, 'desktop-error.log'),
      `[${new Date().toISOString()}] ${kind}: ${detail}\n`,
    );
  } catch {
    // If logging itself fails, there is nothing else we can do.
  }
}

process.on('uncaughtException', (error) => logDesktopCrash('uncaughtException', error));
process.on('unhandledRejection', (reason) => logDesktopCrash('unhandledRejection', reason));

function preferencesPath() {
  return path.join(app.getPath('userData'), 'desktop-settings.json');
}

function loadPreferences() {
  try {
    preferences = { ...preferences, ...JSON.parse(fs.readFileSync(preferencesPath(), 'utf8')) };
  } catch {
    // First launch uses safe defaults.
  }
  preferences.launchAtStartup = app.getLoginItemSettings().openAtLogin;
  if (preferences.launchAtStartup) {
    app.setLoginItemSettings({ openAtLogin: true, args: ['--hidden'] });
  }
}

function savePreferences() {
  fs.mkdirSync(path.dirname(preferencesPath()), { recursive: true });
  fs.writeFileSync(preferencesPath(), JSON.stringify(preferences, null, 2));
}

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

  // Сервер запускается полностью тихо: без консольных окон и без перехвата
  // вывода (в автозапуске при включении ПК окно не должно мелькать).
  if (fs.existsSync(bundledServer)) {
    serverProc = spawn(process.execPath, [bundledServer], {
      cwd: appRoot,
      env: { ...env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: 'ignore',
      windowsHide: true,
      detached: false,
    });
  } else {
    const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
    serverProc = spawn(cmd, ['tsx', path.join(appRoot, 'server.ts')], {
      cwd: appRoot,
      env,
      stdio: 'ignore',
      windowsHide: true,
      detached: false,
    });
  }

  serverProc.on('error', (error) => logDesktopCrash('server-spawn', error));

  bonjour = new Bonjour();
  bonjour.publish({
    name: `LocalCloud-${require('node:os').hostname()}`,
    type: 'localcloud',
    port: PORT,
    txt: { protocol: 'wifi-sync-v2' },
  });

  serverProc.on('exit', (code, signal) => {
    if (app.isQuitting || shutdownStarted) return;
    if (code !== 0 && code !== null) {
      logDesktopCrash('server-exit', new Error(`Local server exited with code ${code} (signal ${signal})`));
    }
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

function createWindow({ show = true } = {}) {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    title: 'LocalCloud PC Sync Host',
    icon: path.join(__dirname, process.platform === 'win32' ? 'localcloud.ico' : 'localcloud.png'),
    show,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  mainWindow.setMenu(null);
  // New windows and external links open in the system browser, never inside
  // the app shell.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const isLocal = url.startsWith(`http://127.0.0.1:${PORT}`) || url.startsWith('data:text/html');
    if (!isLocal) {
      event.preventDefault();
      if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    }
  });
  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason && details.reason !== 'clean-exit') {
      logDesktopCrash('render-process-gone', new Error(`Renderer gone: ${details.reason}`));
      mainWindow.reload();
    }
  });

  mainWindow.on('close', (e) => {
    if (!app.isQuitting && preferences.minimizeToTray && tray) {
      e.preventDefault();
      mainWindow.hide();
    } else if (!app.isQuitting) {
      app.isQuitting = true;
      app.quit();
    }
  });
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);
  loadPreferences();
  ipcMain.handle('localcloud:get-preferences', () => ({ ...preferences }));
  ipcMain.handle('localcloud:set-preferences', (_event, patch) => {
    if (typeof patch?.minimizeToTray === 'boolean') {
      preferences.minimizeToTray = patch.minimizeToTray;
    }
    if (typeof patch?.launchAtStartup === 'boolean') {
      preferences.launchAtStartup = patch.launchAtStartup;
      app.setLoginItemSettings({
        openAtLogin: preferences.launchAtStartup,
        args: preferences.launchAtStartup ? ['--hidden'] : [],
      });
    }
    savePreferences();
    return { ...preferences };
  });
  ipcMain.handle('localcloud:pick-directory', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory', 'createDirectory'],
      title: 'Выберите папку синхронизации',
    });
    return result.canceled ? null : result.filePaths[0];
  });

  startLocalServer();
  const startHidden = process.argv.includes('--hidden');
  if (!startHidden) createWindow();

  const ready = await waitForServer();
  if (ready && mainWindow) {
    mainWindow.loadURL(`http://127.0.0.1:${PORT}`);
  } else if (!ready && mainWindow) {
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
    {
      label: 'Открыть LocalCloud',
      click: () => {
        if (!mainWindow) createWindow({ show: false });
        if (!mainWindow) return;
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      },
    },
    { label: 'Открыть папку хранилища', click: () => shell.openPath(getVaultDataDir()) },
    { type: 'separator' },
    {
      label: 'Выход',
      click: () => {
        app.isQuitting = true;
        app.quit();
      },
    },
  ]);

  try {
    const iconPath = path.join(__dirname, 'localcloud.png');
    const icon = fs.existsSync(iconPath)
      ? iconPath
      : nativeImage.createFromDataURL(
          'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32"%3E%3Crect width="32" height="32" rx="8" fill="%232563eb"/%3E%3Cpath d="M8 19a5 5 0 0 1 5-5 7 7 0 0 1 13 2 4 4 0 0 1-1 8H12a4 4 0 0 1-4-5" fill="white"/%3E%3C/svg%3E',
        );
    tray = new Tray(icon);
    tray.setToolTip('LocalCloud Wi-Fi Sync Host');
    tray.setContextMenu(contextMenu);
    tray.on('double-click', () => {
      if (!mainWindow) createWindow();
      mainWindow.show();
    });
  } catch {
    // Tray icon optional when running unpacked
  }
  if (startHidden && !mainWindow) {
    createWindow({ show: false });
    if (ready) mainWindow.loadURL(`http://127.0.0.1:${PORT}`);
    else {
      mainWindow.loadURL(
        'data:text/html;charset=utf-8,' +
          encodeURIComponent('<html><body style="font-family:sans-serif;padding:32px"><h2>LocalCloud не запустился</h2><p>Сервер не ответил на локальном порту 3000.</p></body></html>'),
      );
    }
  }
});

app.on('before-quit', (event) => {
  app.isQuitting = true;
  if (tray) {
    tray.destroy();
    tray = null;
  }
  if (bonjour) {
    const service = bonjour;
    bonjour = null;
    service.unpublishAll(() => service.destroy());
  }

  if (shutdownStarted || !serverProc || serverProc.exitCode !== null) {
    serverProc = null;
    return;
  }

  event.preventDefault();
  shutdownStarted = true;
  const child = serverProc;
  const forceStopTimer = setTimeout(() => {
    if (child.exitCode === null) child.kill('SIGKILL');
  }, 3000);

  child.once('exit', () => {
    clearTimeout(forceStopTimer);
    if (serverProc === child) serverProc = null;
    app.quit();
  });
  child.kill();
});
