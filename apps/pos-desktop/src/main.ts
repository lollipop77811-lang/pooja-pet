import { join } from 'node:path';
import { app, BrowserWindow, ipcMain, session } from 'electron';
import { autoUpdater } from 'electron-updater';
import * as Sentry from '@sentry/electron/main';
import {
  getDefaultConfigPath,
  getDefaultLogPath,
  loadConfig as loadPrintAgentConfig,
  PrintAgent,
  RotatingLogger,
} from '@restaurant-saas/print-core';
import { loadDesktopConfig } from './config';
import {
  dispatchEscPosPrint,
  getPrintersRegistryPath,
  listDesktopPrinters,
} from './printer-dispatch';

const SINGLE_INSTANCE = app.requestSingleInstanceLock();
if (!SINGLE_INSTANCE) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let embeddedPrintAgent: PrintAgent | null = null;

function createMainWindow(): void {
  const userDataDir = app.getPath('userData');
  const desktopConfig = loadDesktopConfig(userDataDir);

  // Persistent session partition ensures IndexedDB offline queue & snapshots survive restarts & crashes
  const persistentSession = session.fromPartition('persist:pos');

  mainWindow = new BrowserWindow({
    width: 1366,
    height: 840,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      session: persistentSession,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  mainWindow.webContents.on('render-process-gone', (_event, details) => {
    Sentry.captureMessage(`POS renderer process gone: ${details.reason}`, 'error');
    if (!mainWindow?.isDestroyed()) {
      mainWindow?.reload();
    }
  });

  void mainWindow.loadURL(desktopConfig.posUrl);
}

function registerIpcHandlers(): void {
  const userDataDir = app.getPath('userData');
  const registryPath = getPrintersRegistryPath(userDataDir);
  const desktopConfig = loadDesktopConfig(userDataDir);

  ipcMain.handle(
    'pos-desktop:print-escpos',
    async (_event, payload: { printerId: string; bytes: number[] }) => {
      return dispatchEscPosPrint({
        printerId: payload.printerId,
        bytes: payload.bytes,
        registryPath,
      });
    },
  );

  ipcMain.handle('pos-desktop:list-printers', async () => {
    return listDesktopPrinters(registryPath);
  });

  ipcMain.handle('pos-desktop:get-app-info', async () => ({
    platform: process.platform,
    arch: process.arch,
    version: app.getVersion(),
    electronVersion: process.versions.electron,
    posUrl: desktopConfig.posUrl,
    isPackaged: app.isPackaged,
  }));
}

function startEmbeddedPrintAgent(): void {
  const agentConfig = loadPrintAgentConfig(getDefaultConfigPath());
  if (!agentConfig) return;
  const logger = new RotatingLogger(getDefaultLogPath());
  embeddedPrintAgent = new PrintAgent(agentConfig, logger);
  embeddedPrintAgent.start();
}

function setupAutoUpdater(feedUrl: string): void {
  if (!app.isPackaged) return;
  try {
    autoUpdater.setFeedURL({ provider: 'generic', url: feedUrl });
    autoUpdater.autoDownload = true;
    void autoUpdater.checkForUpdatesAndNotify();
  } catch (err) {
    Sentry.captureException(err);
  }
}

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

void app.whenReady().then(() => {
  const userDataDir = app.getPath('userData');
  const desktopConfig = loadDesktopConfig(userDataDir);

  if (desktopConfig.sentryDsn) {
    Sentry.init({
      dsn: desktopConfig.sentryDsn,
      release: `pooja-pos-desktop@${app.getVersion()}`,
    });
  }

  if (process.platform === 'win32' && app.isPackaged && desktopConfig.autoStart) {
    app.setLoginItemSettings({ openAtLogin: true });
  }

  registerIpcHandlers();
  createMainWindow();
  startEmbeddedPrintAgent();
  setupAutoUpdater(desktopConfig.updateFeedUrl);
});

app.on('window-all-closed', () => {
  embeddedPrintAgent?.stop('Application closing');
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

process.on('uncaughtException', (err) => {
  Sentry.captureException(err);
});
