// Reads and writes the two files behind an upload, in <root>/.publish/:
// - changes.json: what would be sent next
// - last-upload.json: the archive as the server last accepted it
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  applyCrateChanges,
  CHANGES_FORMAT_VERSION,
  countChanges,
  findCrateChanges,
  listWithheld,
  nameChanges,
  type AcceptedState,
  type ChangeCounts,
  type ChangeNames,
  type CrateChanges,
  type WithheldNames,
} from './crate-changes'
import type { Crate } from './publication-view'
import { PUBLISH_DIR_NAME } from './publish-manifest'

const CHANGES_FILENAME = 'changes.json'
const LAST_UPLOAD_FILENAME = 'last-upload.json'

// `simulated` marks a state saved by hand before uploading existed. The server
// never saw it, so real uploads must ignore it.
type SavedState = AcceptedState & { simulated?: boolean }

export type ChangesSummary = {
  uploadId: string
  changesPath: string
  isFirstUpload: boolean
  counts: ChangeCounts
  names: ChangeNames
  withheld: WithheldNames
}

const publishPath = (rootFolder: string, name: string): string =>
  path.join(rootFolder, PUBLISH_DIR_NAME, name)

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
  // Rename into place, so an interrupted write can't leave half a file.
  const temporaryPath = `${filePath}.tmp`
  await writeFile(temporaryPath, JSON.stringify(value, null, 2) + '\n', 'utf8')
  await rename(temporaryPath, filePath)
}

// Only a missing file means "never uploaded". A damaged one is an error: treating
// it as empty would lose track of what needs deleting from the server.
async function loadAcceptedState(
  rootFolder: string,
): Promise<SavedState | null> {
  const filePath = publishPath(rootFolder, LAST_UPLOAD_FILENAME)
  let raw: string
  try {
    raw = await readFile(filePath, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw err
  }
  try {
    const state = JSON.parse(raw) as SavedState
    if (
      state.formatVersion === CHANGES_FORMAT_VERSION &&
      typeof state.archiveId === 'string' &&
      Number.isInteger(state.revision) &&
      Array.isArray(state.entities) &&
      Array.isArray(state.relationships)
    ) {
      return state
    }
  } catch {
    // Reported below.
  }
  throw new Error(`The record of the last upload can't be read: ${filePath}`)
}

export async function writeChangesFile(
  rootFolder: string,
  crate: Crate,
): Promise<ChangesSummary> {
  const accepted = await loadAcceptedState(rootFolder)
  const changes = findCrateChanges(crate, accepted, randomUUID())
  const changesPath = publishPath(rootFolder, CHANGES_FILENAME)
  await writeJson(changesPath, changes)
  return {
    uploadId: changes.uploadId,
    changesPath,
    isFirstUpload: changes.baseRevision === 0,
    counts: countChanges(changes),
    names: nameChanges(crate, accepted, changes),
    withheld: listWithheld(crate),
  }
}

// Stands in for a successful upload until there is a server to send to. Uses the
// changes file itself rather than the current crate, which may have moved on.
export async function markChangesUploaded(
  rootFolder: string,
  uploadId: string,
): Promise<void> {
  const changes = JSON.parse(
    await readFile(publishPath(rootFolder, CHANGES_FILENAME), 'utf8'),
  ) as CrateChanges
  if (changes.uploadId !== uploadId) {
    throw new Error(
      'The changes file has been replaced since. Check for changes again first.',
    )
  }
  const accepted = await loadAcceptedState(rootFolder)
  const state: SavedState = {
    ...applyCrateChanges(accepted, changes, changes.baseRevision + 1),
    simulated: true,
  }
  await writeJson(publishPath(rootFolder, LAST_UPLOAD_FILENAME), state)
}
