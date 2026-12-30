import fs from 'node:fs'
import path from 'node:path'
import { expect, it } from 'vitest'

const src = path.join(__dirname, '../src')

function channels(source: string, pattern: RegExp): string[] {
  return [...source.matchAll(pattern)].map((match) => match[1]).sort()
}

// A call missing on either side only fails when someone uses it.
it('handles every call the preload script makes, once', () => {
  const mainSource = [
    'main.ts',
    ...fs.readdirSync(path.join(src, 'ipc')).map((name) => `ipc/${name}`),
  ]
    .map((name) => fs.readFileSync(path.join(src, name), 'utf8'))
    .join('\n')
  const handled = channels(mainSource, /ipcMain\.handle\(\s*'([^']+)'/g)
  const invoked = channels(
    fs.readFileSync(path.join(src, 'preload.ts'), 'utf8'),
    /invoke\(\s*'([^']+)'/g,
  )
  expect(invoked.length).toBeGreaterThan(0)
  expect(handled).toEqual(invoked)
})
