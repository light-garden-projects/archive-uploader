import {
  app,
  autoUpdater,
  BrowserWindow,
  ipcMain,
  net,
  protocol,
} from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import started from 'electron-squirrel-startup'
import { fileRangeResponse } from './helpers/file-range'
import {
  LOCAL_FILE_SCHEME,
  localFileUrlToFileUrl,
} from './helpers/local-file-url'
import { sendToMainWindow, setMainWindow } from './ipc/window'
import { registerPublishingHandlers } from './ipc/publishing'
import { registerMediaHandlers } from './ipc/media'
import { registerFileHandlers } from './ipc/files'
import { registerSettingsHandlers } from './ipc/settings'
import { registerSheetHandlers } from './ipc/sheets'
import { updateElectronApp } from 'update-electron-app'
import contextMenu from 'electron-context-menu'
import dotenv from 'dotenv'

// Must be called before app is ready
protocol.registerSchemesAsPrivileged([
  {
    scheme: LOCAL_FILE_SCHEME,
    // `stream`: without it, media that has an audio track fails to play.
    // `standard`: without it, media loaded in more than one part fails.
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
    },
  },
])

// Load local env files in development so runtime-only keys (e.g. MAPBOX_ACCESS_TOKEN)
// are available to the Electron main process.
dotenv.config({ path: path.join(process.cwd(), '.env') })
dotenv.config({ path: path.join(process.cwd(), '.env.local') })

const isDev = !app.isPackaged

contextMenu({
  showInspectElement: isDev,
})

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

// Handle creating/removing shortcuts on Windows when installing/uninstalling.
if (started) {
  app.quit()
}

const createWindow = () => {
  // Create the browser window.
  const mainWindow = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  })

  setMainWindow(mainWindow)

  // and load the index.html of the app.
  if (MAIN_WINDOW_VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(MAIN_WINDOW_VITE_DEV_SERVER_URL)
  } else {
    mainWindow.loadFile(
      path.join(__dirname, `../renderer/${MAIN_WINDOW_VITE_NAME}/index.html`),
    )
  }
}

// This method will be called when Electron has finished
// initialization and is ready to create browser windows.
// Some APIs can only be used after this event occurs.
app.on('ready', () => {
  protocol.handle(LOCAL_FILE_SCHEME, (request) => {
    const fileUrl = localFileUrlToFileUrl(request.url)
    const range = request.headers.get('range')
    return range
      ? fileRangeResponse(fileURLToPath(fileUrl), range)
      : net.fetch(fileUrl)
  })
  if (process.platform === 'darwin' && isDev) {
    app.dock!.setIcon(path.join(process.cwd(), 'src/icons/logo.png'))
  }
  createWindow()
})

// Quit when all windows are closed, except on macOS. There, it's common
// for applications and their menu bar to stay active until the user quits
// explicitly with Cmd + Q.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  // On OS X it's common to re-create a window in the app when the
  // dock icon is clicked and there are no other windows open.
  if (BrowserWindow.getAllWindows().length === 0) {
    createWindow()
  }
})

// ── IPC handlers ─────────────────────────────────────────────────────────────

registerSheetHandlers()
registerSettingsHandlers()
registerFileHandlers()
registerMediaHandlers()
registerPublishingHandlers()

ipcMain.handle('reload-app', (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  if (win) win.webContents.reload()
})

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
        error instanceof Error ? error.message : 'Could not check for updates.',
    }
  }
})

ipcMain.handle('quit-and-install-update', () => {
  if (isDev) return
  autoUpdater.quitAndInstall()
})
