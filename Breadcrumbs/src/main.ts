import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { rmSync } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import started from 'electron-squirrel-startup';
import {
  getReportFileExtension,
  openReportFileChannel,
  REPORT_FILE_EXTENSIONS,
  REPORT_FILE_MAX_MB,
} from './utils/reportFiles';

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) {
  app.quit();
}

const rendererUrl = new URL(
  MAIN_WINDOW_VITE_DEV_SERVER_URL ||
    pathToFileURL(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    ).href,
);
const temporaryReports = new Set<string>();

ipcMain.handle(
  openReportFileChannel,
  async (event, filename: unknown, bytes: unknown) => {
    const frame = event.senderFrame;
    const senderUrl = frame ? URL.parse(frame.url) : null;
    if (
      frame !== event.sender.mainFrame ||
      !senderUrl ||
      senderUrl.protocol !== rendererUrl.protocol ||
      senderUrl.host !== rendererUrl.host ||
      senderUrl.pathname !== rendererUrl.pathname
    ) {
      throw new Error('Untrusted attachment request.');
    }

    const extension =
      typeof filename === 'string' ? getReportFileExtension(filename) : '';
    if (
      typeof filename !== 'string' ||
      !REPORT_FILE_EXTENSIONS.includes(extension) ||
      !(bytes instanceof ArrayBuffer) ||
      bytes.byteLength > REPORT_FILE_MAX_MB * 1024 * 1024
    ) {
      throw new Error('Unsupported report attachment.');
    }

    const title = path.win32
      .parse(filename)
      .name.replace(/[^\p{L}\p{N} ._()-]/gu, '_')
      .slice(0, 48)
      .trim();
    const folder = await mkdtemp(
      path.join(app.getPath('temp'), 'breadcrumbs-report-'),
    );
    temporaryReports.add(folder);
    const reportPath = path.join(
      folder,
      `Report - ${title || 'attachment'}.${extension}`,
    );
    let opened = false;
    try {
      await writeFile(reportPath, new Uint8Array(bytes), {
        flag: 'wx',
        mode: 0o600,
      });
      const error = await shell.openPath(reportPath);
      opened = !error;
      if (error)
        console.error(
          'Default application could not open the report file:',
          error,
        );
      return opened;
    } finally {
      if (!opened) {
        try {
          await rm(folder, { recursive: true, force: true });
          temporaryReports.delete(folder);
        } catch {
          // Retry cleanup when Breadcrumbs quits.
        }
      }
    }
  },
);

app.on('will-quit', () => {
  for (const folder of temporaryReports) {
    try {
      rmSync(folder, { recursive: true, force: true });
    } catch {
      // A desktop application may still have the temporary copy open.
    }
  }
});

const createWindow = () => {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });

  mainWindow.loadURL(rendererUrl.href);

  // Open the DevTools.
  mainWindow.webContents.openDevTools();
};

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.whenReady().then(() => {
  createWindow();

  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

// In this file you can include the rest of your app's specific main process
// code. You can also put them in separate files and import them here.
