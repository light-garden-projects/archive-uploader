// Opens the packaged app with a made-up archive and checks that the basics work.
// Run `npm run package` first, then `npm run smoke`. The test build in
// publish.yml runs it on every platform before a release.
//
// Keep this short: only what the app is useless without. See CLAUDE.md.
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import sharp from 'sharp'
import { vendoredFfmpegPath } from '../src/helpers/ffmpeg-path'

const PORT = 9347
const TIME_LIMIT_MS = 90_000

const { platform, arch } = process
const appFolder = path.join('out', `Balachi-${platform}-${arch}`)
const executable = path.resolve(
  appFolder,
  platform === 'darwin' ? 'Balachi.app/Contents/MacOS/Balachi' : 'Balachi.exe',
)

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Evaluate = (code: string) => Promise<unknown>

type Reply = {
  id: number
  result: {
    result: { value?: unknown }
    exceptionDetails?: { exception?: { description?: string } }
  }
}

// Runs code in the app's window over the Chrome DevTools protocol.
async function connect(): Promise<Evaluate> {
  let socketUrl = ''
  while (!socketUrl) {
    await wait(250)
    const targets = await fetch(`http://127.0.0.1:${PORT}/json`)
      .then((response) => response.json())
      .catch((): unknown[] => [])
    const page = (
      targets as { type: string; webSocketDebuggerUrl: string }[]
    ).find((target) => target.type === 'page')
    socketUrl = page?.webSocketDebuggerUrl ?? ''
  }
  const socket = new WebSocket(socketUrl)
  await new Promise((resolve) => (socket.onopen = resolve))

  const waiting = new Map<number, (message: Reply) => void>()
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(String(data)) as Reply
    waiting.get(message.id)?.(message)
  }
  let lastId = 0
  return async (code) => {
    const id = ++lastId
    const reply = new Promise<Reply>((resolve) => waiting.set(id, resolve))
    socket.send(
      JSON.stringify({
        id,
        method: 'Runtime.evaluate',
        params: {
          expression: `(async () => { ${code} })()`,
          awaitPromise: true,
          returnByValue: true,
        },
      }),
    )
    const { result } = await reply
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description)
    }
    return result.result.value
  }
}

async function check(name: string, run: () => Promise<unknown>): Promise<void> {
  // The UI needs a moment to catch up, so keep trying for a while.
  const giveUpAt = Date.now() + 10_000
  while (!(await run())) {
    if (Date.now() > giveUpAt) throw new Error(`Failed: ${name}`)
    await wait(250)
  }
  console.log(`✓ ${name}`)
}

async function runChecks(
  evaluate: Evaluate,
  archive: string,
  reload: (hash: string) => Promise<void>,
): Promise<void> {
  const setup = JSON.stringify({ archive })
  const workbook = (await evaluate(`
    const { archive } = ${setup}
    await window.api.setRootFolder(archive)
    const { path } = await window.api.createArchive(archive, { name: 'Made up', description: '' })
    const video = await window.api.generateVideoDepiction(archive, 'clip.mov')
    for (const [name, image] of [['Photo', 'photo #1.png'], ['Video', video.depictionPath]]) {
      await window.api.addSheetRow(path, 'Resources', {
        '@id': '#' + name, '@type': 'RepositoryObject', name, isRef_image: image,
      })
    }
    return path
  `)) as string
  const names = async () =>
    evaluate(`
      const sheet = await window.api.readSheet(${JSON.stringify(workbook)}, 'Resources')
      // Empty if read in the middle of a save (#11). The check tries again.
      return sheet?.rows.map((row) => row[sheet.headers.indexOf('name')]).join()
    `)
  const click = (selector: string, text = '') =>
    evaluate(`
      const found = [...document.querySelectorAll(${JSON.stringify(selector)})]
        .find((element) => element.textContent.trim().includes(${JSON.stringify(text)}))
      found?.click()
      return Boolean(found)
    `)
  const typeName = (name: string) =>
    evaluate(`
      const field = [...document.querySelectorAll('.drawer-inner .edit-field')]
        .find((element) => / Name/.test(element.querySelector('.edit-field-key').textContent))
      const input = field?.querySelector('input, textarea')
      if (!input) return false
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value').set.call(input, ${JSON.stringify(name)})
      input.dispatchEvent(new Event('input', { bubbles: true }))
      return true
    `)

  await reload(`#/browser?path=${encodeURIComponent(workbook)}&type=file`)
  await check('photo and video thumbnails load', () =>
    evaluate(`
      const images = [...document.querySelectorAll('img')]
        .filter((image) => image.src.includes('.thumbs') && image.naturalWidth > 0)
      return images.length === 2
    `),
  )
  await check('a full-size photo loads', () =>
    evaluate(`
      const thumbnail = [...document.querySelectorAll('img')]
        .find((image) => image.src.includes('.thumbs') && image.src.includes('photo'))
      const photo = new Image()
      photo.src = thumbnail.src.replace('.thumbs/', '').replace('.jpg', '.png')
      await photo.decode()
      return photo.naturalWidth === 300
    `),
  )

  await check('the add form opens', () => click('button', '+ Add item'))
  await check('a name can be typed', () => typeName('Added'))
  await click('.drawer-inner button', 'Save')
  await check(
    'a new item is saved',
    async () => (await names()) === 'Photo,Video,Added',
  )

  await reload(`#/browser?path=${encodeURIComponent(workbook)}&type=file`)
  await check('the edit form opens', () => click('[title="Edit row"]'))
  await check('the name can be changed', () => typeName('Edited'))
  await click('.drawer-inner button', 'Save')
  await check(
    'an edit is saved',
    async () => (await names()) === 'Edited,Video,Added',
  )
}

async function main(): Promise<void> {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'balachi-smoke-'))
  const archive = path.join(folder, 'My archive')
  fs.mkdirSync(archive)
  await sharp({
    create: { width: 300, height: 200, channels: 3, background: 'teal' },
  })
    .png()
    .toFile(path.join(archive, 'photo #1.png'))
  execFileSync(vendoredFfmpegPath(process.cwd(), platform, arch), [
    ...['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=duration=2:size=320x240'],
    ...['-pix_fmt', 'yuv420p', path.join(archive, 'clip.mov')],
  ])

  const app = spawn(
    executable,
    [
      `--user-data-dir=${path.join(folder, 'settings')}`,
      `--remote-debugging-port=${PORT}`,
    ],
    { stdio: 'ignore' },
  )
  const timeLimit = wait(TIME_LIMIT_MS).then(() => {
    throw new Error('The app took too long.')
  })
  const failedToStart = new Promise<never>((_resolve, reject) =>
    app.on('error', reject),
  )
  try {
    const run = async () => {
      const evaluate = await connect()
      await check('the app opens', () =>
        evaluate(`return Boolean(document.querySelector('.app-header'))`),
      )
      await runChecks(evaluate, archive, async (hash) => {
        await evaluate(
          `location.hash = ${JSON.stringify(hash)}; setTimeout(() => location.reload(), 50)`,
        )
        await wait(1500)
      })
    }
    await Promise.race([run(), timeLimit, failedToStart])
  } finally {
    const closed = new Promise((resolve) => app.on('exit', resolve))
    app.kill()
    await Promise.race([closed, wait(5000)])
    try {
      fs.rmSync(folder, { recursive: true, force: true, maxRetries: 5 })
    } catch {
      console.warn(`Couldn't delete the test folder: ${folder}`)
    }
  }
}

main().then(
  () => process.exit(0),
  (error: Error) => {
    console.error(error.message)
    process.exit(1)
  },
)
