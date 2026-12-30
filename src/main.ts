import {
  app,
  autoUpdater,
  BrowserWindow,
  dialog,
  ipcMain,
  net,
  protocol,
  shell,
} from 'electron'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import started from 'electron-squirrel-startup'
import { fileRangeResponse } from './helpers/file-range'
import {
  LOCAL_FILE_SCHEME,
  localFileUrlToFileUrl,
} from './helpers/local-file-url'
import {
  DEPICTION_IMAGE_EXTENSIONS,
  hasAllowedDepictionExtension,
} from './config/depiction-config'
import { isPathWithin } from './helpers/path-within'
import { ensureTopLevelCollection } from './helpers/root-dataset'
import { sendToMainWindow, setMainWindow } from './ipc/window'
import { registerPublishingHandlers } from './ipc/publishing'
import { registerMediaHandlers } from './ipc/media'
import { registerSheetHandlers } from './ipc/sheets'
import {
  getStoredPublishToken,
  getStoredStaticToken,
  setStoredPublishToken,
  setStoredStaticToken,
  settingsStore,
  store,
} from './ipc/store'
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

// Injected at build time by Vite (see vite.main.config.ts) so the token ships
// with the packaged app, where no .env is available at runtime.
declare const __MAPBOX_ACCESS_TOKEN__: string

function resolveMapboxToken(): string | null {
  const candidates = [
    process.env.MAPBOX_ACCESS_TOKEN,
    process.env.VITE_MAPBOX_ACCESS_TOKEN,
    process.env.MAPBOX_TOKEN,
    typeof __MAPBOX_ACCESS_TOKEN__ !== 'undefined'
      ? __MAPBOX_ACCESS_TOKEN__
      : '',
  ]

  for (const candidate of candidates) {
    const token = String(candidate ?? '').trim()
    if (token) return token
  }

  return null
}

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
registerMediaHandlers()
registerPublishingHandlers()

ipcMain.handle('list-folder', async (_event, folderPath: string) => {
  const dirents = await fs.promises.readdir(folderPath, {
    withFileTypes: true,
  })
  const entries = dirents
    .filter((d) => !d.name.startsWith('.') && !d.name.startsWith('~$'))
    .map((d) => {
      const isDirectory = d.isDirectory()
      const ext = isDirectory ? '' : path.extname(d.name).slice(1).toLowerCase()
      return { name: d.name, isDirectory, ext }
    })
  entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1
    return a.name.localeCompare(b.name)
  })
  return entries
})

ipcMain.handle('get-file-info', async (_event, filePath: string) => {
  const stat = await fs.promises.stat(filePath)
  return {
    size: stat.size,
    birthtime: stat.birthtime.toISOString(),
    mtime: stat.mtime.toISOString(),
    isDirectory: stat.isDirectory(),
  }
})

ipcMain.handle('get-mapbox-token', async () => {
  return resolveMapboxToken()
})

// Publish settings: deposit URL + archiveId are stored plainly; the bearer token
// is handled separately and never returned to the renderer (only `hasToken`).
ipcMain.handle('get-publish-settings', async () => {
  return {
    depositBaseUrl: String(
      settingsStore.get('publish.depositBaseUrl', '') ?? '',
    ),
    archiveId: String(settingsStore.get('publish.archiveId', '') ?? ''),
    hasToken: getStoredPublishToken() !== '',
  }
})

ipcMain.handle(
  'set-publish-settings',
  async (_event, settings: { depositBaseUrl: string; archiveId: string }) => {
    settingsStore.set('publish.depositBaseUrl', settings.depositBaseUrl.trim())
    settingsStore.set('publish.archiveId', settings.archiveId.trim())
    return {
      depositBaseUrl: settings.depositBaseUrl.trim(),
      archiveId: settings.archiveId.trim(),
      hasToken: getStoredPublishToken() !== '',
    }
  },
)

ipcMain.handle('set-publish-token', async (_event, token: string) => {
  setStoredPublishToken(token)
  return { hasToken: getStoredPublishToken() !== '' }
})

// Static-site (Netlify) deploy settings: repo URL and build hook are stored
// plainly; the deploy PAT is handled separately and never returned to the
// renderer (only `hasToken`).
ipcMain.handle('get-static-site-settings', async () => {
  return {
    repoUrl: String(settingsStore.get('staticSite.repoUrl', '') ?? ''),
    buildHookUrl: String(
      settingsStore.get('staticSite.buildHookUrl', '') ?? '',
    ),
    hasToken: getStoredStaticToken() !== '',
  }
})

ipcMain.handle(
  'set-static-site-settings',
  async (
    _event,
    settings: {
      repoUrl: string
      buildHookUrl: string
    },
  ) => {
    const repoUrl = settings.repoUrl.trim()
    const buildHookUrl = settings.buildHookUrl.trim()
    settingsStore.set('staticSite.repoUrl', repoUrl)
    settingsStore.set('staticSite.buildHookUrl', buildHookUrl)
    return {
      repoUrl,
      buildHookUrl,
      hasToken: getStoredStaticToken() !== '',
    }
  },
)

ipcMain.handle('set-static-site-token', async (_event, token: string) => {
  setStoredStaticToken(token)
  return { hasToken: getStoredStaticToken() !== '' }
})

ipcMain.handle('get-root-folder', async () => {
  const rootFolder = store.get('rootFolder', null) as string | null
  // Guarantee a top-level collection for archives whose root was set in a
  // previous session (set/choose-root-folder only fire on active selection).
  if (rootFolder) {
    await ensureTopLevelCollection(rootFolder)
  }
  return rootFolder
})

ipcMain.handle('choose-root-folder', async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  win.focus()
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openDirectory'],
    title: 'Choose root folder',
  })
  if (canceled || filePaths.length === 0) return null
  store.set('rootFolder', filePaths[0])
  await ensureTopLevelCollection(filePaths[0])
  return filePaths[0]
})

ipcMain.handle('set-root-folder', async (_, folderPath: string) => {
  store.set('rootFolder', folderPath)
  await ensureTopLevelCollection(folderPath)
  return folderPath
})

ipcMain.handle('get-saved-folders', () => {
  return store.get('savedFolders', [])
})

ipcMain.handle('save-folder', (_, name: string, folderPath: string) => {
  const saved = store.get('savedFolders', []) as Array<{
    name: string
    path: string
  }>
  const idx = saved.findIndex((f) => f.path === folderPath)
  if (idx >= 0) {
    saved[idx] = { name, path: folderPath }
  } else {
    saved.push({ name, path: folderPath })
  }
  store.set('savedFolders', saved)
  return saved
})

ipcMain.handle('remove-saved-folder', (_, folderPath: string) => {
  const saved = store.get('savedFolders', []) as Array<{
    name: string
    path: string
  }>
  const filtered = saved.filter((f) => f.path !== folderPath)
  store.set('savedFolders', filtered)
  return filtered
})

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

ipcMain.handle(
  'pick-depiction-file',
  async (event, archiveFolderPath: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    win.focus()
    const archiveFolderAbsolute = path.resolve(archiveFolderPath)
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      defaultPath: archiveFolderAbsolute,
      title: 'Choose depiction image',
      filters: [
        {
          name: 'Images',
          extensions: [...DEPICTION_IMAGE_EXTENSIONS],
        },
      ],
    })
    if (canceled || filePaths.length === 0) return null

    const selectedAbsolute = path.resolve(filePaths[0])
    if (!isPathWithin(archiveFolderAbsolute, selectedAbsolute)) {
      throw new Error('Depiction image must be inside the archive folder.')
    }
    if (!hasAllowedDepictionExtension(selectedAbsolute)) {
      throw new Error('Depiction file must be an image.')
    }

    return path
      .relative(archiveFolderAbsolute, selectedAbsolute)
      .split(path.sep)
      .join('/')
  },
)

ipcMain.handle('pick-files', async (event, archiveFolderPath: string) => {
  const win = BrowserWindow.fromWebContents(event.sender)
  win.focus()
  const archiveFolderAbsolute = path.resolve(archiveFolderPath)
  const { canceled, filePaths } = await dialog.showOpenDialog(win, {
    properties: ['openFile', 'multiSelections'],
    defaultPath: archiveFolderAbsolute,
    title: 'Choose files to bulk add',
  })
  if (canceled || filePaths.length === 0) return null

  const relativePaths = filePaths.map((filePath) => {
    const selectedAbsolute = path.resolve(filePath)
    if (!isPathWithin(archiveFolderAbsolute, selectedAbsolute)) {
      throw new Error('All selected files must be inside the archive folder.')
    }
    return path
      .relative(archiveFolderAbsolute, selectedAbsolute)
      .split(path.sep)
      .join('/')
  })

  return relativePaths
})

ipcMain.handle(
  'pick-license-file',
  async (event, archiveFolderPath: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    win.focus()
    const archiveFolderAbsolute = path.resolve(archiveFolderPath)
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openFile'],
      defaultPath: archiveFolderAbsolute,
      title: 'Choose license file',
    })
    if (canceled || filePaths.length === 0) return null

    const selectedAbsolute = path.resolve(filePaths[0])
    // Copied license files live in a subfolder of the Licenses crate. It is
    // deliberately NOT named "Licenses" (that's the parent) to avoid a
    // confusing Licenses/Licenses nesting. Spelt "License" (US) to match LDaCA.
    const licenseFolderName = 'License files'
    const licenseFolderAbsolute = path.join(
      archiveFolderAbsolute,
      licenseFolderName,
    )
    await fs.promises.mkdir(licenseFolderAbsolute, { recursive: true })

    // Choose a collision-safe destination filename inside the License files folder.
    const originalName = path.basename(selectedAbsolute)
    const ext = path.extname(originalName)
    const stem = path.basename(originalName, ext)
    let destName = originalName
    let counter = 1
    while (fs.existsSync(path.join(licenseFolderAbsolute, destName))) {
      const candidateAbsolute = path.join(licenseFolderAbsolute, destName)
      // If the existing file is the very one selected, reuse it as-is.
      if (path.resolve(candidateAbsolute) === selectedAbsolute) break
      destName = `${stem}-${counter}${ext}`
      counter += 1
    }

    const destAbsolute = path.join(licenseFolderAbsolute, destName)
    if (path.resolve(destAbsolute) !== selectedAbsolute) {
      await fs.promises.copyFile(selectedAbsolute, destAbsolute)
    }

    return path
      .relative(archiveFolderAbsolute, destAbsolute)
      .split(path.sep)
      .join('/')
  },
)

ipcMain.handle(
  'scan-folder-for-new-files',
  async (event, archiveFolderPath: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    win.focus()
    const archiveFolderAbsolute = path.resolve(archiveFolderPath)
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openDirectory'],
      defaultPath: archiveFolderAbsolute,
      title: 'Choose folder to scan for new files',
    })
    if (canceled || filePaths.length === 0) return null

    const scanFolderAbsolute = path.resolve(filePaths[0])
    // The scanned folder may be the archive folder itself or any folder nested
    // within it, but not somewhere higher up or elsewhere in the tree.
    if (
      scanFolderAbsolute !== archiveFolderAbsolute &&
      !isPathWithin(archiveFolderAbsolute, scanFolderAbsolute)
    ) {
      throw new Error('The scanned folder must be inside the archive folder.')
    }

    const entries = await fs.promises.readdir(scanFolderAbsolute, {
      withFileTypes: true,
    })

    const relativePaths = entries
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      // Skip hidden/system files and spreadsheets (e.g. metadata.xlsx).
      .filter((name) => !name.startsWith('.'))
      .filter((name) => !name.toLowerCase().endsWith('.xlsx'))
      .map((name) =>
        path
          .relative(archiveFolderAbsolute, path.join(scanFolderAbsolute, name))
          .split(path.sep)
          .join('/'),
      )

    return relativePaths
  },
)

ipcMain.handle(
  'pick-linked-files',
  async (event, archiveFolderPath: string) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    win.focus()
    const archiveFolderAbsolute = path.resolve(archiveFolderPath)
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      defaultPath: archiveFolderAbsolute,
      title: 'Choose files for this item',
    })
    if (canceled || filePaths.length === 0) return null

    const relativePaths = filePaths.map((filePath) => {
      const selectedAbsolute = path.resolve(filePath)
      if (!isPathWithin(archiveFolderAbsolute, selectedAbsolute)) {
        throw new Error('All selected files must be inside the archive folder.')
      }
      return path
        .relative(archiveFolderAbsolute, selectedAbsolute)
        .split(path.sep)
        .join('/')
    })

    return relativePaths
  },
)

ipcMain.handle('open-file', async (_event, filePath: string) => {
  return shell.openPath(filePath)
})

ipcMain.handle('show-in-finder', (_event, filePath: string) => {
  shell.showItemInFolder(filePath)
})

ipcMain.handle('delete-file', async (_event, filePath: string) => {
  await fs.promises.unlink(filePath)
})
