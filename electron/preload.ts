// Electron Preload Bridge (Context-Isolated, Zero Secret Exposure)
// Exposes only safe runtime platform metadata to the renderer process.

export interface DesktopBridgeAPI {
  platform: string;
  isDesktopApp: boolean;
  appName: string;
}

export const desktopBridgeSpec: DesktopBridgeAPI = {
  platform: typeof process !== 'undefined' ? process.platform : 'win32',
  isDesktopApp: true,
  appName: 'ASRAFUL DELTARIVER',
};
