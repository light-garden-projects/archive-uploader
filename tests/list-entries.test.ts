import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { listEntries } from '../src/helpers/list-entries'

let folder: string

beforeEach(() => {
  folder = fs.mkdtempSync(path.join(os.tmpdir(), 'balachi-list-'))
  fs.mkdirSync(path.join(folder, 'Songs'))
  fs.symlinkSync(path.join(folder, 'Songs'), path.join(folder, 'link'))
})
afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(folder, { recursive: true, force: true })
})

const list = async () =>
  (await listEntries(folder))
    .map(
      ({ name, isDirectory, isLink }) =>
        name + (isDirectory ? '/' : '') + (isLink ? ' (link)' : ''),
    )
    .sort()

it('leaves out system files, and does not follow links', async () => {
  for (const name of ['a.jpg', '.hidden', 'desktop.ini', 'Thumbs.db', '~$a']) {
    fs.writeFileSync(path.join(folder, name), '')
  }
  expect(await list()).toEqual(['Songs/', 'a.jpg', 'link (link)'])
})

it('counts an online-only Dropbox folder as a folder', async () => {
  // Windows reports it as a link, but it leads nowhere.
  vi.spyOn(fs.promises, 'readlink').mockRejectedValue(new Error('UNKNOWN'))
  expect(await list()).toEqual(['Songs/', 'link/'])
})
