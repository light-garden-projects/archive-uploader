import { BrowserWindow, dialog, ipcMain, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import {
  DEPICTION_IMAGE_EXTENSIONS,
  hasAllowedDepictionExtension,
} from '../config/depiction-config'
import { isPathWithin } from '../helpers/path-within'

export function registerFileHandlers(): void {
  ipcMain.handle('list-folder', async (_event, folderPath: string) => {
    const dirents = await fs.promises.readdir(folderPath, {
      withFileTypes: true,
    })
    const entries = dirents
      .filter((d) => !d.name.startsWith('.') && !d.name.startsWith('~$'))
      .map((d) => {
        const isDirectory = d.isDirectory()
        const ext = isDirectory
          ? ''
          : path.extname(d.name).slice(1).toLowerCase()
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

  ipcMain.handle('open-file', async (_event, filePath: string) => {
    return shell.openPath(filePath)
  })

  ipcMain.handle('show-in-finder', (_event, filePath: string) => {
    shell.showItemInFolder(filePath)
  })

  ipcMain.handle('delete-file', async (_event, filePath: string) => {
    await fs.promises.unlink(filePath)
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
            .relative(
              archiveFolderAbsolute,
              path.join(scanFolderAbsolute, name),
            )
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
          throw new Error(
            'All selected files must be inside the archive folder.',
          )
        }
        return path
          .relative(archiveFolderAbsolute, selectedAbsolute)
          .split(path.sep)
          .join('/')
      })

      return relativePaths
    },
  )
}
