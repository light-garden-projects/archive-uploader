import { ipcMain } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import {
  collectMetadataFiles,
  ensureFilesTab,
  getDerivedFileRows,
  reconcileFilesTab,
} from '../helpers/files-tab'
import { newArcpIdentifier } from '../helpers/identifiers'
import {
  ensureTopLevelCollection,
  setRootDatasetValue,
  updateRootDataset,
} from '../helpers/root-dataset'
import {
  addSheetRow,
  checkWorkbooksUnlocked,
  deleteSheetRows,
  readSheet,
  readWorkbook,
  updateSheetRow,
  writeWorkbook,
} from '../helpers/sheet-rows'
import { buildWorkbook } from '../helpers/workbook-builder'
import { spreadsheets, type SpreadsheetType } from '../types/types'
import { store } from './store'

// Folder names reserved for archive-wide entity vocabularies, so they are never
// treated as content collections.
function reservedFolderNames(): Set<string> {
  const names = new Set<string>()
  for (const schema of Object.values(spreadsheets)) {
    if (schema.folderName) names.add(schema.folderName)
  }
  names.add('Tags')
  return names
}

// True when folderPath is a content collection under the archive root (not the
// root itself and not an entity-vocabulary folder). Folder depth is irrelevant:
// every such collection is a direct child of the root, keeping membership flat.
function isChildCollectionFolder(
  folderPath: string,
  rootFolder: string,
): boolean {
  const resolvedRoot = path.resolve(rootFolder)
  const resolved = path.resolve(folderPath)
  if (resolved === resolvedRoot) return false
  const relative = path.relative(resolvedRoot, resolved)
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    return false
  }
  const topSegment = relative.split(path.sep)[0]
  return !reservedFolderNames().has(topSegment)
}

// Creates a folder for a shared list (people, places, …) with an empty workbook.
async function createEntityFolder(
  rootFolder: string,
  type: SpreadsheetType,
): Promise<{ path: string }> {
  const schema = spreadsheets[type]
  const folderPath = path.join(rootFolder, schema.folderName)
  const mainIdentifier = await ensureTopLevelCollection(rootFolder)
  await fs.promises.mkdir(folderPath, { recursive: true })
  const workbook = buildWorkbook(type, {
    name: schema.folderName,
    description: '',
    identifier: newArcpIdentifier(),
  })
  const xlsxPath = path.join(folderPath, 'metadata.xlsx')
  await writeWorkbook(xlsxPath, workbook)
  // Without this link, the converter can take the list for the main collection.
  await setRootDatasetValue(xlsxPath, 'isRef_pcdm:memberOf', mainIdentifier)
  return { path: folderPath }
}

export function registerSheetHandlers(): void {
  ipcMain.handle('read-sheet', (_event, xlsxPath: string, sheetName: string) =>
    readSheet(xlsxPath, sheetName),
  )

  ipcMain.handle('get-sheet-names', async (_event, xlsxPath: string) => {
    return (await readWorkbook(xlsxPath)).SheetNames
  })

  ipcMain.handle(
    'add-sheet-row',
    (
      _event,
      xlsxPath: string,
      sheetName: string,
      values: Record<string, string>,
    ) => addSheetRow(xlsxPath, sheetName, values),
  )

  ipcMain.handle(
    'update-sheet-row',
    (
      _event,
      xlsxPath: string,
      sheetName: string,
      rowIndex: number,
      updatedValues: Record<string, string>,
    ) => updateSheetRow(xlsxPath, sheetName, rowIndex, updatedValues),
  )

  ipcMain.handle(
    'delete-sheet-rows',
    (_event, xlsxPath: string, sheetName: string, rowIndices: number[]) =>
      deleteSheetRows(xlsxPath, sheetName, rowIndices),
  )

  ipcMain.handle(
    'update-root-dataset',
    (_event, xlsxPath: string, updates: Record<string, string>) =>
      updateRootDataset(xlsxPath, updates),
  )

  ipcMain.handle(
    'get-derived-file-rows',
    (_event, xlsxPath: string, sheetName?: string) =>
      getDerivedFileRows(xlsxPath, sheetName),
  )

  ipcMain.handle('populate-files-tab', async (_event, folder: string) => {
    const { files } = await reconcileFilesTab(
      path.join(folder, 'metadata.xlsx'),
    )
    return { count: files }
  })

  ipcMain.handle('ensure-files-tab', async (_event, folder: string) => {
    const created = await ensureFilesTab(path.join(folder, 'metadata.xlsx'))
    return { created }
  })

  // Regenerates the Files sheet for every content collection under the archive
  // root. Used by the upload flow. `collections` counts only content collections
  // that received a Files sheet; entity-vocabulary workbooks self-exclude.
  ipcMain.handle('reconcile-files-tabs', async (_event, rootFolder: string) => {
    const metadataFiles = await collectMetadataFiles(rootFolder)
    await checkWorkbooksUnlocked(metadataFiles)

    let collections = 0
    let files = 0
    for (const xlsxPath of metadataFiles) {
      const result = await reconcileFilesTab(xlsxPath)
      if (result.written) {
        collections += 1
        files += result.files
      }
    }
    return { collections, files }
  })

  ipcMain.handle(
    'create-archive',
    async (
      _event,
      folderPath: string,
      meta: {
        name: string
        description: string
        identifier?: string
        isRef_license?: string
        isRef_author?: string
        isRef_publisher?: string
        datePublished?: string
        isRef_inLanguage?: string
        'isRef_ldac:subjectLanguage'?: string
        'ldac:metadataIsPublic'?: string
        'custom:isPublishable'?: string
      },
    ) => {
      const identifier = meta.identifier?.trim()
        ? meta.identifier
        : newArcpIdentifier()
      const rootFolder = store.get('rootFolder', null) as string | null
      const isChild = rootFolder
        ? isChildCollectionFolder(folderPath, rootFolder)
        : false
      const isPartOf =
        isChild && rootFolder ? await ensureTopLevelCollection(rootFolder) : ''
      const xlsxPath = path.join(folderPath, 'metadata.xlsx')
      const workbook = buildWorkbook('RepositoryObject', {
        ...meta,
        identifier,
      })
      await writeWorkbook(xlsxPath, workbook)
      // Child collections carry a system-managed link to the top-level collection.
      if (isPartOf) {
        await setRootDatasetValue(xlsxPath, 'isRef_pcdm:memberOf', isPartOf)
      }
      return { path: xlsxPath }
    },
  )

  ipcMain.handle('create-places-folder', (_event, rootFolder: string) =>
    createEntityFolder(rootFolder, 'Places'),
  )

  ipcMain.handle('create-people-folder', (_event, rootFolder: string) =>
    createEntityFolder(rootFolder, 'People'),
  )

  ipcMain.handle('create-organisations-folder', (_event, rootFolder: string) =>
    createEntityFolder(rootFolder, 'Organisations'),
  )

  ipcMain.handle('create-languages-folder', (_event, rootFolder: string) =>
    createEntityFolder(rootFolder, 'Language'),
  )

  ipcMain.handle('create-licenses-folder', (_event, rootFolder: string) =>
    createEntityFolder(rootFolder, 'ldac:DataReuseLicense'),
  )
}
