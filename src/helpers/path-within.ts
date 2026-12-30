import path from 'node:path'

// True when targetPath is somewhere inside parentPath (and isn't parentPath).
export function isPathWithin(parentPath: string, targetPath: string): boolean {
  const rel = path.relative(parentPath, targetPath)
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}
