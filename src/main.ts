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
import { createHash } from 'node:crypto'
import started from 'electron-squirrel-startup'
import {
  analyzePublish,
  planPublish,
  summarizePlan,
} from './helpers/publish-planner'
import { materializeDerivatives } from './helpers/publish-derivatives'
import { buildPublicCrate } from './helpers/public-crate'
import {
  exportStaticSite,
  STATIC_SITE_DIR_NAME,
} from './helpers/static-site-export'
import { pushStaticSite } from './helpers/static-site-push'
import { fileRangeResponse } from './helpers/file-range'
import {
  LOCAL_FILE_SCHEME,
  localFileUrlToFileUrl,
} from './helpers/local-file-url'
import { resolveFfmpegPath } from './helpers/ffmpeg-path'
import type { Crate } from './helpers/publication-view'
import {
  DEPICTION_IMAGE_EXTENSIONS,
  GENERATED_DEPICTIONS_FOLDER_NAME,
  hasAllowedDepictionExtension,
} from './config/depiction-config'
import {
  isVideoPreviewExtension,
  PREVIEWABLE_VIDEO_EXTENSIONS,
} from './config/previewable-file-types'
import { collectMetadataFiles } from './helpers/files-tab'
import { writeDepictionThumbnail } from './helpers/depiction-thumbnail'
import { isPathWithin } from './helpers/path-within'
import { ensureTopLevelCollection } from './helpers/root-dataset'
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
import ffmpeg from 'fluent-ffmpeg'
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

const resolvedFfmpegPath = resolveFfmpegPath({
  override: process.env.FFMPEG_PATH,
  isPackaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  projectRoot: process.cwd(),
  platform: process.platform,
  arch: process.arch,
})
if (resolvedFfmpegPath) {
  ffmpeg.setFfmpegPath(resolvedFfmpegPath)
} else {
  console.warn(
    'ffmpeg binary was not found; video depiction generation will be unavailable.',
  )
}

const VIDEO_PREVIEW_PROXY_EXTENSIONS = new Set(['mov', 'avi', 'mkv'])

function toCacheKey(filePath: string, mtimeMs: number): string {
  return createHash('sha1').update(`${filePath}:${mtimeMs}`).digest('hex')
}

contextMenu({
  showInspectElement: isDev,
})

// Holds the primary window so background events (e.g. auto-update status) can
// be forwarded to the renderer.
let mainWindow: BrowserWindow | null = null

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
  mainWindow?.webContents.send('update-status', status)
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
  mainWindow = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
    },
  })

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

// Base URL of the RO-Crate excel conversion service.
const RO_CRATE_API_BASE = 'https://ro-crate-excel-api.light.garden'

// Converts the archive into an RO-Crate via the external excel API. Every
// metadata.xlsx is uploaded with its archive-root-relative path as the part
// filename, which the server uses to rebase File @ids. The returned crate and
// warnings are written to the archive root. This is the convert step; hosting
// the result comes later but is presented to the user as part of "upload".
ipcMain.handle('upload-archive', async (_event, rootFolder: string) => {
  const metadataFiles = await collectMetadataFiles(rootFolder)
  if (metadataFiles.length === 0) {
    throw new Error('No metadata.xlsx files found in this archive.')
  }

  const form = new FormData()
  for (const xlsxPath of metadataFiles) {
    const relativePath = path
      .relative(rootFolder, xlsxPath)
      .split(path.sep)
      .join('/')
    const buffer = await fs.promises.readFile(xlsxPath)
    form.append('file', new Blob([buffer]), relativePath)
  }

  const response = await fetch(`${RO_CRATE_API_BASE}/convert?report=1`, {
    method: 'POST',
    body: form,
  })
  if (!response.ok) {
    const body = await response.text()
    throw new Error(`Convert failed (HTTP ${response.status}): ${body}`)
  }

  const { crate, warnings } = (await response.json()) as {
    crate: unknown
    warnings?: unknown[]
  }

  const cratePath = path.join(rootFolder, 'ro-crate-metadata.json')
  const warningsPath = path.join(rootFolder, 'ro-crate-warnings.json')
  await fs.promises.writeFile(cratePath, JSON.stringify(crate, null, 2))
  await fs.promises.writeFile(
    warningsPath,
    JSON.stringify(warnings ?? [], null, 2),
  )

  const graph = (crate as { '@graph'?: unknown[] })['@graph']
  const entityCount = Array.isArray(graph) ? graph.length : 0
  const warningCount = Array.isArray(warnings) ? warnings.length : 0

  return {
    fileCount: metadataFiles.length,
    entityCount,
    warningCount,
    cratePath,
    warningsPath,
  }
})

// Dry-run of a publish: reads the crate written by the convert step, then reports
// which images are new/changed/removed/unchanged, which non-images are metadata
// only, and which files could not be read. Writes nothing; drives the preview UI.
ipcMain.handle(
  'plan-publish',
  async (_event, rootFolder: string, archiveId: string) => {
    const cratePath = path.join(rootFolder, 'ro-crate-metadata.json')
    let raw: string
    try {
      raw = await fs.promises.readFile(cratePath, 'utf8')
    } catch {
      throw new Error(
        'No ro-crate-metadata.json found. Run upload first to generate the crate.',
      )
    }
    const crate = JSON.parse(raw) as Crate
    return planPublish({ crate, rootFolder, archiveId })
  },
)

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

// Branch and commit author are fixed (cosmetic only — Netlify attributes deploys
// to the token owner that pushes, not the commit author), so they aren't settings.
const STATIC_SITE_BRANCH = 'main'
const STATIC_SITE_AUTHOR_NAME = 'Archive Uploader'
const STATIC_SITE_AUTHOR_EMAIL = 'noreply@archive.local'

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

// Force-pushes the already-built <root>/.static-site/ tree to the configured
// deploy repo. Requires a repo URL and a saved PAT; Netlify rebuilds on push.
ipcMain.handle('push-static-site', async (_event, rootFolder: string) => {
  const repoUrl = String(settingsStore.get('staticSite.repoUrl', '') ?? '')
  const token = getStoredStaticToken()
  if (!repoUrl) {
    throw new Error(
      'No deploy repo URL set. Add one in Settings → Static site.',
    )
  }
  if (!token) {
    throw new Error('No deploy token saved. Add one in Settings → Static site.')
  }
  const buildHookUrl = String(
    settingsStore.get('staticSite.buildHookUrl', '') ?? '',
  )
  const outputDir = path.join(rootFolder, STATIC_SITE_DIR_NAME)
  return pushStaticSite({
    outputDir,
    repoUrl,
    branch: STATIC_SITE_BRANCH,
    token,
    authorName: STATIC_SITE_AUTHOR_NAME,
    authorEmail: STATIC_SITE_AUTHOR_EMAIL,
    buildHookUrl,
  })
})

// Builds the .publish/derivatives/ folder for the new/changed images in the plan
// — purely local, no upload. Reports what was written, any failures, and whether
// a deposit URL is configured so the UI can warn that nothing was uploaded.
ipcMain.handle(
  'build-publish-derivatives',
  async (_event, rootFolder: string, archiveId: string) => {
    const cratePath = path.join(rootFolder, 'ro-crate-metadata.json')
    let raw: string
    try {
      raw = await fs.promises.readFile(cratePath, 'utf8')
    } catch {
      throw new Error(
        'No ro-crate-metadata.json found. Run upload first to generate the crate.',
      )
    }
    const crate = JSON.parse(raw) as Crate
    const analysis = await analyzePublish({ crate, rootFolder, archiveId })
    const plan = summarizePlan(analysis, archiveId)
    const images = [...analysis.diff.added, ...analysis.diff.changed].map(
      (entry) => ({ path: entry.path, originalSha512: entry.sha512 }),
    )
    const { entries, failures } = await materializeDerivatives({
      rootFolder,
      images,
      onProgress: (current, total) =>
        mainWindow?.webContents.send('publish-progress', { current, total }),
    })
    // Published image set = freshly built derivatives plus unchanged ones carried
    // over from the prior manifest, so the public crate links every live image.
    const unchanged = analysis.diff.unchanged
      .map((entry) => analysis.prior[entry.path])
      .filter((entry): entry is NonNullable<typeof entry> => Boolean(entry))
    const derivatives = [...entries, ...unchanged]

    const depositBaseUrl = String(
      settingsStore.get('publish.depositBaseUrl', '') ?? '',
    )
    const publicCrate = buildPublicCrate({
      view: analysis.hashedView,
      derivatives,
      depositBaseUrl,
    })
    const publicCratePath = path.join(
      rootFolder,
      '.publish',
      'ro-crate-metadata.json',
    )
    await fs.promises.mkdir(path.dirname(publicCratePath), { recursive: true })
    await fs.promises.writeFile(
      publicCratePath,
      JSON.stringify(publicCrate, null, 2) + '\n',
    )

    return {
      plan,
      derivativesWritten: entries.length,
      failures,
      derivativesDir: path.join(rootFolder, '.publish', 'derivatives'),
      publicCratePath,
      hasDepositUrl: depositBaseUrl !== '',
    }
  },
)

// Builds the self-contained Bowerbird static site under <root>/.static-site/ from
// the current crate on disk — wipes and rebuilds every run, no .publish/ reliance.
ipcMain.handle('build-static-site', async (_event, rootFolder: string) => {
  const cratePath = path.join(rootFolder, 'ro-crate-metadata.json')
  let raw: string
  try {
    raw = await fs.promises.readFile(cratePath, 'utf8')
  } catch {
    throw new Error(
      'No ro-crate-metadata.json found. Run upload first to generate the crate.',
    )
  }
  const crate = JSON.parse(raw) as Crate
  const root = (crate['@graph'] ?? []).find((node) => node['@id'] === './')
  const rootName =
    typeof root?.['name'] === 'string' ? (root['name'] as string) : ''
  const rootIdentifier =
    typeof root?.['identifier'] === 'string'
      ? (root['identifier'] as string)
      : ''
  const collectionId = rootName || rootIdentifier || path.basename(rootFolder)
  return exportStaticSite({
    crate,
    rootFolder,
    collectionId,
    onProgress: (current, total) =>
      mainWindow?.webContents.send('publish-progress', { current, total }),
  })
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

ipcMain.handle('get-video-preview-path', async (_event, filePath: string) => {
  if (!resolvedFfmpegPath) {
    return { previewPath: filePath, isProxy: false }
  }

  const absolutePath = path.resolve(String(filePath ?? '').trim())
  if (!absolutePath) {
    throw new Error('Video path is required.')
  }

  let videoStat: fs.Stats
  try {
    videoStat = await fs.promises.stat(absolutePath)
  } catch {
    throw new Error('Video file was not found.')
  }

  if (!videoStat.isFile()) {
    throw new Error('Video path must point to a file.')
  }

  const extension = path.extname(absolutePath).slice(1).toLowerCase()
  if (!isVideoPreviewExtension(extension)) {
    return { previewPath: absolutePath, isProxy: false }
  }

  if (!VIDEO_PREVIEW_PROXY_EXTENSIONS.has(extension)) {
    return { previewPath: absolutePath, isProxy: false }
  }

  const cacheDir = path.join(app.getPath('userData'), 'video-preview-cache-v2')
  await fs.promises.mkdir(cacheDir, { recursive: true })

  const cacheKey = toCacheKey(absolutePath, videoStat.mtimeMs)
  const outputPath = path.join(cacheDir, `${cacheKey}.mp4`)

  try {
    const cachedStat = await fs.promises.stat(outputPath)
    if (cachedStat.isFile()) {
      return { previewPath: outputPath, isProxy: true }
    }
  } catch {
    // Cache miss; continue to generate.
  }

  await new Promise<void>((resolve, reject) => {
    ffmpeg(absolutePath)
      .outputOptions([
        '-movflags +faststart',
        '-pix_fmt yuv420p',
        '-c:v libx264',
        '-preset veryfast',
        '-crf 28',
        '-c:a aac',
      ])
      .output(outputPath)
      .on('end', () => resolve())
      .on('error', (error) => reject(error))
      .run()
  })

  return { previewPath: outputPath, isProxy: true }
})

ipcMain.handle(
  'generate-video-depiction',
  async (_event, archiveFolderPath: string, videoRelativePath: string) => {
    if (!resolvedFfmpegPath) {
      throw new Error(
        'Video depiction generation is unavailable (ffmpeg missing).',
      )
    }

    const archiveFolderAbsolute = path.resolve(archiveFolderPath)
    const normalizedRelativePath = String(videoRelativePath ?? '').trim()
    if (!normalizedRelativePath) {
      throw new Error('Video path is required.')
    }

    const videoAbsolutePath = path.resolve(
      archiveFolderAbsolute,
      normalizedRelativePath,
    )
    if (!isPathWithin(archiveFolderAbsolute, videoAbsolutePath)) {
      throw new Error('Video file must be inside the archive folder.')
    }

    const extension = path.extname(videoAbsolutePath).slice(1).toLowerCase()
    if (!isVideoPreviewExtension(extension)) {
      throw new Error(
        `Unsupported video extension. Supported: ${Array.from(PREVIEWABLE_VIDEO_EXTENSIONS).join(', ')}`,
      )
    }

    let videoStat: fs.Stats
    try {
      videoStat = await fs.promises.stat(videoAbsolutePath)
    } catch {
      throw new Error('Video file was not found.')
    }
    if (!videoStat.isFile()) {
      throw new Error('Video path must point to a file.')
    }

    const depictionsFolderAbsolute = path.join(
      archiveFolderAbsolute,
      GENERATED_DEPICTIONS_FOLDER_NAME,
    )
    await fs.promises.mkdir(depictionsFolderAbsolute, { recursive: true })

    const parsed = path.parse(normalizedRelativePath)
    const stem =
      parsed.name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'video'

    let fileName = `${stem}-depiction.jpg`
    let outputRelativePath = path.posix.join(
      GENERATED_DEPICTIONS_FOLDER_NAME,
      fileName,
    )
    let outputAbsolutePath = path.join(
      archiveFolderAbsolute,
      outputRelativePath,
    )

    let counter = 1
    while (true) {
      try {
        await fs.promises.access(outputAbsolutePath)
        fileName = `${stem}-depiction-${counter}.jpg`
        outputRelativePath = path.posix.join(
          GENERATED_DEPICTIONS_FOLDER_NAME,
          fileName,
        )
        outputAbsolutePath = path.join(
          archiveFolderAbsolute,
          outputRelativePath,
        )
        counter += 1
      } catch {
        break
      }
    }

    const saveFrameAt = (seconds: number) =>
      new Promise<void>((resolve, reject) => {
        ffmpeg(videoAbsolutePath)
          .seekInput(seconds)
          .outputOptions(['-frames:v 1', '-q:v 2'])
          .output(outputAbsolutePath)
          .on('end', () => resolve())
          .on('error', (error) => reject(error))
          .run()
      })

    // Skip the first second, which is often black. A video shorter than that has
    // no frame there: ffmpeg either fails or finishes without writing a file, so
    // use the first frame instead.
    await saveFrameAt(1).catch((): void => undefined)
    if (!fs.existsSync(outputAbsolutePath)) await saveFrameAt(0)
    if (!fs.existsSync(outputAbsolutePath)) {
      throw new Error('No image could be taken from this video.')
    }

    await writeDepictionThumbnail(archiveFolderAbsolute, outputRelativePath)

    return {
      depictionPath: outputRelativePath.replace(/\\/g, '/'),
    }
  },
)

ipcMain.handle(
  'validate-depiction-path',
  async (_event, archiveFolderPath: string, depictionPath: string) => {
    const trimmed = String(depictionPath ?? '').trim()
    if (!trimmed) {
      return { ok: true, normalizedPath: '' }
    }

    const archiveFolderAbsolute = path.resolve(archiveFolderPath)
    const candidateAbsolute = path.resolve(archiveFolderAbsolute, trimmed)

    if (!isPathWithin(archiveFolderAbsolute, candidateAbsolute)) {
      return {
        ok: false,
        error: 'Depiction image must be inside the archive folder.',
      }
    }

    if (!hasAllowedDepictionExtension(candidateAbsolute)) {
      return {
        ok: false,
        error: 'Depiction file must be one of: jpg, jpeg, png, gif, webp.',
      }
    }

    try {
      const stat = await fs.promises.stat(candidateAbsolute)
      if (!stat.isFile()) {
        return { ok: false, error: 'Depiction path must point to a file.' }
      }
    } catch {
      return { ok: false, error: 'Depiction file was not found.' }
    }

    return {
      ok: true,
      normalizedPath: path
        .relative(archiveFolderAbsolute, candidateAbsolute)
        .split(path.sep)
        .join('/'),
    }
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
