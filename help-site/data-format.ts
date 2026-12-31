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

// The types that reach the backend, in reading order, with anything a developer
// should know about them.
const ENTITY_NOTES = {
  RepositoryObject: 'A photo, recording, document or object.',
  RepositoryCollection:
    'A group of entities. It has two types: Dataset and RepositoryCollection. The main collection always has the id "./", and its identifier is the archiveId.',
  Person: '',
  Organization: '',
  Place: '',
  Language: '',
  'ldac:DataReuseLicense':
    'A licence. One saved as a file also has the type File.',
  DefinedTerm: 'A tag.',
  File: 'Its id is the path of the file inside the archive.',
} satisfies Partial<Record<EditableEntityType, string>>

type EntityType = keyof typeof ENTITY_NOTES
const ENTITY_TYPES = Object.keys(ENTITY_NOTES) as EntityType[]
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

// The app's help text calls everything an item. Its users know that word, but the
// backend says entity.
const sayEntity = (text: string) =>
  text.replace(/\bitems\b/g, 'entities').replace(/\bitem\b/g, 'entity')

function renderTypes(types: EntityType[]): string {
  if (types.length === ENTITY_TYPES.length) return 'All'
  if (NOT_FILES.every((type) => types.includes(type))) {
    return `All except ${code('File')}`
  }
  return types.map(code).join(', ')
}

type Meaning = { text: string; types: EntityType[] }

// Some fields mean different things on different types. The most common meaning
// goes first, without a label unless another is just as common.
function renderMeanings(meanings: Meaning[]): string {
  const sorted = [...meanings].sort((a, b) => b.types.length - a.types.length)
  const hasMain =
    sorted.length === 1 || sorted[0].types.length > sorted[1].types.length
  return sorted
    .map(({ text, types }, index) => {
      const meaning = escapeHtml(sayEntity(text))
      return hasMain && index === 0
        ? meaning
        : `${renderTypes(types)}: ${meaning}`
    })
    .join('<br />')
}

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

type Row<T> = T & { types: EntityType[]; meanings: Meaning[] }

// One row for everything with the same key, noting which types use it. The ones
// used by the most types come first.
function groupByKey<T extends { meaning: string }>(
  listFor: (type: EntityType) => T[],
  keyOf: (entry: T) => string,
): Row<T>[] {
  const rows = new Map<string, Row<T>>()
  for (const type of ENTITY_TYPES) {
    for (const entry of listFor(type)) {
      const key = keyOf(entry)
      const row = rows.get(key) ?? { ...entry, types: [], meanings: [] }
      row.types.push(type)
      const known = row.meanings.find(({ text }) => text === entry.meaning)
      if (known) known.types.push(type)
      else row.meanings.push({ text: entry.meaning, types: [type] })
      rows.set(key, row)
    }
  }
  return [...rows.values()].sort((a, b) => b.types.length - a.types.length)
}

function renderFields(): string {
  const rows = groupByKey(
    (type) => describe(type).fields,
    ({ name }) => name,
  )
  return renderTable(
    ['Name', 'Used on', 'Value', 'Meaning'],
    rows.map(({ name, types, kind, meanings }) => [
      code(name),
      renderTypes(types),
      escapeHtml(kind),
      renderMeanings(meanings),
    ]),
  )
}

// A relationship has more than one row if it points to different things.
function renderRelationships(): string {
  const rows = groupByKey(
    (type) => describe(type).relationships,
    ({ name, targets, many }) => [name, many, ...targets].join(' '),
  )
  return renderTable(
    ['From', 'Relationship', 'To', 'How many', 'Meaning'],
    rows.map(({ name, types, targets, many, meanings }) => [
      renderTypes(types),
      code(name),
      renderTypes(targets),
      many ? 'Many' : 'One',
      renderMeanings(meanings),
    ]),
  )
}

const renderEntityTypes = () =>
  ENTITY_TYPES.map((type) => {
    const note: string = ENTITY_NOTES[type]
    return `<li>${code(type)}${note ? `: ${escapeHtml(note)}` : ''}</li>`
  }).join('\n')

export function buildDataFormat(outDir: string, helpDir: string): void {
  let html = readFileSync(join(helpDir, 'data-format.html'), 'utf8')
  const replacements: Record<string, string> = {
    '<!--ENTITY_TYPES-->': renderEntityTypes(),
    '<!--FIELDS-->': renderFields(),
    '<!--RELATIONSHIPS-->': renderRelationships(),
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
