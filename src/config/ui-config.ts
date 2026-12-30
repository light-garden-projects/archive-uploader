export const DRAWER_WIDTH = 400

function showInFolderLabel(): string {
  if (navigator.userAgent.includes('Mac')) return 'Show in Finder'
  if (navigator.userAgent.includes('Windows')) return 'Show in Explorer'
  return 'Show in folder'
}

export const SHOW_IN_FOLDER_LABEL = showInFolderLabel()
