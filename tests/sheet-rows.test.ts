import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import * as XLSX from 'xlsx'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  addSheetRow,
  deleteSheetRows,
  readSheet,
  updateSheetRow,
} from '../src/helpers/sheet-rows'

let folder: string
let xlsxPath: string

const NOTES = [
  ['Note', 'Value'],
  ['keep', 'this'],
]

function save(rows: string[][]) {
  const workbook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet(rows),
    'Resources',
  )
  XLSX.utils.book_append_sheet(
    workbook,
    XLSX.utils.aoa_to_sheet(NOTES),
    'Notes',
  )
  fs.writeFileSync(
    xlsxPath,
    XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' }),
  )
}

// What's really in the file, independent of the code being tested.
function saved(sheetName = 'Resources'): string[][] {
  return XLSX.utils.sheet_to_json(
    XLSX.read(fs.readFileSync(xlsxPath)).Sheets[sheetName],
    { header: 1, defval: '' },
  )
}

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'balachi-rows-'))
  xlsxPath = path.join(folder, 'metadata.xlsx')
  save([
    ['@id', 'name'],
    ['#a', 'A'],
    ['#b', 'B'],
    ['#c', 'C'],
  ])
})

afterEach(() => {
  // Editing one sheet must never change another.
  expect(saved('Notes')).toEqual(NOTES)
  fs.rmSync(folder, { recursive: true, force: true })
})

describe('readSheet', () => {
  it('finds a sheet whatever its capitals', async () => {
    expect(await readSheet(xlsxPath, 'rESOURCES')).toEqual({
      headers: ['@id', 'name'],
      rows: [
        ['#a', 'A'],
        ['#b', 'B'],
        ['#c', 'C'],
      ],
    })
  })

  it('returns null for a missing sheet or file', async () => {
    expect(await readSheet(xlsxPath, 'Nope')).toBeNull()
    expect(await readSheet(path.join(folder, 'nope.xlsx'), 'Resources')).toBe(
      null,
    )
  })
})

describe('addSheetRow', () => {
  it('adds a row at the end', async () => {
    const row = await addSheetRow(xlsxPath, 'Resources', {
      name: 'D',
      '@id': '#d',
    })
    expect(row).toEqual(['#d', 'D'])
    expect(saved()).toHaveLength(5)
    expect(saved()[4]).toEqual(['#d', 'D'])
    expect(saved()[1]).toEqual(['#a', 'A'])
  })

  it('adds a column for a new field, leaving other rows blank', async () => {
    await addSheetRow(xlsxPath, 'Resources', { '@id': '#d', colour: 'red' })
    expect(saved()).toEqual([
      ['@id', 'name', 'colour'],
      ['#a', 'A', ''],
      ['#b', 'B', ''],
      ['#c', 'C', ''],
      ['#d', '', 'red'],
    ])
  })

  it('adds after the last row with content, keeping blank rows in the middle', async () => {
    save([
      ['@id', 'name'],
      ['#a', 'A'],
      ['', ''],
      ['#b', 'B'],
      ['', ' '],
      ['', ''],
    ])
    await addSheetRow(xlsxPath, 'Resources', { '@id': '#c' })
    expect(saved()).toEqual([
      ['@id', 'name'],
      ['#a', 'A'],
      ['', ''],
      ['#b', 'B'],
      ['#c', ''],
    ])
  })

  it('makes a thumbnail for the row image', async () => {
    await sharp({
      create: { width: 300, height: 200, channels: 3, background: 'teal' },
    })
      .png()
      .toFile(path.join(folder, 'photo.png'))
    await addSheetRow(xlsxPath, 'Resources', {
      '@id': '#d',
      isRef_image: 'photo.png',
    })
    expect(fs.existsSync(path.join(folder, '.thumbs/photo.jpg'))).toBe(true)
  })

  it('refuses a missing sheet without touching the file', async () => {
    const before = fs.readFileSync(xlsxPath)
    await expect(addSheetRow(xlsxPath, 'Nope', { a: 'b' })).rejects.toThrow(
      'No Nope sheet found',
    )
    expect(fs.readFileSync(xlsxPath).equals(before)).toBe(true)
  })
})

describe('updateSheetRow', () => {
  it('changes only the given fields of the given row', async () => {
    const row = await updateSheetRow(xlsxPath, 'Resources', 1, { name: 'B2' })
    expect(row).toEqual(['#b', 'B2'])
    expect(saved()).toEqual([
      ['@id', 'name'],
      ['#a', 'A'],
      ['#b', 'B2'],
      ['#c', 'C'],
    ])
  })

  it('adds a column for a new field', async () => {
    await updateSheetRow(xlsxPath, 'Resources', 0, { colour: 'red' })
    expect(saved()).toEqual([
      ['@id', 'name', 'colour'],
      ['#a', 'A', 'red'],
      ['#b', 'B', ''],
      ['#c', 'C', ''],
    ])
  })

  it('counts blank rows, so the right row is changed', async () => {
    save([
      ['@id', 'name'],
      ['#a', 'A'],
      ['', ''],
      ['#b', 'B'],
    ])
    await updateSheetRow(xlsxPath, 'Resources', 2, { name: 'B2' })
    expect(saved()[3]).toEqual(['#b', 'B2'])
  })
})

describe('deleteSheetRows', () => {
  it('deletes the right rows, whatever order they come in', async () => {
    expect(await deleteSheetRows(xlsxPath, 'Resources', [0, 2])).toEqual({
      deletedCount: 2,
    })
    expect(saved()).toEqual([
      ['@id', 'name'],
      ['#b', 'B'],
    ])
  })

  it('ignores repeated and invalid row numbers', async () => {
    expect(
      await deleteSheetRows(xlsxPath, 'Resources', [1, 1, -1, 99, 0.5, NaN]),
    ).toEqual({ deletedCount: 1 })
    expect(saved()).toEqual([
      ['@id', 'name'],
      ['#a', 'A'],
      ['#c', 'C'],
    ])
  })

  it('keeps the header when every row is deleted', async () => {
    await deleteSheetRows(xlsxPath, 'Resources', [0, 1, 2])
    expect(saved()).toEqual([['@id', 'name']])
  })
})

describe('a workbook that is open in another program', () => {
  const locked = Object.assign(new Error('locked'), { code: 'EBUSY' })
  afterEach(() => vi.restoreAllMocks())

  it('is saved once the other program lets go', async () => {
    vi.spyOn(fs.promises, 'writeFile').mockRejectedValueOnce(locked)
    await updateSheetRow(xlsxPath, 'Resources', 0, { name: 'New' })
    expect(saved()[1]).toEqual(['#a', 'New'])
  })

  it('is left as it was, with an explanation, if it stays open', async () => {
    const before = saved()
    vi.spyOn(fs.promises, 'writeFile').mockRejectedValue(locked)
    await expect(
      updateSheetRow(xlsxPath, 'Resources', 0, { name: 'New' }),
    ).rejects.toThrow('is open in another program')
    expect(saved()).toEqual(before)
  })
})
