import { describe, expect, it } from 'vitest'
import {
  buildPublicationView,
  type Crate,
  type CrateNode,
} from '../src/helpers/publication-view'
import { buildPublicCrate } from '../src/helpers/public-crate'

const ref = (id: string) => ({ '@id': id })

const makeCrate = (): Crate => ({
  '@graph': [
    { '@id': 'ro-crate-metadata.json', '@type': 'CreativeWork' },
    {
      '@id': './',
      '@type': 'Dataset',
      hasPart: [ref('#open'), ref('#closed')],
    },
    {
      '@id': '#open',
      '@type': 'RepositoryObject',
      'custom:isPublishable': 'TRUE',
      creator: ref('#unflagged'),
      mentions: [ref('#closed')],
      sameAs: ref('https://example.org/open'),
    },
    {
      '@id': '#closed',
      '@type': 'RepositoryObject',
      'custom:isPublishable': 'FALSE',
    },
    { '@id': '#unflagged', '@type': 'Person', name: 'Example Person' },
    { '@id': 'open.jpg', '@type': 'File', isPartOf: ref('#open') },
    { '@id': 'open.mov', '@type': 'File', isPartOf: ref('#open'), url: 'x' },
    { '@id': 'closed.jpg', '@type': 'File', isPartOf: ref('#closed') },
    { '@id': 'ownerless.jpg', '@type': 'File' },
    {
      '@id': 'shared.jpg',
      '@type': 'File',
      isPartOf: [ref('#closed'), ref('#open')],
    },
  ],
})

const nodeById = (crate: Crate, id: string): CrateNode | undefined =>
  crate['@graph']?.find((node) => node['@id'] === id)

describe('buildPublicationView', () => {
  it('keeps only publishable entities and the files they own', () => {
    const view = buildPublicationView(makeCrate())
    expect(view['@graph']?.map((node) => node['@id'])).toEqual([
      'ro-crate-metadata.json',
      './',
      '#open',
      'open.jpg',
      'open.mov',
      'shared.jpg',
    ])
  })

  it('leaves no trace of withheld entities in the output', () => {
    const json = JSON.stringify(buildPublicationView(makeCrate()))
    for (const id of ['#closed', '#unflagged', 'closed.jpg', 'ownerless.jpg']) {
      expect(json).not.toContain(`"${id}"`)
    }
  })

  it('keeps external references and does not change its input', () => {
    const input = makeCrate()
    const view = buildPublicationView(input)
    expect(nodeById(view, '#open')?.sameAs).toEqual(
      ref('https://example.org/open'),
    )
    expect(input).toEqual(makeCrate())
  })

  it.each(['', 'yes', 'FALSE', undefined])(
    'withholds an entity whose flag is %j',
    (flag) => {
      const view = buildPublicationView({
        '@graph': [{ '@id': '#x', 'custom:isPublishable': flag }],
      })
      expect(view['@graph']).toEqual([])
    },
  )
})

describe('buildPublicCrate', () => {
  it('links published images to derivatives and gives other files no URL', () => {
    const crate = buildPublicCrate({
      view: buildPublicationView(makeCrate()),
      derivatives: [
        {
          path: 'open.jpg',
          originalSha512: 'original',
          derivativeSha512: 'derived',
          derivativeContentSize: '10',
        },
      ],
      depositBaseUrl: 'https://deposit.example/',
    })
    expect(nodeById(crate, 'open.jpg')).toMatchObject({
      contentUrl: 'https://deposit.example/derivatives/open.jpg',
      sha512: 'derived',
      contentSize: '10',
      encodingFormat: 'image/jpeg',
    })
    const video = nodeById(crate, 'open.mov')
    expect(video).toBeDefined()
    expect(video).not.toHaveProperty('url')
    expect(video).not.toHaveProperty('contentUrl')
  })
})
