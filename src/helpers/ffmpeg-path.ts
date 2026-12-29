// Where to find ffmpeg. The packaged app carries it in its Resources folder
// (packagerConfig.extraResource in forge.config.ts); in development it lives in
// vendor/, downloaded by scripts/fetch-ffmpeg.ts.
import { existsSync } from 'node:fs'
import path from 'node:path'

export const ffmpegBinaryName = (platform: string): string =>
  platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg'

export const vendoredFfmpegPath = (
  projectRoot: string,
  platform: string,
  arch: string,
): string =>
  path.join(
    projectRoot,
    'vendor',
    'ffmpeg',
    `${platform}-${arch}`,
    ffmpegBinaryName(platform),
  )

export type FfmpegLocation = {
  override?: string // FFMPEG_PATH
  isPackaged: boolean
  resourcesPath: string
  projectRoot: string
  platform: string
  arch: string
}

// Returns the first ffmpeg that exists, or null.
export function resolveFfmpegPath(location: FfmpegLocation): string | null {
  const { override, isPackaged, resourcesPath, projectRoot, platform, arch } =
    location
  const candidates = [
    ...(override ? [path.resolve(override)] : []),
    isPackaged
      ? path.join(resourcesPath, ffmpegBinaryName(platform))
      : vendoredFfmpegPath(projectRoot, platform, arch),
  ]
  return candidates.find((candidate) => existsSync(candidate)) ?? null
}
