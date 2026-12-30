import {
  isImagePreviewExtension,
  isVideoPreviewExtension,
} from '../config/previewable-file-types'

type GenerateVideoDepiction = (
  archiveFolderPath: string,
  videoRelativePath: string,
) => Promise<{ depictionPath: string }>

function getFileExtension(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? ''
  const dotIndex = fileName.lastIndexOf('.')
  return dotIndex < 0 ? '' : fileName.slice(dotIndex + 1)
}

// The first file that can provide an image for its item: a photo or a video.
export function findDepictableFile(relativePaths: string[]): string | null {
  return (
    relativePaths.find((relativePath) => {
      const extension = getFileExtension(relativePath)
      return (
        isImagePreviewExtension(extension) || isVideoPreviewExtension(extension)
      )
    }) ?? null
  )
}

// The image to show for an item holding this file. A photo is its own image, a
// video gets one generated from a frame, and other files have none. Rejects if
// the video's image can't be made.
export async function createDepictionForFile(
  archiveFolderPath: string,
  relativePath: string,
  generateVideoDepiction: GenerateVideoDepiction,
): Promise<string | null> {
  const extension = getFileExtension(relativePath)
  if (isImagePreviewExtension(extension)) return relativePath
  if (!isVideoPreviewExtension(extension)) return null
  const generated = await generateVideoDepiction(
    archiveFolderPath,
    relativePath,
  )
  return generated.depictionPath
}
