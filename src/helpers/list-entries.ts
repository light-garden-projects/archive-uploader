import fs from 'node:fs'
import path from 'node:path'

export type FolderEntry = {
  name: string
  isDirectory: boolean
  isLink: boolean
}

// Files the system or Excel makes, which are never part of an archive.
const SYSTEM_FILE_NAMES = new Set(['desktop.ini', 'thumbs.db'])

function isHidden(name: string): boolean {
  return (
    name.startsWith('.') ||
    name.startsWith('~$') ||
    SYSTEM_FILE_NAMES.has(name.toLowerCase())
  )
}

// On Windows, Node can report a Dropbox or OneDrive folder that is only online
// as a link. It isn't one, so reading where it leads fails.
async function isRealLink(entryPath: string): Promise<boolean> {
  return fs.promises.readlink(entryPath).then(
    () => true,
    () => false,
  )
}

// What a folder holds, without hidden and system files. Links are listed but
// never count as folders, so walking through folders can't go in circles.
export async function listEntries(folder: string): Promise<FolderEntry[]> {
  const dirents = await fs.promises.readdir(folder, { withFileTypes: true })
  return Promise.all(
    dirents
      .filter((dirent) => !isHidden(dirent.name))
      .map(async (dirent) => {
        const { name } = dirent
        const entryPath = path.join(folder, name)
        if (!dirent.isSymbolicLink()) {
          return { name, isDirectory: dirent.isDirectory(), isLink: false }
        }
        if (await isRealLink(entryPath)) {
          return { name, isDirectory: false, isLink: true }
        }
        // Some entries can't be read, and mustn't hide the rest of the folder.
        const stat = await fs.promises.stat(entryPath).catch((): null => null)
        return {
          name,
          isDirectory: stat?.isDirectory() ?? false,
          isLink: false,
        }
      }),
  )
}
