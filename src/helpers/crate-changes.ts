// Works out what has changed in an archive since the server last accepted it, so
// an upload only sends the differences. The format is described for the backend
// in docs/upload-format.md.
//
// The comparison is always against the last *accepted* state, never the previous
// crate: comparing with a crate that was never uploaded would skip its changes.
import {
  buildCrateGraph,
  relationshipKey,
  type CrateGraph,
  type GraphEntity,
  type GraphRelationship,
} from './crate-graph'
import { buildPublicationView, type Crate } from './publication-view'

export const CHANGES_FORMAT_VERSION = 1

// The archive as the server last accepted it. Publishable entities only.
export type AcceptedState = CrateGraph & {
  formatVersion: number
  archiveId: string
  revision: number
}

export type CrateChanges = {
  formatVersion: number
  archiveId: string
  uploadId: string
  baseRevision: number
  entities: {
    created: GraphEntity[]
    updated: GraphEntity[]
    deleted: string[]
  }
  relationships: {
    created: GraphRelationship[]
    deleted: GraphRelationship[]
  }
}

export type ChangeCounts = {
  entitiesCreated: number
  entitiesUpdated: number
  entitiesDeleted: number
  relationshipsCreated: number
  relationshipsDeleted: number
}

// Sorts object keys at every level, so that key order never counts as a change.
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (typeof value !== 'object' || value === null) return value
  return Object.entries(value)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, entry]) => [key, canonical(entry)])
}

function fingerprint(entity: GraphEntity): string {
  return JSON.stringify([
    [...entity.types].sort(),
    canonical(entity.properties),
  ])
}

function getArchiveId(crate: Crate): string {
  const root = crate['@graph']?.find((node) => node['@id'] === './')
  const identifier = root?.['identifier']
  if (typeof identifier !== 'string' || !identifier.trim()) {
    throw new Error(
      'This archive has no identifier. Open the metadata file in the root folder, edit the collection and generate one.',
    )
  }
  return identifier.trim()
}

// Takes the full crate and applies the publishable filter itself, so withheld
// entities can't reach the output. An entity that stops being publishable is
// missing from the filtered crate, so it is reported as deleted.
export function findCrateChanges(
  crate: Crate,
  accepted: AcceptedState | null,
  uploadId: string,
): CrateChanges {
  const archiveId = getArchiveId(crate)
  const current = buildCrateGraph(buildPublicationView(crate))
  // A different identifier means a different archive on the server.
  const base = accepted?.archiveId === archiveId ? accepted : null

  const oldEntities = new Map(
    (base?.entities ?? []).map((entity) => [entity.id, entity]),
  )
  const newIds = new Set(current.entities.map((entity) => entity.id))
  const oldRelationships = new Set(
    (base?.relationships ?? []).map(relationshipKey),
  )
  const newRelationships = new Set(current.relationships.map(relationshipKey))

  return {
    formatVersion: CHANGES_FORMAT_VERSION,
    archiveId,
    uploadId,
    baseRevision: base?.revision ?? 0,
    entities: {
      created: current.entities.filter((entity) => !oldEntities.has(entity.id)),
      updated: current.entities.filter((entity) => {
        const old = oldEntities.get(entity.id)
        return old !== undefined && fingerprint(old) !== fingerprint(entity)
      }),
      deleted: [...oldEntities.keys()].filter((id) => !newIds.has(id)),
    },
    relationships: {
      created: current.relationships.filter(
        (relationship) => !oldRelationships.has(relationshipKey(relationship)),
      ),
      deleted: (base?.relationships ?? []).filter(
        (relationship) => !newRelationships.has(relationshipKey(relationship)),
      ),
    },
  }
}

// The state after the server accepts these changes. Built from the changes
// themselves, so what's saved is exactly what was sent.
export function applyCrateChanges(
  accepted: AcceptedState | null,
  changes: CrateChanges,
  revision: number,
): AcceptedState {
  const base = accepted?.archiveId === changes.archiveId ? accepted : null
  if ((base?.revision ?? 0) !== changes.baseRevision) {
    throw new Error(
      'These changes are out of date. Check for changes again first.',
    )
  }

  const entities = new Map(
    (base?.entities ?? []).map((entity) => [entity.id, entity]),
  )
  for (const id of changes.entities.deleted) entities.delete(id)
  for (const entity of changes.entities.created) entities.set(entity.id, entity)
  for (const entity of changes.entities.updated) entities.set(entity.id, entity)

  const relationships = new Map(
    (base?.relationships ?? []).map((relationship) => [
      relationshipKey(relationship),
      relationship,
    ]),
  )
  for (const relationship of changes.relationships.deleted) {
    relationships.delete(relationshipKey(relationship))
  }
  for (const relationship of changes.relationships.created) {
    relationships.set(relationshipKey(relationship), relationship)
  }

  return {
    formatVersion: CHANGES_FORMAT_VERSION,
    archiveId: changes.archiveId,
    revision,
    entities: [...entities.values()],
    relationships: [...relationships.values()],
  }
}

export function countChanges(changes: CrateChanges): ChangeCounts {
  return {
    entitiesCreated: changes.entities.created.length,
    entitiesUpdated: changes.entities.updated.length,
    entitiesDeleted: changes.entities.deleted.length,
    relationshipsCreated: changes.relationships.created.length,
    relationshipsDeleted: changes.relationships.deleted.length,
  }
}
