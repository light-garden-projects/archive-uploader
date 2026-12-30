import React, { useState } from 'react'
import type { ChangesSummary } from '../helpers/changes-file'
import PopupOverlay from './PopupOverlay'
import './ChangesPopup.css'

export interface FoundChanges {
  rootFolder: string
  summary: ChangesSummary
  warningCount: number
}

interface ChangesPopupProps {
  changes: FoundChanges
  onClose: () => void
}

const plural = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`

function NameList({ title, names }: { title: string; names: string[] }) {
  if (names.length === 0) return null
  return (
    <details className="changes-popup-names">
      <summary>{title}</summary>
      <ul>
        {names.map((name, index) => (
          <li key={index}>{name}</li>
        ))}
      </ul>
    </details>
  )
}

export default function ChangesPopup({ changes, onClose }: ChangesPopupProps) {
  const { rootFolder, summary, warningCount } = changes
  const { counts, names, withheld, isFirstUpload } = summary
  const [feedback, setFeedback] = useState('')
  const [isMarked, setIsMarked] = useState(false)
  const hasChanges = Object.values(counts).some((count) => count > 0)

  async function handleMarkUploaded() {
    if (
      !window.confirm(
        'Mark these changes as uploaded? Nothing is sent. From now on, only ' +
          'later changes will be listed.',
      )
    ) {
      return
    }
    try {
      await window.api.markChangesUploaded(rootFolder, summary.uploadId)
      setIsMarked(true)
      setFeedback('✓ Marked as uploaded')
    } catch (err) {
      setFeedback(`✗ ${(err as Error).message}`)
    }
  }

  return (
    <PopupOverlay isOpen={true} onClose={onClose}>
      <div className="changes-popup-content">
        <h3>{hasChanges ? 'Changes to upload' : 'No changes to upload'}</h3>
        <p>
          {isFirstUpload
            ? `First upload: ${plural(counts.entitiesCreated, 'entity', 'entities')} and ` +
              `${plural(counts.relationshipsCreated, 'relationship', 'relationships')}. ` +
              'Edits will be listed separately once you mark this as uploaded.'
            : 'Compared with the last upload.'}
        </p>
        {hasChanges && !isFirstUpload && (
          <table className="changes-popup-table">
            <thead>
              <tr>
                <th />
                <th>New</th>
                <th>Edited</th>
                <th>Deleted</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <th>Entities</th>
                <td>{counts.entitiesCreated}</td>
                <td>{counts.entitiesUpdated}</td>
                <td>{counts.entitiesDeleted}</td>
              </tr>
              <tr>
                <th>Relationships</th>
                <td>{counts.relationshipsCreated}</td>
                <td>–</td>
                <td>{counts.relationshipsDeleted}</td>
              </tr>
            </tbody>
          </table>
        )}
        {!isFirstUpload && (
          <>
            <NameList
              title={`New (${names.created.length})`}
              names={names.created}
            />
            <NameList
              title={`Edited (${names.updated.length})`}
              names={names.updated}
            />
            <NameList
              title={`Deleted (${names.deleted.length})`}
              names={names.deleted}
            />
            <NameList
              title={`New relationships (${names.linksCreated.length})`}
              names={names.linksCreated}
            />
            <NameList
              title={`Deleted relationships (${names.linksDeleted.length})`}
              names={names.linksDeleted}
            />
          </>
        )}
        <NameList
          title={
            withheld.entries.length === 1
              ? "1 entry isn't included because it isn't marked 🌐 Publish"
              : `${withheld.entries.length} entries aren't included because they aren't marked 🌐 Publish`
          }
          names={withheld.entries}
        />
        <NameList
          title={
            withheld.files.length === 1
              ? "1 file isn't included because its item isn't published"
              : `${withheld.files.length} files aren't included because their items aren't published`
          }
          names={withheld.files}
        />
        {warningCount > 0 && (
          <p>
            The RO-Crate has {warningCount} warning
            {warningCount === 1 ? '' : 's'}. See ro-crate-warnings.json in the
            archive folder.
          </p>
        )}
        <p>
          <strong>Nothing has been published.</strong> There is no server to
          send the changes to yet.
        </p>
        <div className="edit-actions">
          <button
            onClick={() => void window.api.showInFinder(summary.changesPath)}
          >
            Show changes file
          </button>
          {hasChanges && (
            <button
              onClick={() => void handleMarkUploaded()}
              disabled={isMarked}
            >
              Mark as uploaded
            </button>
          )}
        </div>
        {feedback && <p className="edit-feedback">{feedback}</p>}
      </div>
    </PopupOverlay>
  )
}
