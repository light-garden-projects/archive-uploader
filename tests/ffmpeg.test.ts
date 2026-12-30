import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  assertSha256,
  FFMPEG_BUILDS,
  verifyPackagedFfmpeg,
} from '../scripts/fetch-ffmpeg'
import {
  resolveFfmpegPath,
  vendoredFfmpegPath,
} from '../src/helpers/ffmpeg-path'

let root: string
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'balachi-ffmpeg-'))
})
afterEach(() => rm(root, { recursive: true, force: true }))

describe('resolveFfmpegPath', () => {
  const locate = (overrides = {}) =>
    resolveFfmpegPath({
      isPackaged: true,
      resourcesPath: path.join(root, 'resources'),
      projectRoot: root,
      platform: 'darwin',
      arch: 'arm64',
      ...overrides,
    })

  const create = async (file: string) => {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, '')
    return file
  }

  it('finds the copy inside a packaged app', async () => {
    const mac = await create(path.join(root, 'resources/ffmpeg'))
    const windows = await create(path.join(root, 'resources/ffmpeg.exe'))
    expect(locate()).toBe(mac)
    expect(locate({ platform: 'win32', arch: 'x64' })).toBe(windows)
  })

  it('uses the downloaded copy in development only', async () => {
    const vendored = await create(vendoredFfmpegPath(root, 'darwin', 'arm64'))
    expect(locate({ isPackaged: false })).toBe(vendored)
    expect(locate()).toBeNull()
  })

  it('prefers an override, but only if it exists', async () => {
    const bundled = await create(path.join(root, 'resources/ffmpeg'))
    const custom = await create(path.join(root, 'custom'))
    expect(locate({ override: custom })).toBe(custom)
    expect(locate({ override: path.join(root, 'missing') })).toBe(bundled)
  })
})

describe('ffmpeg builds', () => {
  it('covers every platform we release', () => {
    expect(Object.keys(FFMPEG_BUILDS).sort()).toEqual([
      'darwin-arm64',
      'darwin-x64',
      'win32-x64',
    ])
  })

  it('rejects a download that has changed', () => {
    const { downloadSha256 } = FFMPEG_BUILDS['darwin-arm64']
    expect(() =>
      assertSha256(Buffer.from('tampered'), downloadSha256, 'ffmpeg'),
    ).toThrow('wrong checksum')
  })

  it('fails when the packaged binary is missing', async () => {
    await expect(
      verifyPackagedFfmpeg(path.join(root, 'ffmpeg')),
    ).rejects.toThrow('no working ffmpeg')
  })

  it.skipIf(process.platform === 'win32')(
    'fails when the packaged binary may not be redistributed',
    async () => {
      const fake = path.join(root, 'ffmpeg')
      await writeFile(
        fake,
        '#!/bin/sh\necho "This version of ffmpeg has nonfree parts compiled in."\n',
        { mode: 0o755 },
      )
      await expect(verifyPackagedFfmpeg(fake)).rejects.toThrow('redistributed')
    },
  )
})
