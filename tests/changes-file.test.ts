import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import {
  markChangesUploaded,
  writeChangesFile,
} from '../src/helpers/changes-file'
import type { CrateChanges } from '../src/helpers/crate-changes'
import type { Crate, CrateNode } from '../src/helpers/publication-view'

let folder: string
const file = (name: string) => path.join(folder, '.publish', name)

const crate = (name: string): Crate => ({
  '@graph': [
    { '@id': './', '@type': 'Dataset', name, identifier: 'arcp://uuid,1/' },
  ],
})

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'balachi-changes-'))
})
afterEach(() => fs.rmSync(folder, { recursive: true, force: true }))

it('keeps listing changes until they are marked as uploaded', async () => {
  const first = await writeChangesFile(folder, crate('One'))
  expect(first).toMatchObject({
    isFirstUpload: true,
    counts: { entitiesCreated: 1 },
  })
  const again = await writeChangesFile(folder, crate('Two'))
  expect(again).toMatchObject({
    isFirstUpload: true,
    counts: { entitiesCreated: 1 },
  })

  await markChangesUploaded(folder, again.uploadId)
  expect(await writeChangesFile(folder, crate('Two'))).toMatchObject({
    isFirstUpload: false,
    counts: { entitiesCreated: 0, entitiesUpdated: 0 },
  })

  const edited = await writeChangesFile(folder, crate('Three'))
  expect(edited.counts).toMatchObject({ entitiesUpdated: 1 })
  const saved = JSON.parse(
    fs.readFileSync(file('changes.json'), 'utf8'),
  ) as CrateChanges
  expect(saved).toMatchObject({ baseRevision: 1, uploadId: edited.uploadId })
  await markChangesUploaded(folder, edited.uploadId)
  expect(
    JSON.parse(fs.readFileSync(file('last-upload.json'), 'utf8')),
  ).toMatchObject({ revision: 2, simulated: true })
})

it('will not mark changes other than the ones shown, or the same ones twice', async () => {
  const shown = await writeChangesFile(folder, crate('One'))
  const newer = await writeChangesFile(folder, crate('Two'))
  await expect(markChangesUploaded(folder, shown.uploadId)).rejects.toThrow(
    'replaced',
  )
  expect(fs.existsSync(file('last-upload.json'))).toBe(false)
  await markChangesUploaded(folder, newer.uploadId)
  await expect(markChangesUploaded(folder, newer.uploadId)).rejects.toThrow(
    'out of date',
  )
})

it.each(['{ half', '{}', 'null'])(
  'stops rather than starting again when the last upload record is damaged: %s',
  async (content) => {
    fs.mkdirSync(path.join(folder, '.publish'))
    fs.writeFileSync(file('last-upload.json'), content)
    await expect(writeChangesFile(folder, crate('One'))).rejects.toThrow(
      "can't be read",
    )
    expect(fs.existsSync(file('changes.json'))).toBe(false)
  },
)

it('names what changed and what was left out, but only on screen', async () => {
  const build = (nodes: CrateNode[]): Crate => ({
    '@graph': [...(crate('Root')['@graph'] ?? []), ...nodes],
  })
  const item = (id: string, name: string, publish = 'TRUE'): CrateNode => ({
    '@id': id,
    '@type': 'RepositoryObject',
    name,
    'custom:isPublishable': publish,
  })
  const secretFile: CrateNode = {
    '@id': 'secret.jpg',
    '@type': 'File',
    isPartOf: { '@id': '#secret' },
  }
  const secret = item('#secret', 'Private song', 'FALSE')
  const first = await writeChangesFile(
    folder,
    build([
      item('#edit', 'Old name'),
      item('#gone', 'Gone'),
      item('#untick', 'Before'),
      secret,
      secretFile,
    ]),
  )
  await markChangesUploaded(folder, first.uploadId)

  const { names, withheld } = await writeChangesFile(
    folder,
    build([
      { ...item('#edit', 'New name'), creator: { '@id': '#new' } },
      item('#new', ''),
      item('#untick', 'After', 'FALSE'),
      { ...secret, description: 'Edited' },
      secretFile,
    ]),
  )
  expect(names).toEqual({
    created: ['#new'],
    updated: ['New name'],
    deleted: ['Gone', 'Before'],
    linksCreated: ['New name → creator → #new'],
    linksDeleted: [],
  })
  expect(withheld).toEqual({
    entries: ['After', 'Private song'],
    files: ['secret.jpg'],
  })
  const saved = fs.readFileSync(file('changes.json'), 'utf8')
  for (const text of ['Private song', 'After', 'secret', 'Edited']) {
    expect(saved).not.toContain(text)
  }
})
