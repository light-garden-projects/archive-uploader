import fs from 'node:fs'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { DEPICTION_FIELD_NAME } from '../config/depiction-config'
import {
  CONTEXT_SHEET,
  resolveEditableEntityType,
  TypeColumns,
} from '../types/types'
import { deriveFileRowsFromItems } from './file-linkage'
import {
  findSheetName,
  getSheetRows,
  readWorkbook,
  trimTrailingEmptyRows,
  writeWorkbook,
} from './sheet-rows'

const FILES_SHEET_NAME = 'Files'

// Ensures the workbook carries the fixed @context prefix map: adds the sheet when
// absent, and appends any canonical prefix rows missing from an existing sheet
// (existing rows are preserved, never overwritten). Returns true if changed.
function ensureContextSheet(workbook: XLSX.WorkBook): boolean {
  const actualName = findSheetName(workbook, CONTEXT_SHEET.name)
  if (!actualName) {
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet(CONTEXT_SHEET.rows),
      CONTEXT_SHEET.name,
    )
    return true
  }

  const rows = getSheetRows(workbook, actualName)
  const existingPrefixes = new Set(
    rows.map((row) =>
      String(row[0] ?? '')
        .trim()
        .toLowerCase(),
    ),
  )
  // Skip the canonical header row; append only prefixes not already present.
  const missing = CONTEXT_SHEET.rows.slice(1).filter(
    (row) =>
      !existingPrefixes.has(
        String(row[0] ?? '')
          .trim()
          .toLowerCase(),
      ),
  )
  if (missing.length === 0) return false

  workbook.Sheets[actualName] = XLSX.utils.aoa_to_sheet([...rows, ...missing])
  return true
}

// Every RepositoryObject must declare membership in its collection root for the
// RO-Crate converter; the column is hidden from the UI and enforced at upload.
const MEMBER_OF_COLUMN = 'isRef_pcdm:memberOf'
const MEMBER_OF_VALUE = './'

// Ensures the items sheet carries the isRef_pcdm:memberOf column and fills "./"
// for each RepositoryObject row (blank cells only). Mutates `rows` in place and
// returns true if anything changed.
function ensureMemberOfColumn(rows: string[][]): boolean {
  const headers = (rows[0] ?? []).map((h) => String(h ?? ''))
  const typeIndex = headers.indexOf('@type')
  let changed = false

  let memberIndex = headers.indexOf(MEMBER_OF_COLUMN)
  if (memberIndex < 0) {
    headers.push(MEMBER_OF_COLUMN)
    rows[0] = headers
    memberIndex = headers.length - 1
    changed = true
  }

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i]
    if (!row || row.every((cell) => String(cell ?? '').trim() === '')) continue
    const rowType = typeIndex >= 0 ? String(row[typeIndex] ?? '') : ''
    if (resolveEditableEntityType(rowType) !== 'RepositoryObject') continue
    while (row.length <= memberIndex) row.push('')
    if (String(row[memberIndex] ?? '').trim() === '') {
      row[memberIndex] = MEMBER_OF_VALUE
      changed = true
    }
  }

  return changed
}

// Locates the sheet describing entities that own files — any sheet with @id and
// at least one file-linking column (isRef_hasPart or isRef_image). Content
// collections link via hasPart; entity-vocabulary workbooks link their depiction
// via isRef_image. Skips RootDataset/@context/Files.
function findItemsSheetName(workbook: XLSX.WorkBook): string | null {
  for (const name of workbook.SheetNames) {
    const lower = name.toLowerCase()
    if (
      lower === 'rootdataset' ||
      lower === '@context' ||
      lower === FILES_SHEET_NAME.toLowerCase()
    ) {
      continue
    }
    const rows = getSheetRows(workbook, name)
    const headers = (rows[0] ?? []).map((h) => String(h ?? ''))
    if (
      headers.includes('@id') &&
      (headers.includes('isRef_hasPart') ||
        headers.includes(DEPICTION_FIELD_NAME))
    ) {
      return name
    }
  }
  return null
}

// Regenerates a workbook's Files sheet from its entities' file links — item
// hasPart paths and/or depiction images. Fully derived: existing rows are
// overwritten. A workbook with no file-bearing entity sheet (no isRef_hasPart
// and no isRef_image) is left untouched and `written` is false.
export async function reconcileFilesTab(
  xlsxPath: string,
): Promise<{ written: boolean; files: number }> {
  const workbook = await readWorkbook(xlsxPath)

  const itemsSheetName = findItemsSheetName(workbook)
  if (!itemsSheetName) return { written: false, files: 0 }

  const headers = [...TypeColumns.File] as string[]
  const rows = getSheetRows(workbook, itemsSheetName)
  const itemHeaders = (rows[0] ?? []).map((h) => String(h ?? ''))
  const idIndex = itemHeaders.indexOf('@id')
  const hasPartIndex = itemHeaders.indexOf('isRef_hasPart')
  const imageIndex = itemHeaders.indexOf(DEPICTION_FIELD_NAME)
  const derived = deriveFileRowsFromItems(
    rows.slice(1).map((row) => ({
      itemId: String(row[idIndex] ?? ''),
      hasPart: String(row[hasPartIndex] ?? ''),
      image: imageIndex >= 0 ? String(row[imageIndex] ?? '') : '',
    })),
  )
  const derivedRows = derived.map((row) =>
    headers.map((header) =>
      String((row as Record<string, string>)[header] ?? ''),
    ),
  )

  // Enforce the collection-membership invariant on the source items sheet too.
  if (ensureMemberOfColumn(rows)) {
    workbook.Sheets[itemsSheetName] = XLSX.utils.aoa_to_sheet(
      trimTrailingEmptyRows(rows),
    )
  }

  const filesSheet = XLSX.utils.aoa_to_sheet([headers, ...derivedRows])
  const actualFilesName = findSheetName(workbook, FILES_SHEET_NAME)
  if (actualFilesName) {
    workbook.Sheets[actualFilesName] = filesSheet
  } else {
    XLSX.utils.book_append_sheet(workbook, filesSheet, FILES_SHEET_NAME)
  }

  ensureContextSheet(workbook)

  await writeWorkbook(xlsxPath, workbook)
  return { written: true, files: derivedRows.length }
}

// Ensures a content collection carries an empty Files sheet (header row only)
// without deriving any rows. Non-content workbooks (no isRef_hasPart items
// sheet) and workbooks that already have a Files sheet are left untouched.
export async function ensureFilesTab(xlsxPath: string): Promise<boolean> {
  const workbook = await readWorkbook(xlsxPath)

  const alreadyPresent = workbook.SheetNames.some(
    (n) => n.toLowerCase() === FILES_SHEET_NAME.toLowerCase(),
  )
  if (alreadyPresent) return false
  if (!findItemsSheetName(workbook)) return false

  const headers = [...TypeColumns.File] as string[]
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet([headers]),
    FILES_SHEET_NAME,
  )
  await writeWorkbook(xlsxPath, workbook)
  return true
}

// Recursively collects every metadata.xlsx under a folder. A collection is any
// folder holding a metadata.xlsx at any depth (the app browses folders freely),
// so a flat scan is not enough. Non-content workbooks are filtered downstream by
// reconcileFilesTab, not here.
export async function collectMetadataFiles(
  rootFolder: string,
): Promise<string[]> {
  const found: string[] = []
  const walk = async (dir: string): Promise<void> => {
    const dirents = await fs.promises.readdir(dir, { withFileTypes: true })
    for (const dirent of dirents) {
      if (dirent.name.startsWith('.') || dirent.name.startsWith('~$')) continue
      const entryPath = path.join(dir, dirent.name)
      if (dirent.isDirectory()) {
        await walk(entryPath)
      } else if (dirent.name.toLowerCase() === 'metadata.xlsx') {
        found.push(entryPath)
      }
    }
  }
  await walk(rootFolder)
  return found
}

// The File rows a sheet's items would produce, without writing anything.
export async function getDerivedFileRows(
  xlsxPath: string,
  sheetName = 'Items',
): Promise<{ headers: string[]; rows: string[][] }> {
  const workbook = await readWorkbook(xlsxPath)
  const actualName = findSheetName(workbook, sheetName)
  if (!actualName) {
    throw new Error(`No ${sheetName} sheet found`)
  }
  const rows = getSheetRows(workbook, actualName)
  if (rows.length === 0) {
    return {
      headers: ['@id', '@type', '.folder', '.filename', 'isRef_isPartOf'],
      rows: [] as string[][],
    }
  }

  const headers = (rows[0] ?? []).map((header) => String(header ?? ''))
  const idIndex = headers.findIndex((header) => header === '@id')
  const hasPartIndex = headers.findIndex((header) => header === 'isRef_hasPart')
  const imageIndex = headers.findIndex(
    (header) => header === DEPICTION_FIELD_NAME,
  )

  if (idIndex < 0 || (hasPartIndex < 0 && imageIndex < 0)) {
    return {
      headers: ['@id', '@type', '.folder', '.filename', 'isRef_isPartOf'],
      rows: [] as string[][],
    }
  }

  const derivedRows = deriveFileRowsFromItems(
    rows.slice(1).map((row) => ({
      itemId: String(row[idIndex] ?? ''),
      hasPart: String(row[hasPartIndex] ?? ''),
      image: imageIndex >= 0 ? String(row[imageIndex] ?? '') : '',
    })),
  )

  return {
    headers: ['@id', '@type', '.folder', '.filename', 'isRef_isPartOf'],
    rows: derivedRows.map((row) => [
      row['@id'],
      row['@type'],
      row['.folder'],
      row['.filename'],
      row.isRef_isPartOf,
    ]),
  }
}
