import { describe, expect, it } from 'vitest'
import {
  deriveFileRowsFromItems,
  parseHasPartPaths,
} from '../src/helpers/file-linkage'

describe('parseHasPartPaths', () => {
  it('normalises separators and prefixes, dropping blanks and duplicates', () => {
    expect(
      parseHasPartPaths(' ./Data/a.jpg, Data\\a.jpg, , /Data/b.mov '),
    ).toEqual(['Data/a.jpg', 'Data/b.mov'])
  })

  it('returns nothing for an empty cell', () => {
    expect(parseHasPartPaths('')).toEqual([])
  })
})

describe('deriveFileRowsFromItems', () => {
  it('describes a linked file and its owner', () => {
    const [row] = deriveFileRowsFromItems([
      { itemId: '#one', hasPart: 'Data/clip.jpg' },
    ])
    expect(row).toMatchObject({
      '@id': 'Data/clip.jpg',
      '@type': 'File',
      '.folder': 'Data',
      '.filename': 'clip.jpg',
      encodingFormat: 'image/jpeg',
      isRef_isPartOf: '#one',
    })
  })

  it('gives a file shared by several items one row listing each owner once', () => {
    const rows = deriveFileRowsFromItems([
      { itemId: '#one', hasPart: 'shared.jpg', image: 'shared.jpg' },
      { itemId: '#two', hasPart: './shared.jpg' },
    ])
    expect(rows).toHaveLength(1)
    expect(rows[0].isRef_isPartOf).toBe('#one, #two')
    expect(rows[0]['.folder']).toBe('.')
  })

  it('registers the item image and skips rows without an id', () => {
    const rows = deriveFileRowsFromItems([
      { itemId: '#one', hasPart: '', image: 'cover.png' },
      { itemId: ' ', hasPart: 'orphan.jpg' },
    ])
    expect(rows.map((row) => row['@id'])).toEqual(['cover.png'])
  })
})
