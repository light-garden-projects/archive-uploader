import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  diffFiles,
  emptyUploadState,
  getArchiveManifest,
  loadUploadState,
  saveUploadState,
  setArchiveManifest,
} from '../src/helpers/publish-manifest'

const entry = (filePath: string, originalSha512: string) => ({
  path: filePath,
  originalSha512,
  derivativeSha512: 'd',
  derivativeContentSize: '1',
})

describe('diffFiles', () => {
  it('separates added, changed, removed and unchanged files', () => {
    const diff = diffFiles(
      [
        { path: 'same.jpg', sha512: 'a' },
        { path: 'edited.jpg', sha512: 'new' },
        { path: 'added.jpg', sha512: 'c' },
      ],
      {
        'same.jpg': entry('same.jpg', 'a'),
        'edited.jpg': entry('edited.jpg', 'old'),
        'gone.jpg': entry('gone.jpg', 'z'),
      },
    )
    expect(diff.unchanged.map((file) => file.path)).toEqual(['same.jpg'])
    expect(diff.changed).toEqual([{ path: 'edited.jpg', sha512: 'new' }])
    expect(diff.added.map((file) => file.path)).toEqual(['added.jpg'])
    expect(diff.removed.map((file) => file.path)).toEqual(['gone.jpg'])
  })
})

describe('upload state', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'balachi-manifest-'))
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('is empty when nothing has been published', async () => {
    expect(await loadUploadState(root)).toEqual(emptyUploadState())
  })

  it('round-trips, keeping each archive separate', async () => {
    let state = setArchiveManifest(emptyUploadState(), 'one', [
      entry('a.jpg', 'a'),
    ])
    state = setArchiveManifest(state, 'two', [entry('b.jpg', 'b')])
    await saveUploadState(root, state)
    const loaded = await loadUploadState(root)
    expect(Object.keys(getArchiveManifest(loaded, 'one'))).toEqual(['a.jpg'])
    expect(Object.keys(getArchiveManifest(loaded, 'two'))).toEqual(['b.jpg'])
    expect(getArchiveManifest(loaded, 'three')).toEqual({})
  })
})
