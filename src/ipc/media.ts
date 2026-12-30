import { app, ipcMain } from 'electron'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import ffmpeg from 'fluent-ffmpeg'
import {
  GENERATED_DEPICTIONS_FOLDER_NAME,
  hasAllowedDepictionExtension,
} from '../config/depiction-config'
import {
  isVideoPreviewExtension,
  PREVIEWABLE_VIDEO_EXTENSIONS,
} from '../config/previewable-file-types'
import { writeDepictionThumbnail } from '../helpers/depiction-thumbnail'
import { resolveFfmpegPath } from '../helpers/ffmpeg-path'
import { isPathWithin } from '../helpers/path-within'

const VIDEO_PREVIEW_PROXY_EXTENSIONS = new Set(['mov', 'avi', 'mkv'])

function toCacheKey(filePath: string, mtimeMs: number): string {
  return createHash('sha1').update(`${filePath}:${mtimeMs}`).digest('hex')
}

export function registerMediaHandlers(): void {
  // Looked up here rather than on import, because FFMPEG_PATH can come from .env,
  // which main.ts loads first.
  const resolvedFfmpegPath = resolveFfmpegPath({
    override: process.env.FFMPEG_PATH,
    isPackaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    projectRoot: process.cwd(),
    platform: process.platform,
    arch: process.arch,
  })
  if (resolvedFfmpegPath) {
    ffmpeg.setFfmpegPath(resolvedFfmpegPath)
  } else {
    console.warn(
      'ffmpeg binary was not found; video depiction generation will be unavailable.',
    )
  }

  ipcMain.handle('get-video-preview-path', async (_event, filePath: string) => {
    if (!resolvedFfmpegPath) {
      return { previewPath: filePath, isProxy: false }
    }

    const absolutePath = path.resolve(String(filePath ?? '').trim())
    if (!absolutePath) {
      throw new Error('Video path is required.')
    }

    let videoStat: fs.Stats
    try {
      videoStat = await fs.promises.stat(absolutePath)
    } catch {
      throw new Error('Video file was not found.')
    }

    if (!videoStat.isFile()) {
      throw new Error('Video path must point to a file.')
    }

    const extension = path.extname(absolutePath).slice(1).toLowerCase()
    if (!isVideoPreviewExtension(extension)) {
      return { previewPath: absolutePath, isProxy: false }
    }

    if (!VIDEO_PREVIEW_PROXY_EXTENSIONS.has(extension)) {
      return { previewPath: absolutePath, isProxy: false }
    }

    const cacheDir = path.join(
      app.getPath('userData'),
      'video-preview-cache-v2',
    )
    await fs.promises.mkdir(cacheDir, { recursive: true })

    const cacheKey = toCacheKey(absolutePath, videoStat.mtimeMs)
    const outputPath = path.join(cacheDir, `${cacheKey}.mp4`)

    try {
      const cachedStat = await fs.promises.stat(outputPath)
      if (cachedStat.isFile()) {
        return { previewPath: outputPath, isProxy: true }
      }
    } catch {
      // Cache miss; continue to generate.
    }

    await new Promise<void>((resolve, reject) => {
      ffmpeg(absolutePath)
        .outputOptions([
          '-movflags +faststart',
          '-pix_fmt yuv420p',
          '-c:v libx264',
          '-preset veryfast',
          '-crf 28',
          '-c:a aac',
        ])
        .output(outputPath)
        .on('end', () => resolve())
        .on('error', (error) => reject(error))
        .run()
    })

    return { previewPath: outputPath, isProxy: true }
  })

  ipcMain.handle(
    'generate-video-depiction',
    async (_event, archiveFolderPath: string, videoRelativePath: string) => {
      if (!resolvedFfmpegPath) {
        throw new Error(
          'Video depiction generation is unavailable (ffmpeg missing).',
        )
      }

      const archiveFolderAbsolute = path.resolve(archiveFolderPath)
      const normalizedRelativePath = String(videoRelativePath ?? '').trim()
      if (!normalizedRelativePath) {
        throw new Error('Video path is required.')
      }

      const videoAbsolutePath = path.resolve(
        archiveFolderAbsolute,
        normalizedRelativePath,
      )
      if (!isPathWithin(archiveFolderAbsolute, videoAbsolutePath)) {
        throw new Error('Video file must be inside the archive folder.')
      }

      const extension = path.extname(videoAbsolutePath).slice(1).toLowerCase()
      if (!isVideoPreviewExtension(extension)) {
        throw new Error(
          `Unsupported video extension. Supported: ${Array.from(PREVIEWABLE_VIDEO_EXTENSIONS).join(', ')}`,
        )
      }

      let videoStat: fs.Stats
      try {
        videoStat = await fs.promises.stat(videoAbsolutePath)
      } catch {
        throw new Error('Video file was not found.')
      }
      if (!videoStat.isFile()) {
        throw new Error('Video path must point to a file.')
      }

      const depictionsFolderAbsolute = path.join(
        archiveFolderAbsolute,
        GENERATED_DEPICTIONS_FOLDER_NAME,
      )
      await fs.promises.mkdir(depictionsFolderAbsolute, { recursive: true })

      const parsed = path.parse(normalizedRelativePath)
      const stem =
        parsed.name
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '') || 'video'

      let fileName = `${stem}-depiction.jpg`
      let outputRelativePath = path.posix.join(
        GENERATED_DEPICTIONS_FOLDER_NAME,
        fileName,
      )
      let outputAbsolutePath = path.join(
        archiveFolderAbsolute,
        outputRelativePath,
      )

      let counter = 1
      while (true) {
        try {
          await fs.promises.access(outputAbsolutePath)
          fileName = `${stem}-depiction-${counter}.jpg`
          outputRelativePath = path.posix.join(
            GENERATED_DEPICTIONS_FOLDER_NAME,
            fileName,
          )
          outputAbsolutePath = path.join(
            archiveFolderAbsolute,
            outputRelativePath,
          )
          counter += 1
        } catch {
          break
        }
      }

      const saveFrameAt = (seconds: number) =>
        new Promise<void>((resolve, reject) => {
          ffmpeg(videoAbsolutePath)
            .seekInput(seconds)
            .outputOptions(['-frames:v 1', '-q:v 2'])
            .output(outputAbsolutePath)
            .on('end', () => resolve())
            .on('error', (error) => reject(error))
            .run()
        })

      // Skip the first second, which is often black. A video shorter than that has
      // no frame there: ffmpeg either fails or finishes without writing a file, so
      // use the first frame instead.
      await saveFrameAt(1).catch((): void => undefined)
      if (!fs.existsSync(outputAbsolutePath)) await saveFrameAt(0)
      if (!fs.existsSync(outputAbsolutePath)) {
        throw new Error('No image could be taken from this video.')
      }

      await writeDepictionThumbnail(archiveFolderAbsolute, outputRelativePath)

      return {
        depictionPath: outputRelativePath.replace(/\\/g, '/'),
      }
    },
  )

  ipcMain.handle(
    'validate-depiction-path',
    async (_event, archiveFolderPath: string, depictionPath: string) => {
      const trimmed = String(depictionPath ?? '').trim()
      if (!trimmed) {
        return { ok: true, normalizedPath: '' }
      }

      const archiveFolderAbsolute = path.resolve(archiveFolderPath)
      const candidateAbsolute = path.resolve(archiveFolderAbsolute, trimmed)

      if (!isPathWithin(archiveFolderAbsolute, candidateAbsolute)) {
        return {
          ok: false,
          error: 'Depiction image must be inside the archive folder.',
        }
      }

      if (!hasAllowedDepictionExtension(candidateAbsolute)) {
        return {
          ok: false,
          error: 'Depiction file must be one of: jpg, jpeg, png, gif, webp.',
        }
      }

      try {
        const stat = await fs.promises.stat(candidateAbsolute)
        if (!stat.isFile()) {
          return { ok: false, error: 'Depiction path must point to a file.' }
        }
      } catch {
        return { ok: false, error: 'Depiction file was not found.' }
      }

      return {
        ok: true,
        normalizedPath: path
          .relative(archiveFolderAbsolute, candidateAbsolute)
          .split(path.sep)
          .join('/'),
      }
    },
  )
}
