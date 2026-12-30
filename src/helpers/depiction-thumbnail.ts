import fs from 'node:fs'
import path from 'node:path'
import sharp from 'sharp'
import {
  getDepictionThumbnailRelativePath,
  hasAllowedDepictionExtension,
  normalizeDepictionRelativePath,
  THUMBNAIL_SIZE_PX,
} from '../config/depiction-config'
import { isPathWithin } from './path-within'

// Makes the small table thumbnail for a depiction image, unless an up-to-date
// one exists. Returns its archive-relative path, or null if there's no usable
// image.
export async function writeDepictionThumbnail(
  archiveFolderAbsolute: string,
  depictionPath: string,
): Promise<string | null> {
  const normalizedDepictionPath = normalizeDepictionRelativePath(depictionPath)
  if (!normalizedDepictionPath) return null

  const sourceAbsolute = path.resolve(
    archiveFolderAbsolute,
    normalizedDepictionPath,
  )
  if (!isPathWithin(archiveFolderAbsolute, sourceAbsolute)) {
    return null
  }
  if (!hasAllowedDepictionExtension(sourceAbsolute)) {
    return null
  }

  let sourceStat: fs.Stats
  try {
    sourceStat = await fs.promises.stat(sourceAbsolute)
  } catch {
    return null
  }
  if (!sourceStat.isFile()) {
    return null
  }

  const thumbnailRelativePath = getDepictionThumbnailRelativePath(
    normalizedDepictionPath,
  )
  if (!thumbnailRelativePath) {
    return null
  }

  const thumbnailAbsolute = path.resolve(
    archiveFolderAbsolute,
    thumbnailRelativePath,
  )
  if (!isPathWithin(archiveFolderAbsolute, thumbnailAbsolute)) {
    return null
  }

  try {
    const existingThumbStat = await fs.promises.stat(thumbnailAbsolute)
    if (
      existingThumbStat.isFile() &&
      existingThumbStat.mtimeMs >= sourceStat.mtimeMs
    ) {
      return thumbnailRelativePath
    }
  } catch {
    // Thumbnail does not exist or is unreadable; regenerate.
  }

  await fs.promises.mkdir(path.dirname(thumbnailAbsolute), { recursive: true })
  // sharp can't open Windows paths over 260 characters, but Node can.
  const thumbnail = await sharp(await fs.promises.readFile(sourceAbsolute))
    .rotate()
    .resize(THUMBNAIL_SIZE_PX, THUMBNAIL_SIZE_PX, {
      fit: 'cover',
      position: 'attention',
    })
    .jpeg({ quality: 72, mozjpeg: true })
    .toBuffer()
  await fs.promises.writeFile(thumbnailAbsolute, thumbnail)

  return thumbnailRelativePath
}
