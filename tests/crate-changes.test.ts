import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { buildCrateGraph, relationshipKey } from '../src/helpers/crate-graph'
import {
  applyCrateChanges,
  countChanges,
  findCrateChanges,
  type AcceptedState,
  type CrateChanges,
} from '../src/helpers/crate-changes'
import {
  buildPublicationView,
  type Crate,
  type CrateNode,
} from '../src/helpers/publication-view'

const ARCHIVE_ID = 'arcp://uuid,00000000-0000-4000-8000-000000000000/'
const ref = (id: string) => ({ '@id': id })

const root = (extra: Record<string, unknown> = {}): CrateNode => ({
  '@id': './',
  '@type': ['Dataset', 'RepositoryCollection'],
  name: 'Example archive',
  identifier: ARCHIVE_ID,
  ...extra,
})
const item = (id: string, extra: Record<string, unknown> = {}): CrateNode => ({
  '@id': id,
  '@type': 'RepositoryObject',
  name: `Item ${id}`,
  'custom:isPublishable': 'TRUE',
  ...extra,
})
const person = (id: string, extra: Record<string, unknown> = {}): CrateNode =>
  item(id, { '@type': 'Person', name: `Person ${id}`, ...extra })

const crateOf = (...nodes: CrateNode[]): Crate => ({
  '@graph': [
    {
      '@id': 'ro-crate-metadata.json',
      '@type': 'CreativeWork',
      about: ref('./'),
    },
    ...nodes,
  ],
})

const accept = (crate: Crate): AcceptedState =>
  applyCrateChanges(null, findCrateChanges(crate, null, 'first'), 1)

const between = (before: Crate, after: Crate): CrateChanges =>
  findCrateChanges(after, accept(before), 'second')

const NO_CHANGES: Pick<CrateChanges, 'entities' | 'relationships'> = {
  entities: { created: [], updated: [], deleted: [] },
  relationships: { created: [], deleted: [] },
}

describe('findCrateChanges', () => {
  const base = crateOf(
    root(),
    person('#ann'),
    person('#bob'),
    item('#song', { creator: ref('#ann'), description: 'Old' }),
  )

  it('lists everything as new the first time, without the crate descriptor', () => {
    const changes = findCrateChanges(base, null, 'first')
    expect(changes).toMatchObject({ archiveId: ARCHIVE_ID, baseRevision: 0 })
    expect(changes.entities.created.map((entity) => entity.id)).toEqual([
      './',
      '#ann',
      '#bob',
      '#song',
    ])
    expect(changes.relationships.created).toEqual([
      { source: '#song', property: 'creator', target: '#ann' },
    ])
  })

  it('finds nothing when nothing changed, whatever the order', () => {
    const before = crateOf(
      root(),
      person('#ann'),
      person('#bob'),
      item('#song', { mentions: [ref('#ann'), ref('#bob')] }),
    )
    const after: Crate = {
      '@graph': [...before['@graph']!].reverse().map((node) => {
        const copy = Object.fromEntries(
          Object.entries(node).reverse(),
        ) as CrateNode
        if (node['@id'] === '#song') {
          copy['mentions'] = [ref('#bob'), ref('#ann')]
        }
        return copy
      }),
    }
    expect(between(before, after)).toMatchObject({
      baseRevision: 1,
      ...NO_CHANGES,
    })
  })

  it('finds a created entity and its relationship', () => {
    const changes = between(
      base,
      crateOf(
        ...base['@graph']!.slice(1),
        item('#new', { creator: ref('#bob') }),
      ),
    )
    expect(changes.entities).toMatchObject({
      created: [{ id: '#new', types: ['RepositoryObject'] }],
      updated: [],
      deleted: [],
    })
    expect(changes.relationships).toEqual({
      created: [{ source: '#new', property: 'creator', target: '#bob' }],
      deleted: [],
    })
  })

  it('sends every property of an edited entity', () => {
    const changes = between(
      base,
      crateOf(
        root(),
        person('#ann'),
        person('#bob'),
        item('#song', { creator: ref('#ann'), description: 'New' }),
      ),
    )
    expect(changes.entities).toEqual({
      created: [],
      deleted: [],
      updated: [
        {
          id: '#song',
          types: ['RepositoryObject'],
          properties: {
            name: 'Item #song',
            'custom:isPublishable': 'TRUE',
            description: 'New',
          },
        },
      ],
    })
    expect(changes.relationships).toEqual(NO_CHANGES.relationships)
  })

  it('reports a removed property as an edit', () => {
    const changes = between(
      base,
      crateOf(
        root(),
        person('#ann'),
        person('#bob'),
        item('#song', { creator: ref('#ann') }),
      ),
    )
    expect(changes.entities.updated[0].properties).not.toHaveProperty(
      'description',
    )
  })

  it('swaps a relationship without calling the entity edited', () => {
    const changes = between(
      base,
      crateOf(
        root(),
        person('#ann'),
        person('#bob'),
        item('#song', { creator: ref('#bob'), description: 'Old' }),
      ),
    )
    expect(changes.entities).toEqual(NO_CHANGES.entities)
    expect(changes.relationships).toEqual({
      created: [{ source: '#song', property: 'creator', target: '#bob' }],
      deleted: [{ source: '#song', property: 'creator', target: '#ann' }],
    })
  })

  it('only adds one when a single reference becomes a list', () => {
    const changes = between(
      base,
      crateOf(
        root(),
        person('#ann'),
        person('#bob'),
        item('#song', {
          creator: [ref('#ann'), ref('#bob'), ref('#bob')],
          description: 'Old',
        }),
      ),
    )
    expect(changes.entities).toEqual(NO_CHANGES.entities)
    expect(changes.relationships).toEqual({
      created: [{ source: '#song', property: 'creator', target: '#bob' }],
      deleted: [],
    })
  })

  it('finds a deleted entity and its relationships', () => {
    const changes = between(
      base,
      crateOf(root(), person('#ann'), person('#bob')),
    )
    expect(changes.entities).toEqual({
      created: [],
      updated: [],
      deleted: ['#song'],
    })
    expect(changes.relationships.deleted).toEqual([
      { source: '#song', property: 'creator', target: '#ann' },
    ])
  })

  it('treats a changed type as an edit, but not a type written as a list', () => {
    const before = crateOf(root(), item('#x'))
    expect(
      between(before, crateOf(root(), item('#x', { '@type': 'Event' })))
        .entities.updated,
    ).toHaveLength(1)
    expect(
      between(
        before,
        crateOf(root(), item('#x', { '@type': ['RepositoryObject'] })),
      ),
    ).toMatchObject(NO_CHANGES)
  })

  it('keeps relationships to things outside the archive', () => {
    const license = 'https://example.org/licence'
    const changes = findCrateChanges(
      crateOf(root({ license: ref(license) })),
      null,
      'first',
    )
    expect(changes.relationships.created).toEqual([
      { source: './', property: 'license', target: license },
    ])
  })

  it('starts again when the archive identifier is different', () => {
    const other = crateOf(root({ identifier: 'arcp://uuid,other/' }))
    expect(between(base, other)).toMatchObject({
      archiveId: 'arcp://uuid,other/',
      baseRevision: 0,
      entities: { created: [{ id: './' }], deleted: [] },
    })
  })

  it('refuses an archive with no identifier or a repeated entity', () => {
    expect(() =>
      findCrateChanges(crateOf(root({ identifier: ' ' })), null, 'x'),
    ).toThrow('no identifier')
    expect(() =>
      findCrateChanges(crateOf(root(), item('#x'), item('#x')), null, 'x'),
    ).toThrow('more than one entity called #x')
  })
})

describe('unpublishable items', () => {
  const secret = { name: 'SECRET', 'custom:isPublishable': 'FALSE' }

  it.each(['FALSE', '', undefined])(
    'never appear when the flag is %j',
    (flag) => {
      const hidden = item('#hidden', {
        ...secret,
        'custom:isPublishable': flag,
        hasPart: ref('hidden.jpg'),
      })
      if (flag === undefined) delete hidden['custom:isPublishable']
      const changes = findCrateChanges(
        crateOf(
          root({ 'pcdm:hasMember': [ref('#shown'), ref('#hidden')] }),
          item('#shown', { mentions: ref('#hidden') }),
          hidden,
          {
            '@id': 'hidden.jpg',
            '@type': 'File',
            name: 'SECRET',
            isPartOf: ref('#hidden'),
          },
        ),
        null,
        'first',
      )
      expect(changes.entities.created.map((entity) => entity.id)).toEqual([
        './',
        '#shown',
      ])
      expect(JSON.stringify(changes)).not.toMatch(/hidden|SECRET/)
    },
  )

  it('are deleted from the server once unticked, sending only ids', () => {
    const changes = between(
      crateOf(root(), person('#ann'), item('#x', { creator: ref('#ann') })),
      crateOf(
        root(),
        person('#ann'),
        item('#x', { ...secret, creator: ref('#ann') }),
      ),
    )
    expect(changes.entities).toEqual({
      created: [],
      updated: [],
      deleted: ['#x'],
    })
    expect(changes.relationships).toEqual({
      created: [],
      deleted: [{ source: '#x', property: 'creator', target: '#ann' }],
    })
    expect(JSON.stringify(changes)).not.toContain('SECRET')
  })
})

describe('applyCrateChanges', () => {
  const sorted = (graph: ReturnType<typeof buildCrateGraph>) => ({
    entities: [...graph.entities].sort((a, b) => (a.id < b.id ? -1 : 1)),
    relationships: graph.relationships.map(relationshipKey).sort(),
  })

  it('turns the old archive into exactly the new one, for random archives', () => {
    // Repeatable random numbers, so a failure can be reproduced.
    let seed = 42
    const random = (max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return Math.floor((seed / 2147483648) * max)
    }
    const randomCrate = () => {
      const ids = Array.from({ length: 12 }, (_, i) => `#e${i}`)
      const nodes = ids
        .filter(() => random(4) > 0)
        .map((id) => {
          const node = item(id, {
            name: `n${random(3)}`,
            'custom:isPublishable': random(5) > 0 ? 'TRUE' : 'FALSE',
          })
          if (random(2)) node['size'] = [random(2), 'cm']
          for (const property of ['creator', 'mentions']) {
            const targets = ids.filter(() => random(6) === 0).map(ref)
            if (targets.length) {
              node[property] = targets.length === 1 ? targets[0] : targets
            }
          }
          return node
        })
      return crateOf(root({ name: `r${random(2)}` }), ...nodes)
    }

    let accepted: AcceptedState | null = null
    let editsSeen = 0
    for (let revision = 1; revision <= 500; revision += 1) {
      const crate = randomCrate()
      const changes = findCrateChanges(crate, accepted, String(revision))
      editsSeen += countChanges(changes).entitiesUpdated
      accepted = applyCrateChanges(accepted, changes, revision)
      expect(sorted(accepted)).toEqual(
        sorted(buildCrateGraph(buildPublicationView(crate))),
      )
      expect(findCrateChanges(crate, accepted, 'again')).toMatchObject(
        NO_CHANGES,
      )
    }
    expect(editsSeen).toBeGreaterThan(100)
  })

  it('refuses changes based on an older revision', () => {
    const crate = crateOf(root())
    const changes = findCrateChanges(crate, null, 'first')
    expect(() => applyCrateChanges(accept(crate), changes, 2)).toThrow(
      'out of date',
    )
  })
})

describe('docs/upload-format.md', () => {
  it('shows a real example', () => {
    const before = crateOf(
      root(),
      person('#Person_ann', { name: 'Ann Example' }),
      item('#RepositoryObject_song', {
        name: 'Morning song',
        creator: ref('#Person_ann'),
      }),
      item('#RepositoryObject_photo', {
        name: 'Old photo',
        creator: ref('#Person_ann'),
      }),
    )
    const after = crateOf(
      root(),
      person('#Person_ann', { name: 'Ann Example' }),
      person('#Person_ben', { name: 'Ben Example' }),
      item('#RepositoryObject_song', {
        name: 'Morning song, 1998',
        creator: [ref('#Person_ann'), ref('#Person_ben')],
      }),
    )
    const doc = readFileSync(
      path.join(__dirname, '../docs/upload-format.md'),
      'utf8',
    )
    const example = /```json\n([\s\S]*?)```/.exec(doc)?.[1] ?? ''
    expect(JSON.parse(example)).toEqual({
      ...between(before, after),
      uploadId: '5f0c3b52-0f4e-4c55-9d3e-2f8a3c1b7e10',
    })
  })
})
