// Serves part of a local file, as an HTTP server would. Audio and video players
// ask for byte ranges to seek and to read long files; without them, seeking
// jumps back to the start and long videos fail.
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'

import { encodingFormatForPath } from '../config/mime-types'

export type ByteRange = { start: number; end: number }

// Parses a single-range header such as "bytes=0-", "bytes=10-20" or "bytes=-5".
// Returns null when it is malformed or outside the file. `end` is inclusive.
export function parseByteRange(header: string, size: number): ByteRange | null {
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match || (!match[1] && !match[2])) return null

  const [, first, last] = match
  const start = first ? Number(first) : Math.max(0, size - Number(last))
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1
  return start <= end && start < size ? { start, end } : null
}

export async function fileRangeResponse(
  filePath: string,
  rangeHeader: string,
): Promise<Response> {
  let size: number
  try {
    size = (await stat(filePath)).size
  } catch {
    return new Response(null, { status: 404 })
  }

  const range = parseByteRange(rangeHeader, size)
  if (!range) {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${size}` },
    })
  }

  const stream = createReadStream(path.resolve(filePath), range)
  return new Response(Readable.toWeb(stream) as ReadableStream, {
    status: 206,
    headers: {
      'Accept-Ranges': 'bytes',
      'Content-Length': String(range.end - range.start + 1),
      'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
      'Content-Type':
        encodingFormatForPath(filePath) || 'application/octet-stream',
    },
  })
}
