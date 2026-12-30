import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { localFileResponse, parseByteRange } from '../src/helpers/file-range'

describe('parseByteRange', () => {
  it.each([
    ['bytes=0-', { start: 0, end: 9 }],
    ['bytes=4-', { start: 4, end: 9 }],
    ['bytes=2-5', { start: 2, end: 5 }],
    ['bytes=2-500', { start: 2, end: 9 }],
    ['bytes=-3', { start: 7, end: 9 }],
    ['bytes=-500', { start: 0, end: 9 }],
  ])('reads %s of a 10-byte file', (header, expected) => {
    expect(parseByteRange(header, 10)).toEqual(expected)
  })

  it.each(['bytes=10-', 'bytes=5-2', 'bytes=-', 'bytes=-0', 'bytes=a-b', ''])(
    'rejects %j',
    (header) => {
      expect(parseByteRange(header, 10)).toBeNull()
    },
  )
})

describe('localFileResponse', () => {
  let root: string
  let file: string
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'balachi-range-'))
    file = path.join(root, 'song one.mp4')
    await writeFile(file, '0123456789')
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('returns only the requested bytes', async () => {
    const response = await localFileResponse(file, 'bytes=2-5')
    expect(response.status).toBe(206)
    expect(response.headers.get('content-range')).toBe('bytes 2-5/10')
    expect(response.headers.get('content-length')).toBe('4')
    expect(response.headers.get('content-type')).toBe('video/mp4')
    expect(await response.text()).toBe('2345')
  })

  it('returns the whole file when no part is asked for', async () => {
    const response = await localFileResponse(file, null)
    expect(response.status).toBe(200)
    expect(response.headers.get('content-length')).toBe('10')
    expect(await response.text()).toBe('0123456789')
  })

  it('reports ranges and files that do not exist', async () => {
    expect((await localFileResponse(file, 'bytes=50-')).status).toBe(416)
    expect(
      (await localFileResponse(path.join(root, 'gone.mp4'), 'bytes=0-')).status,
    ).toBe(404)
  })
})
