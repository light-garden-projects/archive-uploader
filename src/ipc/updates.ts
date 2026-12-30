import { app, autoUpdater, ipcMain } from 'electron'
import { updateElectronApp } from 'update-electron-app'
import { sendToMainWindow } from './window'

const isDev = !app.isPackaged

type UpdateStatus = {
  state:
    | 'checking'
    | 'available'
    | 'not-available'
    | 'downloaded'
    | 'error'
    | 'unsupported'
  message?: string
}

function sendUpdateStatus(status: UpdateStatus) {
  sendToMainWindow('update-status', status)
}

export function registerUpdateHandlers(): void {
  // Auto-update from GitHub Releases (only in production)
  if (!isDev) {
    updateElectronApp({ repo: 'light-garden-projects/archive-uploader' })

    autoUpdater.on('checking-for-update', () => {
      sendUpdateStatus({ state: 'checking' })
    })
    autoUpdater.on('update-available', () => {
      sendUpdateStatus({ state: 'available' })
    })
    autoUpdater.on('update-not-available', () => {
      sendUpdateStatus({ state: 'not-available' })
    })
    autoUpdater.on('update-downloaded', () => {
      sendUpdateStatus({ state: 'downloaded' })
    })
    autoUpdater.on('error', (error) => {
      sendUpdateStatus({
        state: 'error',
        message: error?.message ?? 'Update error',
      })
    })
  }

  ipcMain.handle('check-for-updates', () => {
    if (isDev) {
      return {
        state: 'unsupported',
        message: 'Updates are only available in the installed app.',
      }
    }
    try {
      autoUpdater.checkForUpdates()
      return { state: 'checking' }
    } catch (error) {
      return {
        state: 'error',
        message:
          error instanceof Error
            ? error.message
            : 'Could not check for updates.',
      }
    }
  })

  ipcMain.handle('quit-and-install-update', () => {
    if (isDev) return
    autoUpdater.quitAndInstall()
  })
}
