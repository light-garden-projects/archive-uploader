/**
 * Generates the data format page: every field and relationship an entity can
 * have, for whoever builds the backend. Read from the app's configuration, so it
 * can't go out of date. The build fails if a field has no description, or a
 * relationship doesn't say what it points to.
 *
 * Output (relative to the help-site out/ directory):
 *   data-format/index.html   (from help-site/data-format.html)
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { getFieldDescription } from '../src/config/field-labels'
import {
  getControlledVocabularyForField,
  isMultiSelectField,
  type ControlledVocabularySource,
} from '../src/config/field-vocabularies'
import {
  getEntityFieldModel,
  type EditableEntityType,
} from '../src/types/types'
import { escapeHtml } from './html'

const REFERENCE_PREFIX = 'isRef_'

type EntityInfo = { name: string; types: string; note?: string }

// The types that reach the backend, in reading order.
const ENTITIES = {
  RepositoryObject: { name: 'Item', types: '["RepositoryObject"]' },
  RepositoryCollection: {
    name: 'Collection',
    types: '["Dataset", "RepositoryCollection"]',
    note: 'The main collection always has the id "./". Its identifier is the archiveId.',
  },
  Person: { name: 'Person', types: '["Person"]' },
  Organization: { name: 'Organisation', types: '["Organization"]' },
  Place: { name: 'Place', types: '["Place"]' },
  Language: { name: 'Language', types: '["Language"]' },
  'ldac:DataReuseLicense': {
    name: 'Licence',
    types: '["ldac:DataReuseLicense"]',
    note: 'A licence saved as a file also has the type "File".',
  },
  DefinedTerm: { name: 'Tag', types: '["DefinedTerm"]' },
  File: {
    name: 'File',
    types: '["File"]',
    note: 'The id is the path of the file inside the archive.',
  },
} satisfies Partial<Record<EditableEntityType, EntityInfo>>

type EntityType = keyof typeof ENTITIES
const ENTITY_TYPES = Object.keys(ENTITIES) as EntityType[]
const NOT_FILES = ENTITY_TYPES.filter((type) => type !== 'File')

const VOCABULARY_TARGETS: Record<ControlledVocabularySource, EntityType> = {
  People: 'Person',
  Languages: 'Language',
  Places: 'Place',
  Licenses: 'ldac:DataReuseLicense',
  RepositoryCollection: 'RepositoryCollection',
  Tags: 'DefinedTerm',
  Organization: 'Organization',
}

const DATE = 'Date, YYYY-MM-DD'
const NUMBER = 'Number, as text'
const TRUE_FALSE = '"TRUE" or "FALSE"'

// Everything else is text.
const VALUE_KINDS: Record<string, string> = {
  birthDate: DATE,
  dateCreated: DATE,
  datePublished: DATE,
  'custom:dateAdded': DATE,
  width: NUMBER,
  height: NUMBER,
  depth: NUMBER,
  latitude: NUMBER,
  longitude: NUMBER,
  'custom:isPublishable': TRUE_FALSE,
  'ldac:metadataIsPublic': TRUE_FALSE,
  'ldac:allowTextIndex': TRUE_FALSE,
}

type Field = { name: string; kind: string; meaning: string }
type Relationship = {
  name: string
  targets: EntityType[]
  many: boolean
  meaning: string
}

// Added by the app or the converter, so not in the app's list of fields.
const MEMBER_OF: Relationship = {
  name: 'pcdm:memberOf',
  targets: ['RepositoryCollection'],
  many: false,
  meaning: 'The collection this belongs to.',
}
const EXTRA_RELATIONSHIPS: Partial<Record<EntityType, Relationship[]>> = {
  RepositoryObject: [
    {
      name: 'tag_…',
      targets: ['DefinedTerm'],
      many: true,
      meaning:
        "Tags. Each of an archive's tag lists has its own relationship, named after the list: a list called Topics gives tag_Topics.",
    },
  ],
  RepositoryCollection: [
    {
      name: 'pcdm:hasMember',
      targets: NOT_FILES,
      many: true,
      meaning: 'Everything in this collection. The reverse of pcdm:memberOf.',
    },
  ],
}
const PLANNED = 'Planned for media uploads. Not sent yet.'
const EXTRA_FIELDS: Partial<Record<EntityType, Field[]>> = {
  File: [
    {
      name: 'contentSize',
      kind: NUMBER,
      meaning: `The size of the file in bytes. ${PLANNED}`,
    },
    {
      name: 'sha512',
      kind: 'Text',
      meaning: `The SHA-512 hash of the file's contents. ${PLANNED}`,
    },
    {
      name: 'contentUrl',
      kind: 'Text',
      meaning: `Where the file can be downloaded. ${PLANNED}`,
    },
  ],
}

function getTargets(type: EntityType, field: string): EntityType[] {
  if (field === 'isRef_image' || field === 'isRef_hasPart') return ['File']
  if (type === 'File' && field === 'isRef_isPartOf') {
    return NOT_FILES.filter((owner) => owner !== 'RepositoryCollection')
  }
  const vocabulary = getControlledVocabularyForField(field)
  if (!vocabulary) {
    throw new Error(
      `${field} (${type}) doesn't say what it points to. Add it to FIELD_VOCABULARIES in src/config/field-vocabularies.ts.`,
    )
  }
  return [VOCABULARY_TARGETS[vocabulary]]
}

function describe(type: EntityType): {
  fields: Field[]
  relationships: Relationship[]
} {
  const fields: Field[] = []
  const relationships: Relationship[] = []

  for (const field of getEntityFieldModel(type)) {
    // @id and @type are sent separately. Columns starting with a dot are only
    // used in the spreadsheet.
    if (field.startsWith('@') || field.startsWith('.')) continue
    const meaning = getFieldDescription(field, type)
    if (!meaning) {
      throw new Error(
        `${field} (${type}) has no description. Add one in src/config/field-labels.ts.`,
      )
    }
    if (field.startsWith(REFERENCE_PREFIX)) {
      relationships.push({
        name: field.slice(REFERENCE_PREFIX.length),
        targets: getTargets(type, field),
        many:
          isMultiSelectField(field) ||
          field === 'isRef_hasPart' ||
          type === 'File',
        meaning,
      })
    } else {
      fields.push({ name: field, kind: VALUE_KINDS[field] ?? 'Text', meaning })
    }
  }

  fields.push(...(EXTRA_FIELDS[type] ?? []))
  relationships.push(...(EXTRA_RELATIONSHIPS[type] ?? []))
  if (type !== 'File') relationships.push(MEMBER_OF)
  return { fields, relationships }
}

const code = (value: string) => `<code>${escapeHtml(value)}</code>`

const entityLinks = (types: EntityType[]) =>
  types
    .map((type) => `<a href="#${anchor(type)}">${ENTITIES[type].name}</a>`)
    .join(', ')

const anchor = (type: EntityType) => ENTITIES[type].name.toLowerCase()

function renderTable(headings: string[], rows: string[][]): string {
  const row = (tag: string, cells: string[]) =>
    `<tr>${cells.map((cell) => `<${tag}>${cell}</${tag}>`).join('')}</tr>`
  return [
    '<div class="table-scroll"><table>',
    `<thead>${row('th', headings)}</thead>`,
    `<tbody>${rows.map((cells) => row('td', cells)).join('\n')}</tbody>`,
    '</table></div>',
  ].join('\n')
}

function renderEntity(type: EntityType): string {
  const { name, types, note }: EntityInfo = ENTITIES[type]
  const { fields, relationships } = describe(type)
  return [
    `<section class="format-entity" id="${anchor(type)}">`,
    `<h2>${name}</h2>`,
    `<p>Types: ${code(types)}${note ? `. ${escapeHtml(note)}` : ''}</p>`,
    '<h3>Fields</h3>',
    renderTable(
      ['Name', 'Value', 'Meaning'],
      fields.map((field) => [
        code(field.name),
        escapeHtml(field.kind),
        escapeHtml(field.meaning),
      ]),
    ),
    '<h3>Relationships</h3>',
    renderTable(
      ['Name', 'Points to', 'How many', 'Meaning'],
      relationships.map((relationship) => [
        code(relationship.name),
        entityLinks(relationship.targets),
        relationship.many ? 'Many' : 'One',
        escapeHtml(relationship.meaning),
      ]),
    ),
    '</section>',
  ].join('\n')
}

// One row for each relationship name, or more if it points to different things.
function renderAllRelationships(): string {
  const rows = new Map<
    string,
    { name: string; sources: EntityType[]; targets: EntityType[] }
  >()
  for (const type of ENTITY_TYPES) {
    for (const { name, targets } of describe(type).relationships) {
      const key = `${name} ${targets.join()}`
      const row = rows.get(key) ?? { name, sources: [], targets }
      row.sources.push(type)
      rows.set(key, row)
    }
  }
  return renderTable(
    ['From', 'Relationship', 'To'],
    [...rows.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map(({ name, sources, targets }) => [
        entityLinks(sources),
        code(name),
        entityLinks(targets),
      ]),
  )
}

export function buildDataFormat(outDir: string, helpDir: string): void {
  let html = readFileSync(join(helpDir, 'data-format.html'), 'utf8')
  const replacements: Record<string, string> = {
    '<!--ENTITY_LINKS-->': entityLinks(ENTITY_TYPES),
    '<!--ALL_RELATIONSHIPS-->': renderAllRelationships(),
    '<!--ENTITIES-->': ENTITY_TYPES.map(renderEntity).join('\n'),
  }
  for (const [token, value] of Object.entries(replacements)) {
    if (!html.includes(token)) {
      throw new Error(`data-format.html is missing the ${token} placeholder.`)
    }
    html = html.split(token).join(value)
  }

  const pageDir = join(outDir, 'data-format')
  mkdirSync(pageDir, { recursive: true })
  writeFileSync(join(pageDir, 'index.html'), html, 'utf8')
  console.log(`Data format page built: ${join(pageDir, 'index.html')}`)
}
