// Downloads the ffmpeg binary that ships inside the app, for the platform being
// built. Runs from Forge's generateAssets hook, so `npm start`, packaging and
// releases all get it automatically.
//
// Every build listed here must be redistributable: `ffmpeg -L` must not mention
// "nonfree". Some popular builds fail that, including ffmpeg-static's Apple
// Silicon one. When changing a build, update THIRD_PARTY_NOTICES.md too.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import { gunzipSync } from 'node:zlib'

import { ffmpegBinaryName, vendoredFfmpegPath } from '../src/helpers/ffmpeg-path'

const run = promisify(execFile)

type FfmpegBuild = {
  url: string
  // Checksum of the downloaded file, verified before it is unpacked.
  downloadSha256: string
  // Checksum of the ffmpeg binary inside it.
  binarySha256: string
}

const FFMPEG_STATIC =
  'https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1'
const JELLYFIN =
  'https://github.com/jellyfin/jellyfin-ffmpeg/releases/download/v8.1.4-1'

export const FFMPEG_BUILDS: Record<string, FfmpegBuild> = {
  'darwin-arm64': {
    url: `${JELLYFIN}/jellyfin-ffmpeg_8.1.4-1_portable_macarm64-gpl.tar.xz`,
    downloadSha256:
      '351dd6c83ddf1645faf00e837160ee8f63f64b34722baf593aa10c84c6471d7f',
    binarySha256:
      'b60a26e86ebe86d1e0d1a7857fc184556c74fe22016b7980bd48503baa7a15d5',
  },
  'darwin-x64': {
    url: `${FFMPEG_STATIC}/ffmpeg-darwin-x64.gz`,
    downloadSha256:
      '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106',
    binarySha256:
      'ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894',
  },
  'win32-x64': {
    url: `${FFMPEG_STATIC}/ffmpeg-win32-x64.gz`,
    downloadSha256:
      '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77',
    binarySha256:
      '04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00',
  },
}

export function assertSha256(
  data: Buffer,
  expected: string,
  label: string,
): void {
  const actual = createHash('sha256').update(data).digest('hex')
  if (actual !== expected) {
    throw new Error(
      `${label} has the wrong checksum. Expected ${expected}, got ${actual}.`,
    )
  }
}

async function hasValidBinary(file: string, sha256: string): Promise<boolean> {
  try {
    assertSha256(await readFile(file), sha256, file)
    return true
  } catch {
    return false
  }
}

// Makes sure the right ffmpeg is in vendor/ and returns its path, or null when
// there is no build for the platform.
export async function fetchFfmpeg(
  projectRoot: string,
  platform: string,
  arch: string,
): Promise<string | null> {
  const build = FFMPEG_BUILDS[`${platform}-${arch}`]
  if (!build) return null

  const destination = vendoredFfmpegPath(projectRoot, platform, arch)
  if (await hasValidBinary(destination, build.binarySha256)) return destination

  console.log(`Downloading ffmpeg for ${platform}-${arch}…`)
  const response = await fetch(build.url)
  if (!response.ok) {
    throw new Error(`ffmpeg download failed (${response.status}): ${build.url}`)
  }
  const download = Buffer.from(await response.arrayBuffer())
  assertSha256(download, build.downloadSha256, 'The ffmpeg download')

  // Unpack beside the destination, then move it into place, so an interrupted
  // run never leaves a partial binary behind.
  const tempDir = `${path.dirname(destination)}.tmp`
  await rm(tempDir, { recursive: true, force: true })
  await mkdir(tempDir, { recursive: true })
  await mkdir(path.dirname(destination), { recursive: true })
  try {
    const unpacked = path.join(tempDir, ffmpegBinaryName(platform))
    if (build.url.endsWith('.tar.xz')) {
      const archive = path.join(tempDir, 'download.tar.xz')
      await writeFile(archive, download)
      await run('tar', ['-xJf', archive, '-C', tempDir, 'ffmpeg'])
    } else {
      await writeFile(unpacked, gunzipSync(download))
    }
    assertSha256(await readFile(unpacked), build.binarySha256, 'ffmpeg')
    await chmod(unpacked, 0o755)
    await rename(unpacked, destination)
  } finally {
    await rm(tempDir, { recursive: true, force: true })
  }
  return destination
}

// Runs a packaged ffmpeg and throws unless it works and may be redistributed.
// Packaging mistakes here are otherwise silent: the app builds and starts fine.
export async function verifyPackagedFfmpeg(file: string): Promise<void> {
  let licence: string
  try {
    const { stdout, stderr } = await run(file, ['-hide_banner', '-L'])
    licence = stdout + stderr
  } catch (error) {
    throw new Error(
      `The packaged app has no working ffmpeg at ${file}: ${
        (error as Error).message
      }`,
    )
  }
  if (/nonfree|not legally redistributable/i.test(licence)) {
    throw new Error(`The packaged ffmpeg may not be redistributed: ${file}`)
  }
}
