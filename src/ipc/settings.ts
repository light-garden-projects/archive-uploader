import { BrowserWindow, dialog, ipcMain } from 'electron'
import { ensureTopLevelCollection } from '../helpers/root-dataset'
import {
  getStoredPublishToken,
  getStoredStaticToken,
  setStoredPublishToken,
  setStoredStaticToken,
  settingsStore,
  store,
} from './store'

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

export function registerSettingsHandlers(): void {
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
      settingsStore.set(
        'publish.depositBaseUrl',
        settings.depositBaseUrl.trim(),
      )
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
}
