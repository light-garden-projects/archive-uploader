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

export default function ChangesPopup({ changes, onClose }: ChangesPopupProps) {
  const { rootFolder, summary, warningCount } = changes
  const { counts } = summary
  const [feedback, setFeedback] = useState('')
  const [isMarked, setIsMarked] = useState(false)
  const hasChanges = Object.values(counts).some((count) => count > 0)

  async function handleOpenFile() {
    const error = await window.api.openFile(summary.changesPath)
    if (error) setFeedback(`✗ ${error}`)
  }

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
          {summary.isFirstUpload
            ? 'This archive has no earlier upload, so everything publishable is listed as new.'
            : 'Compared with the last upload. Only publishable items are included.'}
        </p>
        {hasChanges && (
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
          <button onClick={() => void handleOpenFile()}>
            Open changes file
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
