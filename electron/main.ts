import path from 'path';
import { fileURLToPath } from 'url';

// Electron Desktop Main Process Scaffold (Windows x64 / Cross-platform)
// Activated in desktop packaging builds; isolated from web runtime imports.

interface ElectronWindowOptions {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
  backgroundColor: string;
  title: string;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DESKTOP_WINDOW_SPEC: ElectronWindowOptions = {
  width: 1440,
  height: 900,
  minWidth: 1024,
  minHeight: 700,
  backgroundColor: '#090d14',
  title: 'ASRAFUL DELTARIVER — Order-Flow Workstation',
};

export async function startElectronShell(): Promise<void> {
  // Dynamic import keeps Electron optional during web-only Vite builds
  const electronModuleName = 'electron';
  const electron = await import(/* @vite-ignore */ electronModuleName);
  const { app, BrowserWindow } = electron;

  await app.whenReady();

  const mainWindow = new BrowserWindow({
    ...DESKTOP_WINDOW_SPEC,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  const devUrl = process.env.ELECTRON_START_URL || 'http://127.0.0.1:3000';
  if (process.env.NODE_ENV === 'production') {
    await mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  } else {
    await mainWindow.loadURL(devUrl);
  }
}
