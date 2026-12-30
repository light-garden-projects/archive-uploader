import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import * as XLSX from 'xlsx'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  collectMetadataFiles,
  ensureFilesTab,
  reconcileFilesTab,
} from '../src/helpers/files-tab'
import {
  addSheetRow,
  deleteSheetRows,
  readSheet,
  writeWorkbook,
} from '../src/helpers/sheet-rows'
import { buildWorkbook } from '../src/helpers/workbook-builder'

let folder: string
let xlsxPath: string

const everySheet = () => {
  const workbook = XLSX.read(fs.readFileSync(xlsxPath))
  return workbook.SheetNames.map((name) => [
    name,
    XLSX.utils.sheet_to_json(workbook.Sheets[name], { header: 1, defval: '' }),
  ])
}

async function column(sheetName: string, header: string): Promise<string[]> {
  const sheet = await readSheet(xlsxPath, sheetName)
  const index = sheet!.headers.indexOf(header)
  return sheet!.rows.map((row) => row[index])
}

beforeEach(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'balachi-files-'))
  xlsxPath = path.join(folder, 'metadata.xlsx')
  await writeWorkbook(
    xlsxPath,
    buildWorkbook('RepositoryObject', { name: 'Test', description: '' }),
  )
  await addSheetRow(xlsxPath, 'Resources', {
    '@id': '#one',
    '@type': 'RepositoryObject',
    name: 'One',
    isRef_hasPart: 'songs/a.mp3, songs/b.mp3',
  })
  await addSheetRow(xlsxPath, 'Resources', {
    '@id': '#two',
    '@type': 'RepositoryObject',
    name: 'Two',
    isRef_hasPart: 'c.jpg',
    isRef_image: 'c.jpg',
  })
})

afterEach(() => fs.rmSync(folder, { recursive: true, force: true }))

describe('reconcileFilesTab', () => {
  it('lists every linked file once', async () => {
    expect(await reconcileFilesTab(xlsxPath)).toEqual({
      written: true,
      files: 3,
    })
    expect(await column('Files', '.filename')).toEqual([
      'a.mp3',
      'b.mp3',
      'c.jpg',
    ])
  })

  it('puts every item in the collection', async () => {
    await reconcileFilesTab(xlsxPath)
    expect(await column('Resources', 'isRef_pcdm:memberOf')).toEqual([
      './',
      './',
    ])
    expect(await column('Resources', 'name')).toEqual(['One', 'Two'])
  })

  it('gives the same result when run again', async () => {
    await reconcileFilesTab(xlsxPath)
    const first = everySheet()
    await reconcileFilesTab(xlsxPath)
    expect(everySheet()).toEqual(first)
  })

  it('drops files whose item is gone', async () => {
    await reconcileFilesTab(xlsxPath)
    await deleteSheetRows(xlsxPath, 'Resources', [0])
    await reconcileFilesTab(xlsxPath)
    expect(await column('Files', '.filename')).toEqual(['c.jpg'])
  })
})

describe('ensureFilesTab', () => {
  it('leaves an existing Files sheet alone', async () => {
    const before = fs.readFileSync(xlsxPath)
    expect(await ensureFilesTab(xlsxPath)).toBe(false)
    expect(fs.readFileSync(xlsxPath).equals(before)).toBe(true)
  })
})

describe('collectMetadataFiles', () => {
  it('finds workbooks at any depth, skipping hidden folders', async () => {
    for (const dir of ['deep/er', '.publish']) {
      fs.mkdirSync(path.join(folder, dir), { recursive: true })
      fs.copyFileSync(xlsxPath, path.join(folder, dir, 'metadata.xlsx'))
    }
    fs.writeFileSync(path.join(folder, '~$metadata.xlsx'), '')
    expect((await collectMetadataFiles(folder)).sort()).toEqual(
      [xlsxPath, path.join(folder, 'deep/er/metadata.xlsx')].sort(),
    )
  })
})
