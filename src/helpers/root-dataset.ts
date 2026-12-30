import fs from 'node:fs'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { isMultiSelectField } from '../config/field-vocabularies'
import { collectMetadataFiles } from './files-tab'
import { newArcpIdentifier } from './identifiers'
import {
  findSheetName,
  getSheetRows,
  isEmptyRow,
  readWorkbook,
  writeWorkbook,
} from './sheet-rows'
import { buildWorkbook } from './workbook-builder'

// A collection's own details, held as Name/Value rows in its RootDataset sheet.
const ROOT_DATASET_SHEET_NAME = 'RootDataset'

async function readRootDatasetValue(
  xlsxPath: string,
  key: string,
): Promise<string> {
  const workbook = await readWorkbook(xlsxPath)
  const actualName = findSheetName(workbook, ROOT_DATASET_SHEET_NAME)
  if (!actualName) return ''
  const rows = getSheetRows(workbook, actualName)
  const match = rows.find((row) => String(row[0] ?? '') === key)
  return match ? String(match[1] ?? '') : ''
}

// The converter makes the first collection that isn't part of another one the
// main collection. If a list or collection isn't linked, that can be the wrong
// one, and the archive would be compared under the wrong identifier.
export async function checkMainCollection(
  rootFolder: string,
  crateIdentifier: unknown,
): Promise<void> {
  const mainPath = path.join(rootFolder, 'metadata.xlsx')
  const expected = await readRootDatasetValue(mainPath, 'identifier')
  if (expected.trim() === String(crateIdentifier ?? '').trim()) return

  const unlinked: string[] = []
  for (const xlsxPath of await collectMetadataFiles(rootFolder)) {
    if (xlsxPath === mainPath) continue
    const parent = await readRootDatasetValue(xlsxPath, 'isRef_pcdm:memberOf')
    if (!parent.trim()) unlinked.push(path.relative(rootFolder, xlsxPath))
  }
  throw new Error(
    "Couldn't tell which collection is the main one. Edit the collection in " +
      'each of these files, set "Part of Collection" to the main collection, ' +
      `and try again: ${unlinked.join(', ') || 'none found'}`,
  )
}

export async function setRootDatasetValue(
  xlsxPath: string,
  key: string,
  value: string,
): Promise<void> {
  const workbook = await readWorkbook(xlsxPath)
  const actualName = findSheetName(workbook, ROOT_DATASET_SHEET_NAME)
  if (!actualName) throw new Error('No RootDataset sheet found')
  const rows = getSheetRows(workbook, actualName)
  const existing = rows.find((row) => String(row[0] ?? '') === key)
  if (existing) {
    existing[1] = value
  } else {
    rows.push([key, value])
  }
  workbook.Sheets[actualName] = XLSX.utils.aoa_to_sheet(rows)
  await writeWorkbook(xlsxPath, workbook)
}

// Guarantees the archive root has a top-level collection carrying a stable
// identifier, returning it. Scaffolds a blank collection when none exists and
// backfills a missing identifier onto an existing one; never overwrites other
// fields.
export async function ensureTopLevelCollection(
  rootFolder: string,
): Promise<string> {
  const rootMetaPath = path.join(rootFolder, 'metadata.xlsx')
  if (!fs.existsSync(rootMetaPath)) {
    const identifier = newArcpIdentifier()
    const workbook = buildWorkbook('RepositoryObject', {
      name: '',
      description: '',
      identifier,
    })
    await writeWorkbook(rootMetaPath, workbook)
    return identifier
  }
  const existing = await readRootDatasetValue(rootMetaPath, 'identifier')
  if (existing.trim()) return existing
  const identifier = newArcpIdentifier()
  await setRootDatasetValue(rootMetaPath, 'identifier', identifier)
  return identifier
}

// Saves several details at once, returning the sheet as it now reads.
export async function updateRootDataset(
  xlsxPath: string,
  updates: Record<string, string>,
): Promise<{ headers: string[]; rows: string[][] }> {
  const workbook = await readWorkbook(xlsxPath)
  const actualName = findSheetName(workbook, ROOT_DATASET_SHEET_NAME)
  if (!actualName) throw new Error('No RootDataset sheet found')
  // Drop fully-empty rows so appended fields never land after a blank gap
  // (external editors can pad the sheet's range with blank rows).
  const filtered = getSheetRows(workbook, actualName).filter(
    (row) => !isEmptyRow(row),
  )
  // isRef_ values serialise as one row per @id (ro-crate-excel reads repeats
  // as multiple refs); only multi-select fields split on comma, so single
  // references keep commas that are part of the id itself (e.g. arcp URIs).
  const expandRows = (key: string, value: string): string[][] => {
    if (!isMultiSelectField(key)) return [[key, value]]
    const ids = value
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
    return ids.length > 0 ? ids.map((id) => [key, id]) : [[key, '']]
  }
  const emitted = new Set<string>()
  const rows: string[][] = []
  for (const row of filtered) {
    const key = String(row[0] ?? '')
    if (Object.prototype.hasOwnProperty.call(updates, key)) {
      // Replace the whole key at its first row; drop later duplicate rows.
      if (!emitted.has(key)) {
        rows.push(...expandRows(key, updates[key]))
        emitted.add(key)
      }
    } else {
      rows.push(row)
    }
  }
  // Append any update keys that don't yet have a row (e.g. older archives
  // created before a field like isRef_license existed).
  for (const [key, value] of Object.entries(updates)) {
    if (!emitted.has(key)) {
      rows.push(...expandRows(key, value))
      emitted.add(key)
    }
  }
  workbook.Sheets[actualName] = XLSX.utils.aoa_to_sheet(rows)
  await writeWorkbook(xlsxPath, workbook)
  const [headerRow, ...dataRows] = getSheetRows(workbook, actualName)
  const headers = (headerRow ?? []).map((h) => String(h ?? ''))
  return {
    headers,
    rows: dataRows.map((r) => headers.map((_, i) => String(r[i] ?? ''))),
  }
}
