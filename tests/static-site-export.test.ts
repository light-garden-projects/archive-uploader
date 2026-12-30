import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Crate } from '../src/helpers/publication-view'
import { exportStaticSite } from '../src/helpers/static-site-export'

const ref = (id: string) => ({ '@id': id })
const file = (id: string, encodingFormat: string) => ({
  '@id': id,
  '@type': 'File',
  encodingFormat,
  isPartOf: ref('#item'),
})

describe('exportStaticSite', () => {
  let root: string
  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'balachi-static-'))
    await mkdir(path.join(root, 'Data'))
    await sharp({
      create: { width: 8, height: 8, channels: 3, background: 'red' },
    })
      .png()
      .toFile(path.join(root, 'Data/good.png'))
    await writeFile(path.join(root, 'Data/broken.png'), 'not an image')
    await writeFile(path.join(root, 'Data/clip.mov'), 'video')
  })
  afterEach(() => rm(root, { recursive: true, force: true }))

  it('publishes compressed images, repoints references and drops failures', async () => {
    const crate: Crate = {
      '@graph': [
        { '@id': './', '@type': 'Dataset' },
        {
          '@id': '#item',
          '@type': 'RepositoryObject',
          'custom:isPublishable': 'TRUE',
          image: ref('Data/good.png'),
          hasPart: [
            ref('Data/good.png'),
            ref('Data/broken.png'),
            ref('Data/clip.mov'),
          ],
        },
        file('Data/good.png', 'image/png'),
        file('Data/broken.png', 'image/png'),
        file('Data/clip.mov', 'video/quicktime'),
      ],
    }
    // Left over from an earlier export; must not survive.
    await mkdir(path.join(root, '.static-site'))
    await writeFile(path.join(root, '.static-site/stale.txt'), 'old')

    const result = await exportStaticSite({
      crate,
      rootFolder: root,
      collectionId: '../my/collection',
    })

    expect(result).toMatchObject({ imagesWritten: 1, nonImageCount: 1 })
    expect(result.failures.map((failure) => failure.path)).toEqual([
      'Data/broken.png',
    ])
    expect(path.dirname(result.dataDir)).toBe(
      path.join(root, '.static-site/data'),
    )
    expect(existsSync(path.join(root, '.static-site/stale.txt'))).toBe(false)
    expect(existsSync(path.join(result.dataDir, 'Data/good.jpg'))).toBe(true)
    // Non-image files are described but their bytes are never published.
    expect(existsSync(path.join(result.dataDir, 'Data/clip.mov'))).toBe(false)

    const written = JSON.parse(
      await readFile(result.cratePath, 'utf8'),
    ) as Crate
    const item = written['@graph']?.find((node) => node['@id'] === '#item')
    expect(item?.image).toEqual(ref('./Data/good.jpg'))
    expect(item?.hasPart).toEqual([
      ref('./Data/good.jpg'),
      ref('Data/clip.mov'),
    ])
    expect(JSON.stringify(written)).not.toContain('broken.png')
  })
})
