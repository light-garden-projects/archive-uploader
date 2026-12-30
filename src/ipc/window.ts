import type { BrowserWindow } from 'electron'

// Holds the primary window so background events (e.g. auto-update status) can
// be forwarded to the renderer.
let mainWindow: BrowserWindow | null = null

export function setMainWindow(window: BrowserWindow): void {
  mainWindow = window
}

export function sendToMainWindow(channel: string, payload: unknown): void {
  mainWindow?.webContents.send(channel, payload)
}
