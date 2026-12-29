// Addresses for showing files from disk in the UI, served by the `localfile`
// protocol handler in main.ts. Always build them here: paths need encoding, or a
// name such as "Song #1.mp4" is cut short at the "#".
//
// Every address shares one host. Chromium refuses to load a video in several
// parts unless each part comes from the same origin.
export const LOCAL_FILE_SCHEME = 'localfile'

const BASE = `${LOCAL_FILE_SCHEME}://local`

// Joins and encodes an absolute path (macOS, Windows or a network share).
export function toLocalFileUrl(...segments: string[]): string {
  const joined = segments.join('/').replace(/\\/g, '/')
  const encoded = joined
    .split('/')
    .map((segment) => encodeURIComponent(segment).replace(/%3A/g, ':'))
    .join('/')
  return `${BASE}${encoded.startsWith('/') ? '' : '/'}${encoded}`
}

// The file: URL for an address made by toLocalFileUrl.
export function localFileUrlToFileUrl(url: string): string {
  const { pathname } = new URL(url)
  // A path starting with "//" is a Windows network share: //server/share/…
  return pathname.startsWith('//') ? `file:${pathname}` : `file://${pathname}`
}
