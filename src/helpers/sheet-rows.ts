import fs from 'node:fs'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { DEPICTION_FIELD_NAME } from '../config/depiction-config'
import { applyFieldRules } from '../config/field-rules'
import { writeDepictionThumbnail } from './depiction-thumbnail'

// Reading and writing metadata workbooks. Row indices passed in and out count
// data rows only: 0 is the row below the header.

export async function readWorkbook(xlsxPath: string): Promise<XLSX.WorkBook> {
  return XLSX.read(await fs.promises.readFile(xlsxPath))
}

export async function writeWorkbook(
  xlsxPath: string,
  workbook: XLSX.WorkBook,
): Promise<void> {
  const data = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' })
  await whenUnlocked(xlsxPath, () => fs.promises.writeFile(xlsxPath, data))
}

const LOCK_RETRIES = 5
const LOCK_RETRY_MS = 200

// Windows won't change a file that another program holds open. Dropbox does so
// for a moment while syncing, so try again. Excel does until it's closed.
async function whenUnlocked<T>(
  xlsxPath: string,
  action: () => Promise<T>,
): Promise<T> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await action()
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'EBUSY') throw err
      if (attempt >= LOCK_RETRIES) {
        const folderName = path.basename(path.dirname(xlsxPath))
        throw new Error(
          `${path.basename(xlsxPath)} in the "${folderName}" folder is open in ` +
            'another program, such as Excel. Close it there and try again.',
        )
      }
      await new Promise((resolve) => setTimeout(resolve, LOCK_RETRY_MS))
    }
  }
}

// Call before changing several workbooks, so that one locked file can't stop
// the work halfway.
export async function checkWorkbooksUnlocked(
  xlsxPaths: string[],
): Promise<void> {
  await Promise.all(
    xlsxPaths.map((xlsxPath) =>
      whenUnlocked(xlsxPath, async () => {
        const file = await fs.promises.open(xlsxPath, 'r+')
        await file.close()
      }),
    ),
  )
}

// Finds a sheet's name as it is spelt in the workbook, ignoring case.
export function findSheetName(
  workbook: XLSX.WorkBook,
  sheetName: string,
): string | undefined {
  return workbook.SheetNames.find(
    (n) => n.toLowerCase() === sheetName.toLowerCase(),
  )
}

// All rows of a sheet, header row first.
export function getSheetRows(
  workbook: XLSX.WorkBook,
  actualName: string,
): string[][] {
  return XLSX.utils.sheet_to_json(workbook.Sheets[actualName], {
    header: 1,
    defval: '',
  })
}

async function openSheet(xlsxPath: string, sheetName: string) {
  const workbook = await readWorkbook(xlsxPath)
  const actualName = findSheetName(workbook, sheetName)
  if (!actualName) throw new Error(`No ${sheetName} sheet found`)
  return { workbook, actualName, rows: getSheetRows(workbook, actualName) }
}

export function trimTrailingEmptyRows(rows: string[][]): string[][] {
  if (rows.length === 0) return rows

  let lastNonEmptyRowIndex = -1
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    const hasValue = (rows[index] ?? []).some(
      (cell) => String(cell ?? '').trim() !== '',
    )
    if (hasValue) {
      lastNonEmptyRowIndex = index
      break
    }
  }

  if (lastNonEmptyRowIndex < 0) {
    return []
  }

  return rows.slice(0, lastNonEmptyRowIndex + 1)
}

export function isEmptyRow(row: string[]): boolean {
  return !(row ?? []).some((cell) => String(cell ?? '').trim() !== '')
}

// Adds a column for each key the sheet doesn't have yet, padding existing rows.
// Mutates `rows` and returns the headers.
function ensureHeaders(rows: string[][], keys: string[]): string[] {
  const headers = (rows[0] ?? []).map((h) => String(h ?? ''))
  const missingHeaders = keys.filter((key) => !headers.includes(key))
  if (missingHeaders.length > 0) {
    headers.push(...missingHeaders)
    rows[0] = headers
    for (let i = 1; i < rows.length; i += 1) {
      if (!rows[i]) rows[i] = []
      while (rows[i].length < headers.length) rows[i].push('')
    }
  }
  return headers
}

async function writeRowThumbnail(
  xlsxPath: string,
  headers: string[],
  row: string[],
): Promise<void> {
  const depictionColumn = headers.indexOf(DEPICTION_FIELD_NAME)
  if (depictionColumn >= 0) {
    const archiveFolderAbsolute = path.resolve(path.dirname(xlsxPath))
    await writeDepictionThumbnail(
      archiveFolderAbsolute,
      String(row[depictionColumn] ?? ''),
    )
  }
}

// Returns null when the workbook or sheet doesn't exist or can't be read.
export async function readSheet(
  xlsxPath: string,
  sheetName: string,
): Promise<{ headers: string[]; rows: string[][] } | null> {
  try {
    const workbook = await readWorkbook(xlsxPath)
    const actualName = findSheetName(workbook, sheetName)
    if (!actualName) return null
    const rows = getSheetRows(workbook, actualName)
    if (rows.length === 0) return { headers: [], rows: [] }
    const [headerRow, ...dataRows] = rows
    const headers = headerRow.map((h) => String(h ?? ''))
    const data = dataRows.map((r) => headers.map((_, i) => String(r[i] ?? '')))
    return { headers, rows: data }
  } catch (err) {
    const maybeErr = err as NodeJS.ErrnoException
    if (maybeErr?.code !== 'ENOENT') {
      console.error('read-sheet error:', err)
    }
    return null
  }
}

// Adds a row below the last one with any content. Returns the saved row.
export async function addSheetRow(
  xlsxPath: string,
  sheetName: string,
  values: Record<string, string>,
): Promise<string[]> {
  const { workbook, actualName, rows } = await openSheet(xlsxPath, sheetName)
  const headers = ensureHeaders(rows, Object.keys(values))
  const newRow = headers.map((h) => values[h] ?? '')

  applyFieldRules(headers, newRow, 'create')
  await writeRowThumbnail(xlsxPath, headers, newRow)

  // Trim trailing empty rows BEFORE appending so the new row lands
  // immediately after the last meaningful data row, not deep in an
  // inflated sheet range left over from prior edits.
  const compactedRows = trimTrailingEmptyRows(rows)
  compactedRows.push(newRow)
  workbook.Sheets[actualName] = XLSX.utils.aoa_to_sheet(compactedRows)
  await writeWorkbook(xlsxPath, workbook)
  return newRow
}

// Changes only the given columns of a row. Returns the whole saved row.
export async function updateSheetRow(
  xlsxPath: string,
  sheetName: string,
  rowIndex: number,
  updatedValues: Record<string, string>,
): Promise<string[]> {
  const { workbook, actualName, rows } = await openSheet(xlsxPath, sheetName)
  const headers = ensureHeaders(rows, Object.keys(updatedValues))

  const dataRowIndex = rowIndex + 1 // +1 for header
  if (!rows[dataRowIndex]) rows[dataRowIndex] = headers.map(() => '')
  while (rows[dataRowIndex].length < headers.length) {
    rows[dataRowIndex].push('')
  }

  for (const [key, value] of Object.entries(updatedValues)) {
    const col = headers.indexOf(key)
    if (col !== -1) rows[dataRowIndex][col] = value
  }

  applyFieldRules(headers, rows[dataRowIndex], 'update')
  await writeRowThumbnail(xlsxPath, headers, rows[dataRowIndex])

  workbook.Sheets[actualName] = XLSX.utils.aoa_to_sheet(
    trimTrailingEmptyRows(rows),
  )
  await writeWorkbook(xlsxPath, workbook)
  return rows[dataRowIndex].map((v) => String(v ?? ''))
}

export async function deleteSheetRows(
  xlsxPath: string,
  sheetName: string,
  rowIndices: number[],
): Promise<{ deletedCount: number }> {
  const { workbook, actualName, rows } = await openSheet(xlsxPath, sheetName)
  if (rows.length <= 1 || rowIndices.length === 0) {
    return { deletedCount: 0 }
  }

  // Highest first, so each removal leaves the remaining indices valid.
  const indices = Array.from(new Set(rowIndices))
    .filter((index) => Number.isInteger(index) && index >= 0)
    .sort((a, b) => b - a)

  let deletedCount = 0
  for (const rowIndex of indices) {
    const dataRowIndex = rowIndex + 1 // +1 for header
    if (dataRowIndex >= 1 && dataRowIndex < rows.length) {
      rows.splice(dataRowIndex, 1)
      deletedCount += 1
    }
  }

  workbook.Sheets[actualName] = XLSX.utils.aoa_to_sheet(
    trimTrailingEmptyRows(rows),
  )
  await writeWorkbook(xlsxPath, workbook)
  return { deletedCount }
}
