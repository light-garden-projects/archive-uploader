import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  localFileUrlToFileUrl,
  toLocalFileUrl,
} from '../src/helpers/local-file-url'

const roundTrip = (filePath: string, windows: boolean) =>
  fileURLToPath(localFileUrlToFileUrl(toLocalFileUrl(filePath)), { windows })

describe('local file addresses', () => {
  it.each([
    '/Users/me/Archive/photo.jpg',
    '/Users/me/My Archive/Song #1 (50%)?.mp4',
    '/Users/me/Ngarridjarrkdurrkmirri/ŋäma é.mov',
  ])('leads back to %s', (filePath) => {
    expect(roundTrip(filePath, false)).toBe(filePath)
  })

  it.each([
    'C:\\Users\\me\\My Archive\\Song #1.mp4',
    '\\\\server\\share\\Archive\\photo.jpg',
  ])('leads back to the Windows path %s', (filePath) => {
    expect(roundTrip(filePath, true)).toBe(filePath)
  })

  it('joins a folder and a relative path', () => {
    expect(toLocalFileUrl('/Archive', '.thumbs/a b.jpg')).toBe(
      'localfile://local/Archive/.thumbs/a%20b.jpg',
    )
  })

  it('gives every file the same origin', () => {
    const hosts = ['/a/b.mp4', 'C:\\a\\b.mp4', '\\\\server\\a\\b.mp4'].map(
      (filePath) => new URL(toLocalFileUrl(filePath)).host,
    )
    expect(hosts).toEqual(['local', 'local', 'local'])
  })
})
