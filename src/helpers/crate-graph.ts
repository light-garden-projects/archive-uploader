// Turns an RO-Crate into the two flat lists the server stores: entities, and the
// relationships between them. Every reference to another @id is a relationship;
// everything else stays on the entity as a property. Nothing is dropped except
// the crate's own descriptor, which describes the file rather than the archive.
import type { Crate } from './publication-view'

const CRATE_DESCRIPTOR_ID = 'ro-crate-metadata.json'

export type GraphEntity = {
  id: string
  types: string[]
  properties: Record<string, unknown>
}

export type GraphRelationship = {
  source: string
  property: string
  target: string
}

export type CrateGraph = {
  entities: GraphEntity[]
  relationships: GraphRelationship[]
}

// A pure reference. An object holding anything besides @id is kept whole as a
// property, so its other values aren't lost.
function isReference(value: unknown): value is { '@id': string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { '@id'?: unknown })['@id'] === 'string' &&
    Object.keys(value).length === 1
  )
}

export function relationshipKey(relationship: GraphRelationship): string {
  const { source, property, target } = relationship
  return JSON.stringify([source, property, target])
}

export function buildCrateGraph(crate: Crate): CrateGraph {
  const entities = new Map<string, GraphEntity>()
  const relationships = new Map<string, GraphRelationship>()

  for (const node of crate['@graph'] ?? []) {
    const id = node['@id']
    if (typeof id !== 'string' || !id) {
      throw new Error('The RO-Crate has an entity with no @id.')
    }
    if (id === CRATE_DESCRIPTOR_ID) continue
    if (entities.has(id)) {
      throw new Error(`The RO-Crate has more than one entity called ${id}`)
    }

    const properties: Record<string, unknown> = {}
    for (const [property, value] of Object.entries(node)) {
      if (property === '@id' || property === '@type') continue
      const values = Array.isArray(value) ? (value as unknown[]) : [value]
      for (const target of values.filter(isReference)) {
        const relationship = { source: id, property, target: target['@id'] }
        relationships.set(relationshipKey(relationship), relationship)
      }
      const rest = values.filter((entry) => !isReference(entry))
      if (rest.length > 0 || values.length === 0) {
        properties[property] = Array.isArray(value) ? rest : value
      }
    }

    const type = node['@type'] ?? []
    entities.set(id, {
      id,
      types: (Array.isArray(type) ? type : [type]).map(String),
      properties,
    })
  }

  return {
    entities: [...entities.values()],
    relationships: [...relationships.values()],
  }
}
