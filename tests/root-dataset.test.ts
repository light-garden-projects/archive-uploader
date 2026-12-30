import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  checkMainCollection,
  ensureTopLevelCollection,
  updateRootDataset,
} from '../src/helpers/root-dataset'
import { readSheet, writeWorkbook } from '../src/helpers/sheet-rows'
import { buildWorkbook } from '../src/helpers/workbook-builder'

let folder: string
let xlsxPath: string

async function valuesOf(key: string): Promise<string[]> {
  const sheet = await readSheet(xlsxPath, 'RootDataset')
  return sheet!.rows.filter((row) => row[0] === key).map((row) => row[1])
}

beforeEach(async () => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'balachi-root-'))
  xlsxPath = path.join(folder, 'metadata.xlsx')
  await writeWorkbook(
    xlsxPath,
    buildWorkbook('RepositoryObject', {
      name: 'Test archive',
      description: 'Made up',
      identifier: 'arcp://uuid,1234/',
    }),
  )
})

afterEach(() => fs.rmSync(folder, { recursive: true, force: true }))

describe('updateRootDataset', () => {
  it('changes the given details and keeps the rest', async () => {
    await updateRootDataset(xlsxPath, { name: 'New name' })
    expect(await valuesOf('name')).toEqual(['New name'])
    expect(await valuesOf('description')).toEqual(['Made up'])
  })

  it('saves one row per language, and replaces them all next time', async () => {
    await updateRootDataset(xlsxPath, { isRef_inLanguage: '#one, #two,#three' })
    expect(await valuesOf('isRef_inLanguage')).toEqual([
      '#one',
      '#two',
      '#three',
    ])
    await updateRootDataset(xlsxPath, { isRef_inLanguage: '#two' })
    expect(await valuesOf('isRef_inLanguage')).toEqual(['#two'])
    await updateRootDataset(xlsxPath, { isRef_inLanguage: '' })
    expect(await valuesOf('isRef_inLanguage')).toEqual([''])
  })

  it('does not split an identifier that contains a comma', async () => {
    await updateRootDataset(xlsxPath, {
      'isRef_pcdm:memberOf': 'arcp://uuid,5678/',
    })
    expect(await valuesOf('isRef_pcdm:memberOf')).toEqual(['arcp://uuid,5678/'])
  })

  it('leaves the item sheet alone', async () => {
    const before = await readSheet(xlsxPath, 'Resources')
    expect(before?.headers.length).toBeGreaterThan(0)
    await updateRootDataset(xlsxPath, { name: 'New name' })
    expect(await readSheet(xlsxPath, 'Resources')).toEqual(before)
  })
})

describe('ensureTopLevelCollection', () => {
  it('never replaces an existing identifier or rewrites the file', async () => {
    const before = fs.readFileSync(xlsxPath)
    expect(await ensureTopLevelCollection(folder)).toBe('arcp://uuid,1234/')
    expect(fs.readFileSync(xlsxPath).equals(before)).toBe(true)
  })

  it('fills in a missing identifier, keeping other details', async () => {
    await updateRootDataset(xlsxPath, { identifier: '' })
    const identifier = await ensureTopLevelCollection(folder)
    expect(identifier).toMatch(/^arcp:\/\/uuid,.+\/$/)
    expect(await valuesOf('identifier')).toEqual([identifier])
    expect(await valuesOf('name')).toEqual(['Test archive'])
    expect(await ensureTopLevelCollection(folder)).toBe(identifier)
  })

  it('creates a collection when there is none', async () => {
    fs.rmSync(xlsxPath)
    const identifier = await ensureTopLevelCollection(folder)
    expect(await valuesOf('identifier')).toEqual([identifier])
  })
})

describe('checkMainCollection', () => {
  it('accepts the identifier of the main collection', async () => {
    await expect(
      checkMainCollection(folder, 'arcp://uuid,1234/'),
    ).resolves.toBeUndefined()
  })

  it('names the lists that are not linked to it', async () => {
    fs.mkdirSync(path.join(folder, 'People'))
    await writeWorkbook(
      path.join(folder, 'People', 'metadata.xlsx'),
      buildWorkbook('People', { name: 'People', description: '' }),
    )
    await expect(checkMainCollection(folder, '')).rejects.toThrow(
      path.join('People', 'metadata.xlsx'),
    )
  })
})
